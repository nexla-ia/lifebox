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
-- 3. Acerta `menu_dishes`: aba A → Menu 1, B → 2, C → 3, D → 4. Aba VAZIA cai
--    para a do mesmo par (C vazia usa A, D vazia usa B), senão a semana que
--    cair naquele menu abre o link sem prato nenhum, calada. Foi assim até
--    07/12/2026, quando C e D chegaram.
--
--    NÃO refaz o menu do zero. Tira só o prato que saiu da aba e põe só o que
--    entrou; o que já estava fica com a posição e o liga/desliga que a equipe
--    deu na tela. A primeira versão fazia `delete from menu_dishes` e
--    reinseria tudo — e em 07/12/2026 a equipe tinha REORDENADO o Menu 2, o da
--    semana em andamento: rodar o script desfaria isso sem aviso.
--
-- 4. Prato NOVO entra na posição da ORDEM DA PLANILHA, não em sort alfabético:
--    é a ordem em que a equipe conta na bancada e monta a sacola. No fim o
--    menu é renumerado 1..N mantendo a ordem que já existia, para não deixar
--    empate quando a aba muda só em parte.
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
  v_n_tir  int;
  v_n_pos  int;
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
  create temp table _aba(dish_id uuid, n int) on commit drop;
  foreach v_pos in array array[1, 2, 3, 4] loop
    select id into v_menu from menus where cycle_position = v_pos;
    if v_menu is null then continue; end if;

    -- a aba deste menu; vazia, a do par (C → A, D → B)
    select m into v_aba from jsonb_array_elements(v_cat->'menus') m
     where m->>'aba' = 'Menu ' || chr(64 + v_pos);
    if v_aba is null or jsonb_array_length(v_aba->'pratos') = 0 then
      select m into v_aba from jsonb_array_elements(v_cat->'menus') m
       where m->>'aba' = 'Menu ' || chr(64 + ((v_pos - 1) % 2) + 1);
    end if;
    if v_aba is null or jsonb_array_length(v_aba->'pratos') = 0 then continue; end if;

    truncate _aba;
    insert into _aba
    select d.id, p.n::int
      from jsonb_array_elements(v_aba->'pratos') with ordinality as p(prato, n)
      join dishes d on d.active
                   and d.name_pt  = p.prato->>'name_pt'
                   and d.category = (p.prato->>'categoria')::dish_category;

    -- sai só o que não está mais na aba
    delete from menu_dishes md
     where md.menu_id = v_menu
       and not exists (select 1 from _aba a where a.dish_id = md.dish_id);
    get diagnostics v_n_tir = row_count;

    -- entra só o que falta; o que já estava fica como a equipe deixou
    insert into menu_dishes (menu_id, dish_id, active, position)
    select v_menu, a.dish_id, true, a.n from _aba a
    on conflict (menu_id, dish_id) do nothing;
    get diagnostics v_n_pos = row_count;

    -- 1..N sem empate, na ordem que já existia (posição, depois a da planilha)
    update menu_dishes md set position = o.rn
      from (select md2.dish_id,
                   row_number() over (order by md2.position, a.n nulls last) as rn
              from menu_dishes md2 left join _aba a on a.dish_id = md2.dish_id
             where md2.menu_id = v_menu) o
     where md.menu_id = v_menu and md.dish_id = o.dish_id and md.position <> o.rn;

    raise notice 'Menu % (aba %): saíram %, entraram %',
                 v_pos, v_aba->>'aba', v_n_tir, v_n_pos;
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
