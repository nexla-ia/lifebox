-- LifeBox · tirar alguém de "Aguardando seleção" (e de Follow-up) na semana,
-- e motivo obrigatório no valor alterado à mão
-- Ref: LIFEBOX_PROJECT.md §6.4 · pedidos da cliente, 11/12/2026
--
-- 1. "Na coluna Confirmado tem Apagar, na de seleção não — todos têm que dar
--    para apagar." O cartão de Aguardando não é pedido: é uma linha de
--    `customer_weeks` sem pedido, que `fn_preencher_aguardando` cria a cada
--    abertura da Semana para quem comprou nas últimas semanas. Apagar a linha
--    só não serve — a próxima abertura a põe de volta. Por isso a dispensa
--    fica REGISTRADA por pessoa e semana, e o preenchimento a respeita.
--
--    O cadastro do cliente não muda, e a semana seguinte o traz de novo se for
--    o caso: o que se dispensa é ESTA semana. Se a pessoa pedir pelo link
--    depois, `fn_create_order` cria a linha dela normalmente e ela volta ao
--    quadro com o pedido — a dispensa não barra pedido nenhum.
--
--    Vale para Follow-up também, que mora na mesma faixa "fora da semana" e é
--    o outro status sem pedido que não tinha como sair. Skip e Cancelamento já
--    têm "Desfazer".
--
-- 2. Valor alterado à mão exige motivo. A cliente: "a gente só precisa saber
--    do que se trata aquele desconto". A tela já exige; a regra vale aqui
--    também porque a tela não é a única porta (PostgREST).

create table if not exists aguardando_dispensas (
  customer_id uuid not null references customers(id) on delete cascade,
  week_id     uuid not null references weeks(id) on delete cascade,
  status_era  text not null,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  primary key (customer_id, week_id)
);

alter table aguardando_dispensas enable row level security;
drop policy if exists aguardando_dispensas_staff_read on aguardando_dispensas;
-- leitura para a equipe: fn_preencher_aguardando é security invoker e precisa
-- enxergar a dispensa. Escrita só pela função abaixo.
create policy aguardando_dispensas_staff_read on aguardando_dispensas
  for select to authenticated using (is_staff());
revoke all on aguardando_dispensas from public, anon;
grant select on aguardando_dispensas to authenticated;

------------------------------------------------------------- 1a. dispensar
create or replace function fn_dispensar_da_semana(p_customer uuid, p_week uuid)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  w   weeks%rowtype;
  cw  customer_weeks%rowtype;
begin
  if not is_staff() then
    raise exception 'Só a equipe.' using errcode = 'LB403';
  end if;
  select * into w from weeks where id = p_week;
  if w.id is null then
    raise exception 'Semana não encontrada.' using errcode = 'LB404';
  end if;
  if w.ends_on < fn_hoje_operacional() then
    raise exception 'Semana encerrada não muda.' using errcode = 'LB409';
  end if;
  select * into cw from customer_weeks
   where customer_id = p_customer and week_id = p_week for update;
  if cw.customer_id is null then
    return jsonb_build_object('dispensado', false);   -- já não estava: nada a fazer
  end if;
  if cw.order_status not in ('aguardando_selecao', 'follow_up') then
    raise exception 'Só sai daqui quem está em Aguardando seleção ou Follow-up.'
      using errcode = 'LB409';
  end if;
  if exists (select 1 from orders where customer_id = p_customer and week_id = p_week
                and canceled_at is null) then
    raise exception 'Esta pessoa tem pedido nesta semana: apague ou cancele o pedido.'
      using errcode = 'LB409';
  end if;

  delete from customer_weeks where customer_id = p_customer and week_id = p_week;
  insert into aguardando_dispensas (customer_id, week_id, status_era)
  values (p_customer, p_week, cw.order_status)
  on conflict (customer_id, week_id) do nothing;

  insert into audit_log (entity, entity_id, action, before, after, user_id)
  values ('customer_week', p_customer, 'dispensado_da_semana',
          to_jsonb(cw), jsonb_build_object('week_id', p_week), auth.uid());

  return jsonb_build_object('dispensado', true, 'status_era', cw.order_status);
end $fn$;

revoke execute on function fn_dispensar_da_semana(uuid, uuid) from public, anon;
grant  execute on function fn_dispensar_da_semana(uuid, uuid) to authenticated;

---------------------------------------- 1b. o preenchimento respeita a dispensa
-- Igual à de 20261209100000, com o `not exists` da dispensa.
create or replace function fn_preencher_aguardando(p_week uuid)
returns int
language plpgsql security invoker set search_path = public as $fn$
declare
  w       weeks%rowtype;
  v_n     int := coalesce((select (value #>> '{}')::int from settings
                           where key = 'aguardando_semanas'), 4);
  v_feito int;
begin
  if not is_staff() then
    raise exception 'Só a equipe.' using errcode = 'LB403';
  end if;
  select * into w from weeks where id = p_week;
  if w.id is null or w.ends_on < fn_hoje_operacional() then return 0; end if;

  insert into customer_weeks (customer_id, week_id, order_status)
  select c.id, p_week, 'aguardando_selecao'
    from customers c
   where c.status = 'ativo'
     and not exists (select 1 from aguardando_dispensas d
                      where d.customer_id = c.id and d.week_id = p_week)
     and (
       exists (select 1 from orders o join weeks ow on ow.id = o.week_id
                where o.customer_id = c.id and o.canceled_at is null
                  and ow.starts_on <  w.starts_on
                  and ow.starts_on >= w.starts_on - 7 * v_n)
       or exists (select 1 from customer_weeks cw join weeks pw on pw.id = cw.week_id
                   where cw.customer_id = c.id and cw.order_status = 'skip'
                     and pw.starts_on = w.starts_on - 7)
     )
  on conflict (customer_id, week_id) do nothing;

  get diagnostics v_feito = row_count;
  return v_feito;
end $fn$;

revoke execute on function fn_preencher_aguardando(uuid) from public, anon;
grant  execute on function fn_preencher_aguardando(uuid) to authenticated;

------------------------------------------------ 2. valor à mão exige motivo
-- Igual à de 20261210120000, com a checagem do motivo quando o total MUDA.
-- Voltar ao calculado (nulo, ou igual ao calculado) continua sem motivo.
create or replace function fn_definir_valor_pedido(
  p_order uuid, p_total_cents int, p_motivo text default null)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  o orders%rowtype;
  v_novo int;
begin
  if not is_admin() then
    raise exception 'Só o Administrador altera o valor de um pedido.' using errcode = 'LB403';
  end if;
  select * into o from orders where id = p_order for update;
  if o.id is null then
    raise exception 'Pedido não encontrado.' using errcode = 'LB404';
  end if;
  if o.canceled_at is not null then
    raise exception 'Pedido cancelado não muda de valor.' using errcode = 'LB409';
  end if;
  if o.is_partnership then
    raise exception 'Parceria não tem valor a cobrar. Tire a parceria antes.' using errcode = 'LB409';
  end if;
  if p_total_cents is not null and p_total_cents < 0 then
    raise exception 'Valor negativo não faz sentido.' using errcode = 'LB400';
  end if;

  v_novo := coalesce(p_total_cents, o.commercial_value_cents);

  if v_novo <> o.commercial_value_cents and nullif(trim(coalesce(p_motivo, '')), '') is null then
    raise exception 'Escreva o motivo do valor alterado — é o que a equipe lê depois.'
      using errcode = 'LB400';
  end if;

  -- igual ao calculado não é alteração: limpa a marca em vez de acender
  if v_novo = o.commercial_value_cents then
    update orders set total_cents = v_novo,
           total_override_at = null, total_override_by = null, total_override_reason = null,
           updated_at = now()
     where id = p_order;
  else
    update orders set total_cents = v_novo,
           total_override_at = now(), total_override_by = auth.uid(),
           total_override_reason = trim(p_motivo),
           updated_at = now()
     where id = p_order;
  end if;

  perform fn_ajustar_pagamento_ao_total(p_order, o.total_cents);
  select * into o from orders where id = p_order;

  insert into audit_log (entity, entity_id, action, before, after, user_id)
  values ('order', p_order, 'valor_alterado',
          jsonb_build_object('total_cents', o.commercial_value_cents),
          jsonb_build_object('total_cents', o.total_cents, 'motivo', p_motivo,
                             'payment_status', o.payment_status),
          auth.uid());

  return jsonb_build_object('total_cents', o.total_cents, 'payment_status', o.payment_status,
                            'alterado', o.total_override_at is not null);
end $fn$;

revoke execute on function fn_definir_valor_pedido(uuid, int, text) from public, anon;
grant  execute on function fn_definir_valor_pedido(uuid, int, text) to authenticated;
