-- LifeBox · CRM, etapa 3: envios automáticos (rotinas, ritmo, variação, cobrança)
-- Ref: docs/PLANO-CRM-ETAPA3.md · migration 20261231120000
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/envios_test.sql
--
-- Monta a própria massa e desfaz no fim (begin … rollback). Semana de 2031,
-- telefones +1555. Ritmo, janela, endereço do site e webhook são cadastro da
-- cliente: o teste fixa os seus no começo e o rollback devolve os dela.
--
-- O relógio (`fn_envio_tick`) olha o sistema inteiro. No Supabase ele também
-- enxerga as rodadas de verdade, então a do teste nasce com o horário mais
-- antigo possível (é a primeira da fila), e o envio de verdade do último
-- minuto é empurrado para trás DENTRO da transação, para o intervalo global
-- não segurar o teste. Nada disso sobrevive ao rollback, e o pg_net só manda
-- o que foi gravado: o pedido de envio volta junto.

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

create or replace function assert_erro(p_sql text, p_code text, p_what text)
returns void language plpgsql as $fn$
begin
  execute p_sql;
  raise exception 'FALHOU %: esperava erro %, passou', p_what, p_code;
exception when others then
  if sqlstate <> p_code then
    raise exception 'FALHOU %: esperava %, veio % (%)', p_what, p_code, sqlstate, sqlerrm;
  end if;
  raise notice '  ok  % recusado com %', p_what, p_code;
end $fn$;

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('e3e3e3e3-0000-0000-0000-000000000001', 'admin@envios.test', now(),
   '{"full_name":"Admin Envios","role":"admin"}'::jsonb),
  ('e3e3e3e3-0000-0000-0000-000000000002', 'op@envios.test', now(),
   '{"full_name":"Op Envios","role":"operacao"}'::jsonb),
  ('e3e3e3e3-0000-0000-0000-000000000003', 'cozinha@envios.test', now(),
   '{"full_name":"Cozinha Envios","role":"cozinha"}'::jsonb);

-- o ritmo do teste: o dia inteiro aberto, e o site e o webhook preenchidos
update settings set value = '{"atraso_min_seg": 60, "atraso_max_seg": 300, "lote": 2, "pausa_min": 30, "inicio": "00:00", "fim": "24:00"}'
 where key = 'wa_envio_ritmo';
update settings set value = '"https://zzt.example"' where key = 'site_url';
insert into settings (key, value) values ('webhook_wa_enviar', '"https://zzt.example/envio"')
on conflict (key) do update set value = excluded.value;
-- o envio de verdade do último minuto não segura o relógio do teste
update wa_disparo_itens set enviado_em = enviado_em - interval '1 hour'
 where status = 'enviado' and enviado_em > now() - interval '10 minutes';

create temp table _f (k text primary key, id uuid) on commit drop;
grant all on _f to authenticated;

do $t$
declare v uuid; v_menu uuid := (select id from menus order by cycle_position limit 1);
  v_plano uuid; v_tam uuid := (select id from sizes order by position limit 1);
  n text;
begin
  insert into weeks (iso_code, starts_on, ends_on, menu_id, cutoff_at)
  values ('2031-W10', date '2031-03-03', date '2031-03-09', v_menu,
          timestamp '2031-03-06 18:00' at time zone 'America/New_York')
  returning id into v;
  insert into _f values ('w', v);
  insert into weeks (iso_code, starts_on, ends_on, menu_id, cutoff_at)
  values ('2031-W11', date '2031-03-10', date '2031-03-16', v_menu,
          timestamp '2031-03-13 18:00' at time zone 'America/New_York')
  returning id into v;
  insert into _f values ('w2', v);
  insert into plans (name_pt, name_en, meals_qty, breakfasts_qty)
    values ('ZZT Envios', 'ZZT Envios', 5, 0) returning id into v_plano;
  insert into _f values ('plano', v_plano);

  -- A, B, C e D em Aguardando seleção; E também, mas falando com a equipe
  foreach n in array array['A', 'B', 'C', 'D', 'E'] loop
    insert into customers (first_name, last_name, phone_e164, status)
    values ('Zzt' || n, 'Envio', '+1555559770' || (ascii(n) - 64), 'ativo') returning id into v;
    insert into _f values ('c' || n, v);
    insert into customer_weeks (customer_id, week_id, order_status)
    values (v, (select id from _f where k = 'w'), 'aguardando_selecao');
  end loop;
  update customers set wa_sem_envios_at = now() where id = (select id from _f where k = 'cD');
  perform fn_wa_receber(jsonb_build_object('jid', '15555597705@s.whatsapp.net',
                                           'provider_id', 'ENV-IN-E', 'body', 'oi'));
  update wa_conversations set state = 'atendimento', last_team_at = now()
   where phone_e164 = '+15555597705';
end $t$;

-- ============================================================ textos
do $t$
declare b text := E'Oi, {nome}! O menu está no ar: {link_cardapio}\nFecha {fechamento}.';
begin
  raise notice 'variação: a IA reescreve, o banco confere antes de aceitar';
  perform assert_eq(fn_envio_variacao_valida(b,
    E'{nome}, o cardápio novo chegou 💚 Escolhe aqui: {link_cardapio}\nO pedido fecha {fechamento}.'),
    true, 'mesma ideia, mesmas variaveis: aceita');
  perform assert_eq(fn_envio_variacao_valida(b, 'Oi! O menu está no ar: {link_cardapio}. Fecha {fechamento}.'),
    false, 'sumiu o {nome}: recusa');
  perform assert_eq(fn_envio_variacao_valida(b, 'Oi, {nome}! Menu no ar: {link_cardapio} {semana}. Fecha {fechamento}.'),
    false, 'variavel nova: recusa');
  perform assert_eq(fn_envio_variacao_valida(b, 'Oi, {nome}! Menu no ar, com 10% de desconto: {link_cardapio}. Fecha {fechamento}.'),
    false, 'numero inventado: recusa');
  perform assert_eq(fn_envio_variacao_valida(b, 'Oi, {nome}! Menu no ar por $9: {link_cardapio}. Fecha {fechamento}.'),
    false, 'preco inventado: recusa');
  perform assert_eq(fn_envio_variacao_valida(b, 'Oi, {nome}! Menu: {link_cardapio} e https://outro.site. Fecha {fechamento}.'),
    false, 'link inventado: recusa');
  perform assert_eq(fn_envio_variacao_valida(b, 'Oi, {Nome}! {nome} menu: {link_cardapio}. Fecha {fechamento}.'),
    false, 'chave solta: recusa');
  perform assert_eq(fn_envio_variacao_valida(b, '{nome} {link_cardapio} {fechamento}'),
    false, 'curta demais: recusa');

  raise notice 'texto: variável vazia some sem deixar linha em branco dobrada';
  perform assert_eq(fn_envio_render(E'Oi, {nome}!\n\n{instrucoes_pagamento}\n\nAté!',
                                    '{"nome": "Ana", "instrucoes_pagamento": ""}'),
                    E'Oi, Ana!\n\nAté!', 'render');
  perform assert_eq(fn_envio_quando(timestamp '2031-03-06 18:00' at time zone 'America/New_York',
                                    'America/New_York', true),
                    'quinta (06/03) às 6 PM', 'fechamento como a LifeBox escreve');
  perform assert_eq(fn_envio_quando(timestamp '2031-03-06 18:30' at time zone 'America/New_York',
                                    'America/New_York', true),
                    'quinta (06/03) às 6:30 PM', 'com minutos');
  perform assert_eq(fn_envio_variaveis('lembrete', (select id from _f where k = 'w'),
                                       (select id from _f where k = 'cA'), null)->>'link_pedido',
                    'https://zzt.example/pedido', 'link do pedido sai do endereco do site');
  perform assert_eq(fn_envio_variaveis('lembrete', (select id from _f where k = 'w'),
                                       (select id from _f where k = 'cA'), null)->>'data_entrega',
                    'domingo (09/03)', 'data de entrega no dia certo, sem cair no sabado');
end $t$;

-- ===================================================== cadastro da tela
do $t$
begin
  raise notice 'tela: só o Administrador muda rotina e ritmo';
  perform set_config('request.jwt.claim.sub', 'e3e3e3e3-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_erro($$select fn_envio_salvar_rotina('menu', true, '{1}', '10:00', 'Oi, {nome}! Menu: {link_cardapio}')$$,
                      'LB403', 'Operacao salvando rotina');
  perform assert_erro($$select fn_envio_salvar_ritmo('{"atraso_min_seg":60,"atraso_max_seg":300,"lote":30,"pausa_min":30,"inicio":"09:00","fim":"20:00"}')$$,
                      'LB403', 'Operacao salvando ritmo');
  reset role;

  perform set_config('request.jwt.claim.sub', 'e3e3e3e3-0000-0000-0000-000000000001', true);
  set local role authenticated;
  perform assert_erro($$select fn_envio_salvar_rotina('menu', false, '{1}', '10:00', 'Oi, {nome}! Seu pedido {numero_pedido}')$$,
                      'LB400', 'variavel da cobranca no menu');
  perform assert_erro($$select fn_envio_salvar_rotina('lembrete', true, '{}', '10:00', 'Oi, {nome}! Escolha: {link_pedido}')$$,
                      'LB400', 'ligar sem dia nenhum');
  perform assert_erro($$select fn_envio_salvar_ritmo('{"atraso_min_seg":30,"atraso_max_seg":300,"lote":30,"pausa_min":30,"inicio":"09:00","fim":"20:00"}')$$,
                      'LB400', 'intervalo abaixo de 1 minuto');
  perform assert_erro($$select fn_envio_salvar_ritmo('{"atraso_min_seg":300,"atraso_max_seg":60,"lote":30,"pausa_min":30,"inicio":"09:00","fim":"20:00"}')$$,
                      'LB400', 'maximo menor que o minimo');
  perform assert_erro($$select fn_envio_salvar_ritmo('{"atraso_min_seg":60,"atraso_max_seg":300,"lote":30,"pausa_min":30,"inicio":"20:00","fim":"09:00"}')$$,
                      'LB400', 'janela invertida');
  perform assert_erro($$select fn_envio_salvar_ritmo('{"atraso_min_seg":60,"atraso_max_seg":300,"lote":30,"pausa_min":30,"inicio":"09:00","fim":"20:00","site_url":"http://x.com"}')$$,
                      'LB400', 'site sem https');
  -- sem o endereço do site, ligar rotina com link recusa
  perform fn_envio_salvar_ritmo('{"atraso_min_seg":60,"atraso_max_seg":300,"lote":2,"pausa_min":30,"inicio":"00:00","fim":"23:59","site_url":""}');
  perform assert_erro($$select fn_envio_salvar_rotina('menu', true, '{1}', '10:00', 'Oi, {nome}! Menu: {link_cardapio}')$$,
                      'LB400', 'ligar com link e sem endereco do site');
  -- rotina marcada para depois do fim da janela nunca sairia: recusa ao ligar
  perform fn_envio_salvar_ritmo('{"atraso_min_seg":60,"atraso_max_seg":300,"lote":2,"pausa_min":30,"inicio":"09:00","fim":"20:00","site_url":"https://zzt.example/"}');
  perform assert_erro($$select fn_envio_salvar_rotina('lembrete', true, '{2}', '20:30', 'Oi, {nome}! Escolha: {link_pedido}')$$,
                      'LB400', 'rotina depois do fim da janela');
  perform fn_envio_salvar_ritmo('{"atraso_min_seg":60,"atraso_max_seg":300,"lote":2,"pausa_min":30,"inicio":"00:00","fim":"23:59","site_url":"https://zzt.example/"}');
  perform fn_envio_salvar_rotina('lembrete', false, '{4,2,2}', '11:30', E'Oi, {nome}! Lembrete: {link_pedido}\nFecha {fechamento}.');
  reset role;
  perform assert_eq((select value->>'site_url' from settings where key = 'wa_envio_ritmo'), null::text,
                    'o site nao mora no ritmo');
  perform assert_eq((select value #>> '{}' from settings where key = 'site_url'), 'https://zzt.example',
                    'endereco do site sem a barra do fim');
  perform assert_eq((select dias from wa_rotinas where key = 'lembrete'), '{2,4}'::int[], 'dias sem repeticao, em ordem');
  perform assert_eq((select count(*)::int from audit_log where action = 'envio_rotina_lembrete'
                       and user_id = 'e3e3e3e3-0000-0000-0000-000000000001'), 1, 'fica registrado quem mudou');
  -- o teste volta ao dia inteiro aberto
  update settings set value = '{"atraso_min_seg": 60, "atraso_max_seg": 300, "lote": 2, "pausa_min": 30, "inicio": "00:00", "fim": "24:00"}'
   where key = 'wa_envio_ritmo';
end $t$;

-- =========================================================== a rodada
do $t$
declare v_d uuid; v_rows int; r jsonb;
begin
  raise notice 'rodada: a fila nasce com quem recebe, e quem fica de fora diz por quê';
  v_d := fn_envio_criar('lembrete', (select id from _f where k = 'w'), null);
  insert into _f values ('d', v_d);
  perform assert_eq((select count(*)::int from wa_disparo_itens where disparo_id = v_d and status = 'na_fila'),
                    3, 'A, B e C na fila');
  perform assert_eq((select motivo from wa_disparo_itens where disparo_id = v_d
                       and customer_id = (select id from _f where k = 'cD')),
                    'pediu para não receber', 'D pediu para nao receber');
  perform assert_eq((select motivo from wa_disparo_itens where disparo_id = v_d
                       and customer_id = (select id from _f where k = 'cE')),
                    'está falando com a equipe', 'E esta em atendimento');
  perform assert_eq(fn_envio_criar('lembrete', (select id from _f where k = 'w'), null), null::uuid,
                    'a rotina roda uma vez por dia');
  -- ordem fixa e o primeiro da fila do sistema, para o teste saber quem sai
  update wa_disparo_itens set ordem = case customer_id
      when (select id from _f where k = 'cA') then 1 when (select id from _f where k = 'cB') then 2
      when (select id from _f where k = 'cC') then 3 else 9 end
   where disparo_id = v_d;
  update wa_disparos set proximo_em = timestamptz '2000-01-01', created_at = timestamptz '2000-01-01'
   where id = v_d;

  raise notice 'rodada: sem o texto reescrito, a fila espera em vez de mandar o igual';
  r := fn_envio_tick();
  perform assert_eq((select count(*)::int from wa_disparo_itens where disparo_id = v_d and status = 'enviado'),
                    0, 'nada saiu sem a variacao');

  raise notice 'variação: o n8n pede uma vez, e volta';
  perform assert_eq((select count(*)::int from fn_envio_textos_pendentes(50) t
                      where t.item_id in (select id from wa_disparo_itens where disparo_id = v_d)),
                    3, 'pede a variacao de A, B e C');
  perform assert_eq((select count(*)::int from fn_envio_textos_pendentes(50) t
                      where t.item_id in (select id from wa_disparo_itens where disparo_id = v_d)),
                    0, 'e nao pede de novo logo em seguida');
  perform assert_eq(fn_envio_definir_variacao(
      (select id from wa_disparo_itens where disparo_id = v_d and ordem = 1),
      E'{nome}, não esquece de escolher seus pratos 😊 {link_pedido}\nO pedido fecha {fechamento}.'),
    true, 'variacao de A aceita');
  perform assert_eq(fn_envio_definir_variacao(
      (select id from wa_disparo_itens where disparo_id = v_d and ordem = 2),
      E'{nome}, escolhe já! {link_pedido}\nFecha {fechamento}.'), true, 'variacao de B aceita');
  perform assert_eq(fn_envio_definir_variacao(
      (select id from wa_disparo_itens where disparo_id = v_d and ordem = 3),
      'Oi! Escolha seus pratos: {link_pedido}'), false, 'variacao de C recusada (sumiu o nome)');

  raise notice 'rodada: sai UMA, com o texto reescrito e as variáveis da pessoa';
  r := fn_envio_tick();
  perform assert_eq((select status from wa_disparo_itens where disparo_id = v_d and ordem = 1),
                    'enviado', 'A saiu');
  perform assert_eq((select count(*)::int from wa_disparo_itens where disparo_id = v_d and status = 'enviado'),
                    1, 'so uma por vez');
  perform assert_eq((select texto_enviado from wa_disparo_itens where disparo_id = v_d and ordem = 1),
                    E'ZztA, não esquece de escolher seus pratos 😊 https://zzt.example/pedido\nO pedido fecha quinta (06/03) às 6 PM.',
                    'texto com nome, link e fechamento');
  perform assert_eq((select m.author || '/' || m.status from wa_messages m
                       join wa_disparo_itens i on i.message_id = m.id
                      where i.disparo_id = v_d and i.ordem = 1),
                    'sistema/pendente', 'registrada antes de sair, como sistema');
  perform assert_eq((select state from wa_conversations where phone_e164 = '+15555597701'),
                    'recepcao'::wa_estado, 'envio automatico nao tira a conversa da Recepcao');
  perform assert_eq((select count(*)::int from leads where phone_e164 = '+15555597701'), 0,
                    'conversa aberta pelo sistema nao vira lead');
  if to_regclass('net.chamadas') is not null then
    execute $q$select count(*)::int from net.chamadas
                where body->>'message_id' = (select message_id::text from wa_disparo_itens
                                              where disparo_id = (select id from _f where k = 'd') and ordem = 1)$q$
       into v_rows;
    perform assert_eq(v_rows, 1, 'chamou o fluxo de envio');
  end if;
  perform assert_eq((select proximo_em between now() + interval '59 seconds' and now() + interval '301 seconds'
                       from wa_disparos where id = v_d), true, 'proximo entre 1 e 5 minutos');

  raise notice 'rodada: no minuto seguinte, o intervalo segura';
  update wa_disparos set proximo_em = timestamptz '2000-01-01' where id = v_d;
  r := fn_envio_tick();
  perform assert_eq(r->>'esperando', 'intervalo', 'intervalo global segura');

  raise notice 'rodada: quem fez o pedido no meio do caminho sai, e o lote fecha com pausa';
  update wa_disparo_itens set enviado_em = enviado_em - interval '10 minutes' where disparo_id = v_d;
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents)
  values ('ZZT-ENV-B', (select id from _f where k = 'cB'), (select id from _f where k = 'w'), 'plan',
          (select id from _f where k = 'plano'), (select id from sizes order by position limit 1), 6992);
  r := fn_envio_tick();
  perform assert_eq((select motivo from wa_disparo_itens where disparo_id = v_d and ordem = 2),
                    'já fez o pedido', 'B pulado: ja pediu');
  perform assert_eq((select status from wa_disparo_itens where disparo_id = v_d and ordem = 3),
                    'enviado', 'C saiu no mesmo minuto');
  perform assert_eq((select texto_enviado from wa_disparo_itens where disparo_id = v_d and ordem = 3),
                    E'Oi, ZztC! Lembrete: https://zzt.example/pedido\nFecha quinta (06/03) às 6 PM.',
                    'variacao recusada: vai o modelo');
  perform assert_eq((select status from wa_disparos where id = v_d), 'concluido', 'fila vazia: concluido');
  perform assert_eq((select enviados_no_lote from wa_disparos where id = v_d), 0, 'lote de 2 fechou');
  perform assert_eq((select proximo_em > now() + interval '30 minutes' from wa_disparos where id = v_d),
                    true, 'pausa de 30 minutos depois do lote');
end $t$;

-- ===================================================== janela e parada
do $t$
declare v_d uuid; r jsonb;
begin
  raise notice 'janela: depois do horário, o que sobrou não sai mais';
  v_d := fn_envio_criar('ultimo_dia', (select id from _f where k = 'w'), null);
  perform assert_eq((select count(*)::int from wa_disparo_itens where disparo_id = v_d and status = 'na_fila'),
                    2, 'A e C na fila do ultimo dia (B pediu)');
  update settings set value = jsonb_set(jsonb_set(value, '{inicio}', '"00:00"'), '{fim}', '"00:00"')
   where key = 'wa_envio_ritmo';
  r := fn_envio_tick();
  perform assert_eq((r->>'fora_da_janela')::boolean, true, 'fora da janela');
  perform assert_eq((select count(*)::int from wa_disparo_itens where disparo_id = v_d and status = 'cancelado'
                       and motivo = 'passou do horário de envio'), 2, 'o que sobrou foi cancelado');
  perform assert_eq((select status from wa_disparos where id = v_d), 'concluido', 'rodada encerrada');

  raise notice 'janela: cobrança fora do horário recusa';
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, payment_status)
  values ('ZZT-ENV-X', (select id from _f where k = 'cA'), (select id from _f where k = 'w'), 'plan',
          (select id from _f where k = 'plano'), (select id from sizes order by position limit 1), 6992,
          'aguardando_pagamento') returning id into v_d;
  insert into _f values ('oX', v_d);
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, payment_status)
  values ('ZZT-ENV-Y', (select id from _f where k = 'cC'), (select id from _f where k = 'w'), 'plan',
          (select id from _f where k = 'plano'), (select id from sizes order by position limit 1), 6992,
          'confirmado') returning id into v_d;
  insert into _f values ('oY', v_d);
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, payment_status)
  values ('ZZT-ENV-Z', (select id from _f where k = 'cC'), (select id from _f where k = 'w2'), 'plan',
          (select id from _f where k = 'plano'), (select id from sizes order by position limit 1), 6992,
          'aguardando_pagamento') returning id into v_d;
  insert into _f values ('oZ', v_d);
  perform set_config('request.jwt.claim.sub', 'e3e3e3e3-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_erro(format('select fn_envio_cobrar(array[%L]::uuid[])', (select id from _f where k = 'oX')),
                      'LB409', 'cobranca fora do horario');
  reset role;
  update settings set value = jsonb_set(value, '{fim}', '"24:00"') where key = 'wa_envio_ritmo';
end $t$;

-- ============================================================= cobrança
do $t$
declare v_d uuid; v jsonb;
begin
  raise notice 'cobrança: a equipe aciona; quem já pagou fica de fora';
  perform set_config('request.jwt.claim.sub', 'e3e3e3e3-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_erro(format('select fn_envio_cobrar(array[%L, %L]::uuid[])',
                             (select id from _f where k = 'oX'), (select id from _f where k = 'oZ')),
                      'LB400', 'pedidos de semanas diferentes');
  v_d := fn_envio_cobrar(array[(select id from _f where k = 'oX'), (select id from _f where k = 'oY')]);
  perform assert_erro(format('select fn_envio_cobrar(array[%L]::uuid[])', (select id from _f where k = 'oX')),
                      'LB409', 'clique duplo nao cobra duas vezes');
  v := fn_envio_publico('cobranca', (select id from _f where k = 'w'));
  reset role;
  perform assert_eq((select status from wa_disparo_itens where disparo_id = v_d
                       and order_id = (select id from _f where k = 'oX')), 'na_fila', 'X na fila');
  perform assert_eq((select motivo from wa_disparo_itens where disparo_id = v_d
                       and order_id = (select id from _f where k = 'oY')), 'já pagou', 'Y ja pagou');
  perform assert_eq((select criado_por from wa_disparos where id = v_d),
                    'e3e3e3e3-0000-0000-0000-000000000002'::uuid, 'fica quem mandou');
  perform assert_eq((select count(*)::int from jsonb_array_elements(v->'pessoas') e
                      where e->>'codigo' in ('ZZT-ENV-X', 'ZZT-ENV-Y')), 1,
                    'a previa da cobranca so lista quem deve');

  v := fn_envio_variaveis('cobranca', (select id from _f where k = 'w'),
                          (select id from _f where k = 'cA'), (select id from _f where k = 'oX'));
  perform assert_eq(v->>'valor', '$69.92', 'valor a receber');
  perform assert_eq(v->>'numero_pedido', '#ZZT-ENV-X', 'numero do pedido');
  update orders set payment_status = 'parcial', paid_amount_cents = 5000
   where id = (select id from _f where k = 'oX');
  perform assert_eq(fn_envio_variaveis('cobranca', (select id from _f where k = 'w'),
                                       (select id from _f where k = 'cA'), (select id from _f where k = 'oX'))->>'valor',
                    '$19.92', 'parcial: so a diferenca');
  update orders set payment_status = 'comprovante_recebido' where id = (select id from _f where k = 'oX');
  perform assert_eq(fn_envio_motivo('cobranca', (select id from _f where k = 'w'),
                                    (select id from _f where k = 'cA'), (select id from _f where k = 'oX')),
                    'mandou o comprovante', 'mandou o comprovante sai da cobranca');

  raise notice 'parar: a equipe para no meio; a Cozinha não';
  perform set_config('request.jwt.claim.sub', 'e3e3e3e3-0000-0000-0000-000000000003', true);
  set local role authenticated;
  perform assert_erro(format('select fn_envio_cancelar(%L)', v_d), 'LB403', 'Cozinha parando envio');
  perform assert_erro(format('select fn_envio_publico(%L)', 'menu'), 'LB403', 'Cozinha vendo a lista');
  perform assert_erro(format('select fn_preencher_aguardando(%L)', (select id from _f where k = 'w')),
                      'LB403', 'Cozinha enchendo Aguardando');
  reset role;
  perform set_config('request.jwt.claim.sub', 'e3e3e3e3-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_eq(fn_envio_cancelar(v_d), 1, 'parou um na fila');
  perform assert_erro(format('select fn_envio_cancelar(%L)', v_d), 'LB409', 'parar de novo');
  perform fn_definir_sem_envios((select id from _f where k = 'cA'), true);
  reset role;
  perform assert_eq((select motivo from wa_disparo_itens where disparo_id = v_d
                       and order_id = (select id from _f where k = 'oX')), 'envio parado por Op Envios',
                    'diz quem parou');
  perform assert_eq((select wa_sem_envios_at is not null from customers where id = (select id from _f where k = 'cA')),
                    true, 'A marcada para nao receber');
  perform assert_eq(fn_envio_motivo('lembrete', (select id from _f where k = 'w'),
                                    (select id from _f where k = 'cA'), null),
                    'pediu para não receber', 'e sai dos lembretes');
end $t$;

-- ============================================================== permissões
do $t$
declare f text;
begin
  raise notice 'permissões: nada dos envios abre para o anon, e o miolo nem para a equipe';
  foreach f in array array[
    'fn_envio_salvar_rotina(text, boolean, integer[], time without time zone, text)',
    'fn_envio_salvar_ritmo(jsonb)', 'fn_envio_publico(text, uuid)', 'fn_envio_cobrar(uuid[])',
    'fn_envio_cancelar(uuid)', 'fn_definir_sem_envios(uuid, boolean)', 'fn_preencher_aguardando(uuid)'] loop
    perform assert_eq(has_function_privilege('anon', f, 'execute'), false, 'anon nao chama ' || f);
    perform assert_eq(has_function_privilege('authenticated', f, 'execute'), true, 'a equipe chama ' || f);
  end loop;
  foreach f in array array[
    'fn_envio_tick()', 'fn_envio_textos_pendentes(integer)', 'fn_envio_definir_variacao(uuid, text)',
    'fn_envio_criar(text, uuid, uuid, uuid[])', 'fn_envio_motivo(text, uuid, uuid, uuid)',
    'fn_envio_variaveis(text, uuid, uuid, uuid)', 'fn_preencher_aguardando_interno(uuid)'] loop
    perform assert_eq(has_function_privilege('authenticated', f, 'execute'), false, 'interno: ' || f);
    perform assert_eq(has_function_privilege('anon', f, 'execute'), false, 'anon nao chama ' || f);
  end loop;
  perform assert_eq(has_table_privilege('authenticated', 'wa_disparo_itens', 'update'), false,
                    'a fila so muda pela funcao');
  perform assert_eq(has_table_privilege('anon', 'wa_rotinas', 'select'), false, 'anon nao le as rotinas');
end $t$;

do $$ begin raise notice 'ENVIOS AUTOMÁTICOS OK'; end $$;

rollback;
