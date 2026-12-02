-- LifeBox · informação nutricional é por PRATO E TAMANHO
-- Ref: planilha "Nutritional Facts menu 2026" da LifeBox, lida em 02/12/2026
--
-- `dishes` guardava UM conjunto de macros por prato, em `int`. A planilha que
-- a LifeBox mantém traz os valores separados por tamanho, e a diferença não é
-- detalhe: o Frango teriyaki tem 415 kcal no Small e 630 no Large. Com um
-- campo só, quem pede Large lia o número de outra pessoa — e o site da LifeBox
-- mostra os dois, então a diferença apareceria para o cliente.
--
-- O `int` também perdia dado: "Bolo de coco com laranja sem glúten" tem 4,5 g
-- de proteína e 29,5 g de carboidrato. Arredondar um valor que a cliente
-- digitou é mudar o cadastro dela sem avisar, então aqui é `numeric`.
--
-- POR QUE TABELA, e não mais quatro colunas em `dishes`: é a mesma forma que o
-- preço já tem. `plan_prices` e `extra_prices` são por (plano, tamanho) porque
-- o valor MUDA com o tamanho; macro é igual. Quatro colunas a mais resolveriam
-- dois tamanhos e quebrariam no dia em que o Medium voltar — ele já existe em
-- `sizes`, desativado.

create table dish_nutrition (
  dish_id   uuid not null references dishes(id) on delete cascade,
  size_id   uuid not null references sizes(id),
  calories  numeric(6,1),
  protein_g numeric(5,1),
  carbs_g   numeric(5,1),
  fat_g     numeric(5,1),
  primary key (dish_id, size_id)
);

comment on table dish_nutrition is
  'Macros por prato E tamanho (planilha da LifeBox, 02/12/2026). numeric, não '
  'int: a planilha tem 4,5 g e 29,5 g, e arredondar é mudar o cadastro dela.';

-- RLS: mesma regra de `dishes` e `dish_sizes` — a equipe edita, o cliente
-- alcança só pelas funções `fn_link_*`, que são security definer.
--
-- Sem o ENABLE a tabela nasceria ABERTA para o anon: o Supabase concede tudo
-- ao role `anon` em tabela nova, e quem barra é a RLS, não o grant. É o que
-- `link_test.sql` cobra de toda tabela de `public`.
alter table dish_nutrition enable row level security;
create policy dish_nutrition_staff_all on dish_nutrition
  for all using (is_staff()) with check (is_staff());

-- --------------------------------------------------------------- backfill
-- O campo antigo não tinha tamanho, então não dá para dividi-lo em dois sem
-- inventar: o valor vai para o tamanho BASE (o de menor `position`, hoje o
-- Small) e só para os pratos que já têm esse tamanho em `dish_sizes`. Jogar o
-- mesmo número nos dois afirmaria que Large e Small têm a mesma caloria, que é
-- justamente o erro que esta migration existe para acabar.
insert into dish_nutrition (dish_id, size_id, calories, protein_g, carbs_g, fat_g)
select d.id, s.id, d.calories, d.protein_g, d.carbs_g, d.fat_g
  from dishes d
  cross join lateral (
    select sz.id from sizes sz
      join dish_sizes ds on ds.size_id = sz.id and ds.dish_id = d.id
     where sz.active order by sz.position limit 1
  ) s
 where coalesce(d.calories, d.protein_g, d.carbs_g, d.fat_g) is not null
on conflict (dish_id, size_id) do nothing;

-- ------------------------------------------------- o link devolve por tamanho
-- Cópia de `fn_link_catalogo` (migration 20260921092300) com uma mudança só:
-- cada prato leva `nutrition`, uma linha por tamanho, no lugar dos quatro
-- campos soltos. A tela mostra a linha do tamanho que a pessoa escolheu.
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

-- ------------------------------------------------ e os campos antigos somem
-- Regra que existe em dois lugares sai dos dois. Deixar as colunas em `dishes`
-- daria duas respostas para "quantas calorias tem este prato", e a tela que
-- lesse a errada não daria erro nenhum — mostraria um número velho.
alter table dishes
  drop column calories,
  drop column protein_g,
  drop column carbs_g,
  drop column fat_g;
