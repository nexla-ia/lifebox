-- LifeBox · testes do ciclo semanal (§4)
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/semanas_test.sql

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

do $t$
declare v_id uuid; v_w weeks%rowtype; v_passada uuid; v_futura uuid;
begin
  raise notice 'semana ISO';
  -- 2026-09-21 e uma segunda; 2026-09-27 o domingo da mesma semana
  perform assert_eq(fn_inicio_semana('2026-09-21'), '2026-09-21'::date, 'segunda e o inicio');
  perform assert_eq(fn_inicio_semana('2026-09-27'), '2026-09-21'::date, 'domingo cai na mesma semana');
  perform assert_eq(fn_inicio_semana('2026-09-20'), '2026-09-14'::date, 'sabado anterior e outra semana');
  perform assert_eq(fn_codigo_semana('2026-09-21'), '2026-W39', 'codigo da semana');

  raise notice 'cutoff no fuso operacional';
  -- O QUE SE TESTA E A FORMULA, NAO O DIA. A versao antiga fixava "quinta
  -- 18:00" no codigo, e o dia do cutoff e CADASTRO da LifeBox (§9.8,
  -- Configuracoes > Cutoff) — nao constante do sistema. Rodando a suite contra
  -- o Supabase da cliente, que tem sexta cadastrada, este bloco falhava sem
  -- haver bug nenhum: "esperado 2026-09-24 18:00, veio 2026-09-25 18:00".
  -- Teste que quebra quando a cliente usa a tela nao prova regra, prende
  -- cadastro. Medido em 09/11/2026.
  declare
    v_tz   text := setting('timezone')   #>> '{}';
    v_dia  int  := (setting('cutoff_weekday') #>> '{}')::int;
    v_hora time := (setting('cutoff_time')    #>> '{}')::time;
    v_loc  timestamp;
  begin
    v_loc := fn_cutoff_da_semana('2026-09-21') at time zone v_tz;
    -- o cutoff cai no dia cadastrado, dentro da PROPRIA semana que comeca na
    -- segunda 2026-09-21 — nao na anterior nem na seguinte
    perform assert_eq(extract(isodow from v_loc)::int, v_dia,
                      'cai no dia cadastrado (ISO ' || v_dia || ')');
    perform assert_eq(v_loc::date, '2026-09-21'::date + (v_dia - 1),
                      'e na semana que comeca em 2026-09-21');
    -- e na hora cadastrada, lida no fuso da OPERACAO
    perform assert_eq(v_loc::time, v_hora, 'na hora cadastrada, hora de la');

    -- o fuso nao e deslocamento fixo: dezembro e EST (-5) e setembro EDT (-4),
    -- e a hora LOCAL tem de continuar a mesma nos dois. Com `-04:00` escrito no
    -- codigo o cutoff de dezembro sairia uma hora errado, e o link fecharia na
    -- hora errada metade do ano.
    perform assert_eq((fn_cutoff_da_semana('2026-12-14') at time zone v_tz)::time,
                      v_hora, 'mesma hora local em dezembro (EST)');
    -- a diferenca sai de duas leituras de PAREDE do mesmo instante, UTC menos
    -- local: subtrair timestamptz de timestamp usaria o TimeZone da SESSAO
    -- (aqui America/New_York), e a conta dava zero — teste que mede o ambiente
    -- em vez da regra.
    perform assert_eq(
      extract(epoch from ((fn_cutoff_da_semana('2026-09-21') at time zone 'UTC')
            - (fn_cutoff_da_semana('2026-09-21') at time zone v_tz)))::int,
      4 * 3600, 'setembro: EDT, 4 horas para UTC');
    perform assert_eq(
      extract(epoch from ((fn_cutoff_da_semana('2026-12-14') at time zone 'UTC')
            - (fn_cutoff_da_semana('2026-12-14') at time zone v_tz)))::int,
      5 * 3600, 'dezembro: EST, 5 horas');
  end;

  raise notice 'rotacao dos 4 menus';
  -- o ciclo anda de 1 em 1 e volta ao 1 depois do 4
  perform assert_eq(
    array(select fn_menu_do_ciclo('2026-09-21'::date + (n * 7))
            from generate_series(0, 4) n),
    array[fn_menu_do_ciclo('2026-09-21'),
          (fn_menu_do_ciclo('2026-09-21') % 4) + 1,
          ((fn_menu_do_ciclo('2026-09-21') + 1) % 4) + 1,
          ((fn_menu_do_ciclo('2026-09-21') + 2) % 4) + 1,
          fn_menu_do_ciclo('2026-09-21')],
    'ciclo de 4 volta ao inicio');

  -- 2026 tem 53 semanas ISO. Contando pelo número da semana no ano, a W53 e a
  -- 2027-W01 davam o MESMO menu e o rodízio de 2027 inteiro andava uma casa
  -- (medido no banco da cliente, 07/12/2026). Aqui: W52, W53, W01, W02, W03.
  raise notice 'a virada do ano nao repete menu';
  perform assert_eq(
    array(select fn_menu_do_ciclo('2026-12-21'::date + (n * 7))
            from generate_series(0, 4) n),
    array[fn_menu_do_ciclo('2026-12-21'),
          (fn_menu_do_ciclo('2026-12-21') % 4) + 1,
          ((fn_menu_do_ciclo('2026-12-21') + 1) % 4) + 1,
          ((fn_menu_do_ciclo('2026-12-21') + 2) % 4) + 1,
          fn_menu_do_ciclo('2026-12-21')],
    'W52 -> W53 -> 2027-W01 sem repetir');
  -- qualquer dia da semana é a mesma semana, inclusive antes da âncora
  perform assert_eq(fn_menu_do_ciclo('2026-12-27'), fn_menu_do_ciclo('2026-12-21'),
                    'domingo = segunda');
  perform assert_eq(fn_menu_do_ciclo('2025-12-28'), fn_menu_do_ciclo('2025-12-22'),
                    'domingo = segunda, antes da ancora');

  raise notice 'criacao da semana';
  v_id := fn_ensure_week('2026-09-23');          -- uma quarta
  select * into v_w from weeks where id = v_id;
  perform assert_eq(v_w.iso_code, '2026-W39', 'codigo');
  perform assert_eq(v_w.starts_on, '2026-09-21'::date, 'comeca na segunda');
  perform assert_eq(v_w.ends_on, '2026-09-27'::date, 'termina no domingo');
  perform assert_eq(v_w.status, 'open'::week_status, 'nasce aberta');
  perform assert_eq(v_w.menu_id is not null, true, 'ja vem com menu do ciclo');

  raise notice 'idempotencia';
  -- qualquer dia da mesma semana devolve a MESMA semana, sem duplicar
  perform assert_eq(fn_ensure_week('2026-09-21'), v_id, 'segunda');
  perform assert_eq(fn_ensure_week('2026-09-27'), v_id, 'domingo');
  perform assert_eq((select count(*)::int from weeks where starts_on = '2026-09-21'),
                    1, 'uma linha so');

  raise notice 'menu trocado a mao nao volta atras';
  update weeks set menu_id = (select id from menus where cycle_position = 1) where id = v_id;
  perform fn_ensure_week('2026-09-23');
  perform assert_eq((select cycle_position from menus
                      where id = (select menu_id from weeks where id = v_id)),
                    1, 'ensure nao sobrescreve o menu');

  raise notice 'cutoff passou?';
  -- datas relativas a hoje: fixar ano no teste o faz quebrar sozinho com o
  -- passar do tempo, e a falha nao apontaria bug nenhum.
  --
  -- Criar e consultar em statements SEPARADOS: fn_passou_cutoff e STABLE e ve
  -- o snapshot do inicio do statement, entao nao enxergaria a semana inserida
  -- na mesma linha de codigo.
  v_passada := fn_ensure_week(fn_hoje_operacional() - 60);
  perform assert_eq(fn_passou_cutoff(v_passada), true, 'semana de dois meses atras');

  v_futura := fn_ensure_week(fn_hoje_operacional() + 30);
  perform assert_eq(fn_passou_cutoff(v_futura), false, 'semana futura ainda nao');

  raise notice 'SEMANAS OK';
end $t$;

-- --------------------------- ordem do menu e clientes sumindo (reuniao 22/09)
do $ordem$
declare
  v_u uuid := gen_random_uuid(); v_m uuid; v_ids uuid[]; v_n int;
  v_novo uuid; v_ativos uuid[];
begin
  insert into auth.users (id, email) values (v_u, 'menu.ord@teste.local');
  update profiles set role = 'operacao', status = 'ativo' where id = v_u;
  perform set_config('request.jwt.claim.sub', v_u::text, true);

  select menu_id into v_m from menu_dishes group by menu_id order by count(*) desc limit 1;

  raise notice 'todo prato do menu tem posicao — ordem nunca fica por conta do banco';
  perform assert_eq((select count(*)::int from menu_dishes
                      where menu_id = v_m and position is null), 0,
                    'nenhum prato sem posicao');

  raise notice 'a equipe reordena o menu inteiro numa chamada';
  select array_agg(dish_id order by position desc) into v_ids
    from menu_dishes where menu_id = v_m;
  v_n := fn_ordenar_menu(v_m, v_ids);
  perform assert_eq(v_n, array_length(v_ids, 1), 'todas as linhas gravadas');
  perform assert_eq((select dish_id from menu_dishes
                      where menu_id = v_m order by position limit 1),
                    v_ids[1], 'quem foi posto em primeiro e o primeiro');

  raise notice 'prato novo entra no FIM, nao no comeco';
  -- senao todo prato incluido cairia na frente da folha e a equipe teria de
  -- reordenar de novo a cada inclusao
  insert into dishes (name_pt, name_en, category)
    values ('Prato do fim', 'Last dish', 'classico') returning id into v_novo;
  insert into menu_dishes (menu_id, dish_id) values (v_m, v_novo);
  perform assert_eq((select dish_id from menu_dishes
                      where menu_id = v_m order by position desc limit 1),
                    v_novo, 'o recem-incluido e o ultimo');

  raise notice 'ordenar menu RECUSA prato que nao esta nele';
  -- mesma falha da entrega: 0 linhas e silencio. A folha sairia na ordem
  -- antiga e a tela mostraria a nova ate alguem recarregar.
  begin
    perform fn_ordenar_menu(v_m, array[gen_random_uuid()]);
    raise exception 'FALHOU: aceitou prato de fora do menu';
  exception when sqlstate 'LB409' then raise notice '  ok  recusa prato de fora';
  end;
  begin
    perform fn_ordenar_menu(v_m, array[v_ids[1], v_ids[1]]);
    raise exception 'FALHOU: aceitou o mesmo prato duas vezes';
  exception when sqlstate 'LB422' then raise notice '  ok  recusa prato repetido';
  end;

  -- A TELA MANDA SO OS ATIVOS: a lista de Ordem do menu mostra o que esta
  -- ligado, porque e o que a semana vai ter. Os testes acima mandam o menu
  -- INTEIRO, que e uma chamada que a tela nunca faz — e foi por isso que o
  -- empate passou. Numerar 1..N so o que chegou deixava o prato desligado com
  -- a posicao velha dentro da faixa, e ao ser religado ele empatava com um
  -- ativo. Empate e ordem que muda sozinha: a folha da cozinha sai numa
  -- sequencia hoje e noutra amanha.
  raise notice 'ordenar SO OS ATIVOS nao deixa empate com os desligados';
  update menu_dishes set active = false
   where menu_id = v_m and dish_id = v_ids[2];

  select array_agg(dish_id order by position) into v_ativos
    from menu_dishes where menu_id = v_m and active;
  perform fn_ordenar_menu(v_m, v_ativos);

  -- liga de volta, que e o ciclo normal dos 4 menus (§4). O upsert de ligar
  -- nao mexe em position, entao o que vale e a posicao que ficou gravada.
  update menu_dishes set active = true
   where menu_id = v_m and dish_id = v_ids[2];

  perform assert_eq((select count(*)::int from (
                       select position from menu_dishes where menu_id = v_m
                        group by position having count(*) > 1) e),
                    0, 'nenhuma posicao com dois pratos');
  -- e a ordem que a equipe pediu continua valendo para os ativos
  perform assert_eq((select dish_id from menu_dishes
                      where menu_id = v_m and active order by position limit 1),
                    v_ativos[1], 'o primeiro ativo segue sendo o primeiro');

  raise notice 'e quem nao e da equipe nao reordena';
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform fn_ordenar_menu(v_m, v_ids);
    raise exception 'FALHOU: anonimo reordenou o menu';
  exception when sqlstate 'LB403' then raise notice '  ok  recusa quem nao e da equipe';
  end;

  raise notice 'ORDEM DO MENU OK';
end $ordem$;

do $sumindo$
declare
  v_u uuid := gen_random_uuid(); v_p uuid; v_s uuid; v_d uuid;
  w1 uuid; w2 uuid; v_a uuid; v_b uuid; v_c uuid;
begin
  insert into auth.users (id, email) values (v_u, 'sumindo@teste.local');
  update profiles set role = 'operacao', status = 'ativo' where id = v_u;
  perform set_config('request.jwt.claim.sub', v_u::text, true);

  select id into v_s from sizes where code = 'S';
  select id into v_p from plans where active and meals_qty = 5
   order by name_pt limit 1;
  w1 := fn_ensure_week(fn_hoje_operacional() - 28);
  w2 := fn_ensure_week(fn_hoje_operacional() - 21);
  -- prato de REFEICAO e com ORDEM (ver pricing_test): breakfast aqui mudaria
  -- o que o pedido cobra sem o teste perceber
  select md.dish_id into v_d from menu_dishes md
    join dishes d on d.id = md.dish_id
   where md.menu_id = (select menu_id from weeks where id = w1)
     and d.category <> 'breakfast'
   order by d.name_pt limit 1;

  insert into customers (first_name, phone_e164, status) values
    ('Sumiu Mesmo','+15551110001','ativo'),
    ('Pausou E Avisou','+15551110002','ativo'),
    ('Nunca Comprou','+15551110003','ativo');
  select id into v_a from customers where phone_e164 = '+15551110001';
  select id into v_b from customers where phone_e164 = '+15551110002';
  select id into v_c from customers where phone_e164 = '+15551110003';

  perform fn_create_order(jsonb_build_object('customer_id', x, 'week_id', w1,
    'kind','plan','plan_id',v_p,'size_id',v_s,
    'items', jsonb_build_array(jsonb_build_object('type','dish','dish_id',v_d,'qty',5))))
    from unnest(array[v_a, v_b]) x;
  perform fn_set_week_status(v_b, w2, 'skip');

  raise notice 'quem comprava e parou aparece';
  perform assert_eq((select count(*)::int from fn_clientes_sumindo(1)
                      where customer_id = v_a), 1, 'o que sumiu esta na lista');

  raise notice 'quem AVISOU que pausa nao aparece — avisado nao e perdido';
  perform assert_eq((select count(*)::int from fn_clientes_sumindo(1)
                      where customer_id = v_b), 0, 'Skip fica de fora');

  raise notice 'e quem nunca comprou tambem nao: isso e lead, outra conversa';
  perform assert_eq((select count(*)::int from fn_clientes_sumindo(1)
                      where customer_id = v_c), 0, 'sem historico, fora');

  raise notice 'a janela e pergunta de tela: pedir mais semanas encurta a lista';
  perform assert_eq((select count(*)::int from fn_clientes_sumindo(99)), 0,
                    'ninguem sumiu ha 99 semanas');

  raise notice 'CLIENTES SUMINDO OK';
end $sumindo$;

-- ------------------------------------------------ semana corrente para todos
-- Relato da cliente, segunda 07/12/2026: a Produção mostrava a W49 porque lia
-- "a última semana que existe", e a W50 só nascia quando alguém abria a tela
-- Semana. O que se prova: a COZINHA, que não escreve em weeks, recebe a semana
-- do calendário — criada se faltar — e não a anterior.
do $fx$
begin
  insert into auth.users (id, email, email_confirmed_at) values
    ('7e57a000-0000-4000-8000-00000000c001', 'cozinha.semana@teste.local', now()),
    ('7e57a000-0000-4000-8000-00000000c002', 'semperfil.semana@teste.local', now());
  update profiles set role = 'cozinha', status = 'ativo'
   where id = '7e57a000-0000-4000-8000-00000000c001';
  -- o segundo fica sem perfil ATIVO: e o caso do guard
  update profiles set status = 'desativado'
   where id = '7e57a000-0000-4000-8000-00000000c002';

  -- Garante o cenário da segunda de manhã quando dá: semana do dia AUSENTE e
  -- uma anterior presente. Contra o Supabase a semana do dia pode já ter
  -- pedido e não sai; aí o teste ainda prova a escolha, só não a criação.
  perform fn_ensure_week(fn_hoje_operacional() - 7);
  delete from weeks w
   where w.starts_on = fn_inicio_semana(fn_hoje_operacional())
     and not exists (select 1 from orders o where o.week_id = w.id);
  -- o esperado é calculado AQUI, como superusuário: a Cozinha não lê
  -- settings, de onde sai o fuso, e calcular lá dentro dava nulo
  perform set_config('lb.semana_do_dia',
    fn_codigo_semana(fn_inicio_semana(fn_hoje_operacional())), false);
  perform set_config('lb.semana_faltava',
    (not exists (select 1 from weeks
                  where starts_on = fn_inicio_semana(fn_hoje_operacional())))::text, false);
end $fx$;

set local role authenticated;
set local request.jwt.claim.sub = '7e57a000-0000-4000-8000-00000000c001';

do $t$
declare
  v_codigo text := current_setting('lb.semana_do_dia');
  v_veio   text;
begin
  raise notice 'a Cozinha abre a Producao na semana do calendario';
  select iso_code into v_veio from fn_semana_corrente();
  perform assert_eq(v_veio, v_codigo, 'semana do dia, nao a ultima cadastrada');
  -- chamar de novo devolve a MESMA, sem empilhar outra
  perform assert_eq((select iso_code from fn_semana_corrente()), v_codigo,
                    'idempotente');
end $t$;

reset role;
do $t$
begin
  if current_setting('lb.semana_faltava')::boolean then
    perform assert_eq(
      (select count(*)::int from weeks
        where starts_on = fn_inicio_semana(fn_hoje_operacional())),
      1, 'a semana que faltava foi criada pela Cozinha, uma vez so');
  else
    raise notice '  --  semana do dia ja tinha pedido; criacao provada no banco local';
  end if;
end $t$;

set local role authenticated;
set local request.jwt.claim.sub = '7e57a000-0000-4000-8000-00000000c002';
do $t$
begin
  raise notice 'sem perfil ativo, nao cria nada';
  begin
    perform fn_semana_corrente();
    raise exception 'FALHOU: perfil desativado abriu semana';
  exception when sqlstate 'LB403' then raise notice '  ok  perfil desativado recusado (LB403)';
  end;
end $t$;

reset role;
do $t$
begin
  perform assert_eq(has_function_privilege('anon', 'fn_semana_corrente()', 'execute'),
                    false, 'anon nao alcanca: a porta dele e fn_link_*');
  raise notice 'SEMANA CORRENTE OK';
end $t$;

rollback;
