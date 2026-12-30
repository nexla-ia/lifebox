-- LifeBox · CRM, etapa 2: origem do lead, lembretes, leads pendentes e Reativação
-- Ref: docs/PLANO-CRM-ETAPA2.md · migration 20261231100000
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/crm_test.sql
--
-- Monta a própria massa e desfaz no fim (begin … rollback): roda no cluster
-- local e no Supabase sem deixar resíduo. Semanas de 2031, que a operação não
-- tem, e telefones da faixa +1555, que ninguém tem. No Supabase as funções
-- de lista também devolvem os clientes de verdade, então toda conta aqui
-- filtra pela massa do teste.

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
  ('c2c2c2c2-0000-0000-0000-000000000001', 'admin@crm.test', now(),
   '{"full_name":"Admin CRM","role":"admin"}'::jsonb),
  ('c2c2c2c2-0000-0000-0000-000000000002', 'op@crm.test', now(),
   '{"full_name":"Op CRM","role":"operacao"}'::jsonb),
  ('c2c2c2c2-0000-0000-0000-000000000003', 'cozinha@crm.test', now(),
   '{"full_name":"Cozinha CRM","role":"cozinha"}'::jsonb);

-- O que o teste mede vem do que ELE grava (o rollback devolve os de antes).
-- A janela da Aguardando é cadastro: o teste a fixa em 4 e as contas abaixo
-- saem dela.
update settings set value = '4' where key = 'aguardando_semanas';
update settings set value = '[]' where key = 'wa_ads_frases';

create temp table _f (k text primary key, id uuid) on commit drop;
grant all on _f to authenticated;

do $t$
declare v uuid; i int; v_menu uuid := (select id from menus order by cycle_position limit 1);
begin
  insert into sources (name, kind) values ('ZZT CRM WhatsApp', 'channel') returning id into v;
  insert into _f values ('src_wa', v);
  insert into sources (name, kind) values ('ZZT CRM Ads', 'channel') returning id into v;
  insert into _f values ('src_ads', v);
  insert into sources (name, kind) values ('ZZT CRM Instagram', 'channel') returning id into v;
  insert into _f values ('src_ig', v);

  -- sete semanas seguidas, de 03/03/2031 (segunda) a 14/04/2031; G é "esta"
  for i in 0..6 loop
    insert into weeks (iso_code, starts_on, ends_on, menu_id, cutoff_at)
    values ('CRM-' || chr(65 + i), date '2031-03-03' + 7 * i, date '2031-03-09' + 7 * i, v_menu,
            (date '2031-03-06' + 7 * i)::timestamp at time zone 'America/New_York')
    returning id into v;
    insert into _f values ('w' || chr(65 + i), v);
  end loop;

  insert into plans (name_pt, name_en, meals_qty, breakfasts_qty)
    values ('ZZT CRM', 'ZZT CRM', 5, 0) returning id into v;
  insert into _f values ('plano', v);
end $t$;

update settings set value = to_jsonb((select id from _f where k = 'src_wa')::text) where key = 'wa_lead_source_id';
update settings set value = to_jsonb((select id from _f where k = 'src_ads')::text) where key = 'wa_ads_source_id';

-- ================================================================== origem
do $t$
declare r jsonb; v_lead uuid;
begin
  raise notice 'origem: quem chega pelo WhatsApp entra com a origem padrão, a conferir';
  perform fn_wa_receber(jsonb_build_object(
    'jid', '15555559501@s.whatsapp.net', 'provider_id', 'CRM-IN-1', 'name', 'Lead Oi', 'body', 'oi'));
  select id into v_lead from leads where phone_e164 = '+15555559501';
  perform assert_eq((select source_id from leads where id = v_lead), (select id from _f where k = 'src_wa'),
                    'origem padrao do WhatsApp');
  perform assert_eq((select source_confirmed_at from leads where id = v_lead), null::timestamptz,
                    'nasce a conferir');
  perform assert_eq((select ad_ref from leads where id = v_lead), null::jsonb, 'sem anuncio');

  raise notice 'origem: a frase pronta do anúncio marca o lead como Ads';
  update settings set value = '["Quero conhecer o LifeBox", "oi"]' where key = 'wa_ads_frases';
  perform fn_wa_receber(jsonb_build_object(
    'jid', '15555559502@s.whatsapp.net', 'provider_id', 'CRM-IN-2',
    'body', 'Olá!! quero CONHECER o lifebox 😊'));
  perform assert_eq((select source_id from leads where phone_e164 = '+15555559502'),
                    (select id from _f where k = 'src_ads'), 'frase do anuncio: origem Ads');
  perform assert_eq((select ad_ref->>'frase' from leads where phone_e164 = '+15555559502'),
                    'Quero conhecer o LifeBox', 'guarda qual frase casou');
  perform assert_eq(fn_crm_frase_de_anuncio('oi tudo bem'), null::text,
                    'frase curta (oi) nao marca ninguem');
  perform assert_eq(fn_crm_frase_de_anuncio('quero conhecer o lifeboxx'), null::text,
                    'casa palavra inteira, nao pedaco');

  raise notice 'origem: o anúncio que o WhatsApp manda junto também marca';
  perform fn_wa_receber(jsonb_build_object(
    'jid', '15555559503@s.whatsapp.net', 'provider_id', 'CRM-IN-3', 'body', 'Hi',
    'ad', jsonb_build_object('title', 'Meal prep Boston', 'source_id', '120200000000', 'source_type', 'ad')));
  perform assert_eq((select ad_ref->>'source_id' from leads where phone_e164 = '+15555559503'),
                    '120200000000', 'anuncio guardado no lead');
  perform assert_eq((select source_id from leads where phone_e164 = '+15555559503'),
                    (select id from _f where k = 'src_ads'), 'anuncio: origem Ads');
  perform assert_eq((select ad_ref->>'title' from wa_messages where provider_id = 'CRM-IN-3'),
                    'Meal prep Boston', 'e na mensagem');

  raise notice 'origem: lead que clica num anúncio depois ganha o anúncio, se ninguém conferiu';
  perform fn_wa_receber(jsonb_build_object(
    'jid', '15555559501@s.whatsapp.net', 'provider_id', 'CRM-IN-4', 'body', 'vi o anuncio',
    'ad', jsonb_build_object('title', 'Promo', 'source_id', '1202000000001')));
  perform assert_eq((select source_id from leads where id = v_lead), (select id from _f where k = 'src_ads'),
                    'origem padrao vira Ads');
  perform assert_eq((select ad_ref->>'title' from leads where id = v_lead), 'Promo', 'anuncio entra');
end $t$;

do $t$
declare v_lead uuid := (select id from leads where phone_e164 = '+15555559502');
        v_ig uuid := (select id from _f where k = 'src_ig');
begin
  raise notice 'origem: a equipe confere e corrige; a Cozinha não';
  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000003', true);
  set local role authenticated;
  perform assert_erro(format('select fn_crm_definir_origem(%L, null, %L, null)', v_lead, v_ig),
                      'LB403', 'Cozinha conferir origem');
  reset role;

  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_erro(format('select fn_crm_definir_origem(%L, null, null, null)', v_lead),
                      'LB400', 'origem vazia');
  perform assert_erro('select fn_crm_definir_origem(null, null, gen_random_uuid(), null)',
                      'LB400', 'sem lead nem cliente');
  perform fn_crm_definir_origem(v_lead, null, v_ig, '  @influencer.boston ');
  perform assert_eq((select source_id from leads where id = v_lead), v_ig, 'origem corrigida');
  perform assert_eq((select source_detail from leads where id = v_lead), '@influencer.boston',
                    'detalhe sem espacos');
  perform assert_eq((select source_confirmed_by from leads where id = v_lead),
                    'c2c2c2c2-0000-0000-0000-000000000002'::uuid, 'com quem conferiu');
  reset role;

  raise notice 'origem: lead conferido não muda com anúncio que chega depois';
  perform fn_wa_receber(jsonb_build_object(
    'jid', '15555559502@s.whatsapp.net', 'provider_id', 'CRM-IN-5', 'body', 'oi de novo',
    'ad', jsonb_build_object('title', 'Outro')));
  perform assert_eq((select source_id from leads where id = v_lead), (select id from _f where k = 'src_ig'),
                    'conferida fica');
end $t$;

do $t$
declare v_c uuid; v_c2 uuid; v_lead uuid := (select id from leads where phone_e164 = '+15555559502');
        v_ads uuid := (select id from _f where k = 'src_ads');
begin
  raise notice 'origem: o lead que vira cliente leva a origem para o cadastro vazio';
  insert into customers (first_name, phone_e164) values ('Lead Vira', '+15555559502') returning id into v_c;
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents)
  values ('CRM-0090', v_c, (select id from _f where k = 'wG'), 'plan', (select id from _f where k = 'plano'),
          (select id from sizes order by position limit 1), 6992);
  perform assert_eq((select customer_id from leads where id = v_lead), v_c, 'pedido liga o lead');
  perform assert_eq((select source_id from customers where id = v_c), (select id from _f where k = 'src_ig'),
                    'cliente ganha a origem do lead');
  perform assert_eq((select source_detail from customers where id = v_c), '@influencer.boston',
                    'e o detalhe');

  raise notice 'origem: cadastro com origem própria não é sobrescrito pelo lead';
  insert into customers (first_name, phone_e164, source_id)
    values ('Ja Tinha', '+15555559503', (select id from _f where k = 'src_wa')) returning id into v_c2;
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents)
  values ('CRM-0091', v_c2, (select id from _f where k = 'wG'), 'plan', (select id from _f where k = 'plano'),
          (select id from sizes order by position limit 1), 6992);
  perform assert_eq((select source_id from customers where id = v_c2), (select id from _f where k = 'src_wa'),
                    'origem do cadastro fica');

  raise notice 'origem: corrigir pelo cliente corrige o lead dele junto';
  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000001', true);
  set local role authenticated;
  perform fn_crm_definir_origem(null, v_c2, v_ads, 'Campanha dezembro');
  reset role;
  perform assert_eq((select source_id from customers where id = v_c2), v_ads, 'cliente corrigido');
  perform assert_eq((select source_detail from leads where phone_e164 = '+15555559503'), 'Campanha dezembro',
                    'lead dele acompanha');
  perform assert_eq((select source_confirmed_at is not null from leads where phone_e164 = '+15555559503'), true,
                    'e fica conferido');
end $t$;

-- =============================================================== lembretes
do $t$
declare v_conv uuid := (select id from wa_conversations where phone_e164 = '+15555559501');
        v_lead uuid := (select id from leads where phone_e164 = '+15555559501');
        v_id uuid; v_id2 uuid; v_c uuid := (select id from customers where phone_e164 = '+15555559503');
begin
  raise notice 'lembretes: a Operação cria pela conversa; a pessoa sai dela';
  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000002', true);
  set local role authenticated;
  v_id := fn_crm_lembrete_salvar(null, v_conv, null, null, date '2031-04-17', time '10:30', ' Ela decide até quinta ');
  perform assert_eq((select lead_id from crm_lembretes where id = v_id), v_lead, 'lead da conversa');
  perform assert_eq((select note from crm_lembretes where id = v_id), 'Ela decide até quinta', 'nota aparada');
  perform assert_eq((select created_by from crm_lembretes where id = v_id),
                    'c2c2c2c2-0000-0000-0000-000000000002'::uuid, 'com quem criou');
  perform assert_erro(format('select fn_crm_lembrete_salvar(null, %L, null, null, null, null, %L)', v_conv, 'x'),
                      'LB400', 'sem data');
  perform assert_erro(format('select fn_crm_lembrete_salvar(null, %L, null, null, %L, null, %L)',
                             v_conv, '2031-04-17', '   '), 'LB400', 'sem nota');
  perform assert_erro(format('select fn_crm_lembrete_salvar(null, %L, null, null, %L, null, %L)',
                             v_conv, '2031-04-17', repeat('x', 501)), 'LB400', 'nota longa');
  perform assert_erro('select fn_crm_lembrete_salvar(null, null, null, null, ''2031-04-17'', null, ''x'')',
                      'LB400', 'de ninguem');

  raise notice 'lembretes: criar pelo cliente acha a conversa e o lead dele';
  v_id2 := fn_crm_lembrete_salvar(null, null, v_c, null, date '2031-04-22', null, 'Volta de viagem');
  perform assert_eq((select conversation_id from crm_lembretes where id = v_id2),
                    (select id from wa_conversations where phone_e164 = '+15555559503'), 'conversa do cliente');
  perform assert_eq((select lead_id from crm_lembretes where id = v_id2),
                    (select id from leads where phone_e164 = '+15555559503'), 'lead do cliente');

  raise notice 'lembretes: reagendar, concluir, desfazer e apagar';
  perform fn_crm_lembrete_salvar(v_id, null, null, null, date '2031-04-18', null, 'Ela pediu sexta');
  perform assert_eq((select due_on from crm_lembretes where id = v_id), date '2031-04-18', 'reagendado');
  perform assert_eq((select due_time from crm_lembretes where id = v_id), null::time, 'sem hora');
  perform assert_eq((select lead_id from crm_lembretes where id = v_id), v_lead, 'a pessoa nao muda');
  perform fn_crm_lembrete_concluir(v_id);
  perform assert_eq((select done_by from crm_lembretes where id = v_id),
                    'c2c2c2c2-0000-0000-0000-000000000002'::uuid, 'feito, com quem');
  perform fn_crm_lembrete_concluir(v_id, false);
  perform assert_eq((select done_at from crm_lembretes where id = v_id), null::timestamptz, 'desfeito');
  perform fn_crm_lembrete_apagar(v_id2);
  perform assert_eq((select count(*)::int from crm_lembretes where id = v_id2), 0, 'apagado');
  perform assert_erro(format('select fn_crm_lembrete_apagar(%L)', v_id2), 'LB404', 'apagar de novo');
  reset role;

  raise notice 'lembretes: a Cozinha não cria nem lê';
  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000003', true);
  set local role authenticated;
  perform assert_erro(format('select fn_crm_lembrete_salvar(null, %L, null, null, %L, null, %L)',
                             v_conv, '2031-04-17', 'x'), 'LB403', 'Cozinha criar');
  perform assert_erro(format('select fn_crm_lembrete_concluir(%L)', v_id), 'LB403', 'Cozinha concluir');
  perform assert_eq((select count(*)::int from crm_lembretes), 0, 'Cozinha le zero lembretes');
  perform assert_eq((select count(*)::int from crm_reativacoes), 0, 'Cozinha le zero reativacoes');
  reset role;
end $t$;

-- ========================================================= leads pendentes
do $t$
declare v_w uuid := (select id from _f where k = 'wG'); v_n int;
begin
  raise notice 'leads pendentes: desta semana e da anterior, no fuso da operação, sem compra';
  insert into leads (phone_e164, name, first_contact_at) values
    ('+15555559601', 'Lead Esta',         '2031-04-15 12:00 America/New_York'),
    ('+15555559602', 'Lead Anterior',     '2031-04-08 12:00 America/New_York'),
    ('+15555559603', 'Lead Antiga',       '2031-04-01 12:00 America/New_York'),
    ('+15555559604', 'Lead Borda Dentro', '2031-04-07 00:30 America/New_York'),
    ('+15555559605', 'Lead Borda Fora',   '2031-04-06 23:30 America/New_York'),
    ('+15555559606', 'Lead Seguinte',     '2031-04-21 00:30 America/New_York');
  insert into leads (phone_e164, name, first_contact_at, converted_at, converted_week_id) values
    ('+15555559607', 'Lead Comprou', '2031-04-15 12:00 America/New_York', now(), v_w);
  insert into wa_conversations (phone_e164, lead_id, last_message_at, last_direction)
    values ('+15555559601', (select id from leads where phone_e164 = '+15555559601'),
            '2031-04-16 09:00 America/New_York', 'in');
  insert into crm_lembretes (lead_id, due_on, note) values
    ((select id from leads where phone_e164 = '+15555559601'), '2031-04-19', 'Segundo'),
    ((select id from leads where phone_e164 = '+15555559601'), '2031-04-17', 'Primeiro');

  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_eq((select string_agg(nome, ', ' order by primeiro_contato desc)
                       from fn_crm_leads_pendentes(v_w) where telefone like '+155555596%'),
                    'Lead Esta, Lead Anterior, Lead Borda Dentro', 'quem entra na lista');
  perform assert_eq((select lembrete_nota from fn_crm_leads_pendentes(v_w) where telefone = '+15555559601'),
                    'Primeiro', 'proximo passo e o lembrete mais cedo');
  perform assert_eq((select conversa_id is not null from fn_crm_leads_pendentes(v_w) where telefone = '+15555559601'),
                    true, 'com a conversa');
  perform assert_eq((select ultima_direcao from fn_crm_leads_pendentes(v_w) where telefone = '+15555559601'),
                    'in', 'e quem falou por ultimo');
  -- o lead que fez pedido e não pagou continua, com o pedido ao lado
  perform assert_eq((select pedido_code from fn_crm_leads_pendentes(v_w) where telefone = '+15555559502'),
                    null::text, 'lead de outra semana nao aparece');
  reset role;

  update leads set first_contact_at = '2031-04-16 10:00 America/New_York' where phone_e164 = '+15555559502';
  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_eq((select pedido_code from fn_crm_leads_pendentes(v_w) where telefone = '+15555559502'),
                    'CRM-0090', 'pedido sem pagamento ao lado');
  perform assert_eq((select pedido_pagamento from fn_crm_leads_pendentes(v_w) where telefone = '+15555559502'),
                    'aguardando_pagamento', 'com o pagamento');
  reset role;

  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000003', true);
  set local role authenticated;
  select count(*) into v_n from fn_crm_leads_pendentes(v_w);
  perform assert_eq(v_n, 0, 'Cozinha recebe a lista vazia');
  reset role;
end $t$;

-- ============================================================== reativação
do $t$
declare
  v_w uuid := (select id from _f where k = 'wG');
  v_wf uuid := (select id from _f where k = 'wF');
  v_r1 uuid; v_r2 uuid; v_r3 uuid; v_r4 uuid; v_r5 uuid; v_r6 uuid; v_o uuid; v_o3 uuid;
  v_s uuid := (select id from sizes order by position limit 1);
  v_p uuid := (select id from _f where k = 'plano');
begin
  raise notice 'reativação: mais semanas sem pedir que a janela da Aguardando';
  insert into customers (first_name, phone_e164, status) values ('R1 Cinco', '+15555559701', 'ativo') returning id into v_r1;
  insert into customers (first_name, phone_e164, status) values ('R2 Quatro', '+15555559702', 'ativo') returning id into v_r2;
  insert into customers (first_name, phone_e164, status, last_order_week_import)
    values ('R3 Planilha', '+15555559703', 'pausado', '2031-W02') returning id into v_r3;
  insert into customers (first_name, phone_e164, status) values ('R4 Cancelado', '+15555559704', 'cancelado') returning id into v_r4;
  insert into customers (first_name, phone_e164, status) values ('R5 Skip', '+15555559705', 'ativo') returning id into v_r5;
  insert into customers (first_name, phone_e164, status) values ('R6 So Cancelado', '+15555559706', 'ativo') returning id into v_r6;

  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, payment_status) values
    ('CRM-0101', v_r1, (select id from _f where k = 'wB'), 'plan', v_p, v_s, 6992, 'confirmado'),
    ('CRM-0102', v_r2, (select id from _f where k = 'wC'), 'plan', v_p, v_s, 6992, 'confirmado'),
    ('CRM-0104', v_r4, (select id from _f where k = 'wB'), 'plan', v_p, v_s, 6992, 'confirmado'),
    ('CRM-0105', v_r5, (select id from _f where k = 'wB'), 'plan', v_p, v_s, 6992, 'confirmado');
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, canceled_at)
    values ('CRM-0106', v_r6, (select id from _f where k = 'wB'), 'plan', v_p, v_s, 6992, now());
  insert into customer_weeks (customer_id, week_id, order_status) values (v_r5, v_w, 'skip');

  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_eq((select string_agg(nome, ', ' order by semanas)
                       from fn_crm_reativacao(v_w) where telefone like '+155555597%'),
                    'R1 Cinco, R3 Planilha', 'quem esta na Reativacao');
  perform assert_eq((select semanas from fn_crm_reativacao(v_w) where customer_id = v_r1), 5,
                    'R1: cinco semanas desde o ultimo pedido');
  perform assert_eq((select ultimo_iso from fn_crm_reativacao(v_w) where customer_id = v_r1), 'CRM-B',
                    'com a semana do ultimo pedido');
  perform assert_eq((select da_planilha from fn_crm_reativacao(v_w) where customer_id = v_r3), true,
                    'R3: ultimo pedido da planilha');
  perform assert_eq((select semanas from fn_crm_reativacao(v_w) where customer_id = v_r3), 14,
                    'R3: semanas desde a W02 da planilha');
  -- a semana anterior olha a janela dela: R1 (pedido na B) ainda estava na Aguardando da F
  perform assert_eq((select count(*)::int from fn_crm_reativacao(v_wf)
                      where customer_id = v_r1), 0, 'na semana F, R1 ainda estava na janela');
  reset role;

  raise notice 'reativação: quem volta e PAGA fica registrado, com o cupom';
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, coupon_code)
    values ('CRM-0111', v_r1, v_w, 'plan', v_p, v_s, 6992, 'VOLTA10') returning id into v_o;
  perform assert_eq((select count(*)::int from crm_reativacoes where customer_id = v_r1), 0,
                    'pedido sem pagamento ainda nao reativa');
  perform assert_eq((select count(*)::int from fn_crm_reativacao(v_w) where customer_id = v_r1), 0,
                    'mas ja sai da lista: tem pedido na semana');
  update orders set payment_status = 'confirmado' where id = v_o;
  perform assert_eq((select semanas_fora from crm_reativacoes where order_id = v_o), 5, 'pagou: reativado, 5 semanas fora');
  perform assert_eq((select cupom from crm_reativacoes where order_id = v_o), 'VOLTA10', 'com o cupom');
  update orders set canceled_at = now() where id = v_o;
  perform assert_eq((select count(*)::int from crm_reativacoes where customer_id = v_r1), 0, 'cancelado desfaz');
  update orders set canceled_at = null where id = v_o;
  perform assert_eq((select count(*)::int from crm_reativacoes where customer_id = v_r1), 1, 'reativado de novo');
  delete from orders where id = v_o;
  perform assert_eq((select count(*)::int from crm_reativacoes where customer_id = v_r1), 0, 'apagado desfaz');

  raise notice 'reativação: dentro da janela não é reativação; a planilha conta como pedido anterior';
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, payment_status)
    values ('CRM-0112', v_r2, v_w, 'plan', v_p, v_s, 6992, 'confirmado');
  perform assert_eq((select count(*)::int from crm_reativacoes where customer_id = v_r2), 0,
                    'R2: quatro semanas, ainda na janela');
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, payment_status)
    values ('CRM-0113', v_r3, v_w, 'plan', v_p, v_s, 6992, 'parcial') returning id into v_o3;
  perform assert_eq((select semanas_fora from crm_reativacoes where order_id = v_o3), 14,
                    'R3: voltou depois da planilha');

  raise notice 'reativação: o primeiro pedido da vida não é reativação, e Parceria de $0 não conta';
  insert into orders (code, customer_id, week_id, kind, plan_id, size_id, total_cents, payment_status)
    values ('CRM-0114', v_r6, v_w, 'plan', v_p, v_s, 0, 'confirmado');
  perform assert_eq((select count(*)::int from crm_reativacoes where customer_id = v_r6), 0,
                    'R6: so tinha cancelado, e este e Parceria');
end $t$;

-- ======================================================= origens automáticas
do $t$
declare v_wa uuid := (select id from _f where k = 'src_wa');
        v_ads uuid := (select id from _f where k = 'src_ads');
begin
  raise notice 'origens automáticas: só o Administrador muda';
  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform assert_erro(format('select fn_crm_salvar_origens_automaticas(%L, %L, %L)', v_wa, v_ads, '{}'),
                      'LB403', 'Operacao muda origens automaticas');
  reset role;

  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000001', true);
  set local role authenticated;
  perform fn_crm_salvar_origens_automaticas(v_wa, v_ads, array[
    '  Quero conhecer o LifeBox ', 'quero conhecer o lifebox!', '', null, 'Vi no Instagram']);
  perform assert_erro(format('select fn_crm_salvar_origens_automaticas(null, null, %L)', '{oi}'),
                      'LB400', 'frase curta recusada');
  perform assert_erro(format('select fn_crm_salvar_origens_automaticas(%L, null, %L)', gen_random_uuid(), '{}'),
                      'LB404', 'origem que nao existe');
  reset role;

  perform assert_eq((select value from settings where key = 'wa_lead_source_id'), to_jsonb(v_wa),
                    'origem do WhatsApp gravada');
  perform assert_eq((select value from settings where key = 'wa_ads_source_id'), to_jsonb(v_ads),
                    'origem do anuncio gravada');
  perform assert_eq((select value from settings where key = 'wa_ads_frases'),
                    '["Quero conhecer o LifeBox", "Vi no Instagram"]'::jsonb,
                    'frases sem sobra, sem vazia e sem repetida');
  perform assert_eq(fn_crm_frase_de_anuncio('oi! vi no instagram'), 'Vi no Instagram', 'a frase nova casa');

  raise notice 'origens automáticas: "nenhuma" é o null de JSON, e o lead nasce igual';
  perform set_config('request.jwt.claim.sub', 'c2c2c2c2-0000-0000-0000-000000000001', true);
  set local role authenticated;
  perform fn_crm_salvar_origens_automaticas(null, null, '{}');
  reset role;
  perform assert_eq((select jsonb_typeof(value) from settings where key = 'wa_lead_source_id'), 'null',
                    'sem origem do WhatsApp: null de JSON');
  perform assert_eq((select value from settings where key = 'wa_ads_frases'), '[]'::jsonb, 'sem frases');
  perform fn_wa_receber(jsonb_build_object(
    'jid', '15555559599@s.whatsapp.net', 'provider_id', 'CRM-IN-99', 'body', 'oi, quanto custa?'));
  perform assert_eq((select count(*)::int from leads where phone_e164 = '+15555559599'), 1,
                    'o lead nasce sem origem padrao');
  perform assert_eq((select source_id from leads where phone_e164 = '+15555559599'), null::uuid,
                    'e fica sem origem, para a equipe conferir');
end $t$;

-- ============================================================== permissões
do $t$
declare f text;
begin
  raise notice 'permissões: nada do CRM abre para o anon, e o interno nem para a equipe';
  foreach f in array array[
    'fn_crm_definir_origem(uuid, uuid, uuid, text)',
    'fn_crm_lembrete_salvar(uuid, uuid, uuid, uuid, date, time, text)',
    'fn_crm_lembrete_concluir(uuid, boolean)', 'fn_crm_lembrete_apagar(uuid)',
    'fn_crm_leads_pendentes(uuid)', 'fn_crm_reativacao(uuid)',
    'fn_crm_salvar_origens_automaticas(uuid, uuid, text[])'] loop
    perform assert_eq(has_function_privilege('anon', f, 'execute'), false, 'anon nao chama ' || f);
    perform assert_eq(has_function_privilege('authenticated', f, 'execute'), true, 'a equipe chama ' || f);
  end loop;
  foreach f in array array[
    'fn_crm_reativacoes_do_cliente(uuid)', 'fn_crm_normalizar(text)', 'fn_crm_frase_de_anuncio(text)'] loop
    perform assert_eq(has_function_privilege('authenticated', f, 'execute'), false, 'interno: ' || f);
  end loop;
  perform assert_eq(has_table_privilege('anon', 'crm_lembretes', 'select'), false, 'anon nao le lembretes');
  perform assert_eq(has_table_privilege('authenticated', 'crm_lembretes', 'insert'), false,
                    'lembrete so se grava pela funcao');
end $t$;

do $$ begin raise notice 'CRM ETAPA 2 OK'; end $$;

rollback;
