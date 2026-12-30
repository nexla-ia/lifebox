-- LifeBox · pedido mínimo do link, em produtos
-- Ref: áudio da cliente, 30/12/2026 — "entrou uma compra de $49,84. O pedido
-- mínimo é $50 de produtos mais a taxa de entrega de $10. Precisa barrar."
-- Foi um Personalizado de três marmitas: $37,23 em pratos, tax e entrega.
--
-- É outra regra que a do ZIP (20261006090000), e as duas convivem:
--   · a do ZIP vale sobre o TOTAL, só em entrega, onde a equipe cadastrou;
--   · esta vale sobre os PRODUTOS (refeições, breakfasts e adicionais pelo
--     preço do cardápio), sem entrega, sem tax e antes do cupom, em entrega e
--     em retirada, para todo pedido do link.
-- Só o link: a equipe lança o pedido que quiser pela ficha.
--
-- O valor é cadastro (Configurações › Link público, por fn_salvar_pedido_minimo).
-- Nasce NULO, sem mínimo: quem põe o número é a tela, não a migration.
--
-- Mudam três funções do link, copiadas das versões em vigor:
--   fn_link_catalogo      (20261216100000) devolve min_order_cents
--   fn_link_precificar    (20261210140000) devolve min_order_cents e produtos_cents
--   fn_link_criar_pedido  (20261229100000) recusa abaixo do mínimo com LB427

insert into settings (key, value, description) values
  ('min_order_cents', 'null',
   'Pedido mínimo do link, em centavos, sobre os produtos (sem entrega, sem tax, antes do cupom). null = sem mínimo')
on conflict (key) do nothing;

/** Quanto o pedido tem em PRODUTOS: refeições, breakfasts e adicionais, pelo
 *  preço do cardápio. Antes do cupom (`taxable_bruto_cents`, que
 *  fn_aplicar_cupom só escreve quando há desconto), sem tax e sem entrega. */
create or replace function fn_link_produtos_cents(p_preco jsonb) returns int
language sql immutable as $fn$
  select coalesce((p_preco->>'taxable_bruto_cents')::int, (p_preco->>'taxable_cents')::int, 0)
       + coalesce((p_preco->>'non_taxable_cents')::int, 0)
$fn$;

revoke execute on function fn_link_produtos_cents(jsonb) from public, anon, authenticated;

/** Grava o mínimo pela tela. Função, e não upsert em settings: `value` não
 *  aceita nulo, e "sem mínimo" é o null de JSON. Zero é recusado para não haver
 *  dois jeitos de dizer "sem mínimo" (mesma regra do mínimo por ZIP). O guarda
 *  é aqui dentro: a RLS barraria a Operação com zero linhas e sem erro. */
create or replace function fn_salvar_pedido_minimo(p_cents int) returns int
language plpgsql security definer set search_path = public as $fn$
declare v_antes jsonb;
begin
  if not is_admin() then
    raise exception 'Só o Administrador muda o pedido mínimo.' using errcode = 'LB403';
  end if;
  if p_cents is not null and p_cents <= 0 then
    raise exception 'O pedido mínimo tem de ser maior que zero. Em branco, não há mínimo.'
      using errcode = 'LB400';
  end if;
  select value into v_antes from settings where key = 'min_order_cents';
  update settings
     set value = coalesce(to_jsonb(p_cents), 'null'::jsonb), updated_by = auth.uid(), updated_at = now()
   where key = 'min_order_cents';
  if not found then
    raise exception 'Falta a chave min_order_cents em settings.' using errcode = 'LB404';
  end if;
  insert into audit_log (entity, action, before, after, user_id)
  values ('settings', 'min_order_cents', jsonb_build_object('cents', v_antes),
          jsonb_build_object('cents', p_cents), auth.uid());
  return p_cents;
end $fn$;

revoke execute on function fn_salvar_pedido_minimo(int) from public, anon;
grant  execute on function fn_salvar_pedido_minimo(int) to authenticated;

create or replace function fn_link_catalogo() returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare v_menu uuid; v_id uuid; v_base jsonb;
begin
  v_id := fn_semana_atual();
  select menu_id into v_menu from weeks where id = v_id;

  v_base := jsonb_build_object(
    'tax_rate',           coalesce(setting_num('tax_rate'), 0),
    'delivery_fee_cents', coalesce(setting_num('delivery_fee_cents'), 0)::int,
    -- pedido mínimo do link, em produtos; nulo = sem mínimo (30/12/2026)
    'min_order_cents',    setting_num('min_order_cents')::int,
    'pickup_window',      (select value from settings where key = 'pickup_window'),
    'delivery_window',    (select value from settings where key = 'delivery_window'),
    -- onde retirar (pedido da cliente, 16/12/2026): o mesmo cadastro da
    -- planilha da rota, Configurações › Cutoff e cozinha
    'kitchen_address',    (select value from settings where key = 'kitchen_address'),

    'sizes', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name)
                       order by position)
        from sizes where active), '[]'::jsonb),

    'plans', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'name_pt', p.name_pt, 'name_en', p.name_en,
               'meals_qty', p.meals_qty, 'breakfasts_qty', p.breakfasts_qty,
               'prices', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'size_id', pp.size_id, 'base_price_cents', pp.base_price_cents))
                   from plan_prices pp where pp.plan_id = p.id), '[]'::jsonb),
               'extras', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'size_id', ep.size_id, 'item_kind', ep.item_kind,
                          'unit_price_cents', ep.unit_price_cents))
                   from extra_prices ep where ep.plan_id = p.id), '[]'::jsonb))
             order by p.position)
        from plans p where p.active), '[]'::jsonb),

    'custom_prices', coalesce((
      select jsonb_agg(jsonb_build_object(
               'size_id', size_id, 'unit_price_cents', unit_price_cents))
        from custom_unit_prices), '[]'::jsonb),

    'dishes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', d.id, 'name_pt', d.name_pt, 'name_en', d.name_en,
               'desc_pt', d.desc_pt, 'desc_en', d.desc_en,
               'category', d.category, 'photo', d.photos[1],
               'nutrition', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'size_id', n.size_id,
                          'calories', n.calories, 'protein_g', n.protein_g,
                          'carbs_g', n.carbs_g, 'fat_g', n.fat_g)
                        order by sz.position)
                   from dish_nutrition n join sizes sz on sz.id = n.size_id
                  where n.dish_id = d.id and sz.active), '[]'::jsonb),
               'sizes', coalesce((
                 select jsonb_agg(ds.size_id) from dish_sizes ds where ds.dish_id = d.id),
                 '[]'::jsonb),
               'tags', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'code', t.code, 'label_pt', t.label_pt,
                          'label_en', t.label_en, 'icon', t.icon) order by t.position)
                   from dish_tag_links l join dish_tags t on t.id = l.tag_id
                  where l.dish_id = d.id and t.active), '[]'::jsonb),
               'allergens', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'code', a.code, 'label_pt', a.label_pt,
                          'label_en', a.label_en, 'icon', a.icon))
                   from dish_allergens da join allergens a on a.id = da.allergen_id
                  where da.dish_id = d.id and a.active), '[]'::jsonb))
             order by md.position, d.name_en)
        from menu_dishes md join dishes d on d.id = md.dish_id
       where md.menu_id = v_menu and md.active and d.active), '[]'::jsonb),

    'addons', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id, 'name_pt', a.name_pt, 'name_en', a.name_en,
               'desc_pt', a.desc_pt, 'desc_en', a.desc_en, 'photo', a.photo,
               'price_cents', a.price_cents, 'category', a.category,
               'requires_plan', a.requires_plan,
               'charges_tax', a.charges_tax, 'charges_delivery', a.charges_delivery,
               'variants', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', v.id, 'name_pt', v.name_pt, 'name_en', v.name_en)
                        order by v.position)
                   from addon_variants v where v.addon_id = a.id and v.active), '[]'::jsonb))
             order by a.position)
        from addons a where a.active), '[]'::jsonb),

    'payment_methods', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', id, 'name_pt', name_pt, 'name_en', name_en) order by position)
        from payment_methods where active), '[]'::jsonb)
  );

  return v_base;
end $fn$;

grant execute on function fn_link_catalogo() to anon, authenticated;

create or replace function fn_link_precificar(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare
  v_w     uuid;
  v_preco jsonb;
begin
  v_w := fn_semana_atual();
  perform fn_link_validar_itens(v_w, nullif(p->>'plan_id','')::uuid,
                                coalesce(p->'items', '[]'::jsonb));
  v_preco := fn_aplicar_cupom(fn_price_order(
    (p->>'kind')::order_kind,
    nullif(p->>'plan_id','')::uuid,
    nullif(p->>'size_id','')::uuid,
    nullif(p->>'breakfast_size_id','')::uuid,
    coalesce(nullif(p->>'fulfillment',''), 'delivery')::fulfillment_type,
    coalesce(p->'items', '[]'::jsonb)), p->>'coupon_code');
  -- A prévia NÃO recusa o pedido abaixo do mínimo: devolve o mínimo e o
  -- quanto já há em produtos, e a revisão diz quanto falta. Recusar aqui
  -- trocaria o resumo inteiro por uma mensagem de erro.
  return v_preco || jsonb_build_object(
    'min_order_cents', setting_num('min_order_cents')::int,
    'produtos_cents',  fn_link_produtos_cents(v_preco));
end $fn$;

revoke execute on function fn_link_precificar(jsonb) from public;
grant  execute on function fn_link_precificar(jsonb) to anon, authenticated;

create or replace function fn_link_criar_pedido(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tel   text := trim(p->>'phone');
  v_zip   text := trim(coalesce(p->>'zip_code',''));
  v_min   int;
  v_minp  int := setting_num('min_order_cents')::int;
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

  -- Pedido mínimo em PRODUTOS (áudio da cliente, 30/12/2026: entrou um
  -- Personalizado de $49.84 com a entrega). Vale para entrega e retirada,
  -- e sobre o valor dos itens pelo cardápio: sem entrega, sem tax e antes
  -- do cupom. O mínimo do ZIP, acima, continua sobre o total.
  if v_minp is not null then
    if fn_link_produtos_cents(fn_aplicar_cupom(fn_price_order(
         coalesce(nullif(p->>'kind',''), 'plan')::order_kind,
         nullif(p->>'plan_id','')::uuid,
         nullif(p->>'size_id','')::uuid,
         nullif(p->>'breakfast_size_id','')::uuid,
         v_ful,
         coalesce(p->'items', '[]'::jsonb)), p->>'coupon_code')) < v_minp then
      raise exception 'O pedido mínimo é de $% em produtos, sem contar a entrega.',
        to_char(v_minp / 100.0, 'FM999G999D00')
        using errcode = 'LB427';
    end if;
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
