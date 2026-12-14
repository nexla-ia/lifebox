-- Quantas bags a pessoa tem em casa, acertado à mão (reunião de 14/12/2026).
--
-- O saldo de bag nasce dos movimentos: "sent" no Montado, "returned" na
-- devolução. Só que a equipe já tinha bag espalhada antes do sistema, e a
-- conta de quem está em "Aguardando seleção" — quem não pediu esta semana —
-- é justamente a que mais importa para a coleta. Ela pediu para clicar no
-- nome e dizer "esta pessoa tem 2 bags em casa".
--
-- Não se grava o saldo: grava-se o MOVIMENTO que leva até ele, do tipo
-- 'adjustment' (que o enum já tinha), com a diferença. Assim o histórico
-- continua explicando o número, `v_bag_balance` não muda, e o estoque na rua
-- (`v_bag_estoque`) acompanha sozinho.
--
-- security definer com guarda de staff: a Cozinha não mexe em bag, e RLS que
-- barra INSERT em silêncio deixaria a tela dizer que salvou.

create or replace function fn_definir_bags_em_casa(p_customer uuid, p_qtd int)
returns int
language plpgsql security definer set search_path = public as $fn$
declare
  v_atual int;
begin
  if not is_staff() then
    raise exception 'Só a equipe acerta bag de cliente.' using errcode = 'LB403';
  end if;
  if p_qtd is null or p_qtd < 0 or p_qtd > 50 then
    raise exception 'Quantidade de bags inválida.' using errcode = 'LB400';
  end if;
  if not exists (select 1 from customers where id = p_customer) then
    raise exception 'Cliente não encontrado.' using errcode = 'LB400';
  end if;

  select coalesce(sum(case type when 'returned' then -qty else qty end), 0)::int
    into v_atual
    from bag_movements where customer_id = p_customer;

  if p_qtd <> v_atual then
    insert into bag_movements (customer_id, type, qty, note, created_by)
    values (p_customer, 'adjustment', p_qtd - v_atual,
            'acerto manual: bags em casa', auth.uid());
  end if;
  return p_qtd;
end $fn$;

revoke all on function fn_definir_bags_em_casa(uuid, int) from public, anon;
grant execute on function fn_definir_bags_em_casa(uuid, int) to authenticated;
