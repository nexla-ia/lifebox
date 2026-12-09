-- Pedidos da reunião de 09/12/2026 com a cliente. Quatro coisas, uma por bloco.
--
-- 1. OBSERVAÇÃO DO PEDIDO. Uma cliente pediu o kit de suco e não disse quais
--    sucos; a equipe abriu o pedido e não tinha onde anotar. As notas que a
--    Montagem mostrava são do CADASTRO (entrega, escritório) — valem toda
--    semana. Esta é do pedido: vale só para ele.
--
-- 2. PARCERIA PELO CLIENTE. O §6.3 já tinha o pedido de parceria (pago 0,
--    valor comercial à parte no Overview), mas só se marcava à mão ao lançar
--    pelo sistema. Agora o CLIENTE pode ser parceiro: o pedido dele, inclusive
--    pelo link, já nasce como parceria. E um pedido lançado pode virar (ou
--    deixar de ser) parceria pela ficha.
--
--    Pedido de parceria nasce PAGO (total 0, confirmado). Antes nascia
--    "aguardando pagamento" de $0 e ficava parado na coluna de cobrança do
--    quadro e em "Precisa de ação". A rotina de sexta e o Overview já o
--    deixavam de fora pelo status da semana, e continuam deixando.
--
-- 3. AGUARDANDO SELEÇÃO. A coluna existia e vivia vazia: nada punha gente
--    nela. Quem comprou nas últimas `aguardando_semanas` semanas (ou deu Skip
--    na anterior) e ainda não pediu entra nela ao abrir a Semana. É o "cliente
--    ativo que ainda não pediu" do §6.3. Decidido pela cliente em 09/12/2026.
--
-- 4. APAGAR PEDIDO. Até aqui pedido não se apagava, só se cancelava. A
--    cliente pediu para apagar de vez — pedido lançado por engano não deve
--    ficar no histórico nem contar em nada. Só o Administrador, com cópia
--    integral no audit_log.

------------------------------------------------------------------ 1. observação
alter table orders add column if not exists notes text;
comment on column orders.notes is
  'Observação DESTE pedido (ex.: quais sucos do kit). As notas do cadastro valem toda semana; esta, só aqui.';

------------------------------------------------------------------ 2. parceria
alter table customers add column if not exists is_partner boolean not null default false;
comment on column customers.is_partner is
  'Parceiro ou influenciador: todo pedido dele nasce como parceria (§6.3), inclusive pelo link.';

create or replace function fn_create_order(p jsonb)
returns jsonb
language plpgsql security invoker as $fn$
declare
  v_week      uuid := coalesce(nullif(p->>'week_id','')::uuid, fn_semana_atual());
  v_cliente   uuid := (p->>'customer_id')::uuid;
  v_kind      order_kind := (p->>'kind')::order_kind;
  v_ful       fulfillment_type := coalesce(nullif(p->>'fulfillment',''), 'delivery')::fulfillment_type;
  v_parceria  boolean;
  v_preco     jsonb;
  v_id        uuid;
  v_codigo    text;
  v_status    order_status;
  v_pos_cut   boolean;
  v_linha     jsonb;
begin
  if v_cliente is null then
    raise exception 'fn_create_order: customer_id e obrigatorio';
  end if;

  -- quem lança pela tela diz explicitamente; quem não diz (o link) herda do
  -- cadastro. É assim que o parceiro pede pelo link e o pedido já sai FREE.
  v_parceria := coalesce((p->>'is_partnership')::boolean,
                         (select is_partner from customers where id = v_cliente),
                         false);

  v_preco := fn_price_order(
    v_kind,
    nullif(p->>'plan_id','')::uuid,
    nullif(p->>'size_id','')::uuid,
    nullif(p->>'breakfast_size_id','')::uuid,
    v_ful,
    coalesce(p->'items', '[]'::jsonb)
  );

  v_pos_cut := fn_passou_cutoff(v_week);

  -- §6.3 Novo Pedido x Renovação, automático. No segundo pedido da mesma
  -- semana a classificação não muda de novo: ela olha a semana ANTERIOR.
  v_status := case when v_parceria then 'parceria'::order_status
                   else fn_classify_order(v_cliente, v_week) end;

  v_codigo := fn_proximo_codigo(v_week);

  insert into orders (
    code, customer_id, week_id, kind, plan_id, size_id, breakfast_size_id,
    fulfillment, post_cutoff, is_partnership,
    taxable_cents, tax_cents, delivery_cents, non_taxable_cents, total_cents,
    commercial_value_cents, paid_amount_cents,
    payment_method_id, payment_status, confirmed_at, confirmed_by_kind, confirmed_by,
    bag_qty, source, created_by, notes
  ) values (
    v_codigo, v_cliente, v_week, v_kind,
    nullif(p->>'plan_id','')::uuid,
    nullif(p->>'size_id','')::uuid,
    nullif(p->>'breakfast_size_id','')::uuid,
    v_ful, v_pos_cut, v_parceria,
    (v_preco->>'taxable_cents')::int,
    (v_preco->>'tax_cents')::int,
    (v_preco->>'delivery_cents')::int,
    (v_preco->>'non_taxable_cents')::int,
    case when v_parceria then 0 else (v_preco->>'total_cents')::int end,
    (v_preco->>'total_cents')::int,
    0,
    nullif(p->>'payment_method_id','')::uuid,
    -- parceria não tem o que pagar: nasce confirmada, senão ficava na coluna
    -- "Aguardando pagamento" do quadro, cobrando $0
    case when v_parceria then 'confirmado' else 'aguardando_pagamento' end::payment_status,
    case when v_parceria then now() end,
    case when v_parceria then 'user' end::confirmed_by_kind,
    case when v_parceria then auth.uid() end,
    coalesce((p->>'bag_qty')::int,
             (select (value #>> '{}')::int from settings where key = 'bag_default_qty'), 1),
    coalesce(nullif(p->>'source',''), 'manual')::order_source,
    auth.uid(),
    nullif(trim(coalesce(p->>'notes', '')), '')
  )
  returning id into v_id;

  for v_linha in select * from jsonb_array_elements(v_preco->'lines')
  loop
    continue when (v_linha->>'item_type') = 'plan_base';
    insert into order_items (
      order_id, item_type, dish_id, addon_id, variant_id, size_id,
      qty, unit_price_cents, name_snapshot, category_snapshot,
      taxable, charges_delivery, position
    ) values (
      v_id,
      (v_linha->>'item_type')::item_type,
      nullif(v_linha->>'dish_id','')::uuid,
      nullif(v_linha->>'addon_id','')::uuid,
      nullif(v_linha->>'variant_id','')::uuid,
      nullif(v_linha->>'size_id','')::uuid,
      (v_linha->>'qty')::int,
      (v_linha->>'unit_price_cents')::int,
      v_linha->>'name_snapshot',
      nullif(v_linha->>'category_snapshot','')::dish_category,
      coalesce((v_linha->>'taxable')::boolean, true),
      coalesce((v_linha->>'charges_delivery')::boolean, false),
      coalesce((v_linha->>'position')::int, 0)
    );
  end loop;

  -- uma linha por cliente por semana: o `order_id` aponta para o PRIMEIRO
  -- pedido e fica de atalho. Quem precisa de dinheiro ou contagem vai em
  -- `orders`, que é onde estão todos.
  insert into customer_weeks (customer_id, week_id, order_status, order_id)
  values (v_cliente, v_week, v_status, v_id)
  on conflict (customer_id, week_id)
    do update set order_status = excluded.order_status,
                  order_id = coalesce(customer_weeks.order_id, excluded.order_id);

  update customers set lead_type = 'old', status = 'ativo'
   where id = v_cliente and (lead_type = 'new' or status = 'lead');

  return jsonb_build_object(
    'order_id', v_id,
    'code', v_codigo,
    'order_status', v_status,
    'post_cutoff', v_pos_cut,
    'is_partnership', v_parceria,
    'pricing', v_preco
  );
end $fn$;

/** Liga ou desliga a parceria de um pedido já lançado.
 *
 *  O valor comercial (`commercial_value_cents`) é sempre o preço normal; o que
 *  muda é o total cobrado: 0 na parceria, o valor comercial fora dela. Pedido
 *  com dinheiro já recebido não vira parceria — seria devolver, e isso é
 *  estorno, conversa com o cliente. */
create or replace function fn_definir_parceria(p_order uuid, p_parceria boolean)
returns void
language plpgsql security invoker set search_path = public as $fn$
declare
  o orders%rowtype;
begin
  if not is_staff() then
    raise exception 'Só a equipe mexe em pedido.' using errcode = 'LB403';
  end if;
  select * into o from orders where id = p_order for update;
  if o.id is null then
    raise exception 'Pedido não encontrado.' using errcode = 'LB404';
  end if;
  if o.canceled_at is not null then
    raise exception 'Pedido cancelado não muda.' using errcode = 'LB409';
  end if;
  if o.is_partnership = p_parceria then return; end if;

  if p_parceria then
    if o.paid_amount_cents > 0
       or (o.payment_status = 'confirmado' and o.total_cents > 0) then
      raise exception 'Este pedido já foi pago. Para virar parceria, use Reverter no pagamento antes — e combine a devolução com o cliente.'
        using errcode = 'LB409';
    end if;
    update orders set is_partnership = true, total_cents = 0,
           payment_status = 'confirmado', confirmed_at = now(),
           confirmed_by_kind = 'user', confirmed_by = auth.uid(), updated_at = now()
     where id = p_order;
    update customer_weeks set order_status = 'parceria'
     where customer_id = o.customer_id and week_id = o.week_id;
  else
    update orders set is_partnership = false, total_cents = commercial_value_cents,
           payment_status = 'aguardando_pagamento', confirmed_at = null,
           confirmed_by_kind = null, confirmed_by = null, updated_at = now()
     where id = p_order;
    -- a pessoa volta a ser classificada como qualquer outra (§6.3), a não ser
    -- que tenha outro pedido de parceria ativo na mesma semana
    if not exists (select 1 from orders where customer_id = o.customer_id
                     and week_id = o.week_id and id <> p_order
                     and is_partnership and canceled_at is null) then
      update customer_weeks set order_status = fn_classify_order(o.customer_id, o.week_id)
       where customer_id = o.customer_id and week_id = o.week_id;
    end if;
  end if;

  insert into audit_log (entity, entity_id, action, before, after, user_id)
  values ('order', p_order, 'parceria',
          jsonb_build_object('is_partnership', o.is_partnership, 'total_cents', o.total_cents),
          jsonb_build_object('is_partnership', p_parceria),
          auth.uid());
end $fn$;

/* O link devolve se o pedido saiu como parceria (cópia de
   20261006090000_pedido_minimo_por_zip.sql, só com o campo a mais no fim). */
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
      v_prev := fn_price_order(
        coalesce(nullif(p->>'kind',''), 'plan')::order_kind,
        nullif(p->>'plan_id','')::uuid,
        nullif(p->>'size_id','')::uuid,
        nullif(p->>'breakfast_size_id','')::uuid,
        v_ful,
        coalesce(p->'items', '[]'::jsonb));
      if (v_prev->>'total_cents')::int < v_min then
        raise exception 'Nesse endereço o pedido mínimo é de $%.',
          to_char(v_min / 100.0, 'FM999G999D00')
          using errcode = 'LB422';
      end if;
    end;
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
    'is_partnership', coalesce((v_res->>'is_partnership')::boolean, false)
  );
end $fn$;

------------------------------------------------------------ 3. aguardando seleção
insert into settings (key, value, description) values
  ('aguardando_semanas', '4',
   'Quem comprou nas últimas N semanas e ainda não pediu entra em Aguardando seleção')
on conflict (key) do nothing;

/** Põe em "Aguardando seleção" quem comprou há pouco e ainda não pediu.
 *
 *  Só INSERE, nunca sobrescreve: quem já tem linha na semana (pediu, deu Skip,
 *  está em Follow-up) fica como está. Por isso pode rodar a cada abertura da
 *  tela. Só em semana que não terminou — o passado não ganha linha nova. */
create or replace function fn_preencher_aguardando(p_week uuid)
returns int
language plpgsql security invoker set search_path = public as $fn$
declare
  w       weeks%rowtype;
  v_n     int := coalesce((select (value #>> '{}')::int from settings
                           where key = 'aguardando_semanas'), 4);
  v_feito int;
begin
  if not is_staff() then
    raise exception 'Só a equipe.' using errcode = 'LB403';
  end if;
  select * into w from weeks where id = p_week;
  if w.id is null or w.ends_on < fn_hoje_operacional() then return 0; end if;

  insert into customer_weeks (customer_id, week_id, order_status)
  select c.id, p_week, 'aguardando_selecao'
    from customers c
   where c.status = 'ativo'
     and (
       exists (select 1 from orders o join weeks ow on ow.id = o.week_id
                where o.customer_id = c.id and o.canceled_at is null
                  and ow.starts_on <  w.starts_on
                  and ow.starts_on >= w.starts_on - 7 * v_n)
       or exists (select 1 from customer_weeks cw join weeks pw on pw.id = cw.week_id
                   where cw.customer_id = c.id and cw.order_status = 'skip'
                     and pw.starts_on = w.starts_on - 7)
     )
  on conflict (customer_id, week_id) do nothing;

  get diagnostics v_feito = row_count;
  return v_feito;
end $fn$;

------------------------------------------------------------------ 4. apagar pedido
/** Apaga o pedido de vez, como se nunca tivesse existido. Só Administrador.
 *
 *  O que vai junto: itens, comprovantes e avisos (cascata). O que fica:
 *  o movimento de bag — se a sacola saiu, ela está com o cliente, e apagar o
 *  registro faria o saldo mentir. A linha da bag perde o pedido e continua
 *  dizendo com quem a bag está.
 *
 *  O status da semana volta ao que seria sem esse pedido: com outro pedido
 *  ativo fica como está; só com cancelados, Cancelamento; sem nenhum, a linha
 *  sai (ou volta a Follow-up, se a semana anterior foi Cancelamento) — e o
 *  Follow-up que o cancelamento DESTE pedido abriu na semana seguinte some
 *  junto, se lá não houver pedido. A cópia inteira vai para o audit_log. */
create or replace function fn_apagar_pedido(p_order uuid)
returns jsonb
language plpgsql security invoker set search_path = public as $fn$
declare
  o         orders%rowtype;
  w         weeks%rowtype;
  v_copia   jsonb;
  v_ativos  int;
  v_outros  int;
  v_prox    uuid;
  v_bags    int;
begin
  if not is_admin() then
    raise exception 'Só o Administrador apaga pedido.' using errcode = 'LB403';
  end if;
  select * into o from orders where id = p_order for update;
  if o.id is null then
    raise exception 'Pedido não encontrado.' using errcode = 'LB404';
  end if;
  select * into w from weeks where id = o.week_id;

  v_copia := jsonb_build_object(
    'order', to_jsonb(o),
    'items', (select coalesce(jsonb_agg(to_jsonb(i)), '[]') from order_items i where i.order_id = o.id),
    'week_status', (select order_status from customer_weeks
                     where customer_id = o.customer_id and week_id = o.week_id));

  select count(*) into v_bags from bag_movements where order_id = o.id;

  update orders set deliver_with_order_id = null where deliver_with_order_id = o.id;
  update customer_weeks set order_id = null where order_id = o.id;
  delete from orders where id = o.id;

  select count(*) filter (where canceled_at is null), count(*)
    into v_ativos, v_outros
    from orders where customer_id = o.customer_id and week_id = o.week_id;

  if v_outros > 0 then
    update customer_weeks
       set order_id = (select id from orders where customer_id = o.customer_id
                         and week_id = o.week_id order by created_at limit 1),
           order_status = case when v_ativos = 0 then 'cancelamento'::order_status
                               else order_status end
     where customer_id = o.customer_id and week_id = o.week_id;
  else
    if exists (select 1 from customer_weeks cw join weeks pw on pw.id = cw.week_id
                where cw.customer_id = o.customer_id and cw.order_status = 'cancelamento'
                  and pw.ends_on = w.starts_on - 1) then
      update customer_weeks set order_status = 'follow_up'
       where customer_id = o.customer_id and week_id = o.week_id;
    else
      delete from customer_weeks where customer_id = o.customer_id and week_id = o.week_id;
    end if;

    -- o Follow-up que o cancelamento deste pedido abriu (§6.4)
    if o.canceled_at is not null then
      select id into v_prox from weeks where starts_on = w.starts_on + 7;
      if v_prox is not null
         and not exists (select 1 from orders where customer_id = o.customer_id and week_id = v_prox) then
        delete from customer_weeks
         where customer_id = o.customer_id and week_id = v_prox and order_status = 'follow_up';
      end if;
    end if;
  end if;

  insert into audit_log (entity, entity_id, action, before, after, user_id)
  values ('order', o.id, 'apagado', v_copia, null, auth.uid());

  return jsonb_build_object('code', o.code, 'bags_registradas', v_bags);
end $fn$;

revoke execute on function fn_definir_parceria(uuid, boolean) from public, anon;
grant  execute on function fn_definir_parceria(uuid, boolean) to authenticated;
revoke execute on function fn_preencher_aguardando(uuid) from public, anon;
grant  execute on function fn_preencher_aguardando(uuid) to authenticated;
revoke execute on function fn_apagar_pedido(uuid) from public, anon;
grant  execute on function fn_apagar_pedido(uuid) to authenticated;
