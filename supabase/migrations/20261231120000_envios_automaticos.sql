-- LifeBox · CRM, etapa 3: envios automáticos pelo WhatsApp
-- Ref: docs/PLANO-CRM-ETAPA3.md · documento "CRM da LifeBox", bloco 3
--
-- Quatro rotinas, do documento da cliente:
--   menu        segunda: o link do cardápio para quem está em Aguardando seleção
--   lembrete    terça a quinta: para quem ainda não escolheu, outro texto
--   ultimo_dia  no dia do fechamento: o prazo em destaque (toma o lugar do
--               lembrete nesse dia, quando está ligado)
--   cobranca    a equipe aciona, para os pedidos aguardando pagamento
--
-- Tudo nasce DESLIGADO. Texto, dia, hora e o ritmo do envio são cadastro.
--
-- O RITMO (30/12/2026, pedido da Nexla, para o número não ser marcado como
-- envio em massa): um envio por vez no sistema inteiro, com intervalo
-- aleatório entre `atraso_min_seg` e `atraso_max_seg` (1 a 5 minutos), em
-- lotes de `lote` (30) com `pausa_min` (30 minutos) entre eles, e só dentro
-- da janela do dia (9h às 20h, no fuso da operação). O que não saiu até o fim
-- da janela não sai mais: o dia seguinte tem a própria rotina.
--
-- CADA MENSAGEM É REESCRITA pela IA, com outras palavras e a mesma ideia. O
-- n8n pede a variação (`fn_envio_textos_pendentes`) e devolve
-- (`fn_envio_definir_variacao`), com as variáveis ainda entre chaves. O banco
-- confere a variação antes de aceitar: as mesmas variáveis, nenhum número,
-- link ou preço que o modelo não tinha, tamanho parecido. Variação recusada
-- manda o modelo daquela pessoa. Sem variação nenhuma (a IA fora do ar), a
-- fila ESPERA em vez de mandar setenta mensagens iguais.
--
-- Antes de cada envio, a pessoa é conferida de novo (`fn_envio_motivo`):
-- quem escolheu os pratos, pulou, cancelou, pediu para não receber ou está
-- falando com a equipe sai do lembrete; quem pagou ou mandou o comprovante
-- sai da cobrança. Fica registrado o porquê.
--
-- O envio sai pelo MESMO caminho da resposta da equipe: registra a mensagem
-- (autor `sistema`, que não abre lead nem tira a conversa da Dani) e chama o
-- fluxo "lifebox - enviar" pelo pg_net. Quem bate o relógio é o n8n, a cada
-- minuto (`fn_envio_tick`), porque o projeto não tem pg_cron.

-- ---------------------------------------------------------------- opt-out
alter table customers add column if not exists wa_sem_envios_at timestamptz;
comment on column customers.wa_sem_envios_at is
  'Pediu para não receber os envios automáticos (menu e lembretes). A cobrança '
  'é do pedido e continua.';

-- --------------------------------------------------------------- rotinas
create table if not exists wa_rotinas (
  key        text primary key check (key in ('menu', 'lembrete', 'ultimo_dia', 'cobranca')),
  ativa      boolean not null default false,
  dias       int[]   not null default '{}',
  hora       time    not null default '10:00',
  texto      text    not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles(id)
);
comment on table wa_rotinas is
  'Envios automáticos do WhatsApp (CRM etapa 3). dias = ISO, 1 é segunda. O '
  '"último dia" ignora dias: roda no dia do fechamento da semana. A cobrança '
  'ignora ativa, dias e hora: é a equipe quem aciona.';

insert into wa_rotinas (key, dias, hora, texto) values
  ('menu', '{1}', '10:00',
   E'Oi, {nome}! 💚 O menu da semana já está no ar. Dá uma olhada nos pratos e escolhe os seus por aqui:\n{link_cardapio}\n\nO pedido fecha {fechamento}, e a entrega é {data_entrega}. Qualquer dúvida, é só chamar!'),
  ('lembrete', '{2,3,4}', '11:00',
   E'Oi, {nome}! Passando para lembrar de escolher seus pratos desta semana 😊\n{link_pedido}\n\nO pedido fecha {fechamento}.'),
  ('ultimo_dia', '{}', '10:00',
   E'{nome}, hoje é o último dia para escolher seus pratos desta semana! ⏰\nO pedido fecha {fechamento}:\n{link_pedido}'),
  ('cobranca', '{}', '10:00',
   E'Oi, {nome}! Tudo bem? 💚 Seu pedido {numero_pedido} está aguardando pagamento: {valor}.\n\n{instrucoes_pagamento}\n\nQualquer dúvida, é só chamar!')
on conflict (key) do nothing;

create trigger touch before update on wa_rotinas
  for each row execute function tg_touch_updated_at();

insert into settings (key, value, description) values
  ('wa_envio_ritmo',
   '{"atraso_min_seg": 60, "atraso_max_seg": 300, "lote": 30, "pausa_min": 30, "inicio": "09:00", "fim": "20:00"}',
   'Ritmo dos envios automáticos do WhatsApp: intervalo aleatório entre um e '
   'outro, tamanho do lote, pausa entre lotes e a janela do dia.'),
  ('site_url', 'null',
   'Endereço do site, para os links das mensagens automáticas ({link_pedido}, {link_cardapio}).'),
  ('wa_envio_relogio', 'null',
   'Última vez que o relógio dos envios (n8n, a cada minuto) bateu. A tela avisa quando para.')
on conflict (key) do nothing;

-- -------------------------------------------------------------- disparos
create table if not exists wa_disparos (
  id               uuid primary key default gen_random_uuid(),
  rotina           text not null references wa_rotinas(key),
  week_id          uuid not null references weeks(id),
  dia              date not null,
  status           text not null default 'enviando'
                   check (status in ('enviando', 'concluido', 'cancelado')),
  texto            text not null,
  criado_por       uuid references profiles(id),
  created_at       timestamptz not null default now(),
  proximo_em       timestamptz,
  enviados_no_lote int not null default 0,
  terminou_em      timestamptz,
  cancelado_por    uuid references profiles(id)
);
comment on table wa_disparos is
  'Uma rodada de envio: a rotina de um dia, ou uma cobrança acionada pela '
  'equipe. texto = o modelo no momento da criação. criado_por nulo = rotina.';
-- a rotina automática roda uma vez por dia; cobrança pode várias
create unique index if not exists wa_disparos_um_por_dia
  on wa_disparos (rotina, week_id, dia) where rotina <> 'cobranca';
create index if not exists wa_disparos_fila on wa_disparos (proximo_em) where status = 'enviando';

create table if not exists wa_disparo_itens (
  id                 uuid primary key default gen_random_uuid(),
  disparo_id         uuid not null references wa_disparos(id) on delete cascade,
  customer_id        uuid not null references customers(id) on delete cascade,
  order_id           uuid references orders(id) on delete set null,
  phone_e164         text not null,
  ordem              int  not null,
  variacao           text,
  variacao_pedida_em timestamptz,
  variacao_falhou    boolean not null default false,
  status             text not null default 'na_fila'
                     check (status in ('na_fila', 'enviado', 'pulado', 'cancelado', 'falhou')),
  motivo             text,
  message_id         uuid references wa_messages(id) on delete set null,
  texto_enviado      text,
  enviado_em         timestamptz,
  created_at         timestamptz not null default now()
);
comment on table wa_disparo_itens is
  'Uma pessoa numa rodada. variacao = o texto reescrito pela IA, com as '
  'variáveis entre chaves; nula e variacao_falhou falso = ainda não veio. '
  'enviado = entregue ao fluxo de envio; o desfecho é o de wa_messages.';
-- um pedido entra uma vez por cobrança (a seleção já vem única de
-- customer_weeks). Sobre o pedido, não sobre a pessoa: o pedido apagado vira
-- nulo, sai do índice e não colide com o outro pedido dela.
create unique index if not exists wa_disparo_itens_pedido_uma_vez
  on wa_disparo_itens (disparo_id, order_id) where order_id is not null;
create index if not exists wa_disparo_itens_fila on wa_disparo_itens (disparo_id, ordem)
  where status = 'na_fila';
create index if not exists wa_disparo_itens_cliente on wa_disparo_itens (customer_id);

alter table wa_rotinas enable row level security;
alter table wa_disparos enable row level security;
alter table wa_disparo_itens enable row level security;
create policy wa_rotinas_staff_read on wa_rotinas for select using (is_staff());
create policy wa_disparos_staff_read on wa_disparos for select using (is_staff());
create policy wa_disparo_itens_staff_read on wa_disparo_itens for select using (is_staff());
-- escrita só pelas funções
revoke all on wa_rotinas, wa_disparos, wa_disparo_itens from public, anon;
revoke insert, update, delete on wa_rotinas, wa_disparos, wa_disparo_itens from authenticated;
grant select on wa_rotinas, wa_disparos, wa_disparo_itens to authenticated;

-- ---------------------------------------------- Aguardando, sem o guarda
-- O relógio do n8n precisa encher a primeira coluna antes do menu de
-- segunda, e ele não é da equipe. A regra é a mesma de 20261211140000; o
-- guarda fica na função da tela, que passou a ser definer para chamar esta.
create or replace function fn_preencher_aguardando_interno(p_week uuid)
returns int
language plpgsql security definer set search_path = public as $fn$
declare
  w       weeks%rowtype;
  v_n     int := coalesce((select (value #>> '{}')::int from settings
                           where key = 'aguardando_semanas'), 4);
  v_feito int;
begin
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

create or replace function fn_preencher_aguardando(p_week uuid)
returns int
language plpgsql security definer set search_path = public as $fn$
begin
  if not is_staff() then
    raise exception 'Só a equipe.' using errcode = 'LB403';
  end if;
  return fn_preencher_aguardando_interno(p_week);
end $fn$;

-- ---------------------------------------------------------------- textos
/** As variáveis que cada rotina aceita. Variável fora da lista seria
 *  mandada crua para o cliente, com chave e tudo. */
create or replace function fn_envio_variaveis_aceitas(p_rotina text) returns text[]
language sql immutable as $fn$
  select case when p_rotina = 'cobranca'
    then array['nome', 'semana', 'data_entrega', 'numero_pedido', 'valor', 'total',
               'forma_pagamento', 'instrucoes_pagamento', 'link_pagamento']
    else array['nome', 'semana', 'data_entrega', 'fechamento', 'link_pedido', 'link_cardapio'] end
$fn$;

/** As variáveis {assim} de um texto, sem repetição e em ordem. */
create or replace function fn_envio_chaves(p_texto text) returns text[]
language sql immutable as $fn$
  select coalesce(array(
    select distinct m[1] from regexp_matches(coalesce(p_texto, ''), '\{([a-z_]+)\}', 'g') m
     order by 1), '{}')
$fn$;

/** Troca as variáveis pelo valor. Variável vazia some sem deixar linha em
 *  branco dobrada. */
create or replace function fn_envio_render(p_texto text, p_vars jsonb) returns text
language plpgsql immutable as $fn$
declare v text := coalesce(p_texto, ''); k text;
begin
  for k in select jsonb_object_keys(coalesce(p_vars, '{}')) loop
    v := replace(v, '{' || k || '}', coalesce(p_vars->>k, ''));
  end loop;
  v := regexp_replace(v, '[ \t]+\n', E'\n', 'g');
  v := regexp_replace(v, '\n{3,}', E'\n\n', 'g');
  return btrim(v, E' \n\t');
end $fn$;

/** A variação da IA serve? As mesmas variáveis; nenhum número, link, preço
 *  ou chave solta que o modelo não tinha; tamanho parecido. O que passa
 *  daqui vai para o cliente sem ninguém ler. */
create or replace function fn_envio_variacao_valida(p_base text, p_var text) returns boolean
language plpgsql immutable as $fn$
declare
  b text := coalesce(p_base, '');
  v text := btrim(coalesce(p_var, ''));
  b_sem text; v_sem text;
  numeros_b text[]; numeros_v text[];
begin
  if v = '' then return false; end if;
  if fn_envio_chaves(b) <> fn_envio_chaves(v) then return false; end if;
  b_sem := regexp_replace(b, '\{[a-z_]+\}', '', 'g');
  v_sem := regexp_replace(v, '\{[a-z_]+\}', '', 'g');
  -- o tamanho é o das palavras: só as variáveis em fila também "têm tamanho"
  if length(v_sem) < length(b_sem) * 0.5 or length(v_sem) > length(b_sem) * 2 + 40 then
    return false;
  end if;
  -- chave que não é variável ({Nome}, { nome }) iria crua para o cliente
  if v_sem ~ '[{}]' then return false; end if;
  -- link, preço e número só se o modelo já tinha
  if (length(v_sem) - length(replace(lower(v_sem), 'http', ''))) >
     (length(b_sem) - length(replace(lower(b_sem), 'http', ''))) then return false; end if;
  if position('www.' in lower(v_sem)) > 0 and position('www.' in lower(b_sem)) = 0 then return false; end if;
  if position('$' in v_sem) > 0 and position('$' in b_sem) = 0 then return false; end if;
  numeros_b := coalesce(array(select m[1] from regexp_matches(b_sem, '(\d+)', 'g') m), '{}');
  numeros_v := coalesce(array(select m[1] from regexp_matches(v_sem, '(\d+)', 'g') m), '{}');
  if not numeros_v <@ numeros_b then return false; end if;
  return true;
end $fn$;

/** "quinta (31/12) às 6 PM": como a LifeBox escreve o horário. */
create or replace function fn_envio_quando(p_ts timestamptz, p_tz text, p_com_hora boolean)
returns text
language sql immutable as $fn$
  select (array['segunda','terça','quarta','quinta','sexta','sábado','domingo'])
           [extract(isodow from (p_ts at time zone p_tz))::int]
         || ' (' || to_char(p_ts at time zone p_tz, 'DD/MM') || ')'
         || case when p_com_hora then ' às ' ||
              case when extract(minute from (p_ts at time zone p_tz)) = 0
                   then to_char(p_ts at time zone p_tz, 'FMHH12 AM')
                   else to_char(p_ts at time zone p_tz, 'FMHH12:MI AM') end
            else '' end
$fn$;

/** O valor de cada variável para uma pessoa, NA HORA do envio: o valor a
 *  receber de uma cobrança é o de agora, não o de quando a fila nasceu. */
create or replace function fn_envio_variaveis(p_rotina text, p_week uuid, p_customer uuid,
                                              p_order uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare
  c     customers%rowtype;
  w     weeks%rowtype;
  o     orders%rowtype;
  v_tz  text := coalesce((select value #>> '{}' from settings where key = 'timezone'),
                         'America/New_York');
  v_site text := rtrim(coalesce((select value #>> '{}' from settings where key = 'site_url'), ''), '/');
  v_vars jsonb;
  v_m    jsonb;
begin
  select * into c from customers where id = p_customer;
  select * into w from weeks where id = p_week;
  v_vars := jsonb_build_object(
    'nome',          coalesce(nullif(btrim(c.first_name), ''), ''),
    'semana',        regexp_replace(coalesce(w.iso_code, ''), '^\d+-', ''),
    'data_entrega',  case when w.ends_on is null then ''
                          else fn_envio_quando(w.ends_on::timestamp at time zone v_tz, v_tz, false) end,
    'fechamento',    case when w.cutoff_at is null then ''
                          else fn_envio_quando(w.cutoff_at, v_tz, true) end,
    'link_pedido',   case when v_site = '' then '' else v_site || '/pedido' end,
    'link_cardapio', case when v_site = '' then '' else v_site || '/cardapio' end);

  if p_rotina = 'cobranca' and p_order is not null then
    select * into o from orders where id = p_order;
    v_m := fn_mensagem_pedido(p_order, 'pt')->'variaveis';
    v_vars := v_vars || jsonb_build_object(
      'numero_pedido',        coalesce(v_m->>'numero_pedido', ''),
      'total',                coalesce(v_m->>'total', ''),
      'valor',                '$' || to_char(greatest(o.total_cents - case when o.payment_status = 'parcial'
                                then o.paid_amount_cents else 0 end, 0) / 100.0, 'FM999,999,990.00'),
      'forma_pagamento',      coalesce(v_m->>'forma_pagamento', ''),
      'instrucoes_pagamento', coalesce(v_m->>'instrucoes_pagamento', ''),
      'link_pagamento',       coalesce(v_m->>'link_pagamento', ''),
      'data_entrega',         coalesce(v_m->>'data_entrega', v_vars->>'data_entrega'));
  end if;
  return v_vars;
end $fn$;

-- ------------------------------------------------------------- quem recebe
/** Por que esta pessoa NÃO recebe agora; nulo = recebe. Conferido ao criar a
 *  fila e de novo antes de cada envio (documento da cliente, bloco 3). */
create or replace function fn_envio_motivo(p_rotina text, p_week uuid, p_customer uuid,
                                           p_order uuid)
returns text
language plpgsql stable security definer set search_path = public as $fn$
declare
  c       customers%rowtype;
  o       orders%rowtype;
  v_horas int := coalesce((select (value #>> '{}')::int from settings
                           where key = 'wa_atendimento_horas'), 12);
begin
  select * into c from customers where id = p_customer;
  if c.id is null then return 'o cadastro foi apagado'; end if;

  if p_rotina = 'cobranca' then
    select * into o from orders where id = p_order;
    if o.id is null then return 'o pedido foi apagado'; end if;
    if o.canceled_at is not null then return 'o pedido foi cancelado'; end if;
    if o.payment_status = 'comprovante_recebido' then return 'mandou o comprovante'; end if;
    if o.payment_status not in ('aguardando_pagamento', 'parcial') then return 'já pagou'; end if;
    -- entre parênteses: o IF do plpgsql termina no primeiro THEN, inclusive o do CASE
    if (o.total_cents - (case when o.payment_status = 'parcial' then o.paid_amount_cents else 0 end)) <= 0 then
      return 'não há valor a receber';
    end if;
    return null;
  end if;

  if c.wa_sem_envios_at is not null then return 'pediu para não receber'; end if;
  if c.status <> 'ativo' then return 'o cadastro não está ativo'; end if;
  if fn_passou_cutoff(p_week) then return 'a semana já fechou'; end if;
  if exists (select 1 from orders where customer_id = c.id and week_id = p_week
                                     and canceled_at is null) then
    return 'já fez o pedido';
  end if;
  if not exists (select 1 from customer_weeks where customer_id = c.id and week_id = p_week
                                               and order_status = 'aguardando_selecao') then
    return 'saiu de Aguardando seleção';
  end if;
  if exists (select 1 from wa_conversations wc
              where wc.phone_e164 = any(fn_telefone_variantes(c.phone_e164))
                and wc.state = 'atendimento'
                and wc.last_team_at > now() - make_interval(hours => v_horas)) then
    return 'está falando com a equipe';
  end if;
  return null;
end $fn$;

/** Monta a rodada: a fila em ordem aleatória, e quem ficou de fora com o
 *  porquê. Devolve nulo se a rotina já rodou hoje. */
create or replace function fn_envio_criar(p_rotina text, p_week uuid, p_por uuid,
                                          p_orders uuid[] default null)
returns uuid
language plpgsql security definer set search_path = public as $fn$
declare
  v_id    uuid;
  v_texto text := (select texto from wa_rotinas where key = p_rotina);
begin
  if p_rotina = 'cobranca' then
    insert into wa_disparos (rotina, week_id, dia, texto, criado_por, proximo_em)
    values (p_rotina, p_week, fn_hoje_operacional(), v_texto, p_por, now())
    returning id into v_id;

    insert into wa_disparo_itens (disparo_id, customer_id, order_id, phone_e164, ordem,
                                  status, motivo)
    select v_id, o.customer_id, o.id, coalesce(nullif(o.phone_e164, ''), c.phone_e164),
           row_number() over (order by random()),
           case when m.motivo is null then 'na_fila' else 'pulado' end, m.motivo
      from orders o join customers c on c.id = o.customer_id
      cross join lateral (select fn_envio_motivo('cobranca', p_week, o.customer_id, o.id) as motivo) m
     where o.id = any(p_orders) and o.week_id = p_week;
  else
    insert into wa_disparos (rotina, week_id, dia, texto, criado_por, proximo_em)
    values (p_rotina, p_week, fn_hoje_operacional(), v_texto, p_por, now())
    on conflict (rotina, week_id, dia) where rotina <> 'cobranca' do nothing
    returning id into v_id;
    if v_id is null then return null; end if;

    insert into wa_disparo_itens (disparo_id, customer_id, phone_e164, ordem, status, motivo)
    select v_id, c.id, c.phone_e164, row_number() over (order by random()),
           case when m.motivo is null then 'na_fila' else 'pulado' end, m.motivo
      from customer_weeks cw join customers c on c.id = cw.customer_id
      cross join lateral (select fn_envio_motivo(p_rotina, p_week, c.id, null) as motivo) m
     where cw.week_id = p_week and cw.order_status = 'aguardando_selecao';
  end if;

  if not exists (select 1 from wa_disparo_itens where disparo_id = v_id and status = 'na_fila') then
    update wa_disparos set status = 'concluido', terminou_em = now() where id = v_id;
  end if;
  return v_id;
end $fn$;

-- ---------------------------------------------------------------- o relógio
/** Chamado pelo n8n a cada minuto. Cria as rodadas do dia que estão na hora
 *  e manda UMA mensagem, no máximo, respeitando o intervalo e o lote. */
create or replace function fn_envio_tick() returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_tz     text := coalesce((select value #>> '{}' from settings where key = 'timezone'),
                            'America/New_York');
  v_ritmo  jsonb := coalesce((select value from settings where key = 'wa_envio_ritmo'), '{}');
  v_agora  timestamp;
  v_hoje   date;
  v_hora   time;
  v_ini    time;
  v_fim    time;
  v_min    int;
  v_max    int;
  v_lote   int;
  v_pausa  int;
  v_week   uuid;
  w        weeks%rowtype;
  r        wa_rotinas%rowtype;
  d        wa_disparos%rowtype;
  it       wa_disparo_itens%rowtype;
  v_motivo text;
  v_texto  text;
  v_msg    uuid;
  v_conv   wa_conversations%rowtype;
  v_url    text;
  v_n      int;
  v_gap    int;
  v_criados text[] := '{}';
  v_enviado uuid;
  v_pulados int := 0;
  v_fecha_hoje boolean;
begin
  -- dois relógios ao mesmo tempo mandariam duas mensagens no mesmo minuto
  if not pg_try_advisory_xact_lock(hashtext('fn_envio_tick')) then
    return jsonb_build_object('ocupado', true);
  end if;
  -- sinal de vida: com fila parada e relógio quieto, a tela diz que é o relógio
  update settings set value = to_jsonb(now()) where key = 'wa_envio_relogio';

  v_agora := now() at time zone v_tz;
  v_hoje  := v_agora::date;
  v_hora  := v_agora::time;
  v_ini   := coalesce((v_ritmo->>'inicio')::time, '09:00');
  v_fim   := coalesce((v_ritmo->>'fim')::time, '20:00');
  v_min   := greatest(coalesce((v_ritmo->>'atraso_min_seg')::int, 60), 60);
  v_max   := greatest(coalesce((v_ritmo->>'atraso_max_seg')::int, 300), v_min);
  v_lote  := greatest(coalesce((v_ritmo->>'lote')::int, 30), 1);
  v_pausa := greatest(coalesce((v_ritmo->>'pausa_min')::int, 30), 0);

  -- fora da janela, o que sobrou não sai mais: o dia seguinte tem a própria
  -- rotina, e cobrança fora de hora é pior que nenhuma
  if v_hora < v_ini or v_hora >= v_fim then
    update wa_disparo_itens i set status = 'cancelado', motivo = 'passou do horário de envio'
      from wa_disparos d2
     where d2.id = i.disparo_id and d2.status = 'enviando' and i.status = 'na_fila'
       and (v_hora >= v_fim or d2.dia < v_hoje);
    update wa_disparos d2 set status = 'concluido', terminou_em = now()
     where d2.status = 'enviando'
       and not exists (select 1 from wa_disparo_itens i where i.disparo_id = d2.id and i.status = 'na_fila');
    return jsonb_build_object('fora_da_janela', true);
  end if;

  -- 1. as rotinas que estão na hora
  v_week := fn_ensure_week(null);
  select * into w from weeks where id = v_week;
  v_fecha_hoje := (w.cutoff_at at time zone v_tz)::date = v_hoje;
  if not fn_passou_cutoff(v_week) then
    for r in select * from wa_rotinas where ativa and key in ('menu', 'lembrete', 'ultimo_dia')
              order by key loop
      if r.key = 'ultimo_dia' then
        continue when not v_fecha_hoje;
      else
        continue when not (extract(isodow from v_agora)::int = any(r.dias));
        -- no dia do fechamento o "último dia" toma o lugar do lembrete
        continue when r.key = 'lembrete' and v_fecha_hoje
                  and exists (select 1 from wa_rotinas where key = 'ultimo_dia' and ativa);
      end if;
      continue when v_hora < r.hora;
      continue when exists (select 1 from wa_disparos
                             where rotina = r.key and week_id = v_week and dia = v_hoje);
      perform fn_preencher_aguardando_interno(v_week);
      if fn_envio_criar(r.key, v_week, null) is not null then
        v_criados := v_criados || r.key;
      end if;
    end loop;
  end if;

  -- 2. uma mensagem por vez no sistema inteiro: o intervalo vale também
  --    entre rodadas diferentes (menu e cobrança no mesmo dia)
  if exists (select 1 from wa_disparo_itens
              where status = 'enviado' and enviado_em > now() - make_interval(secs => v_min - 5)) then
    return jsonb_build_object('criados', v_criados, 'esperando', 'intervalo');
  end if;

  select * into d from wa_disparos
   where status = 'enviando' and proximo_em <= now()
   order by proximo_em limit 1 for update skip locked;
  if d.id is null then
    return jsonb_build_object('criados', v_criados);
  end if;

  loop
    select * into it from wa_disparo_itens
     where disparo_id = d.id and status = 'na_fila' order by ordem limit 1 for update;
    if it.id is null then
      update wa_disparos set status = 'concluido', terminou_em = now() where id = d.id;
      exit;
    end if;
    -- o texto reescrito ainda não chegou: espera, em vez de mandar o igual
    exit when it.variacao is null and not it.variacao_falhou;

    v_motivo := fn_envio_motivo(d.rotina, d.week_id, it.customer_id, it.order_id);
    if v_motivo is not null then
      update wa_disparo_itens set status = 'pulado', motivo = v_motivo where id = it.id;
      v_pulados := v_pulados + 1;
      continue;
    end if;

    v_url := (select value #>> '{}' from settings where key = 'webhook_wa_enviar');
    if coalesce(btrim(v_url), '') = '' then
      update wa_disparo_itens set status = 'cancelado', motivo = 'o envio pelo sistema não está ligado'
       where disparo_id = d.id and status = 'na_fila';
      update wa_disparos set status = 'concluido', terminou_em = now() where id = d.id;
      exit;
    end if;

    v_texto := fn_envio_render(coalesce(it.variacao, d.texto),
                               fn_envio_variaveis(d.rotina, d.week_id, it.customer_id, it.order_id));
    v_msg := fn_wa_registrar_envio(jsonb_build_object(
      'phone', it.phone_e164, 'author', 'sistema', 'body', v_texto));
    select c.* into v_conv from wa_conversations c
      join wa_messages m on m.conversation_id = c.id where m.id = v_msg;

    begin
      perform net.http_post(
        url := v_url,
        body := jsonb_build_object(
          'evento', 'enviar', 'message_id', v_msg, 'telefone', v_conv.phone_e164,
          'jid', v_conv.jid, 'texto', v_texto),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-lifebox-segredo', (select value from segredos where key = 'webhook_wa_segredo')),
        timeout_milliseconds := 5000);
    exception when others then
      update wa_messages set status = 'falhou', error = sqlerrm where id = v_msg;
    end;

    update wa_disparo_itens
       set status = 'enviado', message_id = v_msg, texto_enviado = v_texto, enviado_em = now()
     where id = it.id;

    -- o próximo: intervalo aleatório, e a pausa ao fechar um lote
    v_n   := d.enviados_no_lote + 1;
    v_gap := v_min + floor(random() * (v_max - v_min + 1))::int;
    if v_n >= v_lote then
      v_gap := v_gap + v_pausa * 60;
      v_n := 0;
    end if;
    update wa_disparos set enviados_no_lote = v_n, proximo_em = now() + make_interval(secs => v_gap)
     where id = d.id;
    if not exists (select 1 from wa_disparo_itens where disparo_id = d.id and status = 'na_fila') then
      update wa_disparos set status = 'concluido', terminou_em = now() where id = d.id;
    end if;
    v_enviado := it.id;
    exit;
  end loop;

  return jsonb_build_object('criados', v_criados, 'enviado', v_enviado, 'pulados', v_pulados);
end $fn$;

-- ----------------------------------------------------- a variação, pelo n8n
/** Os itens que ainda precisam do texto reescrito. Marca o pedido, para dois
 *  relógios seguidos não pedirem a mesma variação duas vezes. */
create or replace function fn_envio_textos_pendentes(p_limite int default 10)
returns table (item_id uuid, texto text, rotina text)
language plpgsql security definer set search_path = public as $fn$
#variable_conflict use_column
begin
  return query
  with alvo as (
    select i.id
      from wa_disparo_itens i join wa_disparos d on d.id = i.disparo_id
     where d.status = 'enviando' and i.status = 'na_fila'
       and i.variacao is null and not i.variacao_falhou
       and (i.variacao_pedida_em is null or i.variacao_pedida_em < now() - interval '10 minutes')
     order by d.created_at, i.ordem
     limit greatest(1, least(coalesce(p_limite, 10), 50))
     for update of i skip locked)
  update wa_disparo_itens i set variacao_pedida_em = now()
    from alvo, wa_disparos d
   where i.id = alvo.id and d.id = i.disparo_id
  returning i.id, d.texto, d.rotina;
end $fn$;

/** A variação volta da IA. Recusada (ou nula, quando a IA não respondeu
 *  duas vezes), essa pessoa recebe o modelo. */
create or replace function fn_envio_definir_variacao(p_item uuid, p_texto text) returns boolean
language plpgsql security definer set search_path = public as $fn$
declare v_base text; v_ok boolean;
begin
  select d.texto into v_base
    from wa_disparo_itens i join wa_disparos d on d.id = i.disparo_id
   where i.id = p_item and i.status = 'na_fila' for update of i;
  if not found then return false; end if;
  v_ok := p_texto is not null and fn_envio_variacao_valida(v_base, p_texto);
  update wa_disparo_itens
     set variacao = case when v_ok then btrim(p_texto) end, variacao_falhou = not v_ok
   where id = p_item;
  return v_ok;
end $fn$;

-- ------------------------------------------------------------- a tela
/** Grava uma rotina. Só o Administrador, como as outras mensagens. */
create or replace function fn_envio_salvar_rotina(p_key text, p_ativa boolean, p_dias int[],
                                                  p_hora time, p_texto text)
returns void
language plpgsql security definer set search_path = public as $fn$
declare
  v_antes wa_rotinas%rowtype;
  v_fora  text[];
  v_site  text := coalesce((select value #>> '{}' from settings where key = 'site_url'), '');
begin
  if not is_admin() then
    raise exception 'Só o Administrador muda os envios automáticos.' using errcode = 'LB403';
  end if;
  select * into v_antes from wa_rotinas where key = p_key for update;
  if v_antes.key is null then
    raise exception 'Rotina desconhecida.' using errcode = 'LB404';
  end if;
  if length(btrim(coalesce(p_texto, ''))) < 10 or length(p_texto) > 1000 then
    raise exception 'O texto precisa ter entre 10 e 1000 letras.' using errcode = 'LB400';
  end if;
  v_fora := array(select k from unnest(fn_envio_chaves(p_texto)) k
                   where k <> all (fn_envio_variaveis_aceitas(p_key)));
  if cardinality(v_fora) > 0 then
    raise exception 'Variável que esta mensagem não conhece: {%}.', array_to_string(v_fora, '}, {')
      using errcode = 'LB400';
  end if;
  if exists (select 1 from unnest(coalesce(p_dias, '{}')) x where x not between 1 and 7) then
    raise exception 'Dia da semana inválido.' using errcode = 'LB400';
  end if;
  if coalesce(p_ativa, false) and p_key in ('menu', 'lembrete') and cardinality(coalesce(p_dias, '{}')) = 0 then
    raise exception 'Escolha pelo menos um dia antes de ligar.' using errcode = 'LB400';
  end if;
  -- o relógio só manda dentro da janela: começar depois do fim é nunca sair
  if coalesce(p_ativa, false) and p_key <> 'cobranca'
     and coalesce(p_hora, v_antes.hora) >= coalesce((select (value->>'fim')::time from settings
                                                      where key = 'wa_envio_ritmo'), '20:00') then
    raise exception 'Esse horário é depois do fim dos envios do dia, no ritmo do envio: a rotina nunca sairia.'
      using errcode = 'LB400';
  end if;
  if coalesce(p_ativa, false) and btrim(v_site) = ''
     and (fn_envio_chaves(p_texto) && array['link_pedido', 'link_cardapio']) then
    raise exception 'Preencha o endereço do site no ritmo do envio antes de ligar: sem ele, o link sairia vazio.'
      using errcode = 'LB400';
  end if;

  update wa_rotinas
     set ativa = case when p_key = 'cobranca' then false else coalesce(p_ativa, false) end,
         dias = array(select distinct x from unnest(coalesce(p_dias, '{}')) x order by 1),
         hora = coalesce(p_hora, hora), texto = btrim(p_texto), updated_by = auth.uid()
   where key = p_key;
  insert into audit_log (entity, action, before, after, user_id)
  values ('wa_rotinas', 'envio_rotina_' || p_key, to_jsonb(v_antes),
          (select to_jsonb(r) from wa_rotinas r where key = p_key), auth.uid());
end $fn$;

/** Grava o ritmo e o endereço do site. Os limites protegem o número: menos
 *  de um minuto entre mensagens e o relógio nem conseguiria obedecer. */
create or replace function fn_envio_salvar_ritmo(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_min int; v_max int; v_lote int; v_pausa int; v_ini time; v_fim time; v_site text;
  v_novo jsonb;
begin
  if not is_admin() then
    raise exception 'Só o Administrador muda os envios automáticos.' using errcode = 'LB403';
  end if;
  begin
    v_min := (p->>'atraso_min_seg')::int; v_max := (p->>'atraso_max_seg')::int;
    v_lote := (p->>'lote')::int; v_pausa := (p->>'pausa_min')::int;
    v_ini := (p->>'inicio')::time; v_fim := (p->>'fim')::time;
  exception when others then
    raise exception 'Algum campo do ritmo não é um número ou horário.' using errcode = 'LB400';
  end;
  if v_min is null or v_min < 60 or v_max is null or v_max < v_min or v_max > 1800 then
    raise exception 'O intervalo vai de 1 a 30 minutos, e o máximo não pode ser menor que o mínimo.'
      using errcode = 'LB400';
  end if;
  if v_lote is null or v_lote not between 1 and 200 then
    raise exception 'O lote vai de 1 a 200 mensagens.' using errcode = 'LB400';
  end if;
  if v_pausa is null or v_pausa not between 0 and 240 then
    raise exception 'A pausa entre lotes vai de 0 a 240 minutos.' using errcode = 'LB400';
  end if;
  if v_ini is null or v_fim is null or v_ini >= v_fim then
    raise exception 'O horário de começar tem de ser antes do de parar.' using errcode = 'LB400';
  end if;
  v_site := rtrim(btrim(coalesce(p->>'site_url', '')), '/');
  if v_site <> '' and v_site !~ '^https://[^\s/]+(/[^\s]*)?$' then
    raise exception 'O endereço do site começa com https://.' using errcode = 'LB400';
  end if;

  v_novo := jsonb_build_object('atraso_min_seg', v_min, 'atraso_max_seg', v_max, 'lote', v_lote,
                               'pausa_min', v_pausa, 'inicio', to_char(v_ini, 'HH24:MI'),
                               'fim', to_char(v_fim, 'HH24:MI'));
  insert into settings (key, value, updated_by) values ('wa_envio_ritmo', v_novo, auth.uid())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by;
  insert into settings (key, value, updated_by)
  values ('site_url', coalesce(to_jsonb(nullif(v_site, '')), 'null'::jsonb), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by;
  insert into audit_log (entity, action, after, user_id)
  values ('settings', 'envio_ritmo', v_novo || jsonb_build_object('site_url', nullif(v_site, '')),
          auth.uid());
  return v_novo;
end $fn$;

/** Quem receberia AGORA, quem fica de fora e por quê, e a mensagem pronta
 *  para a primeira pessoa (sem a variação da IA, que só existe na rodada). */
create or replace function fn_envio_publico(p_rotina text, p_week uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_week  uuid := coalesce(p_week, fn_ensure_week(null));
  v_lista jsonb;
  v_texto text := (select texto from wa_rotinas where key = p_rotina);
  v_prim  record;
begin
  if not is_staff() then
    raise exception 'Só a equipe.' using errcode = 'LB403';
  end if;
  if v_texto is null then
    raise exception 'Rotina desconhecida.' using errcode = 'LB404';
  end if;

  if p_rotina = 'cobranca' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'customer_id', o.customer_id, 'order_id', o.id, 'codigo', o.code,
             'nome', btrim(concat_ws(' ', c.first_name, c.last_name)),
             'telefone', coalesce(nullif(o.phone_e164, ''), c.phone_e164),
             'motivo', fn_envio_motivo('cobranca', v_week, o.customer_id, o.id))
           order by c.first_name, c.last_name), '[]')
      into v_lista
      from orders o join customers c on c.id = o.customer_id
     where o.week_id = v_week and o.canceled_at is null and o.total_cents > 0
       and o.payment_status in ('aguardando_pagamento', 'parcial', 'comprovante_recebido');
  else
    perform fn_preencher_aguardando_interno(v_week);
    select coalesce(jsonb_agg(jsonb_build_object(
             'customer_id', c.id, 'order_id', null,
             'nome', btrim(concat_ws(' ', c.first_name, c.last_name)),
             'telefone', c.phone_e164,
             'motivo', fn_envio_motivo(p_rotina, v_week, c.id, null))
           order by c.first_name, c.last_name), '[]')
      into v_lista
      from customer_weeks cw join customers c on c.id = cw.customer_id
     where cw.week_id = v_week and cw.order_status = 'aguardando_selecao';
  end if;

  select (e->>'customer_id')::uuid as cid, nullif(e->>'order_id', '')::uuid as oid into v_prim
    from jsonb_array_elements(v_lista) e where e->>'motivo' is null limit 1;

  return jsonb_build_object(
    'week_id', v_week,
    'semana', (select iso_code from weeks where id = v_week),
    'fechou', fn_passou_cutoff(v_week),
    'pessoas', v_lista,
    'exemplo', case when v_prim.cid is null then null
                    else fn_envio_render(v_texto, fn_envio_variaveis(p_rotina, v_week, v_prim.cid, v_prim.oid)) end);
end $fn$;

/** A equipe manda a cobrança dos pedidos marcados. Fora da janela recusa:
 *  a fila seria cancelada no mesmo minuto. Pedido cobrado nas últimas 12
 *  horas fica de fora, que o clique duplo não vira duas cobranças. */
create or replace function fn_envio_cobrar(p_orders uuid[]) returns uuid
language plpgsql security definer set search_path = public as $fn$
declare
  v_tz    text := coalesce((select value #>> '{}' from settings where key = 'timezone'),
                           'America/New_York');
  v_ritmo jsonb := coalesce((select value from settings where key = 'wa_envio_ritmo'), '{}');
  v_hora  time := (now() at time zone v_tz)::time;
  v_weeks uuid[];
  v_lista uuid[];
  v_id    uuid;
begin
  if not is_staff() then
    raise exception 'Só a equipe manda cobrança.' using errcode = 'LB403';
  end if;
  if coalesce(cardinality(p_orders), 0) = 0 then
    raise exception 'Escolha pelo menos um pedido.' using errcode = 'LB400';
  end if;
  if v_hora < coalesce((v_ritmo->>'inicio')::time, '09:00')
     or v_hora >= coalesce((v_ritmo->>'fim')::time, '20:00') then
    raise exception 'Fora do horário de envio (das % às %). A cobrança fica para o próximo horário.',
      coalesce(v_ritmo->>'inicio', '09:00'), coalesce(v_ritmo->>'fim', '20:00') using errcode = 'LB409';
  end if;
  v_weeks := array(select distinct week_id from orders where id = any(p_orders));
  if cardinality(v_weeks) <> 1 then
    raise exception 'Os pedidos precisam ser da mesma semana.' using errcode = 'LB400';
  end if;

  v_lista := array(
    select o.id from orders o
     where o.id = any(p_orders)
       and not exists (
         select 1 from wa_disparo_itens i join wa_disparos d on d.id = i.disparo_id
          where d.rotina = 'cobranca' and i.order_id = o.id
            and (i.status = 'na_fila' or (i.status = 'enviado' and i.enviado_em > now() - interval '12 hours'))));
  if cardinality(v_lista) = 0 then
    raise exception 'Esses pedidos já foram cobrados nas últimas 12 horas.' using errcode = 'LB409';
  end if;

  v_id := fn_envio_criar('cobranca', v_weeks[1], auth.uid(), v_lista);
  insert into audit_log (entity, entity_id, action, after, user_id)
  values ('wa_disparos', v_id, 'envio_cobranca', jsonb_build_object('pedidos', v_lista), auth.uid());
  return v_id;
end $fn$;

/** Para uma rodada no meio. O que já saiu, saiu. */
create or replace function fn_envio_cancelar(p_disparo uuid) returns int
language plpgsql security definer set search_path = public as $fn$
declare v_n int; v_nome text;
begin
  if not is_staff() then
    raise exception 'Só a equipe.' using errcode = 'LB403';
  end if;
  v_nome := coalesce((select full_name from profiles where id = auth.uid()), 'a equipe');
  update wa_disparo_itens set status = 'cancelado', motivo = 'envio parado por ' || v_nome
   where disparo_id = p_disparo and status = 'na_fila';
  get diagnostics v_n = row_count;
  update wa_disparos set status = 'cancelado', terminou_em = now(), cancelado_por = auth.uid()
   where id = p_disparo and status = 'enviando';
  if not found and v_n = 0 then
    raise exception 'Esse envio já terminou.' using errcode = 'LB409';
  end if;
  insert into audit_log (entity, entity_id, action, after, user_id)
  values ('wa_disparos', p_disparo, 'envio_parado', jsonb_build_object('fora', v_n), auth.uid());
  return v_n;
end $fn$;

/** Liga e desliga, na ficha do cliente, o "não quer receber" dos envios
 *  automáticos. */
create or replace function fn_definir_sem_envios(p_customer uuid, p_sem boolean) returns void
language plpgsql security definer set search_path = public as $fn$
begin
  if not is_staff() then
    raise exception 'Só a equipe.' using errcode = 'LB403';
  end if;
  update customers
     set wa_sem_envios_at = case when p_sem then coalesce(wa_sem_envios_at, now()) end
   where id = p_customer;
  if not found then
    raise exception 'Cliente não encontrado.' using errcode = 'LB404';
  end if;
  insert into audit_log (entity, entity_id, action, after, user_id)
  values ('customers', p_customer, 'sem_envios', jsonb_build_object('sem_envios', p_sem), auth.uid());
end $fn$;

-- ------------------------------------------------------------- permissões
revoke execute on function
  fn_preencher_aguardando_interno(uuid), fn_preencher_aguardando(uuid),
  fn_envio_variaveis_aceitas(text), fn_envio_chaves(text), fn_envio_render(text, jsonb),
  fn_envio_variacao_valida(text, text), fn_envio_quando(timestamptz, text, boolean),
  fn_envio_variaveis(text, uuid, uuid, uuid), fn_envio_motivo(text, uuid, uuid, uuid),
  fn_envio_criar(text, uuid, uuid, uuid[]), fn_envio_tick(),
  fn_envio_textos_pendentes(int), fn_envio_definir_variacao(uuid, text),
  fn_envio_salvar_rotina(text, boolean, int[], time, text), fn_envio_salvar_ritmo(jsonb),
  fn_envio_publico(text, uuid), fn_envio_cobrar(uuid[]), fn_envio_cancelar(uuid),
  fn_definir_sem_envios(uuid, boolean)
  from public, anon;

-- o miolo: nem a equipe chama direto
revoke execute on function
  fn_preencher_aguardando_interno(uuid), fn_envio_variaveis(text, uuid, uuid, uuid),
  fn_envio_motivo(text, uuid, uuid, uuid), fn_envio_criar(text, uuid, uuid, uuid[]),
  fn_envio_tick(), fn_envio_textos_pendentes(int), fn_envio_definir_variacao(uuid, text)
  from authenticated;

-- o n8n
grant execute on function fn_envio_tick(), fn_envio_textos_pendentes(int),
  fn_envio_definir_variacao(uuid, text) to service_role;

-- a tela (o guarda de papel está dentro de cada uma)
grant execute on function
  fn_preencher_aguardando(uuid), fn_envio_variaveis_aceitas(text), fn_envio_chaves(text),
  fn_envio_salvar_rotina(text, boolean, int[], time, text), fn_envio_salvar_ritmo(jsonb),
  fn_envio_publico(text, uuid), fn_envio_cobrar(uuid[]), fn_envio_cancelar(uuid),
  fn_definir_sem_envios(uuid, boolean)
  to authenticated;
