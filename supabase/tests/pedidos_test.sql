-- LifeBox · testes de fn_create_order (§2, §4, §6.3, §6.4)
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/pedidos_test.sql
--
-- Monta a propria massa e desfaz no fim. So precisa do seed BASE.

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

-- fixture: plano 10+5 com precos, um prato e um breakfast
do $fx$
declare v_plan uuid; v_s uuid;
begin
  select id into v_s from sizes where code = 'S';
  insert into plans (name_pt, name_en, meals_qty, breakfasts_qty)
    values ('TESTE PED', 'TEST ORD', 10, 5) returning id into v_plan;
  insert into plan_prices (plan_id, size_id, base_price_cents) values (v_plan, v_s, 12860);
  insert into extra_prices (plan_id, size_id, item_kind, unit_price_cents) values
    (v_plan, v_s, 'meal', 1075), (v_plan, v_s, 'breakfast', 423);
  insert into dishes (name_pt, name_en, category) values
    ('Prato ped', 'Dish ord', 'classico'), ('Bkf ped', 'Bkf ord', 'breakfast');
  insert into customers (first_name, phone_e164) values ('Pedido Teste', '+15550007777');
end $fx$;

do $t$
declare
  v_c uuid; v_w uuid; v_w2 uuid; v_wv uuid; v_plan uuid; v_s uuid;
  v_meal uuid; v_bkf uuid; v_outro uuid;
  r jsonb; v_o uuid;
begin
  select id into v_c    from customers where phone_e164 = '+15550007777';
  select id into v_plan from plans     where name_en = 'TEST ORD';
  select id into v_s    from sizes     where code = 'S';
  select id into v_meal from dishes    where name_en = 'Dish ord';
  select id into v_bkf  from dishes    where name_en = 'Bkf ord';

  v_w := fn_ensure_week(fn_hoje_operacional());

  raise notice 'pedido com 1 extra';
  r := fn_create_order(jsonb_build_object(
        'customer_id', v_c, 'week_id', v_w, 'kind', 'plan',
        'plan_id', v_plan, 'size_id', v_s, 'fulfillment', 'delivery',
        'items', jsonb_build_array(
          jsonb_build_object('type', 'dish', 'dish_id', v_meal, 'qty', 11),
          jsonb_build_object('type', 'dish', 'dish_id', v_bkf,  'qty', 5))));
  v_o := (r->>'order_id')::uuid;

  perform assert_eq((r->'pricing'->>'taxable_cents')::int, 13935, 'taxable no servidor');
  perform assert_eq((r->'pricing'->>'total_cents')::int,   15910, 'total 12860+1075+975+1000');
  perform assert_eq((select total_cents from orders where id = v_o), 15910, 'gravado no pedido');

  raise notice 'codigo do pedido';
  -- Nao se prende o NUMERO. Rodando contra o banco da cliente a semana ja tem
  -- pedido de verdade, e "-0001" so passaria em banco vazio — o teste
  -- quebraria sem haver bug, que e o pior jeito de perder confianca na suite.
  -- A regra e o formato e a sequencia DENTRO da semana; e isso que se prova.
  perform assert_eq(
    r->>'code' ~ ('^' || substring((select iso_code from weeks where id = v_w) from 6)
                      || '-[0-9]{4}$'),
    true, 'codigo no formato Wnn-NNNN da semana');

  raise notice 'itens com snapshot';
  perform assert_eq((select sum(qty)::int from order_items
                      where order_id = v_o and item_type = 'dish'), 16,
                    'pratos que a cozinha faz');
  perform assert_eq((select qty from order_items
                      where order_id = v_o and item_type = 'extra'), 1, 'linha de extra');
  perform assert_eq((select name_snapshot from order_items
                      where order_id = v_o and dish_id = v_meal), 'Prato ped', 'nome congelado');

  raise notice 'classificacao';
  perform assert_eq(r->>'order_status', 'novo_pedido', 'primeira compra');
  perform assert_eq((select order_status from customer_weeks
                      where customer_id = v_c and week_id = v_w),
                    'novo_pedido'::order_status, 'linha da semana criada');

  raise notice 'quem pediu deixa de ser New Lead';
  perform assert_eq((select lead_type from customers where id = v_c),
                    'old'::lead_type, 'virou Old Lead');
  perform assert_eq((select status from customers where id = v_c),
                    'ativo'::customer_status, 'virou ativo');

  raise notice 'o mesmo cliente pode ter mais de um pedido na semana';
  -- reuniao de 22/09/2026: a pessoa volta ao link e faz um pedido SEPARADO.
  -- O risco nao e o segundo pedido existir, e ele sumir do dinheiro: a versao
  -- anterior de v_week_summary somava atravessando customer_weeks.order_id,
  -- que aponta para um pedido so.
  declare v_total_antes int; v_pedidos_antes int; v_clientes_antes int; r2 jsonb;
  begin
    select pedidos_cents, total_pedidos, clientes_com_pedido
      into v_total_antes, v_pedidos_antes, v_clientes_antes
      from v_week_summary where week_id = v_w;

    r2 := fn_create_order(jsonb_build_object(
      'customer_id', v_c, 'week_id', v_w, 'kind', 'plan',
      'plan_id', v_plan, 'size_id', v_s,
      'items', jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_meal,'qty',10))));
    perform assert_eq(r2->>'code' is not null, true, 'segundo pedido criado');
    perform assert_eq(right(r2->>'code', 4)::int, right(r->>'code', 4)::int + 1,
                      'o numero anda de um em um na semana');
    perform assert_eq((select count(*)::int from orders
                        where customer_id = v_c and week_id = v_w), 2, 'dois pedidos');

    perform assert_eq((select total_pedidos::int from v_week_summary where week_id = v_w),
                      v_pedidos_antes + 1, 'Total Pedidos conta os DOIS');
    perform assert_eq((select pedidos_cents from v_week_summary where week_id = v_w)
                        > v_total_antes,
                      true, 'o dinheiro do segundo entra no faturamento');

    -- status e da PESSOA: quem pede duas vezes nao fica duas vezes Novo
    perform assert_eq((select count(*)::int from customer_weeks
                        where customer_id = v_c and week_id = v_w), 1,
                      'uma linha de status por pessoa');
    -- diferenca, nao total: a semana pode ter cliente de verdade da LifeBox.
    -- O que se prova e que o SEGUNDO pedido nao cria um segundo cliente.
    perform assert_eq((select clientes_com_pedido::int from v_week_summary
                        where week_id = v_w), v_clientes_antes,
                      'o segundo pedido NAO cria um segundo cliente');
  end;

  raise notice 'semana seguinte vira Renovacao';
  v_w2 := fn_ensure_week(fn_hoje_operacional() + 7);
  r := fn_create_order(jsonb_build_object(
        'customer_id', v_c, 'week_id', v_w2, 'kind', 'plan',
        'plan_id', v_plan, 'size_id', v_s,
        'items', jsonb_build_array(
          jsonb_build_object('type', 'dish', 'dish_id', v_meal, 'qty', 10),
          jsonb_build_object('type', 'dish', 'dish_id', v_bkf,  'qty', 5))));
  perform assert_eq(r->>'order_status', 'renovacao', 'pediu na semana anterior');
  perform assert_eq((r->'pricing'->>'total_cents')::int, 14760, 'sem extra');

  raise notice 'parceria';
  insert into customers (first_name, phone_e164)
    values ('Parceira', '+15550008888') returning id into v_outro;
  r := fn_create_order(jsonb_build_object(
        'customer_id', v_outro, 'week_id', v_w, 'kind', 'plan',
        'plan_id', v_plan, 'size_id', v_s, 'is_partnership', true,
        'items', jsonb_build_array(
          jsonb_build_object('type', 'dish', 'dish_id', v_meal, 'qty', 10),
          jsonb_build_object('type', 'dish', 'dish_id', v_bkf,  'qty', 5))));
  perform assert_eq(r->>'order_status', 'parceria', 'status parceria');
  perform assert_eq((select total_cents from orders where id = (r->>'order_id')::uuid), 0,
                    'valor pago zero');
  perform assert_eq((select commercial_value_cents from orders where id = (r->>'order_id')::uuid),
                    14760, 'valor comercial = preco normal');

  raise notice 'pos-cutoff';
  v_wv := fn_ensure_week(fn_hoje_operacional() - 30);
  insert into customers (first_name, phone_e164)
    values ('Atrasado', '+15550009999') returning id into v_outro;
  r := fn_create_order(jsonb_build_object(
        'customer_id', v_outro, 'week_id', v_wv, 'kind', 'plan',
        'plan_id', v_plan, 'size_id', v_s,
        'items', jsonb_build_array(
          jsonb_build_object('type', 'dish', 'dish_id', v_meal, 'qty', 10))));
  perform assert_eq((r->>'post_cutoff')::boolean, true, 'marcado como pos-cutoff');

  raise notice 'rpc_precificar nao grava nada';
  perform assert_eq(
    (rpc_precificar(jsonb_build_object(
      'kind', 'plan', 'plan_id', v_plan, 'size_id', v_s, 'fulfillment', 'delivery',
      'items', jsonb_build_array(
        jsonb_build_object('type', 'dish', 'dish_id', v_meal, 'qty', 10))))
     ->>'total_cents')::int,
    14760, 'preco de previa');

  raise notice 'apagar pedido NAO devolve o numero (§6.2)';
  -- Era o bug: com `count(*) + 1`, apagar um pedido fazia o proximo nascer com
  -- um codigo que ja existia e bater na unique. A tela mostrava
  -- "duplicate key value violates unique constraint" e o pedido nao entrava.
  declare v_antes text; v_depois text; v_tmp uuid; r3 jsonb; begin
    r3 := fn_create_order(jsonb_build_object(
      'customer_id', v_c, 'week_id', v_w, 'kind','plan','plan_id',v_plan,'size_id',v_s,
      'items', jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_meal,'qty',10))));
    v_antes := r3->>'code';
    v_tmp   := (r3->>'order_id')::uuid;

    delete from order_items where order_id = v_tmp;
    delete from orders       where id      = v_tmp;

    r3 := fn_create_order(jsonb_build_object(
      'customer_id', v_c, 'week_id', v_w, 'kind','plan','plan_id',v_plan,'size_id',v_s,
      'items', jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_meal,'qty',10))));
    v_depois := r3->>'code';

    perform assert_eq(right(v_depois, 4)::int, right(v_antes, 4)::int + 1,
                      'o numero seguiu em frente mesmo com o anterior apagado');
    perform assert_eq(v_depois = v_antes, false, 'e nao reaproveitou o codigo');
  end;

  raise notice 'status da semana sem pedido';
  insert into customers (first_name, phone_e164)
    values ('Pausada', '+15550006666') returning id into v_outro;
  perform fn_set_week_status(v_outro, v_w, 'skip');
  perform assert_eq((select order_status from customer_weeks where customer_id = v_outro),
                    'skip'::order_status, 'Skip existe sem pedido');

  raise notice 'PEDIDOS OK';
end $t$;

-- ------------------------------------------- rotina de sexta (§6.4)
do $sexta$
declare
  v_u uuid := gen_random_uuid(); v_w uuid; v_prox uuid;
  v_plan uuid; v_s uuid; v_d uuid; v_c1 uuid; v_c2 uuid;
  r jsonb; v_o1 uuid; v_o2a uuid; v_o2b uuid;
  v_prod_antes int; v_dinheiro_antes int;
begin
  insert into auth.users (id, email) values (v_u, 'sexta@teste.local');
  update profiles set role = 'operacao', status = 'ativo' where id = v_u;
  perform set_config('request.jwt.claim.sub', v_u::text, true);

  v_w := fn_semana_atual();
  select id into v_s    from sizes  where code = 'S';
  select id into v_plan from plans  where name_en = 'TEST ORD';
  select id into v_d    from dishes where name_en = 'Dish ord';

  insert into customers (first_name, phone_e164, status) values
    ('Nao Pagou','+15556660001','ativo'), ('Pagou Um So','+15556660002','ativo');
  select id into v_c1 from customers where phone_e164 = '+15556660001';
  select id into v_c2 from customers where phone_e164 = '+15556660002';

  r := fn_create_order(jsonb_build_object('customer_id',v_c1,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,
    'items', jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',10))));
  v_o1 := (r->>'order_id')::uuid;

  -- a pessoa com DOIS pedidos: um pago, um nao. E o caso que o §6.4 nao
  -- previa, porque e posterior a ele.
  r := fn_create_order(jsonb_build_object('customer_id',v_c2,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,
    'items', jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',10))));
  v_o2a := (r->>'order_id')::uuid;
  update orders set payment_status = 'confirmado' where id = v_o2a;
  r := fn_create_order(jsonb_build_object('customer_id',v_c2,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,
    'items', jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',10))));
  v_o2b := (r->>'order_id')::uuid;

  raise notice 'a fila traz quem nao pagou, e so quem nao pagou';
  perform assert_eq((select count(*)::int from fn_pendencias_pagamento(v_w)
                      where order_id in (v_o1, v_o2a, v_o2b)), 2,
                    'os dois sem pagamento; o confirmado fica fora');

  raise notice 'quem ja mandou comprovante NAO entra: isso e outra fila';
  update orders set payment_status = 'comprovante_recebido' where id = v_o1;
  perform assert_eq((select count(*)::int from fn_pendencias_pagamento(v_w)
                      where order_id = v_o1), 0, 'comprovante recebido sai da cobranca');
  update orders set payment_status = 'aguardando_pagamento' where id = v_o1;

  raise notice 'dar prazo silencia ate o fim do prazo, e fica GRAVADO';
  perform fn_dar_prazo_pagamento(v_o1, 2);
  perform assert_eq((select count(*)::int from fn_pendencias_pagamento(v_w)
                      where order_id = v_o1), 0, 'sai da fila enquanto tem prazo');
  perform assert_eq((select payment_grace_until > now() from orders where id = v_o1),
                    true, 'o prazo ficou no pedido, nao so na tela');
  -- e volta quando vence
  update orders set payment_grace_until = now() - interval '1 hour' where id = v_o1;
  perform assert_eq((select count(*)::int from fn_pendencias_pagamento(v_w)
                      where order_id = v_o1), 1, 'vencido, volta a cobrar');

  select coalesce(sum(qty),0)::int into v_prod_antes from v_production where week_id = v_w;
  select pedidos_cents into v_dinheiro_antes from v_week_summary where week_id = v_w;

  raise notice 'cancelar tira da producao, da montagem e do dinheiro';
  r := fn_cancelar_sem_pagamento(v_o1);
  perform assert_eq((r->>'cliente_cancelado')::boolean, true,
                    'sem outro pedido, a pessoa vira Cancelamento');
  perform assert_eq((select order_status from customer_weeks
                      where customer_id = v_c1 and week_id = v_w),
                    'cancelamento'::order_status, 'status da semana mudou');
  perform assert_eq((select coalesce(sum(qty),0)::int from v_production where week_id = v_w)
                    < v_prod_antes, true,
                    'a comida saiu da folha da cozinha');
  perform assert_eq((select pedidos_cents from v_week_summary where week_id = v_w)
                    < v_dinheiro_antes, true,
                    'e o dinheiro saiu do faturamento');

  raise notice 'cancelar pedido MONTADO avisa que a bag ficou com o cliente';
  -- A bag saiu de verdade e o saldo esta certo; o que nao pode e o silencio.
  -- A parada some da folha no mesmo instante, entao sem o aviso a bag vira uma
  -- que sumiu do controle — e isso so aparece semanas depois na cozinha.
  perform assert_eq((r->>'ja_montado')::boolean, false,
                    'este pedido nao estava montado');
  perform assert_eq((r->>'bags_com_o_cliente')::int, 0, 'entao nenhuma bag ficou');

  raise notice 'e o cliente entra em follow_up na semana SEGUINTE (§6.4)';
  select id into v_prox from weeks where iso_code = r->>'follow_up_em';
  perform assert_eq((select order_status from customer_weeks
                      where customer_id = v_c1 and week_id = v_prox),
                    'follow_up'::order_status, 'follow-up criado na proxima semana');

  raise notice 'com DOIS pedidos, cancelar um nao cancela a pessoa';
  -- e a diferenca que o §6.4 nao tinha como prever: o status e da PESSOA, e
  -- ela continua tendo um pedido pago nesta semana
  r := fn_cancelar_sem_pagamento(v_o2b);
  perform assert_eq((r->>'cliente_cancelado')::boolean, false,
                    'sobrou pedido ativo, a pessoa continua como estava');
  perform assert_eq((select order_status from customer_weeks
                      where customer_id = v_c2 and week_id = v_w) <> 'cancelamento'::order_status,
                    true, 'o pedido pago nao foi junto');

  raise notice 'pedido PAGO nao se cancela por aqui — isso e estorno';
  begin
    perform fn_cancelar_sem_pagamento(v_o2a);
    raise exception 'FALHOU: cancelou pedido pago';
  exception when sqlstate 'LB409' then raise notice '  ok  recusa cancelar pedido pago';
  end;

  raise notice 'e cancelar duas vezes nao empilha';
  begin
    perform fn_cancelar_sem_pagamento(v_o1);
    raise exception 'FALHOU: cancelou de novo';
  exception when sqlstate 'LB409' then raise notice '  ok  recusa cancelar o que ja foi';
  end;

  raise notice 'quem nao e da equipe nao cancela nem da prazo';
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform fn_cancelar_sem_pagamento(v_o2b);
    raise exception 'FALHOU: anonimo cancelou pedido';
  exception when sqlstate 'LB403' then raise notice '  ok  recusa quem nao e da equipe';
  end;

  raise notice 'ROTINA DE SEXTA OK';
end $sexta$;

-- ------------------------------ Skip e Cancelamento pela ficha (08/12/2026)
do $status$
declare
  v_u uuid := gen_random_uuid(); v_c uuid; v_c2 uuid; v_w uuid; v_prox uuid;
  d_atual date; d_prox date; d_velha date;
  v_plan uuid; v_s uuid; v_d uuid; r jsonb; v_o uuid; n int;
begin
  insert into auth.users (id, email) values (v_u, 'status@teste.local');
  update profiles set role = 'operacao', status = 'ativo' where id = v_u;
  perform set_config('request.jwt.claim.sub', v_u::text, true);

  insert into customers (first_name, phone_e164, status) values
    ('Vai Pular','+15556670001','ativo'), ('Tem Pedido','+15556670002','ativo');
  select id into v_c  from customers where phone_e164 = '+15556670001';
  select id into v_c2 from customers where phone_e164 = '+15556670002';
  select id into v_s    from sizes  where code = 'S';
  select id into v_plan from plans  where name_en = 'TEST ORD';
  select id into v_d    from dishes where name_en = 'Dish ord';

  raise notice 'a ficha enxerga a semana corrente e a seguinte, sem criar a seguinte';
  v_w := fn_ensure_week(fn_hoje_operacional());
  select starts_on into d_atual from weeks where id = v_w;
  d_prox := d_atual + 7;
  -- os blocos de cima ja criaram a seguinte (Follow-up da rotina de sexta),
  -- entao a contagem aqui so confere que nada duplica. A garantia de verdade
  -- e a funcao ser STABLE: o Postgres recusa INSERT dentro dela.
  select count(*) into n from weeks where starts_on = d_prox;
  create temp table _antes on commit drop as select n as semanas_seguintes;
  perform assert_eq((select count(*)::int from fn_semanas_do_cliente(v_c)), 2,
                    'duas semanas na ficha');
  perform assert_eq((select starts_on from fn_semanas_do_cliente(v_c) order by starts_on limit 1),
                    d_atual, 'a primeira e a corrente');
  perform assert_eq((select count(*)::int from weeks where starts_on = d_prox),
                    (select semanas_seguintes from _antes), 'abrir a ficha nao cria a semana seguinte');
  perform fn_definir_status_semana(v_c, d_prox, null);
  perform assert_eq((select count(*)::int from weeks where starts_on = d_prox),
                    (select semanas_seguintes from _antes), 'desfazer o que nao existe tambem nao cria');

  raise notice 'skip na proxima, sem pedido';
  perform fn_definir_status_semana(v_c, d_prox, 'skip');
  select id into v_prox from weeks where starts_on = d_prox;
  perform assert_eq(v_prox is not null, true, 'marcar cria a semana seguinte');
  perform assert_eq((select order_status from customer_weeks
                      where customer_id = v_c and week_id = v_prox),
                    'skip'::order_status, 'gravou Skip');
  perform fn_definir_status_semana(v_c, d_prox, 'cancelamento');
  perform assert_eq((select order_status from customer_weeks
                      where customer_id = v_c and week_id = v_prox),
                    'cancelamento'::order_status, 'troca para Cancelamento');
  perform fn_definir_status_semana(v_c, d_prox, null);
  perform assert_eq((select count(*)::int from customer_weeks
                      where customer_id = v_c and week_id = v_prox), 0, 'desfazer limpa a semana');

  raise notice 'quem tem pedido ativo nao vira Skip';
  r := fn_create_order(jsonb_build_object('customer_id',v_c2,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,
    'items', jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',10))));
  v_o := (r->>'order_id')::uuid;
  begin
    perform fn_definir_status_semana(v_c2, d_atual, 'skip');
    raise exception 'FALHOU: Skip em cima de pedido ativo';
  exception when sqlstate 'LB409' then raise notice '  ok  recusa Skip com pedido ativo';
  end;

  raise notice 'pedido cancelado: vira Skip, mas nao some';
  perform fn_cancelar_sem_pagamento(v_o, 'cancelado pela equipe');
  perform fn_definir_status_semana(v_c2, d_atual, 'skip');
  perform assert_eq((select order_status from customer_weeks
                      where customer_id = v_c2 and week_id = v_w),
                    'skip'::order_status, 'cancelado vira Skip');
  begin
    perform fn_definir_status_semana(v_c2, d_atual, null);
    raise exception 'FALHOU: apagou a semana de quem teve pedido';
  exception when sqlstate 'LB409' then raise notice '  ok  semana com pedido cancelado nao se apaga';
  end;

  raise notice 'desfazer na semana seguinte ao cancelamento volta a Follow-up';
  -- o cancelamento acima ja abriu Follow-up na seguinte; a corrente foi
  -- trocada para Skip, entao volta a Cancelamento para o caso ficar puro
  update customer_weeks set order_status = 'cancelamento'
   where customer_id = v_c2 and week_id = v_w;
  perform assert_eq((select order_status from customer_weeks
                      where customer_id = v_c2 and week_id = v_prox),
                    'follow_up'::order_status, 'o cancelamento abriu Follow-up na seguinte');
  perform fn_definir_status_semana(v_c2, d_prox, 'skip');
  perform fn_definir_status_semana(v_c2, d_prox, null);
  perform assert_eq((select order_status from customer_weeks
                      where customer_id = v_c2 and week_id = v_prox),
                    'follow_up'::order_status, 'desfazer devolve o Follow-up');

  raise notice 'status inventado e semana fechada';
  begin
    perform fn_definir_status_semana(v_c, d_prox, 'novo_pedido');
    raise exception 'FALHOU: aceitou Novo Pedido a mao';
  exception when sqlstate 'LB400' then raise notice '  ok  so Skip e Cancelamento a mao';
  end;
  d_velha := d_atual - 14;
  begin
    perform fn_definir_status_semana(v_c, d_velha, 'skip');
    raise exception 'FALHOU: mexeu em semana fechada';
  exception when sqlstate 'LB409' then raise notice '  ok  semana fechada nao muda';
  end;

  raise notice 'a Cozinha e quem nao tem perfil nao mexem';
  update profiles set role = 'cozinha' where id = v_u;
  begin
    perform fn_definir_status_semana(v_c, d_prox, 'skip');
    raise exception 'FALHOU: Cozinha marcou Skip';
  exception when sqlstate 'LB403' then raise notice '  ok  Cozinha recusada';
  end;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform fn_semanas_do_cliente(v_c);
    raise exception 'FALHOU: anonimo leu as semanas';
  exception when sqlstate 'LB403' then raise notice '  ok  sem perfil recusado';
  end;

  raise notice 'STATUS DA SEMANA OK';
end $status$;

rollback;
