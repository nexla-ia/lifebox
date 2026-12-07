-- LifeBox · testes de retirar plano (§5.1, §2, §3)
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/planos_test.sql
--
-- Tudo dentro de begin … rollback: roda contra o Supabase sem gravar nada.
--
-- O que mais importa aqui não é o caminho feliz:
--   * plano com pedido sai de toda tela mas NÃO sai do banco — nem com pedido
--     cancelado, que segura a chave estrangeira do mesmo jeito — e o pedido
--     antigo continua apontando para ele;
--   * a Operação é recusada nas duas portas, e na do UPDATE a recusa é
--     CALADA (zero linhas, sem erro). É isso que obriga a tela a conferir o
--     que voltou em vez de confiar na ausência de erro.

\set ON_ERROR_STOP on

begin;

create or replace function assert_eq(p_got anyelement, p_want anyelement, p_what text)
returns void language plpgsql as $fn$
begin
  if p_got is distinct from p_want then
    raise exception 'FALHOU %: esperado %, veio %', p_what, p_want, p_got;
  end if;
  raise notice '  ok  % = %', p_what, p_got;
end $fn$;

-- ------------------------------------------------------------------ fixture
-- Ids FIXOS porque `set local request.jwt.claim.sub` só aceita literal.
do $fx$
declare
  v_admin uuid := '7e57a000-0000-4000-8000-00000000a001';
  v_oper  uuid := '7e57a000-0000-4000-8000-00000000a002';
  v_com   uuid; v_sem uuid; v_cli uuid; v_cli2 uuid; v_sz uuid;
  v_fone  text := '+150855' || (10000 + floor(random() * 89999))::int;
begin
  insert into auth.users (id, email, email_confirmed_at) values
    (v_admin, 'admin.planos@teste.local', now()),
    (v_oper,  'oper.planos@teste.local',  now());
  update profiles set role = 'admin',    status = 'ativo' where id = v_admin;
  update profiles set role = 'operacao', status = 'ativo' where id = v_oper;

  insert into plans (name_pt, name_en, meals_qty) values
    ('zzt plano com pedido', 'zzt plan with order', 10) returning id into v_com;
  insert into plans (name_pt, name_en, meals_qty) values
    ('zzt plano por engano', 'zzt plan by mistake', 10) returning id into v_sem;

  -- preço nos DOIS tamanhos e extra: é o que tem de cair por cascade
  insert into plan_prices (plan_id, size_id, base_price_cents)
    select v_sem, id, 10000 from sizes where active;
  insert into extra_prices (plan_id, size_id, item_kind, unit_price_cents)
    select v_sem, id, 'meal', 1100 from sizes where active;

  insert into customers (first_name, phone_e164) values ('zzt', v_fone)
    returning id into v_cli;
  -- cliente com o plano-engano como PADRÃO: não pode segurar o DELETE
  insert into customers (first_name, phone_e164, default_plan_id)
    values ('zzt2', v_fone || '1', v_sem) returning id into v_cli2;

  -- pedido CANCELADO no plano: segura a chave do mesmo jeito que um pago
  select id into v_sz from sizes where active order by position limit 1;
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, canceled_at)
    values ('ZZT-PLANO-1', v_cli, fn_ensure_week(current_date), 'plan', v_com, v_sz, now());

  perform set_config('lb.com',  v_com::text,  false);
  perform set_config('lb.sem',  v_sem::text,  false);
  perform set_config('lb.cli2', v_cli2::text, false);
end $fx$;

-- ------------------------------------------------------------------ Operação
set local role authenticated;
set local request.jwt.claim.sub = '7e57a000-0000-4000-8000-00000000a002';

do $t$
declare
  v_sem uuid := current_setting('lb.sem')::uuid;
  n int;
begin
  raise notice 'Operacao: as duas portas recusam';
  begin
    perform fn_remover_plano(v_sem);
    raise exception 'FALHOU: Operacao apagou plano';
  exception when sqlstate 'LB403' then raise notice '  ok  apagar recusado (LB403)';
  end;

  -- A armadilha da casa: a policy barra o UPDATE sem erro nenhum. Se este
  -- teste um dia vier com 1, a tela pode confiar na ausência de erro; enquanto
  -- vier 0, `definirPlanoAtivo` TEM de conferir a linha que voltou.
  update plans set active = false where id = v_sem;
  get diagnostics n = row_count;
  perform assert_eq(n, 0, 'UPDATE da Operacao pega zero linhas, calado');
end $t$;

reset role;
do $t$
begin
  perform assert_eq((select active from plans where id = current_setting('lb.sem')::uuid),
                    true, 'e o plano continua ativo');
end $t$;

-- ------------------------------------------------------------- Administrador
set local role authenticated;
set local request.jwt.claim.sub = '7e57a000-0000-4000-8000-00000000a001';

do $t$
declare
  v_com uuid := current_setting('lb.com')::uuid;
  v_sem uuid := current_setting('lb.sem')::uuid;
  n int;
begin
  raise notice 'a tela sabe quantos pedidos usam cada plano';
  perform assert_eq((select pedidos from fn_planos_em_uso() where plan_id = v_com)::int,
                    1, 'pedido CANCELADO conta como uso');
  perform assert_eq((select pedidos from fn_planos_em_uso() where plan_id = v_sem)::int,
                    0, 'plano-engano sem pedido');
  perform assert_eq((select clientes from fn_planos_em_uso() where plan_id = v_sem)::int,
                    1, 'mas e o padrao de um cliente');

  raise notice 'desativar e reativar: o Administrador pega a linha';
  update plans set active = false where id = v_com;
  get diagnostics n = row_count;
  perform assert_eq(n, 1, 'UPDATE do Administrador pega a linha');
  update plans set active = true where id = v_com;

  raise notice 'apagar plano ATIVO com pedido: some das telas, fica no banco';
  perform fn_remover_plano(v_com);
  perform assert_eq((select deleted_at is not null from plans where id = v_com), true,
                    'marcado como apagado');
  perform assert_eq((select active from plans where id = v_com), false,
                    'e inativo junto, que e o que link e pedido ja filtram');
  begin
    perform fn_remover_plano(v_com);
    raise exception 'FALHOU: apagou duas vezes o mesmo plano';
  exception when sqlstate 'LB409' then raise notice '  ok  apagar de novo recusado (LB409)';
  end;

  raise notice 'apagar plano SEM pedido: sai do banco de fato';
  perform fn_remover_plano(v_sem);
  perform assert_eq(exists (select 1 from plans where id = v_sem), false, 'plano apagado');

  begin
    perform fn_remover_plano(gen_random_uuid());
    raise exception 'FALHOU: apagou plano inexistente sem reclamar';
  exception when sqlstate 'LB409' then raise notice '  ok  plano inexistente recusado (LB409)';
  end;
end $t$;

reset role;

do $t$
declare
  v_com uuid := current_setting('lb.com')::uuid;
  v_sem uuid := current_setting('lb.sem')::uuid;
  v_cat jsonb := fn_link_catalogo();
begin
  raise notice 'o que sobra depois';
  perform assert_eq((select count(*)::int from plan_prices  where plan_id = v_sem), 0,
                    'precos do plano cairam por cascade');
  perform assert_eq((select count(*)::int from extra_prices where plan_id = v_sem), 0,
                    'extras do plano cairam por cascade');
  perform assert_eq((select default_plan_id from customers
                      where id = current_setting('lb.cli2')::uuid), null::uuid,
                    'padrao do cliente virou nulo, em vez de segurar o DELETE');
  perform assert_eq((select plan_id from orders where code = 'ZZT-PLANO-1'), v_com,
                    'pedido antigo continua com o plano dele');
  perform assert_eq((select p.name_pt from orders o join plans p on p.id = o.plan_id
                      where o.code = 'ZZT-PLANO-1'), 'zzt plano com pedido',
                    'e ainda sabe dizer qual plano era');

  raise notice 'plano apagado sai do link publico';
  -- Controle: sem ele, a chave mudar de nome faria `exists` dar falso por não
  -- achar NADA, e o teste passaria no vazio.
  perform assert_eq(jsonb_array_length(v_cat->'plans') > 0, true,
                    'o link continua oferecendo os outros planos');
  perform assert_eq(
    exists (select 1 from jsonb_array_elements(v_cat->'plans') p where (p->>'id')::uuid = v_com),
    false, 'link nao oferece o plano apagado');

  raise notice 'o anon nao alcanca nenhuma das duas';
  perform assert_eq(has_function_privilege('anon', 'fn_remover_plano(uuid)', 'execute'),
                    false, 'anon nao apaga plano');
  perform assert_eq(has_function_privilege('anon', 'fn_planos_em_uso()', 'execute'),
                    false, 'anon nao le uso dos planos');
end $t$;

rollback;
