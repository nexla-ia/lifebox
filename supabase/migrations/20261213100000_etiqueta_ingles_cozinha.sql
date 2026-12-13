-- LifeBox · etiqueta da marmita em inglês e endereço da cozinha
-- Ref: LIFEBOX_PROJECT.md §9.9 · DECISOES-ABERTAS item 22 · pedidos da
-- cliente, 13/12/2026
--
-- 1. "Coloca as etiquetas em inglês." A etiqueta vai para a mão do cliente e
--    o resto dela já era inglês (Classic, Heating instructions, Calories); só
--    o nome do prato saía em português, do `name_snapshot`. O snapshot
--    continua português — é o que a COZINHA lê (§5.5) — e a etiqueta passa a
--    levar `dishes.name_en`. É o nome ATUAL do cadastro, não snapshot, pelo
--    mesmo motivo da macro: a etiqueta é impressa na semana do pedido, e uma
--    correção de tradução tem de chegar à tampa.
--
--    A coluna nova vai no FIM do retorno, e a função precisa de DROP: o
--    Postgres não troca o tipo de retorno com `create or replace`.
--
-- 2. Endereço da cozinha. A planilha que a LifeBox sobe no programa de rota
--    começa pela cozinha (ponto de saída) e depois as paradas. O endereço é
--    cadastro, editável em Configurações › Cutoff e cozinha; o valor abaixo é o
--    do modelo que ela mandou, e só entra se a chave ainda não existir.

drop function if exists fn_etiquetas_marmitas(uuid);

create function fn_etiquetas_marmitas(p_week uuid)
returns table (dish_name text, category text, size_code text, size_position int,
               menu_position int, qty int,
               calories numeric, protein_g numeric, carbs_g numeric, fat_g numeric,
               dish_name_en text)
language plpgsql stable security definer set search_path = public as $fn$
#variable_conflict use_column
begin
  if current_role_of() is null then
    raise exception 'Entre com um usuário ativo.' using errcode = 'LB403';
  end if;

  return query
    select oi.name_snapshot,
           oi.category_snapshot::text,
           s.code,
           s.position,
           -- 999999 = fora do menu desta semana, como em v_production
           coalesce(min(md.position), 999999)::int,
           sum(oi.qty)::int,
           n.calories, n.protein_g, n.carbs_g, n.fat_g,
           nullif(trim(d.name_en), '')
      from order_items oi
      join orders o on o.id = oi.order_id
      left join dishes d on d.id = oi.dish_id
      left join sizes s on s.id = oi.size_id
      left join weeks w on w.id = o.week_id
      left join menu_dishes md
             on md.menu_id = w.menu_id and md.dish_id = oi.dish_id
      -- macro ATUAL do cadastro, não snapshot: a etiqueta é impressa na semana
      -- do pedido, e uma correção da planilha tem de chegar à tampa
      left join dish_nutrition n
             on n.dish_id = oi.dish_id and n.size_id = oi.size_id
     where o.week_id = p_week
       and oi.item_type = 'dish'
       -- pedido cancelado não vira comida, então não vira etiqueta
       and o.canceled_at is null
     group by oi.dish_id, oi.name_snapshot, oi.category_snapshot, d.name_en,
              s.code, s.position, n.calories, n.protein_g, n.carbs_g, n.fat_g;
end $fn$;

revoke execute on function fn_etiquetas_marmitas(uuid) from public, anon;
grant  execute on function fn_etiquetas_marmitas(uuid) to authenticated;

insert into settings (key, value, description) values
  ('kitchen_address', '{"street": "16 Irving St", "city": "Framingham"}',
   'Endereço da cozinha: primeira linha da planilha do programa de rota (13/12/2026)')
on conflict (key) do nothing;
