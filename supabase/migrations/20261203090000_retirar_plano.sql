-- LifeBox · Retirar plano do catálogo
-- Ref: LIFEBOX_PROJECT.md §5.1 (planos), §2 (snapshot), §3 (só o Administrador
-- mexe em preço e plano)
--
-- A coluna `plans.active` existe desde a primeira migration, o link público já
-- filtra por ela (fn_link_catalogo) e a validação do pedido já recusa plano
-- inativo (LB422). Faltava a tela: no Catálogo o plano só tinha "Editar",
-- e um plano criado por engano ("10 refe", 03/12/2026) ficava no catálogo para
-- sempre — no topo, porque nasceu com position 0.
--
-- Dois caminhos, e o principal é DESATIVAR, que é um UPDATE comum pela policy
-- `plans_admin_write`. Sai do link e da tela de pedido; os pedidos antigos
-- continuam apontando para ele, e o nome e o preço deles estão em snapshot de
-- qualquer jeito (§2).
--
-- APAGAR é a válvula para o plano que nunca serviu a ninguém — o mesmo papel
-- de fn_remover_usuario para o convite mandado ao e-mail errado. Precisa de
-- função porque o DELETE direto num plano com pedido falha com a mensagem de
-- chave estrangeira, escrita para quem mantém o banco; aqui a recusa diz
-- QUANTOS pedidos seguram o plano e o que fazer no lugar.

-- --------------------------------------------------------- quem usa cada plano
/** Pedidos contam TODOS, inclusive cancelados: `orders.plan_id` não tem
 *  cascade, então um pedido cancelado segura o plano tanto quanto um pago.
 *  Contar só os ativos faria a tela oferecer "Apagar" e o servidor recusar.
 *
 *  SECURITY INVOKER de propósito: roda com a RLS de quem chama. A Cozinha não
 *  alcança `orders`, e quem abre o Catálogo (Administrador e Operação) já lê
 *  pedido pela tela da Semana — não há o que esconder aqui. */
create or replace function fn_planos_em_uso()
returns table (plan_id uuid, pedidos bigint, clientes bigint)
language sql stable set search_path = public as $fn$
  select p.id,
         (select count(*) from orders    o where o.plan_id         = p.id),
         (select count(*) from customers c where c.default_plan_id = p.id)
    from plans p;
$fn$;

-- ---------------------------------------------------------------- apagar plano
/** Recusa se houver pedido. Plano PADRÃO de cliente não segura: é preferência
 *  para pré-preencher o formulário, não histórico, e um cliente apontando para
 *  um plano que foi engano também é engano — vira nulo, como um ON DELETE SET
 *  NULL faria. Os preços (plan_prices, extra_prices) caem por cascade. */
create or replace function fn_remover_plano(p_plan uuid) returns void
language plpgsql security definer set search_path = public as $fn$
declare
  v_pedidos int;
begin
  if not is_admin() then
    raise exception 'Só o Administrador apaga planos.' using errcode = 'LB403';
  end if;
  if not exists (select 1 from plans where id = p_plan) then
    raise exception 'Plano não encontrado.' using errcode = 'LB409';
  end if;

  select count(*) into v_pedidos from orders where plan_id = p_plan;
  if v_pedidos > 0 then
    raise exception
      'Este plano está em % pedido(s) e não pode ser apagado. Desativado, ele já '
      'sai do link e da tela de pedido, e os pedidos antigos continuam com o '
      'plano deles.', v_pedidos
      using errcode = 'LB409';
  end if;

  update customers set default_plan_id = null where default_plan_id = p_plan;
  delete from plans where id = p_plan;
end $fn$;

-- Função nova nasce aberta a PUBLIC, e o Supabase ainda concede ao anon
-- nominalmente. As duas saem; link_test.sql cobra (CLAUDE.md, Permissões).
revoke execute on function fn_planos_em_uso()     from public, anon;
revoke execute on function fn_remover_plano(uuid) from public, anon;
grant  execute on function fn_planos_em_uso()     to authenticated;
grant  execute on function fn_remover_plano(uuid) to authenticated;
