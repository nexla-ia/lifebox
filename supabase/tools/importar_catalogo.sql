-- LifeBox · importa o catálogo da planilha "Nutritional Facts menu 2026"
--
-- Uso (NÃO é migration — é operação, roda quando a LifeBox manda planilha nova):
--
--   bash supabase/tools/importar_catalogo.sh
--
-- Lê `catalogo_lifebox_2026.json`, que é a transcrição da planilha da LifeBox.
--
-- O QUE ELE FAZ, e por quê cada coisa:
--
-- 1. Desativa — NÃO apaga — todo prato ativo que não está na planilha. Apagar
--    quebraria `order_items.dish_id`, que não tem cascade, e o DELETE falharia
--    em silêncio. E o histórico não se perde de qualquer jeito: o pedido já
--    guarda nome e preço em snapshot (§2), então pedido antigo continua legível
--    com o prato desativado.
--
-- 2. Casa prato por (name_pt, categoria) ENTRE OS ATIVOS. Como o passo 1 desliga
--    todo o resto, rodar duas vezes atualiza em vez de duplicar. Importa que
--    seja só entre os ativos: "Feijoada saudável…" existe nos dois catálogos,
--    o antigo e o da planilha, e o antigo tem pedido preso nele.
--
-- 3. Refaz `menu_dishes` dos quatro menus do ciclo. A planilha tem DOIS menus
--    cheios (A e B) e dois vazios (C e D), e o ciclo do §4 roda quatro. Então
--    A entra no Menu 1 e no Menu 3, B no Menu 2 e no Menu 4 — senão as semanas
--    que caírem em 3 e 4 abrem o link sem prato nenhum, que é uma das quatro
--    formas de ele quebrar calado. Quando a LifeBox preencher C e D, é só
--    mandar a planilha de novo.
--
-- 4. Posição vem da ORDEM DA PLANILHA, não de sort alfabético: é a ordem em que
--    a equipe conta na bancada e monta a sacola.
--
-- Mexer em `menu_dishes` de menu que já teve pedido é seguro: a folha da
-- cozinha e a matriz saem de `order_items`, que tem snapshot. O que `menu_dishes`
-- decide é o que o link oferece NA SEMANA CORRENTE.

begin;

create temp table _cat(j jsonb) on commit drop;
\set catalogo `cat supabase/tools/catalogo_lifebox_2026.json`
insert into _cat values (:'catalogo'::jsonb);

do $imp$
declare
  v_cat    jsonb;
  v_aba    jsonb;
  v_prato  jsonb;
  v_dish   uuid;
  v_menu   uuid;
  v_pos    int;
  v_pos_ciclo int[];
  v_n_des  int;
  v_n_ins  int := 0;
  v_n_upd  int := 0;
begin
  select j into v_cat from _cat;

  -- ------------------------------------------- 1. o que sai de cena
  with da_planilha as (
    select p->>'name_pt' as name_pt, (p->>'categoria')::dish_category as cat
      from jsonb_array_elements(v_cat->'menus') m,
           jsonb_array_elements(m->'pratos') p
  ), fora as (
    select d.id from dishes d
     where d.active
       and not exists (select 1 from da_planilha x
                        where x.name_pt = d.name_pt and x.cat = d.category)
  )
  update dishes set active = false where id in (select id from fora);
  get diagnostics v_n_des = row_count;

  -- o prato desativado sai dos menus; continua existindo para o pedido antigo
  delete from menu_dishes md
   using dishes d where d.id = md.dish_id and not d.active;

  -- ------------------------------------------- 2. os pratos da planilha
  for v_aba in select * from jsonb_array_elements(v_cat->'menus') loop
    for v_prato in select * from jsonb_array_elements(v_aba->'pratos') loop

      select d.id into v_dish from dishes d
       where d.active
         and d.name_pt  = v_prato->>'name_pt'
         and d.category = (v_prato->>'categoria')::dish_category;

      if v_dish is null then
        insert into dishes (name_pt, name_en, category, active)
          values (v_prato->>'name_pt', v_prato->>'name_en',
                  (v_prato->>'categoria')::dish_category, true)
          returning id into v_dish;
        v_n_ins := v_n_ins + 1;
      else
        update dishes set name_en = v_prato->>'name_en' where id = v_dish;
        v_n_upd := v_n_upd + 1;
      end if;

      -- disponível nos dois tamanhos ativos, como a tela faz com prato novo
      insert into dish_sizes (dish_id, size_id)
        select v_dish, id from sizes where active
      on conflict do nothing;

      -- macros por tamanho. O Menu Brasileiro vem SEM macro na planilha, nos
      -- dois menus: 10 pratos entram sem nutrição, e o cartão esconde a linha
      -- em vez de mostrar "Cal —".
      delete from dish_nutrition where dish_id = v_dish;
      insert into dish_nutrition (dish_id, size_id, calories, protein_g, carbs_g, fat_g)
      select v_dish, s.id,
             (v_prato->chave->>'kcal')::numeric,
             (v_prato->chave->>'prot')::numeric,
             (v_prato->chave->>'carb')::numeric,
             (v_prato->chave->>'gord')::numeric
        from sizes s
        cross join lateral (select case s.code when 'S' then 'small'
                                              when 'L' then 'large' end) as c(chave)
       where s.active and c.chave is not null
         and v_prato->c.chave is not null
         and jsonb_typeof(v_prato->c.chave) = 'object';
    end loop;
  end loop;

  -- ------------------------------------------- 3. os menus do ciclo
  delete from menu_dishes;

  for v_aba in select * from jsonb_array_elements(v_cat->'menus') loop
    -- A → ciclo 1 e 3; B → 2 e 4; C e D ainda vazios na planilha
    v_pos_ciclo := case v_aba->>'aba'
                     when 'Menu A' then array[1, 3]
                     when 'Menu B' then array[2, 4]
                     else array[]::int[] end;

    foreach v_pos in array v_pos_ciclo loop
      select id into v_menu from menus where cycle_position = v_pos;
      if v_menu is null then continue; end if;

      insert into menu_dishes (menu_id, dish_id, active, position)
      select v_menu, d.id, true, p.n::int
        from jsonb_array_elements(v_aba->'pratos') with ordinality as p(prato, n)
        join dishes d on d.active
                     and d.name_pt  = p.prato->>'name_pt'
                     and d.category = (p.prato->>'categoria')::dish_category
      on conflict (menu_id, dish_id) do update set active = true, position = excluded.position;
    end loop;
  end loop;

  raise notice 'desativados: %  |  inseridos: %  |  atualizados: %',
               v_n_des, v_n_ins, v_n_upd;
end $imp$;

-- ------------------------------------------- confere antes de confirmar
\echo ''
\echo 'CATALOGO DEPOIS DA IMPORTACAO'
select m.name as menu,
       count(*) filter (where d.category = 'classico')   as classico,
       count(*) filter (where d.category = 'brasileiro') as brasileiro,
       count(*) filter (where d.category = 'breakfast')  as breakfast,
       count(*)                                          as total
  from menus m
  left join menu_dishes md on md.menu_id = m.id
  left join dishes d on d.id = md.dish_id
 group by m.name, m.cycle_position order by m.cycle_position;

select count(*) filter (where active)     as pratos_ativos,
       count(*) filter (where not active) as desativados
  from dishes;

select s.code,
       count(*)                           as linhas_de_macro,
       count(*) filter (where n.calories is null) as sem_caloria
  from dish_nutrition n join sizes s on s.id = n.size_id
 group by s.code, s.position order by s.position;

commit;
