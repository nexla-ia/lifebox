-- LifeBox · resumo do pedido em blocos, na mensagem de confirmação
-- Ref: LIFEBOX_PROJECT.md §9.2 · pedido da cliente, 10/12/2026
--
-- A confirmação mandava os pratos numa linha só, separados por vírgula:
-- quinze pratos viravam um parágrafo que ninguém conferia. E no Personalizado
-- o {tamanho} era o do PEDIDO (`orders.size_id`), então quem pediu Small e
-- Large recebia "Personalizado · Small" e uma lista sem dizer qual prato era
-- de qual porção.
--
-- O formato novo é o da planilha que a LifeBox usa há anos, e o que ela
-- mandou de modelo:
--
--   🍽️ 5 MEALS SMALL
--   1    Salmão assado ao molho pesto…
--   2    Sopa de abóbora com quinoa…
--
--   ☕ 5 BREAKFAST SMALL
--   2    Torta de frango com aveia…
--
-- Um bloco por CATEGORIA e TAMANHO, na ordem da cozinha (clássico, brasileiro,
-- breakfast; Small antes de Large por `sizes.position`). O número do cabeçalho
-- é a soma do bloco, não o plano: com extra, "12 MEALS" diz o que vai na
-- sacola. O brasileiro sai em bloco próprio, como na planilha e na folha da
-- cozinha, onde ele é o verde.
--
-- Vira a variável {resumo_pedido}. {lista_pratos} e {adicionais} continuam
-- iguais: o n8n recebe as variáveis soltas e alguém pode estar lendo-as.

/** O resumo em blocos. Só texto, sem dinheiro: o total já tem variável. */
create or replace function fn_resumo_pedido(p_order uuid, p_lang lang default 'pt')
returns text
language sql stable security definer set search_path = public as $fn$
  with pratos as (
    select i.category_snapshot as cat,
           coalesce(s.position, 999) as tam_pos,
           s.name as tam,
           i.qty,
           i.position,
           case when p_lang = 'en' then coalesce(d.name_en, i.name_snapshot)
                else i.name_snapshot end as nome
      from order_items i
      left join dishes d on d.id = i.dish_id
      left join sizes  s on s.id = i.size_id
     where i.order_id = p_order and i.item_type = 'dish'
  ),
  blocos as (
    select case cat when 'classico' then 1 when 'brasileiro' then 2 else 3 end as ordem,
           tam_pos,
           case cat when 'breakfast' then '☕ ' else '🍽️ ' end
             || sum(qty) || ' '
             || case cat when 'breakfast' then 'BREAKFAST' else 'MEALS' end
             || coalesce(' ' || upper(tam), '')
             || case when cat = 'brasileiro'
                     then case p_lang when 'en' then ' (BRAZILIAN)' else ' (BRASILEIRO)' end
                     else '' end
             || chr(10)
             || string_agg(qty || '    ' || nome, chr(10) order by position) as texto
      from pratos
     group by cat, tam_pos, tam
  ),
  adicionais as (
    -- todas as linhas de adicional, inclusive a composição do kit (variante,
    -- que não cobra): é ela que diz QUAIS sucos vão na sacola
    select 4 as ordem, 0 as tam_pos,
           '🧃 ' || case p_lang when 'en' then 'ADD-ONS' else 'ADICIONAIS' end
             || chr(10)
             || string_agg(
                  i.qty || '    '
                  || case when p_lang = 'en' then coalesce(a.name_en, i.name_snapshot)
                          else i.name_snapshot end
                  || coalesce(' · ' || case when p_lang = 'en' then v.name_en
                                            else v.name_pt end, ''),
                  chr(10) order by i.position) as texto
      from order_items i
      left join addons a on a.id = i.addon_id
      left join addon_variants v on v.id = i.variant_id
     where i.order_id = p_order and i.item_type = 'addon'
    having count(*) > 0
  )
  select coalesce(string_agg(texto, chr(10) || chr(10) order by ordem, tam_pos), '')
    from (select * from blocos union all select * from adicionais) b
$fn$;

revoke execute on function fn_resumo_pedido(uuid, lang) from public, anon;
grant  execute on function fn_resumo_pedido(uuid, lang) to authenticated;

/** Igual à de 20260921091800, mais {resumo_pedido} e o {tamanho} certo no
 *  Personalizado: os tamanhos que de fato estão nos pratos ("Small + Large"),
 *  não o do pedido. */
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

  select case p_lang when 'en' then pm.name_en else pm.name_pt end,
         case p_lang when 'en' then pm.instructions_en else pm.instructions_pt end,
         pm.pay_link
    into v_forma, v_instr, v_link
    from payment_methods pm where pm.id = o.payment_method_id;

  v_link := replace(coalesce(v_link, ''), '{numero_pedido}', o.code);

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
  end if;

  return jsonb_build_object(
    'texto', v_corpo, 'idioma', p_lang::text, 'variaveis', v_vars);
end $fn$;

-- O template é cadastro da LifeBox (§9.8). Troca-se o bloco antigo SÓ onde
-- ele continua exatamente como nasceu: quem já reescreveu a mensagem na tela
-- fica com o texto dela, e põe {resumo_pedido} onde quiser.
update message_templates
   set body = replace(replace(body, chr(13), ''),
                      E'📦 {plano} · {tamanho}\n🍽️ {lista_pratos}\n➕ {adicionais}',
                      E'📦 {plano}\n\n{resumo_pedido}')
 where key = 'order_confirmation'
   and position(E'📦 {plano} · {tamanho}\n🍽️ {lista_pratos}\n➕ {adicionais}'
                in replace(body, chr(13), '')) > 0;
