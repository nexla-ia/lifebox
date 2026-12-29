-- Forma de pagamento no link e na confirmação do WhatsApp (29/12/2026).
--
-- O pedido W53-0001 chegou ao cliente com "💵 $69.92 ·  · aguardando
-- pagamento" e o "🔑 Como pagar" vazio. Não foi erro de cadastro: no link a
-- forma de pagamento era opcional, a pessoa não escolheu, e a mensagem só sabe
-- as instruções da forma ESCOLHIDA. Nos 30 dias anteriores, 41 de 126 pedidos
-- estavam sem forma. Três mudanças:
--
--   · o link exige a escolha quando existe forma ativa (LB426). Parceiro fica
--     de fora, porque não paga;
--   · pedido sem forma (os antigos, ou os da equipe) recebe a lista de todas
--     as formas ativas, em vez do bloco vazio;
--   · fn_link_pagamento: as formas ativas com instrução e link, para o bot do
--     WhatsApp passar os dados quando alguém pede. É o mesmo texto que toda
--     confirmação de pedido já manda ao cliente, então não abre nada novo.
--     As chaves de conferência do comprovante (recipient_keys) NÃO saem.

-- Igual à de 20261210140000, mais a forma de pagamento obrigatória (LB426).
create or replace function fn_link_criar_pedido(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tel   text := trim(p->>'phone');
  v_zip   text := trim(coalesce(p->>'zip_code',''));
  v_min   int;
  v_ful   fulfillment_type := coalesce(nullif(p->>'fulfillment',''), 'delivery')::fulfillment_type;
  v_w     uuid;
  v_rota  uuid;
  v_city  text;
  v_c     customers%rowtype;
  v_res   jsonb;
begin
  if not fn_telefone_valido(v_tel) then
    raise exception 'Telefone precisa ser dos EUA (+1 e 10 dígitos) ou do Brasil (+55 com DDD).'
      using errcode = 'LB400';
  end if;
  if coalesce(trim(p->>'first_name'), '') = '' then
    raise exception 'Nome é obrigatório.' using errcode = 'LB400';
  end if;

  perform fn_link_guard('pedido', fn_link_ip(), 12, interval '30 minutes');
  perform fn_link_guard('pedido', v_tel,         3, interval '30 minutes');

  v_w := fn_semana_atual();
  if fn_passou_cutoff(v_w) then
    raise exception 'Os pedidos desta semana já fecharam.' using errcode = 'LB423';
  end if;

  -- §6.1 a tabela decide se entregamos — mas só para quem vai RECEBER.
  -- Quem retira na cozinha não precisa estar na área de entrega.
  if v_ful = 'delivery' then
    select z.route_id, z.city, z.min_order_cents into v_rota, v_city, v_min
      from zip_codes z join routes r on r.id = z.route_id
     where z.zip = v_zip and z.active and r.active;
    if v_rota is null then
      raise exception 'Ainda não entregamos nesse ZIP.' using errcode = 'LB422';
    end if;
  end if;

  select * into v_c from customers where phone_e164 = v_tel;

  if v_c.id is null then
    insert into customers (
      first_name, last_name, phone_e164, street_address, city, zip_code,
      route_id, delivery_notes, fulfillment_preference, lead_type, status
    ) values (
      trim(p->>'first_name'), nullif(trim(coalesce(p->>'last_name','')), ''),
      v_tel, nullif(trim(coalesce(p->>'street_address','')), ''),
      v_city, nullif(v_zip, ''),
      v_rota, nullif(trim(coalesce(p->>'delivery_notes','')), ''),
      v_ful, 'new', 'lead'
    ) returning * into v_c;
  else
    -- em pick-up não se mexe no endereço: a pessoa pode retirar esta semana e
    -- receber na próxima, e apagar o endereço dela por isso seria perder dado
    update customers set
      first_name     = coalesce(nullif(trim(p->>'first_name'), ''), first_name),
      street_address = case when v_ful = 'delivery'
        then coalesce(nullif(trim(coalesce(p->>'street_address','')), ''), street_address)
        else street_address end,
      city           = case when v_ful = 'delivery' then v_city else city end,
      zip_code       = case when v_ful = 'delivery' then v_zip else zip_code end,
      route_id       = case when v_ful = 'delivery'
                            then coalesce(route_id, v_rota) else route_id end,
      delivery_notes = coalesce(nullif(trim(coalesce(p->>'delivery_notes','')), ''),
                                delivery_notes),
      fulfillment_preference = v_ful,
      updated_at     = now()
     where id = v_c.id
    returning * into v_c;
  end if;

  -- §9.7: tudo que a tela checa, o servidor checa de novo, porque a tela é do
  -- cliente. A tela só oferece prato do menu da semana e catálogo ativo.
  perform fn_link_validar_itens(v_w, nullif(p->>'plan_id','')::uuid,
                                coalesce(p->'items', '[]'::jsonb));

  -- O mínimo é do ZIP e vale sobre o TOTAL do pedido, não sobre o subtotal:
  -- é quanto entra para a LifeBox nessa parada, que é o que decide se a
  -- viagem compensa. Só para entrega — quem retira não gera viagem nenhuma.
  if v_ful = 'delivery' and v_min is not null then
    declare v_prev jsonb; begin
      v_prev := fn_aplicar_cupom(fn_price_order(
        coalesce(nullif(p->>'kind',''), 'plan')::order_kind,
        nullif(p->>'plan_id','')::uuid,
        nullif(p->>'size_id','')::uuid,
        nullif(p->>'breakfast_size_id','')::uuid,
        v_ful,
        coalesce(p->'items', '[]'::jsonb)), p->>'coupon_code');
      if (v_prev->>'total_cents')::int < v_min then
        raise exception 'Nesse endereço o pedido mínimo é de $%.',
          to_char(v_min / 100.0, 'FM999G999D00')
          using errcode = 'LB422';
      end if;
    end;
  end if;

  -- A forma de pagamento é obrigatória quando há forma para escolher: sem ela
  -- a confirmação no WhatsApp saía com "Como pagar" vazio. Parceiro não paga,
  -- então não precisa. Vem por último para não esconder os outros motivos.
  if not v_c.is_partner and exists (select 1 from payment_methods where active)
     and not exists (select 1 from payment_methods
                      where active and id::text = nullif(trim(coalesce(p->>'payment_method_id', '')), '')) then
    raise exception 'Escolha a forma de pagamento.' using errcode = 'LB426';
  end if;

  v_res := fn_create_order(jsonb_build_object(
    'customer_id', v_c.id,
    'week_id',     v_w,
    'kind',        coalesce(nullif(p->>'kind',''), 'plan'),
    'plan_id',     p->>'plan_id',
    'size_id',     p->>'size_id',
    'breakfast_size_id', p->>'breakfast_size_id',
    'fulfillment', v_ful::text,
    'items',       coalesce(p->'items', '[]'::jsonb),
    'payment_method_id', p->>'payment_method_id',
    'coupon_code', p->>'coupon_code',
    'source',      'public_link'
  ));

  perform fn_notificar_pedido(
    (v_res->>'order_id')::uuid,
    coalesce(nullif(p->>'lang', ''), 'pt')::lang);

  return jsonb_build_object(
    'code',        v_res->>'code',
    'total_cents', (v_res->'pricing'->>'total_cents')::int,
    'entrega',     (select ends_on from weeks where id = v_w),
    'iso_code',    (select iso_code from weeks where id = v_w),
    'fulfillment', v_ful::text,
    'first_name',  v_c.first_name,
    -- parceiro vê o preço normal na revisão; no fim, a tela diz que não há
    -- nada a pagar em vez de pedir comprovante
    'is_partnership', coalesce((v_res->>'is_partnership')::boolean, false),
    'discount_cents', coalesce((v_res->'pricing'->>'discount_cents')::int, 0)
  );
end $fn$;

-- Igual à de 20261210100000, mais a lista de formas quando o pedido não tem
-- nenhuma, a instrução em inglês caindo para a do português e o " ·  · ".
create or replace function fn_mensagem_pedido(p_order uuid, p_lang lang default 'pt')
returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare
  o        orders%rowtype;
  c        customers%rowtype;
  w        weeks%rowtype;
  v_plano  text;
  v_tam    text;
  v_forma  text;
  v_instr  text;
  v_link   text;
  v_pratos text;
  v_addons text;
  v_data   text;
  v_corpo  text;
  v_vars   jsonb;
  v_num    text;
  k        text;
  dias_pt  text[] := array['segunda','terça','quarta','quinta','sexta','sábado','domingo'];
  dias_en  text[] := array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
begin
  select * into o from orders where id = p_order;
  if o.id is null then
    raise exception 'fn_mensagem_pedido: pedido % nao encontrado', p_order;
  end if;
  select * into c from customers where id = o.customer_id;
  select * into w from weeks where id = o.week_id;

  v_num := '#' || o.code;

  select case p_lang when 'en' then p.name_en else p.name_pt end into v_plano
    from plans p where p.id = o.plan_id;
  v_plano := coalesce(v_plano, case o.kind
    when 'custom' then case p_lang when 'en' then 'Custom' else 'Personalizado' end
    else case p_lang when 'en' then 'Add-ons only' else 'Só adicionais' end end);

  if o.kind = 'custom' then
    select string_agg(t.name, ' + ' order by t.position) into v_tam
      from (select distinct s.name, s.position
              from order_items i join sizes s on s.id = i.size_id
             where i.order_id = p_order and i.item_type = 'dish') t;
  end if;
  if v_tam is null then
    select s.name into v_tam from sizes s where s.id = o.size_id;
  end if;

  -- Em inglês, a instrução que faltar sai a do português: o número do Zelle
  -- é o mesmo nas duas línguas, e "How to pay" vazio não ajuda ninguém.
  select case p_lang when 'en' then coalesce(nullif(trim(pm.name_en), ''), pm.name_pt)
                     else pm.name_pt end,
         case p_lang when 'en' then coalesce(nullif(trim(pm.instructions_en), ''), pm.instructions_pt)
                     else pm.instructions_pt end,
         pm.pay_link
    into v_forma, v_instr, v_link
    from payment_methods pm where pm.id = o.payment_method_id;

  v_link := replace(coalesce(v_link, ''), '{numero_pedido}', o.code);

  -- Pedido sem forma escolhida: a mensagem lista TODAS as ativas, uma por
  -- linha, em vez de sair com "Como pagar" vazio (W53-0001, 28/12/2026).
  if o.payment_method_id is null then
    select string_agg(
             '• ' || case p_lang when 'en' then coalesce(nullif(trim(pm.name_en), ''), pm.name_pt)
                                 else pm.name_pt end
             || coalesce(nullif(': ' || concat_ws(' ',
                  nullif(trim(case p_lang
                    when 'en' then coalesce(nullif(trim(pm.instructions_en), ''), pm.instructions_pt)
                    else pm.instructions_pt end), ''),
                  nullif(trim(replace(coalesce(pm.pay_link, ''), '{numero_pedido}', o.code)), '')),
                ': '), ''),
             chr(10) order by pm.position, pm.name_pt)
      into v_instr
      from payment_methods pm where pm.active;
    v_link := '';
  end if;

  select string_agg(
           case when p_lang = 'en' then coalesce(d.name_en, i.name_snapshot)
                else i.name_snapshot end || ' ×' || i.qty, ', ' order by i.position)
    into v_pratos
    from order_items i left join dishes d on d.id = i.dish_id
   where i.order_id = p_order and i.item_type = 'dish';

  select string_agg(
           case when p_lang = 'en' then coalesce(a.name_en, i.name_snapshot)
                else i.name_snapshot end || ' ×' || i.qty, ', ' order by i.position)
    into v_addons
    from order_items i left join addons a on a.id = i.addon_id
   where i.order_id = p_order and i.item_type = 'addon' and i.unit_price_cents > 0;

  v_data := case p_lang
    when 'en' then dias_en[extract(isodow from w.ends_on)::int]
                   || ' ' || to_char(w.ends_on, 'MM/DD')
    else dias_pt[extract(isodow from w.ends_on)::int]
         || ' ' || to_char(w.ends_on, 'DD/MM') end;

  v_vars := jsonb_build_object(
    'nome',           c.first_name,
    'numero_pedido',  v_num,
    'semana',         regexp_replace(w.iso_code, '^\d+-', ''),
    'plano',          v_plano,
    'tamanho',        coalesce(v_tam, ''),
    'lista_pratos',   coalesce(v_pratos, ''),
    'adicionais',     coalesce(v_addons, ''),
    'resumo_pedido',  fn_resumo_pedido(p_order, p_lang),
    'total',          '$' || to_char(o.total_cents / 100.0, 'FM999,999,990.00'),
    'forma_pagamento', coalesce(v_forma, ''),
    'status_pagamento', case p_lang when 'en' then 'awaiting payment'
                                    else 'aguardando pagamento' end,
    'instrucoes_pagamento', coalesce(v_instr, ''),
    'link_pagamento', v_link,
    'data_entrega',   v_data);

  select body into v_corpo from message_templates
   where key = 'order_confirmation' and language = p_lang;

  if v_corpo is not null then
    for k in select jsonb_object_keys(v_vars) loop
      v_corpo := replace(v_corpo, '{' || k || '}', v_vars->>k);
    end loop;
    -- "{total} · {forma_pagamento} · {status}" sem forma virava "$69.92 ·  · ..."
    v_corpo := replace(v_corpo, ' ·  · ', ' · ');
  end if;

  return jsonb_build_object(
    'texto', v_corpo, 'idioma', p_lang::text, 'variaveis', v_vars);
end $fn$;

revoke execute on function fn_mensagem_pedido(uuid, lang) from public, anon;
grant  execute on function fn_mensagem_pedido(uuid, lang) to authenticated;

-- ------------------------------------------------- dados de pagamento (bot)
/** As formas ativas, na ordem da tela, com o que o cliente precisa para pagar.
 *  Objeto, não array: o nó HTTP do n8n parte array em itens. O link que leva
 *  {numero_pedido} não sai — sem pedido não há número, e o cliente receberia
 *  o texto cru. */
create or replace function fn_link_pagamento() returns jsonb
language sql stable security definer set search_path = public as $fn$
  select jsonb_build_object('formas', coalesce((
    select jsonb_agg(jsonb_build_object(
             'name_pt', pm.name_pt,
             'name_en', coalesce(nullif(trim(pm.name_en), ''), pm.name_pt),
             'instructions_pt', nullif(trim(coalesce(pm.instructions_pt, '')), ''),
             'instructions_en', coalesce(nullif(trim(coalesce(pm.instructions_en, '')), ''),
                                         nullif(trim(coalesce(pm.instructions_pt, '')), '')),
             'pay_link', case when position('{numero_pedido}' in coalesce(pm.pay_link, '')) > 0 then null
                              else nullif(trim(coalesce(pm.pay_link, '')), '') end)
           order by pm.position, pm.name_pt)
      from payment_methods pm where pm.active), '[]'::jsonb));
$fn$;

revoke execute on function fn_link_pagamento() from public;
grant  execute on function fn_link_pagamento() to anon, authenticated;

comment on function fn_link_pagamento() is
  'Formas de pagamento ativas com instrução e link, para o bot do WhatsApp. '
  'Sem recipient_keys. Link com {numero_pedido} não sai.';
