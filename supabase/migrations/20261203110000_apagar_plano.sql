-- LifeBox · Apagar plano, inclusive o que tem pedido
-- Ref: LIFEBOX_PROJECT.md §5.1, §2 (snapshot), §3
--
-- A migration anterior (20261203090000) deixava apagar só o plano sem pedido.
-- A equipe pediu o botão para QUALQUER plano: o "10 refe" tem 4 pedidos e
-- desativado ele continuava na lista, esmaecido — "não quero que fique ali".
--
-- Apagar de verdade um plano com pedido obriga a uma de duas perdas: apagar os
-- pedidos (some o histórico, inclusive pedido pago) ou deixá-los sem plano
-- (`orders.plan_id` nulo — o Overview passa a contá-los em plano nenhum e a
-- ficha do pedido perde o nome). Nenhuma das duas é o que se quer dizer com
-- "apagar o plano".
--
-- Então o plano com pedido é APAGADO DA TELA: `deleted_at` preenchido, sai do
-- Catálogo, do link, das telas de pedido e de cliente; a linha fica no banco
-- só para os pedidos antigos continuarem dizendo qual plano era. Plano sem
-- pedido nenhum é apagado de fato. Para quem clica, as duas coisas são iguais.

alter table plans add column deleted_at timestamptz;

comment on column plans.deleted_at is
  'Apagado pela equipe, mas preso a pedidos antigos. Some de todas as telas; '
  'a linha fica para os pedidos continuarem com o plano deles. Ver fn_remover_plano.';

-- `active` vai a false junto: o link (fn_link_catalogo), a validação do pedido
-- (LB422) e as telas de Clientes e Pedidos já filtram por ele, e assim nenhum
-- deles precisa aprender a coluna nova. Quem precisa é só o Catálogo, que
-- lista os inativos para poder reativá-los.
drop function fn_remover_plano(uuid);

create function fn_remover_plano(p_plan uuid) returns void
language plpgsql security definer set search_path = public as $fn$
begin
  if not is_admin() then
    raise exception 'Só o Administrador apaga planos.' using errcode = 'LB403';
  end if;
  if not exists (select 1 from plans where id = p_plan and deleted_at is null) then
    raise exception 'Plano não encontrado.' using errcode = 'LB409';
  end if;

  -- plano PADRÃO de cliente é preferência de formulário, não histórico
  update customers set default_plan_id = null where default_plan_id = p_plan;

  if exists (select 1 from orders where plan_id = p_plan) then
    update plans set active = false, deleted_at = now() where id = p_plan;
  else
    delete from plans where id = p_plan;   -- preços caem por cascade
  end if;
end $fn$;

revoke execute on function fn_remover_plano(uuid) from public, anon;
grant  execute on function fn_remover_plano(uuid) to authenticated;
