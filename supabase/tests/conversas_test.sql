-- LifeBox · caixa de conversas do WhatsApp e lead automático (CRM, etapa 1)
-- Ref: docs/PLANO-CRM-ETAPA1.md · DECISOES-ABERTAS item 36
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/conversas_test.sql
--
-- Monta a própria massa e desfaz no fim (begin … rollback): roda no cluster
-- local e no Supabase sem deixar resíduo. Telefones de teste da faixa +1555,
-- que ninguém tem; os brasileiros são DDD 99, que não existe.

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

-- quem é quem: o gatilho on_auth_user_created cria o perfil pelo metadata
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('a1a1a1a1-0000-0000-0000-000000000001', 'admin@conversas.test', now(),
   '{"full_name":"Admin Conversas","role":"admin"}'::jsonb),
  ('a1a1a1a1-0000-0000-0000-000000000002', 'op@conversas.test', now(),
   '{"full_name":"Op Conversas","role":"operacao"}'::jsonb),
  ('a1a1a1a1-0000-0000-0000-000000000003', 'cozinha@conversas.test', now(),
   '{"full_name":"Cozinha Conversas","role":"cozinha"}'::jsonb);

-- o teste mede o que ELE grava: começa sem bot e sem webhook, quaisquer que
-- sejam os valores do banco (o rollback devolve os de antes)
update settings set value = 'false' where key = 'wa_bot_ativo';
update settings set value = '""'    where key = 'webhook_wa_enviar';
update settings set value = '12'    where key = 'wa_atendimento_horas';

-- ================================================================ telefone
do $t$
begin
  raise notice 'telefone: o que a Evolution entrega vira o E.164 do cadastro';
  perform assert_eq(fn_wa_telefone('15555550101@s.whatsapp.net'), '+15555550101', 'EUA pelo JID');
  perform assert_eq(fn_wa_telefone('15555550101:12@s.whatsapp.net'), '+15555550101', 'JID com aparelho');
  perform assert_eq(fn_wa_telefone('5599987650101@s.whatsapp.net'), '+5599987650101', 'Brasil com o 9');
  perform assert_eq(fn_wa_telefone('559987650101@s.whatsapp.net'), '+5599987650101', 'Brasil sem o 9 ganha o 9');
  perform assert_eq(fn_wa_telefone('559932650101'), '+559932650101', 'fixo brasileiro fica com 8');
  perform assert_eq(fn_wa_telefone('120363000000000000@g.us'), null::text, 'grupo nao e pessoa');
  perform assert_eq(fn_wa_telefone('status@broadcast'), null::text, 'transmissao nao e pessoa');
  perform assert_eq(fn_wa_telefone('123456789012345@lid'), null::text, '@lid sem telefone resolvido');
  perform assert_eq(fn_telefone_variantes('+5599987650101'),
                    array['+5599987650101', '+559987650101'], 'variantes: com e sem o 9');
  perform assert_eq(fn_telefone_variantes('+15555550101'), array['+15555550101'], 'EUA: so ele');
end $t$;

-- ============================================================== permissões
do $t$
begin
  raise notice 'permissões: a entrada é só do n8n, a tela é da equipe';
  perform assert_eq(has_function_privilege('authenticated', 'fn_wa_receber(jsonb)', 'execute'),
                    false, 'logado nao grava mensagem como se fosse o n8n');
  perform assert_eq(has_function_privilege('anon', 'fn_wa_receber(jsonb)', 'execute'),
                    false, 'anon nao grava mensagem');
  perform assert_eq(has_function_privilege('service_role', 'fn_wa_receber(jsonb)', 'execute'),
                    true, 'o n8n (service_role) grava');
  perform assert_eq(has_function_privilege('anon', 'fn_wa_enviar(uuid,text,text,text,text,text,uuid)', 'execute'),
                    false, 'anon nao manda WhatsApp');
  perform assert_eq(has_table_privilege('authenticated', 'segredos', 'select'),
                    false, 'o segredo do webhook nao abre para a tela');
  perform assert_eq((select public from storage.buckets where id = 'wa-media'),
                    false, 'bucket de midia e privado');
end $t$;

-- ========================================================= entrada (n8n)
-- As funções do n8n rodam aqui como o dono do teste. Elas são security
-- definer, e QUEM pode chamá-las já foi provado acima (has_function_privilege).
-- Chamar como service_role não serve no cluster local: lá ela não tem grant
-- nas tabelas antigas, que no Supabase recebe por default privileges, e as
-- conferências abaixo leem `leads` direto.

do $t$
declare r jsonb; v_conv uuid; v_lead uuid;
begin
  raise notice 'entrada: primeira mensagem de quem não é cliente';
  r := fn_wa_receber(jsonb_build_object(
         'jid', '15555550101@s.whatsapp.net', 'name', 'Maria Teste',
         'provider_id', 'T-IN-1', 'body', 'Oi, quero saber dos planos', 'at', '1767000000'));
  v_conv := (r->>'conversation_id')::uuid;
  perform assert_eq(r->>'state', 'recepcao', 'conversa nova nasce na Recepcao');
  perform assert_eq((r->>'bot')::boolean, false, 'Dani desligada nao responde');
  perform assert_eq((select unread from wa_conversations where id = v_conv), 1, 'uma nao lida');
  perform assert_eq((select last_preview from wa_conversations where id = v_conv),
                    'Oi, quero saber dos planos', 'resumo da lista');
  perform assert_eq((select created_at from wa_messages where provider_id = 'T-IN-1'),
                    to_timestamp(1767000000), 'hora da Evolution, nao a do banco');

  select lead_id into v_lead from wa_conversations where id = v_conv;
  perform assert_eq(v_lead is not null, true, 'lead nasceu no primeiro oi');
  perform assert_eq((select name from leads where id = v_lead), 'Maria Teste', 'lead com o nome do perfil');
  perform assert_eq((select first_contact_at from leads where id = v_lead),
                    to_timestamp(1767000000), 'primeiro contato e a hora da mensagem');

  raise notice 'entrada: o mesmo evento de novo não duplica';
  r := fn_wa_receber(jsonb_build_object(
         'jid', '15555550101@s.whatsapp.net', 'provider_id', 'T-IN-1', 'body', 'Oi, quero saber dos planos'));
  perform assert_eq((r->>'duplicada')::boolean, true, 'reentrega reconhecida');
  perform assert_eq((select count(*)::int from wa_messages where conversation_id = v_conv), 1, 'uma mensagem so');
  perform assert_eq((select unread from wa_conversations where id = v_conv), 1, 'nao lida nao conta duas vezes');

  raise notice 'entrada: segunda mensagem não cria outro lead';
  perform fn_wa_receber(jsonb_build_object(
         'jid', '15555550101@s.whatsapp.net', 'provider_id', 'T-IN-2', 'body', 'Entregam em Quincy?'));
  perform assert_eq((select count(*)::int from leads where phone_e164 = '+15555550101'), 1, 'um lead por telefone');

  raise notice 'entrada: o que não é conversa de pessoa fica de fora';
  r := fn_wa_receber(jsonb_build_object('jid', '120363000000000000@g.us', 'body', 'grupo'));
  perform assert_eq(r ? 'ignorado', true, 'grupo ignorado');
  r := fn_wa_receber(jsonb_build_object('jid', '15555550101@s.whatsapp.net', 'provider_id', 'T-REACAO'));
  perform assert_eq(r ? 'ignorado', true, 'reacao sem conteudo ignorada');
end $t$;

reset role;
-- cliente que já existe, guardado com o 9; a Evolution entrega sem
insert into customers (first_name, phone_e164) values ('Cliente BR', '+5599987650202');

do $t$
declare r jsonb;
begin
  raise notice 'entrada: cliente que já existe não vira lead, e casa sem o 9';
  r := fn_wa_receber(jsonb_build_object(
         'jid', '559987650202@s.whatsapp.net', 'name', 'Cliente BR',
         'provider_id', 'T-IN-BR', 'body', 'Bom dia'));
  perform assert_eq((r->>'cliente')::boolean, true, 'achou o cliente pelo numero sem o 9');
  perform assert_eq((select lead_id from wa_conversations where phone_e164 = '+5599987650202'),
                    null::uuid, 'cliente nao vira lead');
  perform assert_eq((select count(*)::int from leads where phone_e164 like '+5599987650202'), 0, 'nenhum lead');
end $t$;

do $t$
declare r jsonb; v_msg uuid; v_conv uuid;
begin
  raise notice 'bot: avisa antes de mandar, e o eco não vira "equipe respondendo"';
  v_conv := (select id from wa_conversations where phone_e164 = '+15555550101');
  v_msg := fn_wa_registrar_envio(jsonb_build_object(
             'phone', '+15555550101', 'author', 'bot', 'body', 'Oi! Sou a Dani 😊'));
  perform assert_eq((select status from wa_messages where id = v_msg), 'pendente', 'nasce pendente');

  -- o eco da Evolution chega ANTES de o n8n confirmar
  r := fn_wa_receber(jsonb_build_object(
         'jid', '15555550101@s.whatsapp.net', 'from_me', true,
         'provider_id', 'T-BOT-1', 'body', 'Oi! Sou a Dani 😊'));
  perform assert_eq((r->>'message_id')::uuid, v_msg, 'eco casou com a linha pendente');
  perform assert_eq((select status from wa_messages where id = v_msg), 'enviada', 'eco confirma o envio');
  perform assert_eq((select state::text from wa_conversations where id = v_conv), 'recepcao',
                    'eco do bot nao tira a conversa da Dani');
  perform assert_eq((select count(*)::int from wa_messages where author = 'equipe' and conversation_id = v_conv),
                    0, 'nenhuma linha de equipe inventada');

  -- e o n8n confirma depois: nada muda
  perform fn_wa_status(v_msg, 'T-BOT-1', true);
  perform assert_eq((select provider_id from wa_messages where id = v_msg), 'T-BOT-1', 'id da Evolution gravado');

  raise notice 'bot: confirmação antes do eco também fecha numa linha só';
  v_msg := fn_wa_registrar_envio(jsonb_build_object(
             'phone', '+15555550101', 'author', 'bot', 'body', 'Qual a sua cidade?'));
  perform fn_wa_status(v_msg, 'T-BOT-2', true);
  r := fn_wa_receber(jsonb_build_object(
         'jid', '15555550101@s.whatsapp.net', 'from_me', true,
         'provider_id', 'T-BOT-2', 'body', 'Qual a sua cidade?'));
  perform assert_eq((r->>'duplicada')::boolean, true, 'eco depois da confirmacao e duplicata');

  raise notice 'bot: falha de envio fica registrada';
  v_msg := fn_wa_registrar_envio(jsonb_build_object(
             'phone', '+15555550101', 'author', 'bot', 'body', 'Mensagem que nao saiu'));
  perform fn_wa_status(v_msg, null, false, 'Evolution fora do ar');
  perform assert_eq((select status || ': ' || error from wa_messages where id = v_msg),
                    'falhou: Evolution fora do ar', 'falha com o motivo');
end $t$;

reset role;
update settings set value = 'true' where key = 'wa_bot_ativo';

do $t$
declare r jsonb; v_conv uuid;
begin
  v_conv := (select id from wa_conversations where phone_e164 = '+15555550101');
  raise notice 'Dani ligada: responde quem está na Recepção';
  r := fn_wa_receber(jsonb_build_object(
         'jid', '15555550101@s.whatsapp.net', 'provider_id', 'T-IN-3', 'body', 'Moro em Boston'));
  perform assert_eq((r->>'bot')::boolean, true, 'Recepcao com a Dani ligada: bot responde');

  raise notice 'equipe respondendo pelo celular: a Dani sai da conversa';
  r := fn_wa_receber(jsonb_build_object(
         'jid', '15555550101@s.whatsapp.net', 'from_me', true,
         'provider_id', 'T-EQ-1', 'body', 'Oi Maria, aqui é a Letícia'));
  perform assert_eq(r->>'state', 'atendimento', 'resposta do celular poe em atendimento');
  perform assert_eq((select author from wa_messages where provider_id = 'T-EQ-1'), 'equipe', 'autor equipe');
  perform assert_eq((select unread from wa_conversations where id = v_conv), 0, 'equipe respondeu: lida');
  r := fn_wa_receber(jsonb_build_object(
         'jid', '15555550101@s.whatsapp.net', 'provider_id', 'T-IN-4', 'body', 'Obrigada!'));
  perform assert_eq((r->>'bot')::boolean, false, 'em atendimento a Dani fica quieta');

  raise notice 'equipe calada há 13h: a conversa volta para a Dani';
  reset role;
  update wa_conversations set last_team_at = now() - interval '13 hours' where id = v_conv;
  r := fn_wa_receber(jsonb_build_object(
         'jid', '15555550101@s.whatsapp.net', 'provider_id', 'T-IN-5', 'body', 'Oi de novo'));
  perform assert_eq(r->>'state', 'recepcao', 'voltou para a Recepcao');
  perform assert_eq((r->>'bot')::boolean, true, 'e a Dani responde');
end $t$;

do $t$
declare r jsonb;
begin
  raise notice 'envio automático: a resposta a ele não vira lead';
  perform fn_wa_registrar_envio(jsonb_build_object(
            'phone', '+15555550303', 'author', 'sistema', 'body', 'O menu da semana chegou!'));
  r := fn_wa_receber(jsonb_build_object(
         'jid', '15555550303@s.whatsapp.net', 'name', 'Respondeu o menu',
         'provider_id', 'T-IN-MENU', 'body', 'Quero o 10+5'));
  perform assert_eq((select lead_id from wa_conversations where phone_e164 = '+15555550303'),
                    null::uuid, 'resposta a envio automatico nao e lead');
  perform assert_eq((select contact_name from wa_conversations where phone_e164 = '+15555550303'),
                    'Respondeu o menu', 'mas o nome do perfil fica');
end $t$;

reset role;

-- ================================================================= a equipe
do $t$
declare v_conv uuid; v_msg uuid; v_n int;
begin
  v_conv := (select id from wa_conversations where phone_e164 = '+15555550101');

  raise notice 'equipe: a Operação assume, responde, devolve e finaliza';
  perform set_config('request.jwt.claim.sub', 'a1a1a1a1-0000-0000-0000-000000000002', true);
  set local role authenticated;

  perform assert_eq((select count(*)::int from wa_conversations) >= 3, true, 'Operacao le a caixa');
  perform assert_eq(fn_wa_assumir(v_conv)::text, 'atendimento', 'assumiu');
  perform assert_eq((select assigned_to from wa_conversations where id = v_conv),
                    'a1a1a1a1-0000-0000-0000-000000000002'::uuid, 'com o nome de quem assumiu');

  -- webhook vazio: o envio pelo sistema está desligado, e a tela diz isso
  v_msg := fn_wa_enviar(v_conv, 'Seu pedido está confirmado');
  perform assert_eq((select status from wa_messages where id = v_msg), 'falhou', 'sem webhook: falha');
  perform assert_eq((select error from wa_messages where id = v_msg),
                    'O envio pelo sistema ainda não está ligado.', 'dizendo por que');
  perform assert_eq((select sent_by from wa_messages where id = v_msg),
                    'a1a1a1a1-0000-0000-0000-000000000002'::uuid, 'com o autor');

  reset role;
  -- no Supabase o pg_net de verdade enfileira dentro da transação, e o
  -- rollback do fim tira da fila: nenhuma chamada sai
  update settings set value = '"http://n8n.test/webhook/enviar"' where key = 'webhook_wa_enviar';
  -- `net.chamadas` é o dublê do cluster local, que grava a chamada
  if to_regclass('net.chamadas') is not null then
    execute 'select count(*) from net.chamadas' into v_n;
  end if;
  set local role authenticated;
  v_msg := fn_wa_enviar(v_conv, 'Agora vai');
  perform assert_eq((select status from wa_messages where id = v_msg), 'pendente', 'com webhook: pendente');

  reset role;
  if to_regclass('net.chamadas') is not null then
    perform assert_eq((select count(*)::int from net.chamadas) - v_n, 1, 'uma chamada ao n8n');
    perform assert_eq((select body->>'message_id' from net.chamadas order by id desc limit 1),
                      v_msg::text, 'o n8n recebe o id para confirmar');
    perform assert_eq((select body->>'telefone' from net.chamadas order by id desc limit 1),
                      '+15555550101', 'e o telefone, nao a chave da Evolution');
  end if;
  perform set_config('request.jwt.claim.sub', 'a1a1a1a1-0000-0000-0000-000000000002', true);
  set local role authenticated;

  perform assert_eq(fn_wa_devolver(v_conv)::text, 'recepcao', 'devolveu para a Dani');
  perform assert_eq((select assigned_to from wa_conversations where id = v_conv), null::uuid, 'sem dono');
  perform assert_eq(fn_wa_finalizar(v_conv)::text, 'finalizada', 'finalizou');

  begin
    perform fn_wa_enviar(v_conv, 'x', 'image', 'outra-conversa/foto.jpg');
    raise exception 'FALHOU anexo de outra pasta foi aceito';
  exception when sqlstate 'LB400' then
    raise notice '  ok  anexo de outra conversa recusado';
  end;
  reset role;

  raise notice 'mensagem nova reabre a finalizada';
  perform fn_wa_receber(jsonb_build_object(
            'jid', '15555550101@s.whatsapp.net', 'provider_id', 'T-IN-6', 'body', 'Esqueci de perguntar'));
  reset role;
  perform assert_eq((select state::text from wa_conversations where id = v_conv), 'recepcao', 'reaberta na Recepcao');
  perform assert_eq((select closed_at from wa_conversations where id = v_conv), null::timestamptz, 'sem data de fechamento');

  raise notice 'envio sem confirmação em 10 min vira falha explícita';
  update wa_messages set created_at = now() - interval '11 minutes' where id = v_msg;
  perform set_config('request.jwt.claim.sub', 'a1a1a1a1-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_eq(fn_wa_conferir_envios() >= 1, true, 'conferiu');
  reset role;
  perform assert_eq((select status from wa_messages where id = v_msg), 'falhou', 'pendente velho virou falha');

  raise notice 'a Operação liga e desliga a Dani';
  perform set_config('request.jwt.claim.sub', 'a1a1a1a1-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform fn_wa_definir_bot(false);
  reset role;
  perform assert_eq((select value::text from settings where key = 'wa_bot_ativo'), 'false', 'desligada');
end $t$;

do $t$
declare v_conv uuid; v_n int;
begin
  v_conv := (select id from wa_conversations where phone_e164 = '+15555550101');

  raise notice 'Cozinha: não vê a caixa nem mexe nela';
  perform set_config('request.jwt.claim.sub', 'a1a1a1a1-0000-0000-0000-000000000003', true);
  set local role authenticated;
  perform assert_eq((select count(*)::int from wa_conversations), 0, 'Cozinha nao le conversa');
  perform assert_eq((select count(*)::int from wa_messages), 0, 'Cozinha nao le mensagem');
  begin
    perform fn_wa_assumir(v_conv);
    raise exception 'FALHOU Cozinha assumiu conversa';
  exception when sqlstate 'LB403' then
    raise notice '  ok  Cozinha nao assume (LB403)';
  end;
  begin
    perform fn_wa_enviar(v_conv, 'oi');
    raise exception 'FALHOU Cozinha mandou mensagem';
  exception when sqlstate 'LB403' then
    raise notice '  ok  Cozinha nao manda mensagem (LB403)';
  end;
  reset role;

  raise notice 'anon: nada';
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  begin
    select count(*) into v_n from wa_conversations;
    perform assert_eq(v_n, 0, 'anon nao ve conversa');
  exception when insufficient_privilege then
    raise notice '  ok  anon nao alcanca a tabela (sem grant)';
  end;
  reset role;
end $t$;

-- ================================================================ conversão
do $t$
declare
  v_s uuid; v_p uuid; v_w1 uuid; v_w2 uuid; v_c uuid; v_lead uuid; v_o1 uuid; v_o2 uuid; v_parc uuid;
begin
  raise notice 'conversão: só pedido PAGO converte (item 36)';
  select id into v_s from sizes where code = 'S';
  insert into plans (name_pt, name_en, meals_qty, breakfasts_qty)
    values ('TESTE CONVERSAS', 'TEST CONVERSAS', 5, 0) returning id into v_p;
  insert into weeks (iso_code, starts_on, ends_on, menu_id, cutoff_at)
    values ('CONV-W01', '2031-02-03', '2031-02-09',
            (select id from menus where cycle_position = 1), '2031-02-06 18:00-05')
    returning id into v_w1;
  insert into weeks (iso_code, starts_on, ends_on, menu_id, cutoff_at)
    values ('CONV-W02', '2031-02-10', '2031-02-16',
            (select id from menus where cycle_position = 1), '2031-02-13 18:00-05')
    returning id into v_w2;

  select id into v_lead from leads where phone_e164 = '+15555550101';

  -- a pessoa do WhatsApp vira cliente pelo link: o cadastro nasce com o número
  insert into customers (first_name, phone_e164) values ('Maria', '+15555550101') returning id into v_c;
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents)
    values ('CONV-0001', v_c, v_w1, 'plan', v_p, v_s, 6992) returning id into v_o1;

  perform assert_eq((select customer_id from leads where id = v_lead), v_c, 'pedido liga o lead ao cliente');
  perform assert_eq((select converted_week_id from leads where id = v_lead), null::uuid,
                    'pedido feito e nao pago nao converte');
  perform assert_eq((select customer_id from wa_conversations where phone_e164 = '+15555550101'), v_c,
                    'a conversa passa a apontar para o cliente');

  update orders set payment_status = 'confirmado', confirmed_at = '2031-02-05 12:00-05' where id = v_o1;
  perform assert_eq((select converted_week_id from leads where id = v_lead), v_w1, 'pago: converte na semana do pedido');
  perform assert_eq((select converted_at from leads where id = v_lead),
                    '2031-02-05 12:00-05'::timestamptz, 'na hora da confirmacao');

  update orders set payment_status = 'aguardando_pagamento' where id = v_o1;
  perform assert_eq((select converted_week_id from leads where id = v_lead), null::uuid,
                    'pagamento desfeito desfaz a conversao');

  -- o primeiro PAGO é o que vale, mesmo que outro tenha sido feito antes
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, payment_status, confirmed_at)
    values ('CONV-0002', v_c, v_w2, 'plan', v_p, v_s, 6992, 'confirmado', '2031-02-12 10:00-05')
    returning id into v_o2;
  perform assert_eq((select converted_week_id from leads where id = v_lead), v_w2, 'converte no primeiro pago');

  update orders set canceled_at = now() where id = v_o2;
  perform assert_eq((select converted_week_id from leads where id = v_lead), null::uuid,
                    'cancelado nao conta como pago');

  -- Parceria nasce confirmada com $0: não é venda
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, payment_status, confirmed_at)
    values ('CONV-0003', v_c, v_w1, 'plan', v_p, v_s, 0, 'confirmado', now())
    returning id into v_parc;
  perform assert_eq((select converted_week_id from leads where id = v_lead), null::uuid,
                    'Parceria de $0 nao converte');

  update orders set payment_status = 'confirmado', canceled_at = null where id = v_o1;
  perform assert_eq((select converted_week_id from leads where id = v_lead), v_w1, 'pago de novo: converte');
  delete from orders where id = v_o1;
  perform assert_eq((select converted_week_id from leads where id = v_lead), null::uuid,
                    'pedido apagado sai da conversao');
end $t$;

-- ====================================================== a tela (20261230100000)
do $t$
declare v_n int;
begin
  raise notice 'equipe: a Operação vê o nome de quem atende, a Cozinha não';
  perform set_config('request.jwt.claim.sub', 'a1a1a1a1-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_eq((select nome from fn_wa_equipe() where id = 'a1a1a1a1-0000-0000-0000-000000000001'),
                    'Admin Conversas', 'Operacao le o nome do Administrador');
  reset role;
  perform set_config('request.jwt.claim.sub', 'a1a1a1a1-0000-0000-0000-000000000003', true);
  set local role authenticated;
  begin
    select count(*) into v_n from fn_wa_equipe();
    raise exception 'FALHOU Cozinha leu a equipe';
  exception when sqlstate 'LB403' then
    raise notice '  ok  Cozinha nao le a equipe (LB403)';
  end;
  reset role;
  perform assert_eq(has_function_privilege('anon', 'fn_wa_equipe()', 'execute'), false, 'anon nao le a equipe');
end $t$;

do $t$
declare v_msg uuid; r jsonb; v_estado wa_estado;
begin
  raise notice 'eco: espaço e quebra de linha não separam o envio do eco';
  v_msg := fn_wa_registrar_envio(jsonb_build_object(
    'phone', '+15555550404', 'author', 'bot', 'body', E'Oi!\nTudo bem?'));
  v_estado := (select state from wa_conversations where phone_e164 = '+15555550404');
  r := fn_wa_receber(jsonb_build_object(
    'phone', '15555550404', 'from_me', true, 'provider_id', 'ECO-ESPACO-1',
    'body', E'Oi!  Tudo bem?\n'));
  perform assert_eq((r->>'duplicada')::boolean, true, 'eco com espaco diferente casa');
  perform assert_eq((r->>'message_id')::uuid, v_msg, 'e casa com a linha registrada');
  perform assert_eq((select author from wa_messages where id = v_msg), 'bot', 'continua sendo da Dani');
  perform assert_eq((select state from wa_conversations where phone_e164 = '+15555550404'), v_estado,
                    'e a conversa nao vai para a equipe');
  perform assert_eq(fn_wa_texto_igual('a b', 'ab'), false, 'texto diferente continua diferente');
end $t$;

do $t$
declare v_o uuid; v_texto text; v_antes int; v_estado wa_estado; r jsonb; v_msg uuid;
begin
  raise notice 'confirmação do pedido: registrada na caixa só com a caixa ligada';
  select id into v_o from orders where code = 'CONV-0002';
  update settings set value = '"http://n8n.test/webhook/confirma-pedido"'
   where key = 'webhook_order_confirmation';
  update settings set value = '""' where key = 'webhook_wa_enviar';
  v_antes := (select count(*) from wa_messages where author = 'sistema');

  perform fn_notificar_pedido(v_o);
  perform assert_eq((select count(*)::int from wa_messages where author = 'sistema'), v_antes,
                    'caixa desligada: nada registrado (nao vira falha falsa)');

  update settings set value = '"http://n8n.test/webhook/enviar"' where key = 'webhook_wa_enviar';
  perform fn_notificar_pedido(v_o);
  v_texto := fn_mensagem_pedido(v_o, 'pt')->>'texto';
  select id into v_msg from wa_messages
   where author = 'sistema' and status = 'pendente'
     and conversation_id = (select id from wa_conversations where phone_e164 = '+15555550101')
   order by created_at desc limit 1;
  perform assert_eq(v_msg is not null, true, 'caixa ligada: a confirmacao fica registrada');
  perform assert_eq((select body from wa_messages where id = v_msg), v_texto, 'com o texto que vai para o cliente');

  v_estado := (select state from wa_conversations where phone_e164 = '+15555550101');
  r := fn_wa_receber(jsonb_build_object(
    'phone', '15555550101', 'from_me', true, 'provider_id', 'ECO-CONFIRMA-1', 'body', v_texto));
  perform assert_eq((r->>'message_id')::uuid, v_msg, 'o eco da confirmacao casa com o registro');
  perform assert_eq((select status from wa_messages where id = v_msg), 'enviada', 'e fecha o envio');
  perform assert_eq((select state from wa_conversations where phone_e164 = '+15555550101'), v_estado,
                    'a confirmacao nao poe a conversa Em atendimento');
end $t$;

do $t$ begin raise notice 'CONVERSAS OK'; end $t$;

rollback;
