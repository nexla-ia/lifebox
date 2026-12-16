-- O link mostra ONDE retirar (pedido da cliente, 16/12/2026).
--
-- Quem escolhia "Pick-up at the kitchen" via só o horário; o endereço era
-- conversa de WhatsApp depois do pedido. Ele já é cadastro desde 13/12
-- (`settings.kitchen_address`, Configurações › Cutoff e cozinha, o mesmo da
-- primeira linha da planilha da rota): o link passa a recebê-lo.
--
-- Cópia de `fn_link_catalogo` (migration 20261202100000) com uma chave a
-- mais, `kitchen_address`. É o endereço público de retirada, que a LifeBox
-- divulga; nada de cliente sai por aqui. Mesmos grants de antes.

create or replace function fn_link_catalogo() returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare v_menu uuid; v_id uuid; v_base jsonb;
begin
  v_id := fn_semana_atual();
  select menu_id into v_menu from weeks where id = v_id;

  v_base := jsonb_build_object(
    'tax_rate',           coalesce(setting_num('tax_rate'), 0),
    'delivery_fee_cents', coalesce(setting_num('delivery_fee_cents'), 0)::int,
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
