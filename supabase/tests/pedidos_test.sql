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

-- ------- observação, parceria, aguardando seleção e apagar (09/12/2026)
do $ajustes$
declare
  v_op uuid := gen_random_uuid(); v_adm uuid := gen_random_uuid();
  v_w uuid; v_ant uuid; v_velha uuid; v_prox uuid; d_atual date;
  v_plan uuid; v_s uuid; v_d uuid; v_itens jsonb;
  c_par uuid; c_rec uuid; c_velho uuid; c_skip uuid; c_ja uuid; c_ap uuid; c_dois uuid; c_canc uuid;
  r jsonb; v_o uuid; v_o2 uuid; o orders%rowtype; n int;
begin
  insert into auth.users (id, email) values (v_op, 'ajustes-op@teste.local'), (v_adm, 'ajustes-adm@teste.local');
  update profiles set role = 'operacao', status = 'ativo' where id = v_op;
  update profiles set role = 'admin',    status = 'ativo' where id = v_adm;
  perform set_config('request.jwt.claim.sub', v_op::text, true);

  select id into v_s    from sizes  where code = 'S';
  select id into v_plan from plans  where name_en = 'TEST ORD';
  select id into v_d    from dishes where name_en = 'Dish ord';
  v_itens := jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',10));
  v_w := fn_ensure_week(fn_hoje_operacional());
  select starts_on into d_atual from weeks where id = v_w;
  v_ant   := fn_ensure_week(d_atual - 7);
  v_velha := fn_ensure_week(d_atual - 42);

  insert into customers (first_name, phone_e164, status, is_partner) values
    ('Parceira', '+15556680001', 'ativo', true);
  insert into customers (first_name, phone_e164, status) values
    ('Recente', '+15556680002', 'ativo'), ('Sumido', '+15556680003', 'ativo'),
    ('Pulou',   '+15556680004', 'ativo'), ('Ja Decidiu', '+15556680005', 'ativo'),
    ('Apagar',  '+15556680006', 'ativo'), ('Dois',   '+15556680007', 'ativo'),
    ('Cancelado','+15556680008', 'ativo');
  select id into c_par   from customers where phone_e164 = '+15556680001';
  select id into c_rec   from customers where phone_e164 = '+15556680002';
  select id into c_velho from customers where phone_e164 = '+15556680003';
  select id into c_skip  from customers where phone_e164 = '+15556680004';
  select id into c_ja    from customers where phone_e164 = '+15556680005';
  select id into c_ap    from customers where phone_e164 = '+15556680006';
  select id into c_dois  from customers where phone_e164 = '+15556680007';
  select id into c_canc  from customers where phone_e164 = '+15556680008';

  raise notice 'observacao do pedido';
  r := fn_create_order(jsonb_build_object('customer_id',c_ap,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens,'notes','  sucos: verde e laranja  '));
  perform assert_eq((select notes from orders where id = (r->>'order_id')::uuid),
                    'sucos: verde e laranja', 'observacao gravada sem espaco nas pontas');

  raise notice 'cliente parceiro: o pedido nasce parceria, pago e fora do faturamento';
  r := fn_create_order(jsonb_build_object('customer_id',c_par,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens));
  select * into o from orders where id = (r->>'order_id')::uuid;
  perform assert_eq(o.is_partnership, true, 'herda a parceria do cadastro');
  perform assert_eq(o.total_cents, 0, 'parceria cobra 0');
  perform assert_eq(o.commercial_value_cents > 0, true, 'valor comercial guardado');
  perform assert_eq(o.payment_status, 'confirmado'::payment_status, 'parceria nasce paga');
  perform assert_eq((select order_status from customer_weeks where customer_id = c_par and week_id = v_w),
                    'parceria'::order_status, 'semana em Parceria');
  perform assert_eq((select count(*)::int from fn_pendencias_pagamento(v_w) where order_id = o.id), 0,
                    'parceria fora da cobranca de sexta');

  raise notice 'a tela diz explicitamente: vale o que ela mandou';
  r := fn_create_order(jsonb_build_object('customer_id',c_par,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens,'is_partnership',false));
  perform assert_eq((select is_partnership from orders where id = (r->>'order_id')::uuid), false,
                    'is_partnership=false explicito vence o cadastro');

  raise notice 'parceria liga e desliga num pedido ja lancado';
  r := fn_create_order(jsonb_build_object('customer_id',c_dois,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens));
  v_o := (r->>'order_id')::uuid;
  perform fn_definir_parceria(v_o, true);
  select * into o from orders where id = v_o;
  perform assert_eq(o.total_cents, 0, 'ligou: total 0');
  perform assert_eq(o.payment_status, 'confirmado'::payment_status, 'ligou: pago');
  perform assert_eq((select order_status from customer_weeks where customer_id = c_dois and week_id = v_w),
                    'parceria'::order_status, 'ligou: semana em Parceria');
  perform fn_definir_parceria(v_o, false);
  select * into o from orders where id = v_o;
  perform assert_eq(o.total_cents, o.commercial_value_cents, 'desligou: volta o preco normal');
  perform assert_eq(o.payment_status, 'aguardando_pagamento'::payment_status, 'desligou: a cobrar');
  perform assert_eq((select order_status from customer_weeks where customer_id = c_dois and week_id = v_w),
                    'novo_pedido'::order_status, 'desligou: reclassifica');
  update orders set payment_status = 'confirmado', paid_amount_cents = total_cents where id = v_o;
  begin
    perform fn_definir_parceria(v_o, true);
    raise exception 'FALHOU: pedido pago virou parceria';
  exception when sqlstate 'LB409' then raise notice '  ok  pedido pago nao vira parceria';
  end;
  update orders set payment_status = 'aguardando_pagamento', paid_amount_cents = 0 where id = v_o;

  raise notice 'aguardando selecao: quem comprou ha pouco e ainda nao pediu';
  perform fn_create_order(jsonb_build_object('customer_id',c_rec,'week_id',v_ant,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens));
  perform fn_create_order(jsonb_build_object('customer_id',c_velho,'week_id',v_velha,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens));
  insert into customer_weeks (customer_id, week_id, order_status) values
    (c_skip, v_ant, 'skip'), (c_ja, v_w, 'skip');
  perform fn_create_order(jsonb_build_object('customer_id',c_ja,'week_id',v_ant,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens));
  n := fn_preencher_aguardando(v_w);
  perform assert_eq(n >= 2, true, 'preencheu alguem');
  perform assert_eq((select order_status from customer_weeks where customer_id = c_rec and week_id = v_w),
                    'aguardando_selecao'::order_status, 'comprou semana passada: aguardando');
  perform assert_eq((select order_status from customer_weeks where customer_id = c_skip and week_id = v_w),
                    'aguardando_selecao'::order_status, 'deu Skip semana passada: aguardando');
  perform assert_eq((select count(*)::int from customer_weeks where customer_id = c_velho and week_id = v_w), 0,
                    'comprou ha 6 semanas: fica de fora');
  perform assert_eq((select order_status from customer_weeks where customer_id = c_ja and week_id = v_w),
                    'skip'::order_status, 'quem ja decidiu nao e sobrescrito');
  perform assert_eq(fn_preencher_aguardando(v_w), 0, 'rodar de novo nao duplica');
  perform assert_eq(fn_preencher_aguardando(v_velha), 0, 'semana que terminou nao ganha linha');
  r := fn_create_order(jsonb_build_object('customer_id',c_rec,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens));
  perform assert_eq((select order_status from customer_weeks where customer_id = c_rec and week_id = v_w),
                    'renovacao'::order_status, 'pediu: sai de aguardando e vira Renovacao');

  raise notice 'dispensar da semana (11/12/2026): sai de Aguardando e nao volta no preenchimento';
  r := fn_dispensar_da_semana(c_skip, v_w);
  perform assert_eq((r->>'dispensado')::boolean, true, 'dispensou');
  perform assert_eq((select count(*)::int from customer_weeks where customer_id = c_skip and week_id = v_w), 0,
                    'linha saiu do quadro');
  perform fn_preencher_aguardando(v_w);
  perform assert_eq((select count(*)::int from customer_weeks where customer_id = c_skip and week_id = v_w), 0,
                    'abrir a Semana de novo NAO traz de volta');
  perform assert_eq((select count(*)::int from audit_log where entity_id = c_skip
                      and action = 'dispensado_da_semana'), 1, 'audit_log');
  perform assert_eq((fn_dispensar_da_semana(c_skip, v_w)->>'dispensado')::boolean, false,
                    'de novo: nada a fazer, sem erro');
  begin
    perform fn_dispensar_da_semana(c_rec, v_w);
    raise exception 'FALHOU: dispensou quem tem pedido';
  exception when sqlstate 'LB409' then raise notice '  ok  quem pediu nao se dispensa';
  end;
  r := fn_create_order(jsonb_build_object('customer_id',c_skip,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens));
  perform assert_eq((select order_status from customer_weeks where customer_id = c_skip and week_id = v_w)
                    in ('novo_pedido'::order_status, 'renovacao'::order_status), true,
                    'dispensa nao barra pedido: pediu, volta ao quadro');

  raise notice 'apagar: so o Administrador';
  select id into v_o from orders where customer_id = c_ap and week_id = v_w;
  begin
    perform fn_apagar_pedido(v_o);
    raise exception 'FALHOU: Operacao apagou pedido';
  exception when sqlstate 'LB403' then raise notice '  ok  Operacao nao apaga';
  end;

  perform set_config('request.jwt.claim.sub', v_adm::text, true);
  raise notice 'apagar: o pedido some de tudo e a semana volta ao que era';
  perform fn_apagar_pedido(v_o);
  perform assert_eq((select count(*)::int from orders where id = v_o), 0, 'pedido apagado');
  perform assert_eq((select count(*)::int from order_items where order_id = v_o), 0, 'itens apagados');
  perform assert_eq((select count(*)::int from customer_weeks where customer_id = c_ap and week_id = v_w), 0,
                    'sem outro pedido: a pessoa sai da semana');
  perform assert_eq((select jsonb_array_length(before->'items') from audit_log
                      where entity_id = v_o and action = 'apagado'), 1, 'copia com itens no audit_log');

  raise notice 'apagar um de dois: a pessoa continua, apontando para o outro';
  r := fn_create_order(jsonb_build_object('customer_id',c_dois,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens));
  v_o2 := (r->>'order_id')::uuid;
  select id into v_o from orders where customer_id = c_dois and week_id = v_w and id <> v_o2;
  perform fn_apagar_pedido(v_o);
  perform assert_eq((select order_id from customer_weeks where customer_id = c_dois and week_id = v_w),
                    v_o2, 'atalho aponta para o pedido que sobrou');
  perform assert_eq((select order_status from customer_weeks where customer_id = c_dois and week_id = v_w),
                    'novo_pedido'::order_status, 'status mantido');

  raise notice 'apagar pedido cancelado leva junto o Follow-up que ele abriu';
  r := fn_create_order(jsonb_build_object('customer_id',c_canc,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',v_itens));
  v_o := (r->>'order_id')::uuid;
  perform fn_cancelar_sem_pagamento(v_o, 'teste');
  select id into v_prox from weeks where starts_on = d_atual + 7;
  perform assert_eq((select order_status from customer_weeks where customer_id = c_canc and week_id = v_prox),
                    'follow_up'::order_status, 'cancelar abriu Follow-up');
  perform fn_apagar_pedido(v_o);
  perform assert_eq((select count(*)::int from customer_weeks
                      where customer_id = c_canc and week_id in (v_w, v_prox)), 0,
                    'apagado: nem Cancelamento nem Follow-up');

  raise notice 'OBSERVACAO, PARCERIA, AGUARDANDO E APAGAR OK';
end $ajustes$;

-- ------- resumo do pedido em blocos, na mensagem (10/12/2026)
-- Um Personalizado com Small e Large mandava "Personalizado · Small" e os
-- pratos numa linha só. O que se prende aqui é a FORMA: um bloco por
-- categoria e tamanho, na ordem da cozinha, um prato por linha.
do $resumo$
declare
  v_s uuid; v_l uuid; v_plan uuid; v_d uuid; v_w uuid; v_c uuid;
  r jsonb; v_o uuid; v_txt text; v_msg jsonb;
  nl text := chr(10);
begin
  select id into v_s    from sizes  where code = 'S';
  select id into v_l    from sizes  where code = 'L';
  select id into v_plan from plans  where name_en = 'TEST ORD';
  select id into v_d    from dishes where name_en = 'Dish ord';
  v_w := fn_ensure_week(fn_hoje_operacional());
  insert into customers (first_name, phone_e164) values ('Resumo', '+15556690001')
  returning id into v_c;

  r := fn_create_order(jsonb_build_object('customer_id',v_c,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,
    'items', jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',3))));
  v_o := (r->>'order_id')::uuid;

  -- o resto entra direto na tabela: o que se testa é a leitura, não o preço.
  -- O Large vem ANTES do Small na posição, e o breakfast antes de tudo.
  insert into order_items (order_id, item_type, size_id, qty, name_snapshot, category_snapshot, position) values
    (v_o, 'dish', v_s, 2, 'Panqueca',  'breakfast',  -2),
    (v_o, 'dish', v_l, 2, 'Lasanha',   'classico',   -1),
    (v_o, 'dish', v_s, 1, 'Feijoada',  'brasileiro', 50),
    (v_o, 'dish', v_s, 1, 'Strogonoff','classico',   51);
  update orders set kind = 'custom', plan_id = null where id = v_o;

  v_txt := fn_resumo_pedido(v_o, 'pt');
  perform assert_eq(
    split_part(v_txt, nl || nl, 1) ~ ('^🍽️ 4 MEALS SMALL' || nl), true,
    'primeiro bloco: classico Small, com a soma do bloco');
  perform assert_eq(
    split_part(v_txt, nl || nl, 2), '🍽️ 2 MEALS LARGE' || nl || '2    Lasanha',
    'Large em bloco proprio, depois do Small');
  perform assert_eq(
    split_part(v_txt, nl || nl, 3), '🍽️ 1 MEALS SMALL (BRASILEIRO)' || nl || '1    Feijoada',
    'brasileiro separado');
  perform assert_eq(
    split_part(v_txt, nl || nl, 4), '☕ 2 BREAKFAST SMALL' || nl || '2    Panqueca',
    'breakfast por ultimo');
  perform assert_eq(position('Strogonoff' in split_part(v_txt, nl || nl, 1)) > 0, true,
    'um prato por linha dentro do bloco');

  v_msg := fn_mensagem_pedido(v_o, 'pt');
  perform assert_eq(v_msg->'variaveis'->>'tamanho', 'Small + Large',
    'Personalizado diz os tamanhos que de fato pediu');
  perform assert_eq(v_msg->'variaveis'->>'resumo_pedido', v_txt, 'variavel {resumo_pedido}');
  perform assert_eq(position('{resumo_pedido}' in (v_msg->>'texto')) = 0
                    and position('MEALS LARGE' in (v_msg->>'texto')) > 0, true,
    'o template padrao usa o resumo');

  raise notice 'RESUMO DO PEDIDO OK';
end $resumo$;

-- ------- editar pedido lançado e alterar o valor à mão (10/12/2026)
do $edicao$
declare
  v_op uuid := gen_random_uuid(); v_adm uuid := gen_random_uuid();
  v_s uuid; v_plan uuid; v_d uuid; v_w uuid; v_c uuid; v_par uuid;
  r jsonb; v_o uuid; v_op2 uuid; o orders%rowtype;
  v_t10 int; v_t12 int; v_t15 int;
  itens10 jsonb; itens12 jsonb; itens15 jsonb;
  v_fat_antes int; v_rec_antes int;
begin
  insert into auth.users (id, email) values (v_op, 'edicao-op@teste.local'), (v_adm, 'edicao-adm@teste.local');
  update profiles set role = 'operacao', status = 'ativo' where id = v_op;
  update profiles set role = 'admin',    status = 'ativo' where id = v_adm;
  perform set_config('request.jwt.claim.sub', v_op::text, true);

  select id into v_s    from sizes  where code = 'S';
  select id into v_plan from plans  where name_en = 'TEST ORD';
  select id into v_d    from dishes where name_en = 'Dish ord';
  v_w := fn_ensure_week(fn_hoje_operacional());
  itens10 := jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',10));
  itens12 := jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',12));
  itens15 := jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',15));
  insert into customers (first_name, phone_e164, status) values ('Edicao', '+15556700001', 'ativo')
  returning id into v_c;

  r := fn_create_order(jsonb_build_object('customer_id',v_c,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',itens10));
  v_o := (r->>'order_id')::uuid;
  v_t10 := (select total_cents from orders where id = v_o);

  raise notice 'editar: acrescentar pratos reprecifica e mantém o código';
  r := fn_editar_pedido(v_o, jsonb_build_object('kind','plan','plan_id',v_plan,'size_id',v_s,'items',itens12));
  select * into o from orders where id = v_o;
  v_t12 := o.total_cents;
  perform assert_eq(o.code, r->>'code', 'mesmo código');
  perform assert_eq(v_t12 > v_t10, true, 'total subiu com 2 extras');
  perform assert_eq(v_t12, (fn_price_order('plan', v_plan, v_s, null, 'delivery', itens12)->>'total_cents')::int,
                    'total é o do servidor');
  perform assert_eq((select sum(qty)::int from order_items where order_id = v_o and item_type = 'dish'), 12,
                    'itens trocados');
  perform assert_eq(o.payment_status, 'aguardando_pagamento'::payment_status, 'sem pagamento, nada muda');
  perform assert_eq(o.edited_by, v_op, 'quem editou');

  raise notice 'editar pedido PAGO: a diferença fica a receber (parcial)';
  update orders set payment_status = 'confirmado', confirmed_at = now() where id = v_o;
  select faturado_cents, a_receber_cents into v_fat_antes, v_rec_antes from v_week_summary where week_id = v_w;
  r := fn_editar_pedido(v_o, jsonb_build_object('kind','plan','plan_id',v_plan,'size_id',v_s,'items',itens15));
  select * into o from orders where id = v_o;
  v_t15 := o.total_cents;
  perform assert_eq(o.payment_status, 'parcial'::payment_status, 'virou parcial');
  perform assert_eq(o.paid_amount_cents, v_t12, 'o pago é o total de antes');
  perform assert_eq((r->>'a_receber_cents')::int, v_t15 - v_t12, 'a receber é a diferença');
  perform assert_eq((select faturado_cents from v_week_summary where week_id = v_w), v_fat_antes,
                    'o que já foi pago continua no faturado');
  perform assert_eq((select a_receber_cents from v_week_summary where week_id = v_w),
                    v_rec_antes + (v_t15 - v_t12), 'só a diferença entra no a receber');

  raise notice 'parcial não se cancela (já entrou dinheiro)';
  begin
    perform fn_cancelar_sem_pagamento(v_o, 'teste');
    raise exception 'FALHOU: cancelou pedido com pagamento parcial';
  exception when sqlstate 'LB409' then raise notice '  ok  recusado';
  end;

  raise notice 'voltar para menos itens: segue confirmado (troco é estorno)';
  perform fn_editar_pedido(v_o, jsonb_build_object('kind','plan','plan_id',v_plan,'size_id',v_s,'items',itens10));
  select * into o from orders where id = v_o;
  perform assert_eq(o.payment_status, 'confirmado'::payment_status, 'confirmado de novo');

  raise notice 'pedido vazio e cancelado não se editam';
  begin
    perform fn_editar_pedido(v_o, jsonb_build_object('kind','plan','plan_id',v_plan,'size_id',v_s,'items','[]'::jsonb));
    raise exception 'FALHOU: editou para vazio';
  exception when sqlstate 'LB400' then raise notice '  ok  vazio recusado';
  end;

  raise notice 'alterar valor: só o Administrador';
  r := fn_create_order(jsonb_build_object('customer_id',v_c,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',itens10));
  v_op2 := (r->>'order_id')::uuid;
  begin
    perform fn_definir_valor_pedido(v_op2, 9900, 'desconto');
    raise exception 'FALHOU: Operação alterou valor';
  exception when sqlstate 'LB403' then raise notice '  ok  Operação recusada';
  end;

  perform set_config('request.jwt.claim.sub', v_adm::text, true);
  perform fn_definir_valor_pedido(v_op2, 9900, '  cupom de 10%  ');
  select * into o from orders where id = v_op2;
  perform assert_eq(o.total_cents, 9900, 'total é o digitado');
  perform assert_eq(o.commercial_value_cents, v_t10, 'o calculado continua guardado');
  perform assert_eq(o.total_override_at is not null, true, 'marcado como alterado');
  perform assert_eq(o.total_override_by, v_adm, 'quem alterou');
  perform assert_eq(o.total_override_reason, 'cupom de 10%', 'motivo sem espaço nas pontas');
  perform assert_eq((select count(*)::int from audit_log where entity_id = v_op2 and action = 'valor_alterado'), 1,
                    'audit_log');

  raise notice 'editar os itens desfaz o valor alterado (valia para o pedido de antes)';
  r := fn_editar_pedido(v_op2, jsonb_build_object('kind','plan','plan_id',v_plan,'size_id',v_s,'items',itens12));
  select * into o from orders where id = v_op2;
  perform assert_eq((r->>'valor_alterado_removido')::boolean, true, 'avisa que removeu');
  perform assert_eq(o.total_override_at is null and o.total_cents = v_t12, true, 'volta ao calculado');

  raise notice 'voltar ao calculado: valor nulo, ou igual ao calculado, não marca';
  raise notice 'valor diferente do calculado exige motivo (11/12/2026)';
  begin
    perform fn_definir_valor_pedido(v_op2, 5000, '   ');
    raise exception 'FALHOU: alterou valor sem motivo';
  exception when sqlstate 'LB400' then raise notice '  ok  sem motivo, recusado';
  end;
  perform fn_definir_valor_pedido(v_op2, 5000, 'acerto');
  perform fn_definir_valor_pedido(v_op2, null, null);
  select * into o from orders where id = v_op2;
  perform assert_eq(o.total_override_at is null and o.total_cents = v_t12, true, 'nulo volta ao calculado');
  perform fn_definir_valor_pedido(v_op2, v_t12, null);
  perform assert_eq((select total_override_at from orders where id = v_op2) is null, true,
                    'igual ao calculado não acende o aviso');

  raise notice 'parceria: não tem valor a alterar, e agora se cancela';
  r := fn_create_order(jsonb_build_object('customer_id',v_c,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',itens10,'is_partnership',true));
  v_par := (r->>'order_id')::uuid;
  begin
    perform fn_definir_valor_pedido(v_par, 100, null);
    raise exception 'FALHOU: alterou valor de parceria';
  exception when sqlstate 'LB409' then raise notice '  ok  recusado';
  end;
  perform fn_cancelar_sem_pagamento(v_par, 'teste');
  perform assert_eq((select canceled_at is not null from orders where id = v_par), true,
                    'parceria cancelada');

  raise notice 'EDITAR PEDIDO E VALOR OK';
end $edicao$;

-- ------- cupom de desconto (10/12/2026)
-- Desconta das refeições (parte tributável) e o tax vem DEPOIS, sobre o
-- valor com desconto. Delivery e adicionais ficam cheios. O que se prende é
-- a FÓRMULA, com os números saindo do próprio preço calculado.
do $cupom$
declare
  v_s uuid; v_plan uuid; v_d uuid; v_w uuid; v_c uuid;
  itens jsonb; base jsonb; com jsonb; r jsonb; o orders%rowtype;
  v_tax numeric;
begin
  select id into v_s    from sizes  where code = 'S';
  select id into v_plan from plans  where name_en = 'TEST ORD';
  select id into v_d    from dishes where name_en = 'Dish ord';
  v_w := fn_ensure_week(fn_hoje_operacional());
  itens := jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',10));
  -- cupons DO LINK (link_enabled): desde 11/12/2026 o desconto nasce interno
  insert into coupons (code, percent_off, link_enabled) values ('TESTE10', 10, true);
  insert into coupons (code, amount_off_cents, link_enabled) values
    ('TESTEFIXO', 1500, true), ('TESTEMUITO', 99999999, true);
  insert into coupons (code, percent_off, active, link_enabled) values ('TESTEOFF', 50, false, true);

  base := fn_price_order('plan', v_plan, v_s, null, 'delivery', itens);
  v_tax := (base->>'tax_rate')::numeric;

  raise notice 'percentual: desconta das refeições e refaz o tax';
  com := fn_aplicar_cupom(base, '  teste10 ');
  perform assert_eq((com->>'discount_cents')::int,
                    round((base->>'taxable_cents')::int * 0.10)::int, 'desconto = 10% do tributável');
  perform assert_eq((com->>'tax_cents')::int,
                    round(((base->>'taxable_cents')::int - (com->>'discount_cents')::int) * v_tax)::int,
                    'tax sobre o valor com desconto');
  perform assert_eq((com->>'delivery_cents')::int, (base->>'delivery_cents')::int, 'delivery cheio');
  perform assert_eq((com->>'total_cents')::int,
                    (com->>'taxable_cents')::int + (com->>'tax_cents')::int
                    + (com->>'delivery_cents')::int + (com->>'non_taxable_cents')::int,
                    'total fecha');
  perform assert_eq(com->>'coupon_code', 'TESTE10', 'código normalizado');

  raise notice 'valor fixo, e nunca passa do tributável';
  com := fn_aplicar_cupom(base, 'testefixo');
  perform assert_eq((com->>'discount_cents')::int, 1500, 'desconto fixo');
  com := fn_aplicar_cupom(base, 'TESTEMUITO');
  perform assert_eq((com->>'discount_cents')::int, (base->>'taxable_cents')::int,
                    'desconto limitado às refeições');
  perform assert_eq((com->>'total_cents')::int,
                    (base->>'delivery_cents')::int + (base->>'non_taxable_cents')::int,
                    'sobra só delivery e adicionais');

  raise notice 'sem código: preço igual; código desligado ou inexistente: erro';
  perform assert_eq((fn_aplicar_cupom(base, '')->>'total_cents')::int, (base->>'total_cents')::int,
                    'sem cupom não muda');
  begin
    perform fn_aplicar_cupom(base, 'TESTEOFF');
    raise exception 'FALHOU: cupom desligado valeu';
  exception when sqlstate 'LB425' then raise notice '  ok  desligado recusado';
  end;
  begin
    perform fn_aplicar_cupom(base, 'NAOEXISTE');
    raise exception 'FALHOU: cupom inexistente valeu';
  exception when sqlstate 'LB425' then raise notice '  ok  inexistente recusado';
  end;

  raise notice 'o pedido guarda o cupom, e a prévia dá o mesmo número';
  insert into customers (first_name, phone_e164, status) values ('Cupom', '+15556710001', 'ativo')
  returning id into v_c;
  r := fn_create_order(jsonb_build_object('customer_id',v_c,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',itens,'coupon_code','teste10'));
  select * into o from orders where id = (r->>'order_id')::uuid;
  perform assert_eq(o.coupon_code, 'TESTE10', 'snapshot do código');
  perform assert_eq(o.discount_cents, round((base->>'taxable_cents')::int * 0.10)::int, 'desconto gravado');
  perform assert_eq(o.total_cents,
    (rpc_precificar(jsonb_build_object('kind','plan','plan_id',v_plan,'size_id',v_s,
      'items',itens,'coupon_code','TESTE10'))->>'total_cents')::int, 'prévia = pedido');

  raise notice 'editar sem o código tira o desconto';
  perform fn_editar_pedido(o.id, jsonb_build_object('kind','plan','plan_id',v_plan,'size_id',v_s,'items',itens));
  select * into o from orders where id = o.id;
  perform assert_eq(o.discount_cents = 0 and o.coupon_code is null
                    and o.total_cents = (base->>'total_cents')::int, true, 'voltou ao cheio');

  raise notice 'CUPOM OK';
end $cupom$;

-- ------- trocar de rota (11/12/2026)
do $rota$
declare
  v_op uuid := gen_random_uuid(); v_coz uuid := gen_random_uuid();
  v_w uuid; v_plan uuid; v_s uuid; v_d uuid; v_c uuid; v_o uuid; v_r1 uuid; v_r2 uuid; r jsonb;
begin
  insert into auth.users (id, email) values (v_op, 'rota-op@teste.local'), (v_coz, 'rota-coz@teste.local');
  update profiles set role = 'operacao', status = 'ativo' where id = v_op;
  update profiles set role = 'cozinha',  status = 'ativo' where id = v_coz;
  perform set_config('request.jwt.claim.sub', v_op::text, true);

  select id into v_s    from sizes  where code = 'S';
  select id into v_plan from plans  where name_en = 'TEST ORD';
  select id into v_d    from dishes where name_en = 'Dish ord';
  insert into routes (name, position) values ('Rota Teste A', 90), ('Rota Teste B', 91);
  select id into v_r1 from routes where name = 'Rota Teste A';
  select id into v_r2 from routes where name = 'Rota Teste B';
  insert into customers (first_name, phone_e164, status, route_id)
    values ('Troca Rota', '+15556719931', 'ativo', v_r1) returning id into v_c;
  v_w := fn_ensure_week(fn_hoje_operacional());
  r := fn_create_order(jsonb_build_object('customer_id',v_c,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',
    jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',10))));
  v_o := (r->>'order_id')::uuid;
  update orders set delivery_seq = 3 where id = v_o;

  raise notice 'trocar de rota: muda o cadastro e a parada vai para o FIM da rota nova';
  r := fn_definir_rota(v_c, v_r2);
  perform assert_eq((r->>'mudou')::boolean, true, 'mudou');
  perform assert_eq((select route_id from customers where id = v_c), v_r2, 'rota nova no cadastro');
  perform assert_eq((select delivery_seq from orders where id = v_o) is null, true,
                    'posição da rota velha zerada: vai para o fim');
  perform assert_eq((fn_definir_rota(v_c, v_r2)->>'mudou')::boolean, false, 'mesma rota: nada muda');
  perform assert_eq((select count(*)::int from audit_log where entity_id = v_c and action = 'rota_trocada'), 1,
                    'audit_log');

  update routes set active = false where id = v_r1;
  begin
    perform fn_definir_rota(v_c, v_r1);
    raise exception 'FALHOU: aceitou rota desativada';
  exception when sqlstate 'LB404' then raise notice '  ok  rota desativada recusada';
  end;

  perform set_config('request.jwt.claim.sub', v_coz::text, true);
  begin
    perform fn_definir_rota(v_c, null);
    raise exception 'FALHOU: Cozinha trocou rota';
  exception when sqlstate 'LB403' then raise notice '  ok  Cozinha não troca rota';
  end;
  perform set_config('request.jwt.claim.sub', '', true);

  raise notice 'TROCAR ROTA OK';
end $rota$;

-- ------- descontos internos, com motivo (11/12/2026)
do $desconto$
declare
  v_op uuid := gen_random_uuid();
  v_s uuid; v_plan uuid; v_d uuid; v_w uuid; v_c uuid;
  itens jsonb; base jsonb; r jsonb; o orders%rowtype;
begin
  insert into auth.users (id, email) values (v_op, 'desconto-op@teste.local');
  update profiles set role = 'operacao', status = 'ativo' where id = v_op;
  perform set_config('request.jwt.claim.sub', v_op::text, true);

  select id into v_s    from sizes  where code = 'S';
  select id into v_plan from plans  where name_en = 'TEST ORD';
  select id into v_d    from dishes where name_en = 'Dish ord';
  v_w := fn_ensure_week(fn_hoje_operacional());
  itens := jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',10));
  insert into coupons (code, description, percent_off) values ('INDICACAOT', 'Indicação', 15);
  perform assert_eq((select link_enabled from coupons where code = 'INDICACAOT'), false,
                    'desconto novo nasce interno');
  insert into customers (first_name, phone_e164, status) values ('Desconto', '+15556729901', 'ativo')
    returning id into v_c;
  base := fn_price_order('plan', v_plan, v_s, null, 'delivery', itens);

  raise notice 'desconto interno: a equipe aplica, e o motivo é obrigatório';
  perform assert_eq((fn_aplicar_cupom(base, 'indicacaot')->>'discount_cents')::int,
                    round((base->>'taxable_cents')::int * 0.15)::int, 'equipe aplica o interno');
  begin
    perform fn_create_order(jsonb_build_object('customer_id',v_c,'week_id',v_w,'kind','plan',
      'plan_id',v_plan,'size_id',v_s,'items',itens,'coupon_code','INDICACAOT','discount_reason','  '));
    raise exception 'FALHOU: desconto interno sem motivo';
  exception when sqlstate 'LB400' then raise notice '  ok  sem motivo, recusado';
  end;
  r := fn_create_order(jsonb_build_object('customer_id',v_c,'week_id',v_w,'kind','plan',
    'plan_id',v_plan,'size_id',v_s,'items',itens,'coupon_code','INDICACAOT',
    'discount_reason','  indicou a vizinha  '));
  select * into o from orders where id = (r->>'order_id')::uuid;
  perform assert_eq(o.discount_reason, 'indicou a vizinha', 'motivo gravado, sem espaço nas pontas');
  perform assert_eq(o.coupon_code, 'INDICACAOT', 'qual desconto');
  perform assert_eq(o.discount_cents > 0, true, 'desconto no pedido');

  raise notice 'editar sem desconto tira o motivo junto; com, exige de novo';
  perform fn_editar_pedido(o.id, jsonb_build_object('kind','plan','plan_id',v_plan,'size_id',v_s,'items',itens));
  select * into o from orders where id = o.id;
  perform assert_eq(o.discount_reason is null and o.discount_cents = 0, true, 'sem desconto, sem motivo');
  begin
    perform fn_editar_pedido(o.id, jsonb_build_object('kind','plan','plan_id',v_plan,'size_id',v_s,
      'items',itens,'coupon_code','INDICACAOT'));
    raise exception 'FALHOU: editou com desconto interno sem motivo';
  exception when sqlstate 'LB400' then raise notice '  ok  editar também exige';
  end;

  raise notice 'no link (sem equipe), o desconto interno não existe';
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform fn_aplicar_cupom(base, 'INDICACAOT');
    raise exception 'FALHOU: link usou desconto interno';
  exception when sqlstate 'LB425' then raise notice '  ok  link recusa, como código errado';
  end;
  insert into coupons (code, percent_off, link_enabled) values ('LINKT', 10, true);
  perform assert_eq((fn_aplicar_cupom(base, 'LINKT')->>'discount_cents')::int > 0, true,
                    'cupom do link continua valendo no link');

  raise notice 'DESCONTOS OK';
end $desconto$;

rollback;
