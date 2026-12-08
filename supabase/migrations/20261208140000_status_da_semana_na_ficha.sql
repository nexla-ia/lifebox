-- Skip e Cancelamento pela ficha do cliente (relato da cliente, 08/12/2026:
-- "onde eu dou skip ou cancelo no status do cliente?").
--
-- O §6.3 tem os dois status desde o começo, e o painel já os conta fora do
-- Total Pedidos — mas nenhuma tela gravava. `fn_set_week_status` existia sem
-- consumidor e sem trava nenhuma: gravaria Skip em cima de quem tem pedido
-- pago na semana, e o painel passaria a contá-lo fora do total com o dinheiro
-- dentro do faturado.
--
-- Por isso uma função nova, com as regras:
--   * só Skip e Cancelamento se marcam à mão — Novo e Renovação saem do
--     pedido, e Follow-up sai do cancelamento;
--   * quem tem pedido ATIVO na semana não vira Skip nem Cancelamento: cancele
--     o pedido antes (na ficha do pedido). Status e pedido têm de concordar;
--   * só semana que ainda não terminou. O passado alimenta o Overview e a
--     classificação Novo/Renovação de semanas já fechadas.

create or replace function fn_semanas_do_cliente(p_customer uuid)
returns table (week_id uuid, iso_code text, starts_on date, ends_on date,
               order_status order_status, pedidos_ativos int, pedidos_cancelados int)
language plpgsql stable security invoker set search_path = public as $fn$
#variable_conflict use_column
declare
  v_atual date;
begin
  if not is_staff() then
    raise exception 'Só a equipe mexe no status da semana.' using errcode = 'LB403';
  end if;

  -- a semana corrente e a seguinte: Skip costuma ser avisado para a PRÓXIMA
  -- ("semana que vem eu pulo"), e depois do cutoff a corrente já fechou.
  --
  -- Por DATA, sem criar a semana: abrir uma ficha não pode fazer nascer a
  -- semana seguinte, porque o menu dela é gravado na criação — e a equipe
  -- perderia a chance de acertar o ciclo antes (`menu_cycle_offset`). Quem
  -- cria é `fn_definir_status_semana`, quando há de fato o que gravar.
  v_atual := fn_inicio_semana(fn_hoje_operacional());

  return query
    select w.id, fn_codigo_semana(d.ini), d.ini, d.ini + 6, cw.order_status,
           (select count(*)::int from orders o
             where o.customer_id = p_customer and o.week_id = w.id
               and o.canceled_at is null),
           (select count(*)::int from orders o
             where o.customer_id = p_customer and o.week_id = w.id
               and o.canceled_at is not null)
      from unnest(array[v_atual, v_atual + 7]) as d(ini)
      left join weeks w on w.starts_on = d.ini
      left join customer_weeks cw on cw.week_id = w.id and cw.customer_id = p_customer
     order by d.ini;
end $fn$;

create or replace function fn_definir_status_semana(
  p_customer uuid, p_semana date, p_status text
) returns text
language plpgsql security invoker set search_path = public as $fn$
declare
  v_inicio     date := fn_inicio_semana(p_semana);
  v_week       uuid;
  v_ativos     int;
  v_cancelados int;
  v_antes      order_status;
begin
  if not is_staff() then
    raise exception 'Só a equipe mexe no status da semana.' using errcode = 'LB403';
  end if;
  if p_status is not null and p_status not in ('skip', 'cancelamento') then
    raise exception 'Só Skip e Cancelamento se marcam à mão.' using errcode = 'LB400';
  end if;
  if v_inicio is null or v_inicio + 6 < fn_hoje_operacional() then
    raise exception 'Essa semana já terminou, e o histórico não muda por aqui.'
      using errcode = 'LB409';
  end if;

  select id into v_week from weeks where starts_on = v_inicio;
  if v_week is null then
    -- desfazer numa semana que nem existe: não há o que desfazer
    if p_status is null then return null; end if;
    v_week := fn_ensure_week(v_inicio);
  end if;

  select count(*) filter (where canceled_at is null),
         count(*) filter (where canceled_at is not null)
    into v_ativos, v_cancelados
    from orders where customer_id = p_customer and week_id = v_week;

  if v_ativos > 0 then
    raise exception 'Tem pedido ativo nesta semana. Cancele o pedido primeiro: Semana › abrir o pedido › Cancelar pedido.'
      using errcode = 'LB409';
  end if;

  select order_status into v_antes
    from customer_weeks where customer_id = p_customer and week_id = v_week;

  if p_status is null then
    -- desfazer = a semana volta ao que era. Com pedido cancelado não
    -- dá: a semana TEVE pedido, e ele foi cancelado — fica Cancelamento ou,
    -- se a pessoa avisou que só pula esta, Skip.
    if v_cancelados > 0 then
      raise exception 'O pedido desta semana foi cancelado: o status fica Cancelamento ou Skip.'
        using errcode = 'LB409';
    end if;
    -- se a semana ANTERIOR foi Cancelamento, esta nasceu como Follow-up (§6.4)
    -- e é para lá que volta: apagar sumiria com o lembrete de chamar a pessoa
    if exists (select 1 from customer_weeks cw join weeks w on w.id = cw.week_id
                where cw.customer_id = p_customer and cw.order_status = 'cancelamento'
                  and w.ends_on = (select starts_on - 1 from weeks where id = v_week)) then
      update customer_weeks set order_status = 'follow_up'
       where customer_id = p_customer and week_id = v_week;
    else
      delete from customer_weeks where customer_id = p_customer and week_id = v_week;
    end if;
  else
    insert into customer_weeks (customer_id, week_id, order_status)
    values (p_customer, v_week, p_status::order_status)
    on conflict (customer_id, week_id)
      do update set order_status = excluded.order_status;
  end if;

  insert into audit_log (entity, entity_id, action, before, after, user_id)
  values ('customer', p_customer, 'status_semana',
          jsonb_build_object('week_id', v_week, 'status', v_antes),
          jsonb_build_object('week_id', v_week, 'status', p_status),
          auth.uid());

  return p_status;
end $fn$;

revoke execute on function fn_semanas_do_cliente(uuid) from public, anon;
grant  execute on function fn_semanas_do_cliente(uuid) to authenticated;
revoke execute on function fn_definir_status_semana(uuid, date, text) from public, anon;
grant  execute on function fn_definir_status_semana(uuid, date, text) to authenticated;
