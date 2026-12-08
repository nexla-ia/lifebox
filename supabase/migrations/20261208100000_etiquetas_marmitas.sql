-- LifeBox · etiquetas das marmitas
-- Ref: pedido da cliente, 08/12/2026 — "um botão que abre a etiqueta de todos
-- os pratos para imprimir". Modelos Avery 4×2" que ela mandou, 10 por folha.
--
-- Uma etiqueta por MARMITA: a contagem é a mesma de `v_production` (prato ×
-- tamanho, sem pedido cancelado), e cada uma leva as macros DO TAMANHO dela.
-- A etiqueta vai colada na tampa e chega ao cliente: Large com a caloria do
-- Small seria o mesmo erro que a migration 20261202100000 existe para evitar.
--
-- Por que função e não leitura direta: quem imprime é a Cozinha, e ela só
-- alcança `v_production` e `v_kitchen_notes` (§3). `dish_nutrition` é
-- `is_staff()`, que não a inclui. Abrir a tabela para ela resolveria, mas
-- a contagem por tamanho teria de ser refeita no front, numa segunda cópia da
-- regra de `v_production`. Aqui sai pronta, e o que a Cozinha passa a ver é só
-- nome de prato, tamanho e macro — nada de cliente, valor ou endereço.
--
-- SECURITY DEFINER com guard de perfil ATIVO, como `fn_semana_corrente`. O
-- anon fica fora: macro de prato não é segredo, mas a contagem da semana diz
-- quanto a LifeBox vendeu, e isso não é para a rua.

create or replace function fn_etiquetas_marmitas(p_week uuid)
returns table (dish_name text, category text, size_code text, size_position int,
               menu_position int, qty int,
               calories numeric, protein_g numeric, carbs_g numeric, fat_g numeric)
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
           n.calories, n.protein_g, n.carbs_g, n.fat_g
      from order_items oi
      join orders o on o.id = oi.order_id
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
     group by oi.dish_id, oi.name_snapshot, oi.category_snapshot,
              s.code, s.position, n.calories, n.protein_g, n.carbs_g, n.fat_g;
end $fn$;

revoke execute on function fn_etiquetas_marmitas(uuid) from public, anon;
grant  execute on function fn_etiquetas_marmitas(uuid) to authenticated;
