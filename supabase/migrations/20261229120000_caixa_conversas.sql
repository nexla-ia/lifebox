-- LifeBox · caixa de conversas do WhatsApp e lead automático (CRM, etapa 1)
-- Ref: docs/PLANO-CRM-ETAPA1.md · DECISOES-ABERTAS item 36 · modelo: CliniSac
--
-- Toda mensagem do WhatsApp da LifeBox, recebida ou enviada, passa a morar
-- aqui. A conversa tem três estados, e só três (decisão de 29/12/2026, sem
-- setores): Recepção (a Dani, o bot, responde), Em atendimento (alguém da
-- equipe assumiu e o bot fica quieto) e Finalizada.
--
-- Quem grava é o n8n, com a service_role: `fn_wa_receber` a cada evento da
-- Evolution, `fn_wa_registrar_envio` + `fn_wa_status` em volta de cada envio do
-- bot. A equipe responde por `fn_wa_enviar`, que dispara o envio pelo banco
-- (pg_net), como o aviso de pedido: a chave da Evolution fica no n8n e nunca
-- passa pelo navegador — o CliniSac manda a credencial do browser para um
-- webhook aberto, e isso não se repete aqui.
--
-- O lead nasce na primeira mensagem de quem não é cliente, e converte quando
-- um pedido dele é PAGO (decisão da cliente, 29/12/2026, revoga o §6.4 para
-- leads). É isso que tira do zero o bloco de leads do Overview, que já lê
-- `leads` e não tinha quem escrevesse nela.

-- ------------------------------------------------------------- telefone
/** O número que a Evolution entrega, em E.164 — ou NULL quando não é um número
 *  de pessoa (grupo, transmissão, canal, @lid sem o telefone resolvido).
 *
 *  O WhatsApp entrega celular brasileiro antigo SEM o nono dígito
 *  ('551187654321'), e o sistema guarda com ele: a conversa nasce no formato
 *  com o 9, que é o do cadastro. Fixo (2 a 5) fica com 8. */
create or replace function fn_wa_telefone(p_bruto text) returns text
language plpgsql immutable set search_path = public as $fn$
declare v text; d text;
begin
  if p_bruto is null then return null; end if;
  v := lower(trim(p_bruto));
  if v like '%@g.us' or v like '%@broadcast' or v like '%@newsletter' or v like '%@lid' then
    return null;
  end if;
  -- '15085550164:12@s.whatsapp.net' → '15085550164'
  d := regexp_replace(split_part(split_part(v, '@', 1), ':', 1), '\D', '', 'g');
  if d = '' then return null; end if;
  if length(d) = 10 then return '+1' || d; end if;                  -- EUA sem o 1
  if left(d, 2) = '55' and length(d) = 12 and substr(d, 5, 1) in ('6','7','8','9') then
    return '+55' || substr(d, 3, 2) || '9' || substr(d, 5);          -- celular sem o 9
  end if;
  return '+' || d;
end $fn$;

/** As grafias do mesmo número que podem estar no cadastro. `telefone.ts`
 *  aceita celular brasileiro com 8 ou 9 dígitos, então a pessoa pode estar
 *  guardada das duas formas. Para os EUA, a lista é o próprio número. */
create or replace function fn_telefone_variantes(p_e164 text) returns text[]
language sql immutable set search_path = public as $fn$
  select case
    when p_e164 ~ '^\+55\d{2}9\d{8}$'
      then array[p_e164, '+55' || substr(p_e164, 4, 2) || substr(p_e164, 7)]
    when p_e164 ~ '^\+55\d{2}[6-9]\d{7}$'
      then array[p_e164, '+55' || substr(p_e164, 4, 2) || '9' || substr(p_e164, 6)]
    else array[p_e164]
  end
$fn$;

-- ----------------------------------------------------------- configuração
insert into settings (key, value, description) values
  ('wa_bot_ativo', 'false',
   'A Dani (bot) responde quem está na Recepção. Desligado, toda conversa fica para a equipe (29/12/2026)'),
  ('wa_atendimento_horas', '12',
   'Conversa Em atendimento sem mensagem da equipe por este tempo volta para a Dani'),
  ('webhook_wa_enviar', '""',
   'Fluxo do n8n que manda pela Evolution o que a equipe responde na caixa. Vazio: o envio pelo sistema fica desligado'),
  ('wa_lead_source_id', 'null',
   'Origem gravada no lead que nasce de uma conversa do WhatsApp (id de sources; null = sem origem)')
on conflict (key) do nothing;

/** O que NINGUÉM da tela lê. `settings` é legível pela equipe; o segredo do
 *  webhook de envio não pode ser, senão quem o lesse mandaria WhatsApp pelo
 *  número da LifeBox chamando o n8n direto. RLS ligada e nenhuma policy: só as
 *  funções `security definer` e a service_role alcançam. */
create table if not exists segredos (
  key   text primary key,
  value text not null
);
alter table segredos enable row level security;
revoke all on segredos from anon, authenticated;

-- dois UUID v4 sem hífen: 244 bits aleatórios, sem depender do pgcrypto
insert into segredos (key, value)
values ('webhook_wa_segredo',
        replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- ---------------------------------------------------------------- tabelas
do $$ begin
  create type wa_estado as enum ('recepcao', 'atendimento', 'finalizada');
exception when duplicate_object then null; end $$;

/** Uma conversa por número. A lista da caixa sai DAQUI, não de varrer as
 *  mensagens: o CliniSac deriva a conversa de `mensagens_geral` inteira a cada
 *  carga, e isso pesa conforme o histórico cresce. Quem mantém o resumo
 *  (última mensagem, não lidas) é o gatilho de `wa_messages`. */
create table wa_conversations (
  id               uuid primary key default gen_random_uuid(),
  phone_e164       text not null unique,
  jid              text,
  -- o nome do perfil do WhatsApp, só de mensagem RECEBIDA: na enviada o
  -- pushName é o da própria LifeBox
  contact_name     text,
  customer_id      uuid references customers(id) on delete set null,
  lead_id          uuid references leads(id) on delete set null,
  state            wa_estado not null default 'recepcao',
  assigned_to      uuid references profiles(id) on delete set null,
  assigned_at      timestamptz,
  -- a última vez que a equipe falou nela: conta as horas para devolver à Dani
  last_team_at     timestamptz,
  last_message_at  timestamptz,
  last_preview     text,
  last_direction   text,
  unread           int not null default 0,
  closed_at        timestamptz,
  closed_by        uuid references profiles(id) on delete set null,
  created_at       timestamptz not null default now()
);
create index wa_conversations_lista_idx on wa_conversations (state, last_message_at desc);
create index wa_conversations_cliente_idx on wa_conversations (customer_id);

create table wa_messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references wa_conversations(id) on delete cascade,
  direction        text not null check (direction in ('in', 'out')),
  author           text not null check (author in ('cliente', 'bot', 'equipe', 'sistema')),
  sent_by          uuid references profiles(id) on delete set null,
  body             text,
  media_kind       text check (media_kind in ('image', 'audio', 'video', 'document', 'sticker')),
  -- caminho no bucket privado wa-media: a tela abre por URL assinada. Nada de
  -- base64 na linha, que é o que deixa a tabela do CliniSac pesada.
  media_path       text,
  media_mime       text,
  media_name       text,
  quoted_id        uuid references wa_messages(id) on delete set null,
  -- o id da Evolution. ÚNICO: o eco do que nós mandamos volta como fromMe e
  -- casa com a linha que já existe em vez de duplicar (aposenta o
  -- lifebox:sent:<id> do Redis)
  provider_id      text unique,
  status           text not null default 'recebida'
                   check (status in ('recebida', 'pendente', 'enviada', 'falhou')),
  error            text,
  created_at       timestamptz not null default now(),
  check ((direction = 'in') = (author = 'cliente'))
);
create index wa_messages_conversa_idx on wa_messages (conversation_id, created_at desc);
create index wa_messages_pendentes_idx on wa_messages (created_at) where status = 'pendente';

alter table wa_conversations enable row level security;
alter table wa_messages enable row level security;

-- Administrador e Operação: quem atende é a Danny e a Letícia (item 36). A
-- Cozinha não lê nada, e o anon também não. Escrita só pelas funções.
create policy wa_conversations_staff_read on wa_conversations for select using (is_staff());
create policy wa_messages_staff_read on wa_messages for select using (is_staff());

revoke all on wa_conversations, wa_messages from anon, authenticated;
grant select on wa_conversations, wa_messages to authenticated;
-- no Supabase a service_role já recebe por default privileges; o cluster
-- local não tem esses defaults, e o teste divergiria
grant all on wa_conversations, wa_messages, segredos to service_role;

-- um lead por telefone: é o que deixa o gatilho rodar duas vezes sem duplicar.
-- Em 29/12/2026 a tabela estava vazia em produção (nada escrevia nela).
drop index if exists leads_phone_e164_idx;
create unique index if not exists leads_phone_e164_key on leads (phone_e164);

-- ------------------------------------------------- resumo e lead automático
create or replace function tg_wa_mensagem() returns trigger
language plpgsql security definer set search_path = public as $fn$
declare
  c        wa_conversations%rowtype;
  v_cust   uuid;
  v_lead   uuid;
  v_prev   text;
begin
  v_prev := left(coalesce(nullif(trim(new.body), ''),
    case new.media_kind
      when 'image'    then '📷 Foto'
      when 'audio'    then '🎤 Áudio'
      when 'video'    then '🎬 Vídeo'
      when 'document' then '📄 ' || coalesce(new.media_name, 'Arquivo')
      when 'sticker'  then 'Figurinha'
    end, ''), 140);

  -- o resumo da lista. Mensagem que chega fora de ordem (evento atrasado) não
  -- passa por cima da mais nova
  update wa_conversations
     set last_preview    = case when last_message_at is null or new.created_at >= last_message_at
                                then v_prev else last_preview end,
         last_direction  = case when last_message_at is null or new.created_at >= last_message_at
                                then new.direction else last_direction end,
         last_message_at = greatest(coalesce(last_message_at, new.created_at), new.created_at),
         unread          = unread + case when new.direction = 'in' then 1 else 0 end
   where id = new.conversation_id;

  if new.direction <> 'in' then return new; end if;

  -- O lead, num bloco à parte: erro aqui vai para o audit_log e a mensagem
  -- fica gravada. Perder o lead é ruim; perder a mensagem do cliente, pior.
  begin
    select * into c from wa_conversations where id = new.conversation_id;
    if c.customer_id is not null or c.lead_id is not null then return new; end if;

    select id into v_cust from customers
     where phone_e164 = any(fn_telefone_variantes(c.phone_e164))
     order by created_at limit 1;
    if v_cust is not null then
      update wa_conversations set customer_id = v_cust where id = c.id;
      return new;
    end if;

    select id into v_lead from leads
     where phone_e164 = any(fn_telefone_variantes(c.phone_e164))
     order by first_contact_at limit 1;

    if v_lead is null then
      -- Conversa que começou com envio AUTOMÁTICO nosso não vira lead: a
      -- resposta ao menu de segunda não é gente nova chegando. É a lição do
      -- CliniSac, que teve o funil de um cliente inundado por respostas a
      -- lembretes. Conversa que a equipe ou a Dani começou vira lead, sim.
      if exists (select 1 from wa_messages
                  where conversation_id = c.id and author = 'sistema'
                    and created_at <= new.created_at) then
        return new;
      end if;

      insert into leads (phone_e164, name, source_id, lead_type, first_contact_at)
      values (c.phone_e164, c.contact_name,
              (select (value #>> '{}')::uuid from settings
                where key = 'wa_lead_source_id' and jsonb_typeof(value) = 'string'),
              'new', new.created_at)
      on conflict (phone_e164) do nothing
      returning id into v_lead;
      if v_lead is null then
        select id into v_lead from leads where phone_e164 = c.phone_e164;
      end if;
    end if;

    update wa_conversations set lead_id = v_lead where id = c.id;
  exception when others then
    insert into audit_log (entity, entity_id, action, after)
    values ('wa_conversation', new.conversation_id, 'lead_automatico_falhou',
            jsonb_build_object('erro', sqlerrm));
  end;
  return new;
end $fn$;

create trigger wa_mensagem_resumo after insert on wa_messages
  for each row execute function tg_wa_mensagem();

-- --------------------------------------------------------- entrada (n8n)
/** Um evento da Evolution, já desmontado pelo n8n:
 *
 *    phone ou jid, name (pushName), from_me, author ('bot' ou 'sistema' quando
 *    não é a equipe), provider_id, body, media_kind, media_path, media_mime,
 *    media_name, quoted_provider_id, at (ISO ou epoch em segundos)
 *
 *  Devolve a conversa, a mensagem e `bot`: se a Dani deve responder. É a
 *  pergunta que o n8n faz antes de repassar ao bot — e substitui a pausa de
 *  12h no Redis. */
create or replace function fn_wa_receber(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_phone    text := fn_wa_telefone(coalesce(nullif(p->>'phone', ''), p->>'jid'));
  v_dir      text := case when coalesce((p->>'from_me')::boolean, false) then 'out' else 'in' end;
  v_author   text;
  v_body     text := nullif(p->>'body', '');
  v_kind     text := nullif(p->>'media_kind', '');
  v_prov     text := nullif(p->>'provider_id', '');
  v_at       timestamptz;
  v_conv     wa_conversations%rowtype;
  v_msg      uuid;
  v_cust     uuid;
  v_horas    numeric;
  v_bot      boolean;
begin
  if v_phone is null then
    return jsonb_build_object('ignorado', 'sem telefone (grupo, transmissão ou @lid)');
  end if;
  if v_body is null and v_kind is null then
    -- reação, mensagem apagada, aviso de protocolo: nada para mostrar
    return jsonb_build_object('ignorado', 'sem conteúdo');
  end if;

  v_author := case when v_dir = 'in' then 'cliente'
                   when p->>'author' in ('bot', 'sistema') then p->>'author'
                   else 'equipe' end;
  v_at := case when coalesce(p->>'at', '') ~ '^\d+$' then to_timestamp((p->>'at')::bigint)
               else coalesce(nullif(p->>'at', '')::timestamptz, now()) end;

  insert into wa_conversations (phone_e164, jid, contact_name)
  values (v_phone, nullif(p->>'jid', ''),
          case when v_dir = 'in' then nullif(trim(p->>'name'), '') end)
  on conflict (phone_e164) do update
     set jid = coalesce(excluded.jid, wa_conversations.jid),
         contact_name = coalesce(excluded.contact_name, wa_conversations.contact_name)
  returning * into v_conv;

  if v_conv.customer_id is null then
    select id into v_cust from customers
     where phone_e164 = any(fn_telefone_variantes(v_phone))
     order by created_at limit 1;
    if v_cust is not null then
      update wa_conversations set customer_id = v_cust where id = v_conv.id
      returning * into v_conv;
    end if;
  end if;

  -- 1) o mesmo evento de novo (a Evolution reentrega): nada muda
  if v_prov is not null then
    select id into v_msg from wa_messages where provider_id = v_prov;
    if found then
      update wa_messages set status = 'enviada' where id = v_msg and status = 'pendente';
      return jsonb_build_object('conversation_id', v_conv.id, 'message_id', v_msg,
                                'duplicada', true, 'state', v_conv.state, 'bot', false);
    end if;
  end if;

  -- 2) o eco do que NÓS mandamos (tela, bot, envio automático), chegando antes
  --    de o n8n confirmar o envio: casa pelo texto com a linha pendente
  if v_dir = 'out' then
    select id into v_msg from wa_messages
     where conversation_id = v_conv.id and direction = 'out'
       and status = 'pendente' and provider_id is null
       and coalesce(body, '') = coalesce(v_body, '')
       and media_kind is not distinct from v_kind
       and created_at > now() - interval '10 minutes'
     order by created_at limit 1
     for update skip locked;
    if found then
      update wa_messages set provider_id = v_prov, status = 'enviada' where id = v_msg;
      return jsonb_build_object('conversation_id', v_conv.id, 'message_id', v_msg,
                                'duplicada', true, 'state', v_conv.state, 'bot', false);
    end if;
  end if;

  -- 3) Em atendimento e a equipe calada há mais que o combinado: a conversa
  --    volta para a Dani. Calculado aqui, na mensagem que chega — sem pg_cron.
  v_horas := coalesce((select (value #>> '{}')::numeric from settings
                        where key = 'wa_atendimento_horas'), 12);
  if v_dir = 'in' and v_conv.state = 'atendimento'
     and coalesce(v_conv.last_team_at, v_conv.assigned_at, v_conv.created_at)
         < now() - v_horas * interval '1 hour' then
    update wa_conversations set state = 'recepcao', assigned_to = null, assigned_at = null
     where id = v_conv.id returning * into v_conv;
  end if;

  insert into wa_messages (conversation_id, direction, author, body, media_kind, media_path,
                           media_mime, media_name, quoted_id, provider_id, status, created_at)
  values (v_conv.id, v_dir, v_author, v_body, v_kind, nullif(p->>'media_path', ''),
          nullif(p->>'media_mime', ''), nullif(p->>'media_name', ''),
          (select id from wa_messages where provider_id = nullif(p->>'quoted_provider_id', '')),
          v_prov, case when v_dir = 'in' then 'recebida' else 'enviada' end, v_at)
  on conflict (provider_id) do nothing
  returning id into v_msg;

  if v_msg is null then
    -- dois webhooks do mesmo evento ao mesmo tempo: o outro já gravou
    select id into v_msg from wa_messages where provider_id = v_prov;
    return jsonb_build_object('conversation_id', v_conv.id, 'message_id', v_msg,
                              'duplicada', true, 'state', v_conv.state, 'bot', false);
  end if;

  if v_dir = 'in' and v_conv.state = 'finalizada' then
    -- mensagem nova reabre: volta para a Recepção, como conversa nova
    update wa_conversations
       set state = 'recepcao', assigned_to = null, assigned_at = null,
           closed_at = null, closed_by = null
     where id = v_conv.id returning * into v_conv;
  elsif v_author = 'equipe' then
    -- a equipe respondeu pelo CELULAR, não pela tela: é ela atendendo, e a
    -- Dani sai da conversa como saía com a pausa do Redis
    update wa_conversations
       set state = 'atendimento', last_team_at = v_at, unread = 0,
           closed_at = null, closed_by = null
     where id = v_conv.id returning * into v_conv;
  end if;

  v_bot := v_dir = 'in' and v_conv.state = 'recepcao'
           and coalesce((select (value #>> '{}')::boolean from settings
                          where key = 'wa_bot_ativo'), false);

  return jsonb_build_object('conversation_id', v_conv.id, 'message_id', v_msg,
                            'duplicada', false, 'state', v_conv.state, 'bot', v_bot,
                            'telefone', v_phone, 'cliente', v_conv.customer_id is not null);
end $fn$;

/** O bot (e, na etapa 3, o envio automático) avisa ANTES de mandar. A linha
 *  nasce pendente; o eco da Evolution casa com ela pelo texto, e `fn_wa_status`
 *  fecha o envio com o id da Evolution. Sem isso, o eco que chegasse antes da
 *  confirmação seria lido como a equipe respondendo pelo celular — e a Dani
 *  se calaria sozinha. */
create or replace function fn_wa_registrar_envio(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $fn$
declare
  v_phone text := fn_wa_telefone(coalesce(nullif(p->>'phone', ''), p->>'jid'));
  v_conv  uuid;
  v_msg   uuid;
begin
  if v_phone is null then
    raise exception 'fn_wa_registrar_envio: telefone inválido' using errcode = 'LB400';
  end if;
  if coalesce(p->>'author', '') not in ('bot', 'sistema') then
    raise exception 'fn_wa_registrar_envio: author tem de ser bot ou sistema' using errcode = 'LB400';
  end if;

  insert into wa_conversations (phone_e164, jid)
  values (v_phone, nullif(p->>'jid', ''))
  on conflict (phone_e164) do update set jid = coalesce(excluded.jid, wa_conversations.jid)
  returning id into v_conv;

  insert into wa_messages (conversation_id, direction, author, body, media_kind, media_path,
                           media_mime, media_name, status)
  values (v_conv, 'out', p->>'author', nullif(p->>'body', ''), nullif(p->>'media_kind', ''),
          nullif(p->>'media_path', ''), nullif(p->>'media_mime', ''),
          nullif(p->>'media_name', ''), 'pendente')
  returning id into v_msg;
  return v_msg;
end $fn$;

/** O n8n fecha um envio: deu certo (com o id da Evolution) ou falhou. */
create or replace function fn_wa_status(p_message uuid, p_provider_id text,
                                        p_ok boolean, p_error text default null)
returns void
language plpgsql security definer set search_path = public as $fn$
declare v_conv uuid;
begin
  select conversation_id into v_conv from wa_messages where id = p_message;
  if not found then
    raise exception 'fn_wa_status: mensagem % não existe', p_message using errcode = 'LB404';
  end if;

  if nullif(p_provider_id, '') is not null then
    -- o eco que chegou antes e não casou pelo texto virou uma linha "equipe"
    -- sem autor: é esta mesma mensagem, e fica uma só
    delete from wa_messages d
     where d.provider_id = p_provider_id and d.id <> p_message
       and d.conversation_id = v_conv and d.direction = 'out'
       and d.author = 'equipe' and d.sent_by is null;
  end if;

  update wa_messages
     set provider_id = case when nullif(p_provider_id, '') is null
                              or exists (select 1 from wa_messages x
                                          where x.provider_id = p_provider_id and x.id <> p_message)
                            then provider_id else p_provider_id end,
         status = case when p_ok then 'enviada' else 'falhou' end,
         error  = case when p_ok then null else coalesce(nullif(p_error, ''), 'falhou sem motivo') end
   where id = p_message;
end $fn$;

-- ------------------------------------------------------------ a equipe
/** A equipe responde pela caixa. Grava pendente, assume a conversa (quem
 *  responde está atendendo) e dispara o fluxo de envio do n8n pelo banco.
 *  Webhook vazio é envio desligado: a mensagem fica como falha, dizendo isso,
 *  em vez de pendente para sempre. */
create or replace function fn_wa_enviar(
  p_conversation uuid, p_body text,
  p_media_kind text default null, p_media_path text default null,
  p_media_mime text default null, p_media_name text default null,
  p_quoted uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $fn$
declare
  v_conv wa_conversations%rowtype;
  v_msg  uuid;
  v_url  text;
begin
  if not is_staff() then
    raise exception 'Só a equipe responde pela caixa de conversas.' using errcode = 'LB403';
  end if;
  if coalesce(trim(p_body), '') = '' and p_media_path is null then
    raise exception 'Mensagem vazia.' using errcode = 'LB400';
  end if;
  -- o anexo sobe para a pasta DA conversa; caminho de fora seria mandar a
  -- um cliente o arquivo de outro
  if p_media_path is not null and p_media_path not like p_conversation::text || '/%' then
    raise exception 'Anexo fora da pasta desta conversa.' using errcode = 'LB400';
  end if;

  select * into v_conv from wa_conversations where id = p_conversation for update;
  if not found then
    raise exception 'Conversa não encontrada.' using errcode = 'LB404';
  end if;

  insert into wa_messages (conversation_id, direction, author, sent_by, body, media_kind,
                           media_path, media_mime, media_name, quoted_id, status)
  values (p_conversation, 'out', 'equipe', auth.uid(), nullif(trim(p_body), ''), p_media_kind,
          p_media_path, p_media_mime, p_media_name, p_quoted, 'pendente')
  returning id into v_msg;

  update wa_conversations
     set state = 'atendimento',
         assigned_to = coalesce(assigned_to, auth.uid()),
         assigned_at = coalesce(assigned_at, now()),
         last_team_at = now(), unread = 0, closed_at = null, closed_by = null
   where id = p_conversation;

  v_url := (select value #>> '{}' from settings where key = 'webhook_wa_enviar');
  if coalesce(trim(v_url), '') = '' then
    update wa_messages
       set status = 'falhou', error = 'O envio pelo sistema ainda não está ligado.'
     where id = v_msg;
    return v_msg;
  end if;

  begin
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object(
        'evento',     'enviar',
        'message_id', v_msg,
        'telefone',   v_conv.phone_e164,
        'jid',        v_conv.jid,
        'texto',      nullif(trim(p_body), ''),
        'midia',      case when p_media_path is not null then jsonb_build_object(
                        'tipo', p_media_kind, 'caminho', p_media_path,
                        'mime', p_media_mime, 'nome', p_media_name) end,
        'citada',     (select provider_id from wa_messages where id = p_quoted)),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-lifebox-segredo', (select value from segredos where key = 'webhook_wa_segredo')),
      timeout_milliseconds := 5000);
  exception when others then
    update wa_messages set status = 'falhou', error = sqlerrm where id = v_msg;
  end;
  return v_msg;
end $fn$;

/** As três mudanças de aba. Guarda de papel AQUI, não só na tela: a RLS
 *  barra UPDATE devolvendo zero linhas e sem erro. */
create or replace function fn_wa_assumir(p_conversation uuid) returns wa_estado
language plpgsql security definer set search_path = public as $fn$
declare v wa_estado;
begin
  if not is_staff() then
    raise exception 'Só a equipe assume conversa.' using errcode = 'LB403';
  end if;
  update wa_conversations
     set state = 'atendimento', assigned_to = auth.uid(), assigned_at = now(),
         last_team_at = now(), unread = 0, closed_at = null, closed_by = null
   where id = p_conversation returning state into v;
  if not found then raise exception 'Conversa não encontrada.' using errcode = 'LB404'; end if;
  return v;
end $fn$;

create or replace function fn_wa_devolver(p_conversation uuid) returns wa_estado
language plpgsql security definer set search_path = public as $fn$
declare v wa_estado;
begin
  if not is_staff() then
    raise exception 'Só a equipe devolve conversa para a Dani.' using errcode = 'LB403';
  end if;
  update wa_conversations
     set state = 'recepcao', assigned_to = null, assigned_at = null,
         closed_at = null, closed_by = null
   where id = p_conversation returning state into v;
  if not found then raise exception 'Conversa não encontrada.' using errcode = 'LB404'; end if;
  return v;
end $fn$;

create or replace function fn_wa_finalizar(p_conversation uuid) returns wa_estado
language plpgsql security definer set search_path = public as $fn$
declare v wa_estado;
begin
  if not is_staff() then
    raise exception 'Só a equipe finaliza conversa.' using errcode = 'LB403';
  end if;
  update wa_conversations
     set state = 'finalizada', closed_at = now(), closed_by = auth.uid(),
         assigned_to = null, assigned_at = null, unread = 0
   where id = p_conversation returning state into v;
  if not found then raise exception 'Conversa não encontrada.' using errcode = 'LB404'; end if;
  return v;
end $fn$;

create or replace function fn_wa_marcar_lida(p_conversation uuid) returns void
language plpgsql security definer set search_path = public as $fn$
begin
  if not is_staff() then
    raise exception 'Só a equipe lê a caixa de conversas.' using errcode = 'LB403';
  end if;
  update wa_conversations set unread = 0 where id = p_conversation and unread <> 0;
end $fn$;

/** Liga e desliga a Dani para todas as conversas da Recepção. É da equipe,
 *  não só do Administrador: a Letícia (Operação) é quem mais atende. */
create or replace function fn_wa_definir_bot(p_ativo boolean) returns boolean
language plpgsql security definer set search_path = public as $fn$
begin
  if not is_staff() then
    raise exception 'Só a equipe liga e desliga a Dani.' using errcode = 'LB403';
  end if;
  update settings set value = to_jsonb(p_ativo), updated_by = auth.uid()
   where key = 'wa_bot_ativo';
  insert into audit_log (entity, action, after, user_id)
  values ('settings', 'wa_bot_ativo', jsonb_build_object('ativo', p_ativo), auth.uid());
  return p_ativo;
end $fn$;

/** Envio que o n8n não confirmou em 10 minutos vira falha explícita: não
 *  saber se saiu é diferente de ter saído. Chamada pela caixa ao abrir. */
create or replace function fn_wa_conferir_envios() returns int
language plpgsql security definer set search_path = public as $fn$
declare v_n int;
begin
  if not is_staff() then
    raise exception 'Só a equipe confere os envios.' using errcode = 'LB403';
  end if;
  update wa_messages
     set status = 'falhou', error = 'O envio não foi confirmado em 10 minutos.'
   where status = 'pendente' and created_at < now() - interval '10 minutes';
  get diagnostics v_n = row_count;
  return v_n;
end $fn$;

-- -------------------------------------------------------------- conversão
/** O lead do cliente converte no primeiro pedido PAGO dele (decisão da
 *  cliente, 29/12/2026): confirmado ou parcial, não cancelado e com valor —
 *  Parceria nasce confirmada com $0 e não é venda. A semana é a DO PEDIDO.
 *
 *  Recalculada a partir dos pedidos, não carimbada uma vez: o pagamento
 *  clicado por engano e desfeito desfaz a conversão, se não sobrar outro
 *  pedido pago. */
create or replace function fn_lead_conversao(p_customer uuid) returns void
language plpgsql security definer set search_path = public as $fn$
declare
  v_phone text;
  v_week  uuid;
  v_at    timestamptz;
begin
  select phone_e164 into v_phone from customers where id = p_customer;
  if v_phone is null then return; end if;

  select o.week_id, coalesce(o.confirmed_at, o.created_at) into v_week, v_at
    from orders o join weeks w on w.id = o.week_id
   where o.customer_id = p_customer and o.canceled_at is null and o.total_cents > 0
     and o.payment_status in ('confirmado', 'parcial')
   order by w.starts_on, o.created_at
   limit 1;

  update leads l
     set customer_id = p_customer,
         converted_week_id = v_week,
         converted_at = case when v_week is null then null
                             when l.converted_week_id = v_week then coalesce(l.converted_at, v_at)
                             else v_at end
   where (l.customer_id = p_customer or l.phone_e164 = any(fn_telefone_variantes(v_phone)))
     and (l.customer_id is distinct from p_customer
          or l.converted_week_id is distinct from v_week
          or (v_week is not null and l.converted_at is null));

  -- a conversa do mesmo número passa a apontar para o cliente
  update wa_conversations set customer_id = p_customer
   where customer_id is null and phone_e164 = any(fn_telefone_variantes(v_phone));
end $fn$;

create or replace function tg_lead_conversao() returns trigger
language plpgsql security definer set search_path = public as $fn$
begin
  -- nunca derruba pedido: conversão errada se corrige; pedido perdido, não
  begin
    if tg_op in ('UPDATE', 'DELETE') then perform fn_lead_conversao(old.customer_id); end if;
    if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id) then
      perform fn_lead_conversao(new.customer_id);
    end if;
  exception when others then
    insert into audit_log (entity, entity_id, action, after)
    values ('order', coalesce(new.id, old.id), 'lead_conversao_falhou',
            jsonb_build_object('erro', sqlerrm));
  end;
  return null;
end $fn$;

create trigger orders_lead_conversao
  after insert or delete or update of payment_status, canceled_at, total_cents, customer_id, week_id
  on orders for each row execute function tg_lead_conversao();

-- ------------------------------------------------------------------ mídia
-- Privado: foto de comprovante, áudio de cliente. A tela abre por URL
-- assinada; o n8n sobe com a service_role.
insert into storage.buckets (id, name, public, file_size_limit)
values ('wa-media', 'wa-media', false, 25 * 1024 * 1024)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists wa_media_equipe_le on storage.objects;
create policy wa_media_equipe_le on storage.objects
  for select to authenticated
  using (bucket_id = 'wa-media' and is_staff());

-- anexo que a equipe manda pela caixa
drop policy if exists wa_media_equipe_envia on storage.objects;
create policy wa_media_equipe_envia on storage.objects
  for insert to authenticated
  with check (bucket_id = 'wa-media' and is_staff());

-- ------------------------------------------------------------ tempo real
-- A caixa atualiza sozinha. O Realtime respeita a RLS: a Cozinha não recebe
-- nada. O cluster local não tem a publicação, e aí não há o que fazer.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and tablename = 'wa_conversations') then
      alter publication supabase_realtime add table wa_conversations;
    end if;
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and tablename = 'wa_messages') then
      alter publication supabase_realtime add table wa_messages;
    end if;
  end if;
end $$;

-- ------------------------------------------------------------- permissões
-- Função nova nasce aberta, e no Supabase o anon recebe EXECUTE nominal além
-- do PUBLIC: fecha os dois. O link_test.sql cobra.
revoke execute on function
  fn_wa_telefone(text), fn_telefone_variantes(text), tg_wa_mensagem(),
  fn_wa_receber(jsonb), fn_wa_registrar_envio(jsonb), fn_wa_status(uuid, text, boolean, text),
  fn_wa_enviar(uuid, text, text, text, text, text, uuid),
  fn_wa_assumir(uuid), fn_wa_devolver(uuid), fn_wa_finalizar(uuid), fn_wa_marcar_lida(uuid),
  fn_wa_definir_bot(boolean), fn_wa_conferir_envios(),
  fn_lead_conversao(uuid), tg_lead_conversao()
  from public, anon;

-- o n8n, e só ele
revoke execute on function fn_wa_receber(jsonb), fn_wa_registrar_envio(jsonb),
  fn_wa_status(uuid, text, boolean, text), fn_lead_conversao(uuid)
  from authenticated;
grant execute on function fn_wa_receber(jsonb), fn_wa_registrar_envio(jsonb),
  fn_wa_status(uuid, text, boolean, text), fn_wa_telefone(text), fn_telefone_variantes(text)
  to service_role;

-- a tela (o guarda de papel está dentro de cada uma)
grant execute on function
  fn_wa_enviar(uuid, text, text, text, text, text, uuid),
  fn_wa_assumir(uuid), fn_wa_devolver(uuid), fn_wa_finalizar(uuid), fn_wa_marcar_lida(uuid),
  fn_wa_definir_bot(boolean), fn_wa_conferir_envios(),
  fn_wa_telefone(text), fn_telefone_variantes(text)
  to authenticated;
