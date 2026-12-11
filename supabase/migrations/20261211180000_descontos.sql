-- LifeBox · descontos cadastrados, com motivo
-- Ref: LIFEBOX_PROJECT.md §2, §5 · DECISOES-ABERTAS item 25 · pedido da
-- cliente, 11/12/2026
--
-- "Em vez de alterar o valor, ter um campo para escolher o desconto e um para
-- o porquê. Os descontos ficam cadastrados, e fica fácil entender que
-- desconto foi dado ao cliente."
--
-- O cadastro já existia: é o de cupons (20261210140000), % ou valor fixo,
-- sobre as refeições, antes do tax. O que muda:
--
--   · `coupons.link_enabled`: o desconto pode ser só da EQUIPE (indicação,
--     cliente antigo, prato que faltou) ou valer também como cupom que o
--     cliente digita no link. Os cupons que já existem continuam valendo no
--     link; os novos nascem internos — desconto de equipe divulgado por
--     engano seria dinheiro saindo sem ninguém ver.
--   · `orders.discount_reason`: o porquê, gravado no pedido. Obrigatório
--     quando o desconto é interno; no cupom do link o próprio código explica.
--
-- Por que a trava do link mora em `fn_aplicar_cupom`: é a função por onde
-- TODO preço passa (prévia, criar, editar, fechar pelo link). O link chega
-- como anon, então "interno e quem chama não é da equipe" = código que não
-- existe (LB425), sem precisar mexer em cada função do link.
--
-- `fn_create_order` e `fn_editar_pedido` são iguais às de 20261210140000,
-- com a coluna nova.

alter table coupons
  add column if not exists link_enabled boolean not null default true;
alter table coupons alter column link_enabled set default false;
comment on column coupons.link_enabled is
  'Vale como cupom digitado no link (true) ou só a equipe aplica (false). 11/12/2026.';

alter table orders add column if not exists discount_reason text;
comment on column orders.discount_reason is
  'Por que o desconto foi dado (11/12/2026). Obrigatório para desconto interno.';

------------------------------------------------------------ o motivo
/** O motivo do desconto, já aparado. Desconto interno sem motivo é recusado:
 *  um valor menor sem explicação é exatamente o que a equipe não sabe ler
 *  depois. Sem desconto, o motivo não se guarda (não sobra texto solto). */
create or replace function fn_motivo_desconto(p_preco jsonb, p jsonb)
returns text
language plpgsql stable security definer set search_path = public as $fn$
declare
  v_motivo text := nullif(trim(coalesce(p->>'discount_reason', '')), '');
  v_interno boolean;
begin
  if nullif(p_preco->>'coupon_id', '') is null then
    return null;
  end if;
  select not link_enabled into v_interno from coupons where id = (p_preco->>'coupon_id')::uuid;
  if v_interno and v_motivo is null then
    raise exception 'Escreva o motivo do desconto — é o que a equipe lê depois.'
      using errcode = 'LB400';
  end if;
  return v_motivo;
end $fn$;

revoke execute on function fn_motivo_desconto(jsonb, jsonb) from public, anon;
grant  execute on function fn_motivo_desconto(jsonb, jsonb) to authenticated;

------------------------------------------------------------ o desconto
-- Igual à de 20261210140000, com a trava do desconto interno.
create or replace function fn_aplicar_cupom(p_preco jsonb, p_codigo text)
returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare
  c          coupons%rowtype;
  v_codigo   text := upper(trim(coalesce(p_codigo, '')));
  v_taxable  int  := (p_preco->>'taxable_cents')::int;
  v_rate     numeric := (p_preco->>'tax_rate')::numeric;
  v_desc     int;
  v_tax      int;
begin
  if v_codigo = '' then
    return p_preco || jsonb_build_object('discount_cents', 0);
  end if;

  select * into c from coupons where upper(code) = v_codigo and active;
  -- desconto INTERNO (link_enabled = false) é da equipe: no link, quem chega
  -- é anon, e para ele o código não existe — mesma resposta de código errado,
  -- para não revelar que há um desconto com aquele nome
  if c.id is null or (not c.link_enabled and not is_staff()) then
    raise exception 'Cupom % não existe ou não está valendo.', v_codigo using errcode = 'LB425';
  end if;

  v_desc := case
    when c.percent_off is not null then round(v_taxable * c.percent_off / 100)::int
    else least(c.amount_off_cents, v_taxable) end;
  -- round() do Postgres: half-up em valor positivo, como o tax (§5.6)
  v_tax := round((v_taxable - v_desc) * v_rate)::int;

  return p_preco || jsonb_build_object(
    'discount_cents',      v_desc,
    'coupon_id',           c.id,
    'coupon_code',         upper(c.code),
    'taxable_bruto_cents', v_taxable,
    'taxable_cents',       v_taxable - v_desc,
    'tax_cents',           v_tax,
    'total_cents',         (v_taxable - v_desc) + v_tax
                           + (p_preco->>'delivery_cents')::int
                           + (p_preco->>'non_taxable_cents')::int);
end $fn$;

revoke execute on function fn_aplicar_cupom(jsonb, text) from public, anon;
grant  execute on function fn_aplicar_cupom(jsonb, text) to authenticated;

------------------------------------------------------------ criar pedido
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

  v_parceria := coalesce((p->>'is_partnership')::boolean,
                         (select is_partner from customers where id = v_cliente),
                         false);

  v_preco := fn_aplicar_cupom(fn_price_order(
    v_kind,
    nullif(p->>'plan_id','')::uuid,
    nullif(p->>'size_id','')::uuid,
    nullif(p->>'breakfast_size_id','')::uuid,
    v_ful,
    coalesce(p->'items', '[]'::jsonb)
  ), p->>'coupon_code');

  v_pos_cut := fn_passou_cutoff(v_week);

  v_status := case when v_parceria then 'parceria'::order_status
                   else fn_classify_order(v_cliente, v_week) end;

  v_codigo := fn_proximo_codigo(v_week);

  insert into orders (
    code, customer_id, week_id, kind, plan_id, size_id, breakfast_size_id,
    fulfillment, post_cutoff, is_partnership,
    taxable_cents, tax_cents, delivery_cents, non_taxable_cents, total_cents,
    commercial_value_cents, paid_amount_cents,
    payment_method_id, payment_status, confirmed_at, confirmed_by_kind, confirmed_by,
    bag_qty, source, created_by, notes,
    coupon_id, coupon_code, discount_cents, discount_reason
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
    case when v_parceria then 'confirmado' else 'aguardando_pagamento' end::payment_status,
    case when v_parceria then now() end,
    case when v_parceria then 'user' end::confirmed_by_kind,
    case when v_parceria then auth.uid() end,
    coalesce((p->>'bag_qty')::int,
             (select (value #>> '{}')::int from settings where key = 'bag_default_qty'), 1),
    coalesce(nullif(p->>'source',''), 'manual')::order_source,
    auth.uid(),
    nullif(trim(coalesce(p->>'notes', '')), ''),
    nullif(v_preco->>'coupon_id','')::uuid,
    v_preco->>'coupon_code',
    coalesce((v_preco->>'discount_cents')::int, 0),
    fn_motivo_desconto(v_preco, p)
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

------------------------------------------------------------ editar pedido
create or replace function fn_editar_pedido(p_order uuid, p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  o         orders%rowtype;
  v_kind    order_kind;
  v_ful     fulfillment_type;
  v_preco   jsonb;
  v_linha   jsonb;
  v_antes   jsonb;
  v_tinha_override boolean;
begin
  if not is_staff() then
    raise exception 'Só a equipe edita pedido.' using errcode = 'LB403';
  end if;
  select * into o from orders where id = p_order for update;
  if o.id is null then
    raise exception 'Pedido não encontrado.' using errcode = 'LB404';
  end if;
  if o.canceled_at is not null then
    raise exception 'Pedido cancelado não se edita. Lance um pedido novo.' using errcode = 'LB409';
  end if;

  v_kind := coalesce(nullif(p->>'kind',''), o.kind::text)::order_kind;
  v_ful  := coalesce(nullif(p->>'fulfillment',''), o.fulfillment::text)::fulfillment_type;

  if jsonb_array_length(coalesce(p->'items', '[]'::jsonb)) = 0 then
    raise exception 'O pedido ficaria vazio. Para desistir dele, use Cancelar.' using errcode = 'LB400';
  end if;

  v_preco := fn_aplicar_cupom(fn_price_order(
    v_kind,
    nullif(p->>'plan_id','')::uuid,
    nullif(p->>'size_id','')::uuid,
    nullif(p->>'breakfast_size_id','')::uuid,
    v_ful,
    p->'items'), p->>'coupon_code');

  select jsonb_build_object(
           'total_cents', o.total_cents,
           'commercial_value_cents', o.commercial_value_cents,
           'payment_status', o.payment_status,
           'coupon_code', o.coupon_code,
           'itens', coalesce(jsonb_agg(jsonb_build_object(
             'tipo', i.item_type, 'nome', i.name_snapshot, 'qty', i.qty,
             'tamanho', i.size_id) order by i.position), '[]'::jsonb))
    into v_antes
    from order_items i where i.order_id = p_order;

  delete from order_items where order_id = p_order;

  for v_linha in select * from jsonb_array_elements(v_preco->'lines')
  loop
    continue when (v_linha->>'item_type') = 'plan_base';
    insert into order_items (
      order_id, item_type, dish_id, addon_id, variant_id, size_id,
      qty, unit_price_cents, name_snapshot, category_snapshot,
      taxable, charges_delivery, position
    ) values (
      p_order,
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

  v_tinha_override := o.total_override_at is not null;

  update orders set
    kind              = v_kind,
    plan_id           = nullif(p->>'plan_id','')::uuid,
    size_id           = nullif(p->>'size_id','')::uuid,
    breakfast_size_id = nullif(p->>'breakfast_size_id','')::uuid,
    fulfillment       = v_ful,
    payment_method_id = case when p ? 'payment_method_id'
                             then nullif(p->>'payment_method_id','')::uuid
                             else payment_method_id end,
    taxable_cents     = (v_preco->>'taxable_cents')::int,
    tax_cents         = (v_preco->>'tax_cents')::int,
    delivery_cents    = (v_preco->>'delivery_cents')::int,
    non_taxable_cents = (v_preco->>'non_taxable_cents')::int,
    commercial_value_cents = (v_preco->>'total_cents')::int,
    total_cents       = case when is_partnership then 0 else (v_preco->>'total_cents')::int end,
    coupon_id         = nullif(v_preco->>'coupon_id','')::uuid,
    coupon_code       = v_preco->>'coupon_code',
    discount_cents    = coalesce((v_preco->>'discount_cents')::int, 0),
    discount_reason   = fn_motivo_desconto(v_preco, p),
    total_override_at = null, total_override_by = null, total_override_reason = null,
    edited_at = now(), edited_by = auth.uid(), updated_at = now()
  where id = p_order;

  perform fn_ajustar_pagamento_ao_total(p_order, o.total_cents);

  select * into o from orders where id = p_order;

  insert into audit_log (entity, entity_id, action, before, after, user_id)
  values ('order', p_order, 'editado', v_antes,
          jsonb_build_object('total_cents', o.total_cents, 'payment_status', o.payment_status,
                             'paid_amount_cents', o.paid_amount_cents,
                             'coupon_code', o.coupon_code),
          auth.uid());

  return jsonb_build_object(
    'code', o.code,
    'total_cents', o.total_cents,
    'payment_status', o.payment_status,
    'a_receber_cents', case o.payment_status
                         when 'parcial' then o.total_cents - o.paid_amount_cents
                         when 'confirmado' then 0 else o.total_cents end,
    'valor_alterado_removido', v_tinha_override);
end $fn$;

revoke execute on function fn_editar_pedido(uuid, jsonb) from public, anon;
grant  execute on function fn_editar_pedido(uuid, jsonb) to authenticated;
