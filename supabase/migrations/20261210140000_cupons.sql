-- LifeBox · cupom de desconto
-- Ref: LIFEBOX_PROJECT.md §2, §5 · DECISOES-ABERTAS item 25 · pedido da
-- cliente, 10/12/2026
--
-- A LifeBox cadastra o cupom, divulga o código, e quem digita no link (ou a
-- equipe, ao lançar) ganha o desconto. Regras decididas em 10/12/2026:
--
--   · o cupom é PERCENTUAL (10% off) ou VALOR FIXO ($15 off), um ou outro;
--   · desconta das REFEIÇÕES (a parte tributável: plano, extras, unitários do
--     Personalizado) e o tax é calculado DEPOIS, sobre o valor com desconto —
--     o normal nos EUA. Delivery e adicionais (sucos, detox) ficam cheios;
--   · o único limite é liga/desliga. Desligado, o código para de valer.
--
-- O desconto entra como mais um passo DEPOIS de `fn_price_order`, que não
-- muda: `fn_aplicar_cupom` recebe o preço pronto e devolve o mesmo formato
-- com a parte tributável reduzida e o tax refeito. Assim todo caminho que
-- precifica — prévia da equipe, prévia do link, criar, editar, fechar pelo
-- link — dá o mesmo número, porque é a mesma conta (§2: o preço é sempre do
-- servidor; o front manda o CÓDIGO, nunca o desconto).

create table if not exists coupons (
  id               uuid primary key default gen_random_uuid(),
  code             text not null,
  description      text,
  percent_off      numeric(5,2),
  amount_off_cents int,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint coupons_um_tipo check (
    (percent_off is not null and amount_off_cents is null
       and percent_off > 0 and percent_off <= 100)
    or (amount_off_cents is not null and percent_off is null and amount_off_cents > 0)),
  constraint coupons_code_formato check (code ~ '^[A-Z0-9_-]{2,30}$')
);
comment on table coupons is
  'Cupom de desconto (10/12/2026). Percentual OU valor fixo, sobre as refeições, antes do tax.';

-- o código é digitado por cliente: "blackfriday" e "BLACKFRIDAY" são o mesmo
create unique index if not exists coupons_code_key on coupons (upper(code));

drop trigger if exists touch on coupons;
create trigger touch before update on coupons
  for each row execute function tg_touch_updated_at();

alter table coupons enable row level security;
-- preço é do Administrador (§3); a Operação vê, para saber o que está valendo
create policy coupons_admin_write on coupons for all using (is_admin()) with check (is_admin());
create policy coupons_staff_read  on coupons for select using (is_staff());

alter table orders
  add column if not exists coupon_id      uuid references coupons(id),
  add column if not exists coupon_code    text,
  add column if not exists discount_cents int not null default 0;
comment on column orders.coupon_code is
  'Código como foi aplicado (snapshot): apagar ou renomear o cupom não muda o pedido.';

------------------------------------------------------------ o desconto
/** Aplica o cupom a um preço já calculado por `fn_price_order`.
 *
 *  Sem código, devolve o preço como veio (com desconto 0). Código que não
 *  existe ou está desligado é ERRO, não desconto zero: a pessoa digitou um
 *  cupom e tem de saber que ele não valeu, antes de pagar achando que valeu. */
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
  if c.id is null then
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

------------------------------------------------------------ prévias
create or replace function rpc_precificar(p jsonb)
returns jsonb
language sql stable security invoker as $fn$
  select fn_aplicar_cupom(fn_price_order(
    (p->>'kind')::order_kind,
    nullif(p->>'plan_id','')::uuid,
    nullif(p->>'size_id','')::uuid,
    nullif(p->>'breakfast_size_id','')::uuid,
    coalesce(nullif(p->>'fulfillment',''), 'delivery')::fulfillment_type,
    coalesce(p->'items', '[]'::jsonb)
  ), p->>'coupon_code')
$fn$;

-- Igual à de 20260928170000, com o cupom. O link é público e não tem rate
-- limit na prévia — não precisa: o cupom é divulgado de propósito, e o que
-- a prévia devolve sobre um código é só se ele vale e quanto desconta.
create or replace function fn_link_precificar(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare v_w uuid;
begin
  v_w := fn_semana_atual();
  perform fn_link_validar_itens(v_w, nullif(p->>'plan_id','')::uuid,
                                coalesce(p->'items', '[]'::jsonb));
  return fn_aplicar_cupom(fn_price_order(
    (p->>'kind')::order_kind,
    nullif(p->>'plan_id','')::uuid,
    nullif(p->>'size_id','')::uuid,
    nullif(p->>'breakfast_size_id','')::uuid,
    coalesce(nullif(p->>'fulfillment',''), 'delivery')::fulfillment_type,
    coalesce(p->'items', '[]'::jsonb)), p->>'coupon_code');
end $fn$;

revoke execute on function fn_link_precificar(jsonb) from public;
grant  execute on function fn_link_precificar(jsonb) to anon, authenticated;

------------------------------------------------------------ criar pedido
-- Igual à de 20261209100000, com o cupom.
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
    coupon_id, coupon_code, discount_cents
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
    coalesce((v_preco->>'discount_cents')::int, 0)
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
-- Igual à de 20261210120000, com o cupom. A tela manda o código que está no
-- pedido (ou outro, ou nenhum): sem `coupon_code` no corpo, o desconto sai.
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

------------------------------------------------------------ fechar pelo link
-- Igual à de 20261209100000, com o cupom: repassa o código, o mínimo por ZIP
-- é medido no total JÁ com desconto (é o que entra para a LifeBox), e a
-- resposta diz quanto foi descontado.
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

