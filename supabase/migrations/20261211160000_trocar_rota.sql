-- LifeBox · trocar o cliente de rota numa chamada
-- Ref: LIFEBOX_PROJECT.md §6.7 · pedido da cliente, 11/12/2026
--
-- "Não achamos um jeito fácil de trocar um cliente de rota, e acontece direto."
-- A rota sempre foi editável no formulário do cliente, mas três cliques
-- abaixo, no meio do cadastro inteiro. A planilha dela troca num menu na
-- própria linha, e é isso que as telas passam a oferecer (lista de Clientes,
-- ficha e folha do driver na Montagem).
--
-- Por que função, e não UPDATE direto em `customers`: a ordem de entrega
-- (`orders.delivery_seq`) é por semana e vale DENTRO da rota. Quem muda de
-- rota leva o número da rota velha e cairia no meio do trajeto já organizado
-- da nova. A função zera a posição dos pedidos dessa pessoa nas semanas que
-- não terminaram — nulo vai para o fim da rota, que é a regra da Montagem —
-- e o passado fica como foi entregue.

create or replace function fn_definir_rota(p_customer uuid, p_route uuid)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_antes uuid;
  v_pedidos int;
begin
  if not is_staff() then
    raise exception 'Só a equipe.' using errcode = 'LB403';
  end if;
  select route_id into v_antes from customers where id = p_customer for update;
  if not found then
    raise exception 'Cliente não encontrado.' using errcode = 'LB404';
  end if;
  if p_route is not null and not exists (select 1 from routes where id = p_route and active) then
    raise exception 'Rota não encontrada ou desativada.' using errcode = 'LB404';
  end if;
  if v_antes is not distinct from p_route then
    return jsonb_build_object('mudou', false);
  end if;

  update customers set route_id = p_route, updated_at = now() where id = p_customer;

  update orders o set delivery_seq = null
    from weeks w
   where w.id = o.week_id and o.customer_id = p_customer
     and w.ends_on >= fn_hoje_operacional()
     and o.delivery_seq is not null;
  get diagnostics v_pedidos = row_count;

  insert into audit_log (entity, entity_id, action, before, after, user_id)
  values ('customer', p_customer, 'rota_trocada',
          jsonb_build_object('route_id', v_antes), jsonb_build_object('route_id', p_route),
          auth.uid());

  return jsonb_build_object('mudou', true, 'paradas_para_o_fim', v_pedidos);
end $fn$;

revoke execute on function fn_definir_rota(uuid, uuid) from public, anon;
grant  execute on function fn_definir_rota(uuid, uuid) to authenticated;
