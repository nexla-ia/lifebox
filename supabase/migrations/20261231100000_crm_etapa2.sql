-- LifeBox · CRM, etapa 2: origem do lead, lembretes, leads pendentes e Reativação
-- Ref: docs/PLANO-CRM-ETAPA2.md · documento "CRM da LifeBox" (Drive da cliente),
-- blocos 1, 2 e 4 · DECISOES-ABERTAS item 38
--
-- 1. ORIGEM. O lead ganha o detalhe (campanha, influenciador, parceiro), a
--    marca de "origem conferida pela equipe" e o que o anúncio do Meta mandou
--    junto. Quem chega por anúncio é reconhecido de dois jeitos: pelo
--    `externalAdReply` que o WhatsApp põe na mensagem (o n8n repassa em
--    `ad`), ou pela frase pronta do anúncio, que é cadastro
--    (`wa_ads_frases`). Quando nada disso basta, a origem fica para a equipe
--    conferir, como o documento pede.
--
-- 2. LEMBRETES. "Até quinta eu decido" vira um lembrete com data, hora
--    opcional e o que fazer, preso à pessoa (cliente, lead ou conversa). A
--    agenda da equipe lê daqui.
--
-- 3. LEADS PENDENTES. Quem chegou nesta semana ou na anterior e ainda não
--    comprou (compra = pedido PAGO, item 36), com a origem, o último contato
--    e o próximo passo.
--
-- 4. REATIVAÇÃO. Quem está há mais semanas sem pedir do que a janela da
--    Aguardando seleção (`aguardando_semanas`). A janela de 4 semanas COM
--    pedido é a "janela de três semanas sem pedir" do documento: quem pediu
--    na W49 passou a W50, a W51 e a W52 sem pedir e ainda está na Aguardando
--    da W53; quem pediu na W48 já passou quatro e está na Reativação.
--    O último pedido também sai da planilha importada
--    (`customers.last_order_week_import`): sem ela, 202 dos 281 clientes
--    ativos não têm pedido nenhum no sistema e a lista ficaria quase vazia.
--    Quem volta a comprar fica registrado em `crm_reativacoes`, com o cupom
--    do pedido.

-- ------------------------------------------------------------- 1. origem
alter table leads
  add column if not exists source_detail       text,
  add column if not exists source_confirmed_at timestamptz,
  add column if not exists source_confirmed_by uuid references profiles(id) on delete set null,
  add column if not exists ad_ref              jsonb;

comment on column leads.source_detail is
  'Campanha, influenciador ou parceiro: o detalhe da origem, escrito pela equipe.';
comment on column leads.source_confirmed_at is
  'Quando a equipe conferiu a origem. Nulo = automática, ainda a conferir.';
comment on column leads.ad_ref is
  'O que identificou o anúncio: os dados do Meta (title, source_id, source_url…) ou {"frase": …}.';

alter table customers
  add column if not exists source_detail           text,
  add column if not exists last_order_week_import  text
    check (last_order_week_import is null or last_order_week_import ~ '^\d{4}-W\d{2}$');

comment on column customers.source_detail is
  'Campanha, influenciador ou parceiro, como no lead.';
comment on column customers.last_order_week_import is
  'Semana ISO do último pedido ANTES do sistema, da planilha importada. Histórico: não entra no Overview.';

-- a mensagem guarda o anúncio que veio com ela; o gatilho do lead lê daqui
alter table wa_messages add column if not exists ad_ref jsonb;

insert into settings (key, value, description) values
  ('wa_ads_source_id', 'null',
   'Origem de quem chega por anúncio (id de sources). Vazio: o lead do anúncio entra com a origem padrão do WhatsApp.'),
  ('wa_ads_frases', '[]',
   'Frases prontas dos anúncios. A primeira mensagem que contém uma delas marca o lead como vindo de anúncio.')
on conflict (key) do nothing;

/** Texto comparável: minúsculo, sem acento, sem pontuação e emoji, um espaço
 *  entre as palavras. "Olá! Quero o MENU 😍" e "ola quero o menu" casam. */
create or replace function fn_crm_normalizar(p text) returns text
language sql immutable set search_path = public as $fn$
  select btrim(regexp_replace(lower(translate(coalesce(p, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn')), '[^a-z0-9]+', ' ', 'g'))
$fn$;

/** A frase de anúncio contida no texto, ou nulo. Casa por palavra inteira:
 *  "menu" não casa com "menudo". Frase com menos de 4 letras é ignorada,
 *  senão "oi" marcaria todo mundo como anúncio. */
create or replace function fn_crm_frase_de_anuncio(p_texto text) returns text
language sql stable set search_path = public as $fn$
  select f
    from jsonb_array_elements_text(coalesce(
           (select value from settings where key = 'wa_ads_frases' and jsonb_typeof(value) = 'array'),
           '[]'::jsonb)) f
   where length(fn_crm_normalizar(f)) >= 4
     and position(' ' || fn_crm_normalizar(f) || ' ' in ' ' || fn_crm_normalizar(p_texto) || ' ') > 0
   limit 1
$fn$;

/** A equipe confere ou corrige a origem. Vale para o lead e para o cliente
 *  que ele virou, e o lead do cliente acompanha: são a mesma pessoa, e duas
 *  origens diferentes dariam dois números no Overview. */
create or replace function fn_crm_definir_origem(p_lead uuid, p_customer uuid,
                                                 p_source uuid, p_detalhe text default null)
returns void
language plpgsql security definer set search_path = public as $fn$
declare
  v_cust    uuid := p_customer;
  v_do_lead uuid;
  v_det     text := nullif(trim(coalesce(p_detalhe, '')), '');
begin
  if not is_staff() then
    raise exception 'Só a equipe confere a origem.' using errcode = 'LB403';
  end if;
  if p_lead is null and p_customer is null then
    raise exception 'Diga de quem é a origem.' using errcode = 'LB400';
  end if;
  if p_source is null then
    raise exception 'Escolha a origem.' using errcode = 'LB400';
  end if;
  if not exists (select 1 from sources where id = p_source) then
    raise exception 'Origem não encontrada.' using errcode = 'LB404';
  end if;

  if p_lead is not null then
    update leads set source_id = p_source, source_detail = v_det,
                     source_confirmed_at = now(), source_confirmed_by = auth.uid()
     where id = p_lead
    returning customer_id into v_do_lead;
    if not found then
      raise exception 'Lead não encontrado.' using errcode = 'LB404';
    end if;
    v_cust := coalesce(v_cust, v_do_lead);
  end if;

  if v_cust is not null then
    update customers set source_id = p_source, source_detail = v_det where id = v_cust;
    if not found then
      raise exception 'Cliente não encontrado.' using errcode = 'LB404';
    end if;
    update leads set source_id = p_source, source_detail = v_det,
                     source_confirmed_at = now(), source_confirmed_by = auth.uid()
     where customer_id = v_cust and id is distinct from p_lead;
  end if;

  insert into audit_log (entity, entity_id, action, after, user_id)
  values (case when p_lead is not null then 'lead' else 'customer' end,
          coalesce(p_lead, p_customer), 'origem_definida',
          jsonb_build_object('source_id', p_source, 'detalhe', v_det, 'customer_id', v_cust),
          auth.uid());
end $fn$;

/** Lead que vira cliente leva a origem junto, se o cadastro não tinha uma.
 *  O que a equipe escreveu no cadastro não é sobrescrito. */
create or replace function tg_lead_origem_no_cliente() returns trigger
language plpgsql security definer set search_path = public as $fn$
begin
  -- origem diferente no cadastro fica como está; igual ou vazia, completa
  if new.customer_id is not null and (new.source_id is not null or new.source_detail is not null) then
    update customers
       set source_id     = coalesce(source_id, new.source_id),
           source_detail = coalesce(source_detail, new.source_detail)
     where id = new.customer_id
       and (source_id is null or source_id = new.source_id)
       and (source_id is distinct from coalesce(source_id, new.source_id)
            or source_detail is distinct from coalesce(source_detail, new.source_detail));
  end if;
  return null;
end $fn$;

drop trigger if exists leads_origem_no_cliente on leads;
create trigger leads_origem_no_cliente
  after insert or update of customer_id, source_id, source_detail on leads
  for each row execute function tg_lead_origem_no_cliente();

-- O mesmo tg_wa_mensagem da migration 20261229120000. Muda só o bloco do
-- lead: a origem padrão do WhatsApp, a de anúncio quando a mensagem traz o
-- anúncio ou a frase dele, e o anúncio que chega depois para um lead que
-- ainda não teve a origem conferida.
create or replace function tg_wa_mensagem() returns trigger
language plpgsql security definer set search_path = public as $fn$
declare
  c         wa_conversations%rowtype;
  v_cust    uuid;
  v_lead    uuid;
  v_prev    text;
  v_padrao  uuid;
  v_ads     uuid;
  v_frase   text;
  v_anuncio jsonb;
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
    if c.customer_id is not null then return new; end if;

    v_padrao := (select (value #>> '{}')::uuid from settings
                  where key = 'wa_lead_source_id' and jsonb_typeof(value) = 'string');
    v_ads    := (select (value #>> '{}')::uuid from settings
                  where key = 'wa_ads_source_id' and jsonb_typeof(value) = 'string');

    -- quem já é lead e clica num anúncio depois: o anúncio entra no lead,
    -- se a equipe ainda não conferiu a origem dele
    if c.lead_id is not null then
      if new.ad_ref is not null then
        update leads set ad_ref = coalesce(ad_ref, new.ad_ref),
                         source_id = case when source_id is null or source_id is not distinct from v_padrao
                                          then coalesce(v_ads, source_id) else source_id end
         where id = c.lead_id and source_confirmed_at is null;
      end if;
      return new;
    end if;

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

      v_frase := fn_crm_frase_de_anuncio(new.body);
      v_anuncio := coalesce(new.ad_ref,
                            case when v_frase is not null then jsonb_build_object('frase', v_frase) end);

      insert into leads (phone_e164, name, source_id, lead_type, first_contact_at, ad_ref)
      values (c.phone_e164, c.contact_name,
              case when v_anuncio is not null then coalesce(v_ads, v_padrao) else v_padrao end,
              'new', new.created_at, v_anuncio)
      on conflict (phone_e164) do nothing
      returning id into v_lead;
      if v_lead is null then
        select id into v_lead from leads where phone_e164 = c.phone_e164;
      end if;
    elsif new.ad_ref is not null then
      update leads set ad_ref = coalesce(ad_ref, new.ad_ref),
                       source_id = case when source_id is null or source_id is not distinct from v_padrao
                                        then coalesce(v_ads, source_id) else source_id end
       where id = v_lead and source_confirmed_at is null;
    end if;

    update wa_conversations set lead_id = v_lead where id = c.id;
  exception when others then
    insert into audit_log (entity, entity_id, action, after)
    values ('wa_conversation', new.conversation_id, 'lead_automatico_falhou',
            jsonb_build_object('erro', sqlerrm));
  end;
  return new;
end $fn$;

-- O mesmo fn_wa_receber da migration 20261230100000; muda só o INSERT da
-- mensagem, que guarda o anúncio (`ad`) quando ele vem.
create or replace function fn_wa_receber(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_phone    text := fn_wa_telefone(coalesce(nullif(p->>'phone', ''), p->>'jid'));
  v_dir      text := case when coalesce((p->>'from_me')::boolean, false) then 'out' else 'in' end;
  v_author   text;
  v_body     text := nullif(p->>'body', '');
  v_kind     text := nullif(p->>'media_kind', '');
  v_prov     text := nullif(p->>'provider_id', '');
  v_ad       jsonb := case when jsonb_typeof(p->'ad') = 'object' and p->'ad' <> '{}'::jsonb
                           then p->'ad' end;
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
       and fn_wa_texto_igual(body, v_body)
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
                           media_mime, media_name, quoted_id, provider_id, status, created_at,
                           ad_ref)
  values (v_conv.id, v_dir, v_author, v_body, v_kind, nullif(p->>'media_path', ''),
          nullif(p->>'media_mime', ''), nullif(p->>'media_name', ''),
          (select id from wa_messages where provider_id = nullif(p->>'quoted_provider_id', '')),
          v_prov, case when v_dir = 'in' then 'recebida' else 'enviada' end, v_at,
          case when v_dir = 'in' then v_ad end)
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

-- ------------------------------------------------------------ 2. lembretes
create table if not exists crm_lembretes (
  id              uuid primary key default gen_random_uuid(),
  customer_id     uuid references customers(id) on delete cascade,
  lead_id         uuid references leads(id) on delete cascade,
  conversation_id uuid references wa_conversations(id) on delete set null,
  due_on          date not null,
  due_time        time,
  note            text not null check (length(btrim(note)) between 1 and 500),
  done_at         timestamptz,
  done_by         uuid references profiles(id) on delete set null,
  created_by      uuid references profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (customer_id is not null or lead_id is not null or conversation_id is not null)
);

comment on table crm_lembretes is
  'Combinado com o cliente ("até quinta eu decido"): data, hora opcional e o que fazer.';

create index if not exists crm_lembretes_abertos on crm_lembretes (due_on) where done_at is null;
create index if not exists crm_lembretes_cliente on crm_lembretes (customer_id);
create index if not exists crm_lembretes_lead on crm_lembretes (lead_id);
create index if not exists crm_lembretes_conversa on crm_lembretes (conversation_id);

drop trigger if exists crm_lembretes_touch on crm_lembretes;
create trigger crm_lembretes_touch before update on crm_lembretes
  for each row execute function tg_touch_updated_at();

alter table crm_lembretes enable row level security;
create policy crm_lembretes_staff_read on crm_lembretes for select using (is_staff());
revoke all on crm_lembretes from anon, authenticated;
grant select on crm_lembretes to authenticated;

/** Cria (p_id nulo) ou muda um lembrete. A pessoa sai do que se souber: a
 *  conversa traz o cliente ou o lead; o cliente traz o lead e a conversa
 *  dele. Assim o lembrete aparece na conversa, na ficha e na lista de leads,
 *  de onde quer que tenha sido criado. Na edição só data, hora e nota mudam. */
create or replace function fn_crm_lembrete_salvar(
  p_id uuid, p_conversation uuid, p_customer uuid, p_lead uuid,
  p_data date, p_hora time, p_nota text)
returns uuid
language plpgsql security definer set search_path = public as $fn$
declare
  v_id   uuid;
  v_conv uuid := p_conversation;
  v_cust uuid := p_customer;
  v_lead uuid := p_lead;
  v_nota text := btrim(coalesce(p_nota, ''));
begin
  if not is_staff() then
    raise exception 'Só a equipe cria lembrete.' using errcode = 'LB403';
  end if;
  if p_data is null then
    raise exception 'Escolha o dia do lembrete.' using errcode = 'LB400';
  end if;
  if v_nota = '' then
    raise exception 'Escreva o que fazer — é o que aparece na agenda.' using errcode = 'LB400';
  end if;
  if length(v_nota) > 500 then
    raise exception 'Nota longa demais (até 500 letras).' using errcode = 'LB400';
  end if;

  if p_id is not null then
    update crm_lembretes set due_on = p_data, due_time = p_hora, note = v_nota
     where id = p_id returning id into v_id;
    if v_id is null then
      raise exception 'Lembrete não encontrado.' using errcode = 'LB404';
    end if;
    return v_id;
  end if;

  if v_conv is not null then
    select coalesce(v_cust, customer_id), coalesce(v_lead, lead_id) into v_cust, v_lead
      from wa_conversations where id = v_conv;
    if not found then
      raise exception 'Conversa não encontrada.' using errcode = 'LB404';
    end if;
  end if;
  if v_lead is not null and v_cust is null then
    select customer_id into v_cust from leads where id = v_lead;
  end if;
  if v_cust is not null then
    if not exists (select 1 from customers where id = v_cust) then
      raise exception 'Cliente não encontrado.' using errcode = 'LB404';
    end if;
    v_lead := coalesce(v_lead, (select id from leads where customer_id = v_cust
                                  order by first_contact_at limit 1));
    v_conv := coalesce(v_conv, (select id from wa_conversations where customer_id = v_cust
                                  order by last_message_at desc nulls last limit 1));
  end if;
  if v_lead is not null and v_conv is null then
    v_conv := (select id from wa_conversations where lead_id = v_lead
                order by last_message_at desc nulls last limit 1);
  end if;
  if v_cust is null and v_lead is null and v_conv is null then
    raise exception 'Diga de quem é o lembrete.' using errcode = 'LB400';
  end if;

  insert into crm_lembretes (customer_id, lead_id, conversation_id, due_on, due_time, note, created_by)
  values (v_cust, v_lead, v_conv, p_data, p_hora, v_nota, auth.uid())
  returning id into v_id;
  return v_id;
end $fn$;

/** Feito, ou desfazer o feito (clique errado). */
create or replace function fn_crm_lembrete_concluir(p_id uuid, p_feito boolean default true)
returns void
language plpgsql security definer set search_path = public as $fn$
begin
  if not is_staff() then
    raise exception 'Só a equipe mexe em lembrete.' using errcode = 'LB403';
  end if;
  update crm_lembretes
     set done_at = case when p_feito then coalesce(done_at, now()) end,
         done_by = case when p_feito then coalesce(done_by, auth.uid()) end
   where id = p_id;
  if not found then
    raise exception 'Lembrete não encontrado.' using errcode = 'LB404';
  end if;
end $fn$;

create or replace function fn_crm_lembrete_apagar(p_id uuid)
returns void
language plpgsql security definer set search_path = public as $fn$
begin
  if not is_staff() then
    raise exception 'Só a equipe mexe em lembrete.' using errcode = 'LB403';
  end if;
  delete from crm_lembretes where id = p_id;
  if not found then
    raise exception 'Lembrete não encontrado.' using errcode = 'LB404';
  end if;
end $fn$;

-- ------------------------------------------------------ 3. leads pendentes
/** Quem chegou nesta semana ou na anterior (no fuso da operação) e ainda
 *  não comprou. Comprar é ter pedido PAGO (item 36): o lead que fez pedido e
 *  não pagou continua aqui, com o pedido ao lado. O próximo passo é o
 *  lembrete aberto mais cedo. Security invoker: a RLS decide, e a Cozinha
 *  recebe vazio. */
create or replace function fn_crm_leads_pendentes(p_week uuid)
returns table (
  lead_id uuid, nome text, telefone text, primeiro_contato timestamptz,
  origem_id uuid, origem text, detalhe text, origem_conferida boolean, anuncio jsonb,
  conversa_id uuid, ultimo_contato timestamptz, ultima_direcao text,
  customer_id uuid, pedido_code text, pedido_pagamento text,
  lembrete_id uuid, lembrete_em date, lembrete_hora time, lembrete_nota text)
language sql stable security invoker set search_path = public as $fn$
  with w as (select starts_on, ends_on from weeks where id = p_week),
       tz as (select coalesce((select value #>> '{}' from settings where key = 'timezone'),
                              'America/New_York') z)
  select l.id,
         coalesce(nullif(btrim(concat_ws(' ', cu.first_name, cu.last_name)), ''),
                  nullif(btrim(l.name), ''), cv.contact_name),
         l.phone_e164, l.first_contact_at,
         l.source_id, s.name, l.source_detail, l.source_confirmed_at is not null, l.ad_ref,
         cv.id, cv.last_message_at, cv.last_direction::text,
         l.customer_id, o.code, o.payment_status::text,
         r.id, r.due_on, r.due_time, r.note
    from leads l
    cross join w cross join tz
    left join sources s on s.id = l.source_id
    left join customers cu on cu.id = l.customer_id
    left join lateral (
      select c.* from wa_conversations c
       where c.lead_id = l.id or (l.customer_id is not null and c.customer_id = l.customer_id)
       order by c.last_message_at desc nulls last limit 1) cv on true
    left join lateral (
      select o.code, o.payment_status from orders o
       where l.customer_id is not null and o.customer_id = l.customer_id
         and o.week_id = p_week and o.canceled_at is null
       order by o.created_at limit 1) o on true
    left join lateral (
      select r.* from crm_lembretes r
       where r.done_at is null
         and (r.lead_id = l.id or (l.customer_id is not null and r.customer_id = l.customer_id))
       order by r.due_on, r.due_time nulls first limit 1) r on true
   where l.converted_at is null
     and l.first_contact_at >= ((w.starts_on - 7)::timestamp at time zone tz.z)
     and l.first_contact_at <  ((w.ends_on + 1)::timestamp at time zone tz.z)
   order by l.first_contact_at desc
$fn$;

-- ---------------------------------------------------------- 4. reativação
/** Quem passou da janela da Aguardando seleção sem pedir: o último pedido
 *  (do sistema, não cancelado, ou o da planilha, o que for mais novo) é de
 *  antes das `aguardando_semanas` semanas anteriores a esta. Fica de fora
 *  quem já está na semana em qualquer coluna (Skip, Follow-up…): a equipe
 *  já está falando com ela. Ativo e pausado; o cancelado, não. */
create or replace function fn_crm_reativacao(p_week uuid)
returns table (
  customer_id uuid, nome text, telefone text, status text,
  ultimo_iso text, ultimo_inicio date, da_planilha boolean, semanas int,
  conversa_id uuid, ultimo_contato timestamptz,
  lembrete_id uuid, lembrete_em date, lembrete_hora time, lembrete_nota text)
language sql stable security invoker set search_path = public as $fn$
  with w as (select starts_on from weeks where id = p_week),
       n as (select coalesce((select (value #>> '{}')::int from settings
                               where key = 'aguardando_semanas'), 4) n)
  select c.id, btrim(concat_ws(' ', c.first_name, c.last_name)), c.phone_e164, c.status::text,
         u.iso, u.inicio, u.da_planilha, ((w.starts_on - u.inicio) / 7)::int,
         cv.id, cv.last_message_at,
         r.id, r.due_on, r.due_time, r.note
    from customers c
    cross join w cross join n
    cross join lateral (
      select x.inicio, x.iso, x.da_planilha from (
        select ow.starts_on as inicio, ow.iso_code as iso, false as da_planilha
          from orders o join weeks ow on ow.id = o.week_id
         where o.customer_id = c.id and o.canceled_at is null
        union all
        select to_date(c.last_order_week_import, 'IYYY-"W"IW'), c.last_order_week_import, true
         where c.last_order_week_import is not null
      ) x order by x.inicio desc, x.da_planilha limit 1) u
    left join lateral (
      select v.id, v.last_message_at from wa_conversations v
       where v.customer_id = c.id order by v.last_message_at desc nulls last limit 1) cv on true
    left join lateral (
      select r.* from crm_lembretes r
       where r.done_at is null
         and (r.customer_id = c.id or r.lead_id in (select id from leads where leads.customer_id = c.id))
       order by r.due_on, r.due_time nulls first limit 1) r on true
   where c.status in ('ativo', 'pausado')
     and u.inicio < w.starts_on - 7 * n.n
     and not exists (select 1 from customer_weeks cw where cw.customer_id = c.id and cw.week_id = p_week)
   order by u.inicio desc, 2
$fn$;

/** Quem voltou a comprar depois de passar pela Reativação: o primeiro pedido
 *  PAGO de uma semana cujo pedido anterior (não cancelado, ou o da planilha)
 *  ficou mais de `aguardando_semanas` semanas antes. É o mesmo critério da
 *  lista, visto do lado de quem voltou. O cupom do pedido vai junto: é a
 *  campanha mais provável. */
create table if not exists crm_reativacoes (
  order_id     uuid primary key references orders(id) on delete cascade,
  customer_id  uuid not null references customers(id) on delete cascade,
  week_id      uuid not null references weeks(id),
  semanas_fora int  not null,
  cupom        text,
  created_at   timestamptz not null default now()
);

comment on table crm_reativacoes is
  'Cliente que voltou a comprar depois de mais semanas sem pedir que a janela da Aguardando seleção.';

create index if not exists crm_reativacoes_semana on crm_reativacoes (week_id);

alter table crm_reativacoes enable row level security;
create policy crm_reativacoes_staff_read on crm_reativacoes for select using (is_staff());
revoke all on crm_reativacoes from anon, authenticated;
grant select on crm_reativacoes to authenticated;

/** Recalcula as reativações de uma pessoa a partir dos pedidos, como
 *  fn_lead_conversao: pagamento desfeito, pedido cancelado ou apagado
 *  desfazem a reativação sem ninguém precisar lembrar. */
create or replace function fn_crm_reativacoes_do_cliente(p_customer uuid)
returns void
language plpgsql security definer set search_path = public as $fn$
declare
  v_n   int := coalesce((select (value #>> '{}')::int from settings
                          where key = 'aguardando_semanas'), 4);
  v_imp date;
begin
  if p_customer is null then return; end if;
  select to_date(last_order_week_import, 'IYYY-"W"IW') into v_imp
    from customers where id = p_customer;

  with ped as (
    select o.id, o.week_id, ow.starts_on, o.coupon_code, o.created_at,
           (o.total_cents > 0 and o.payment_status in ('confirmado', 'parcial')) as pago
      from orders o join weeks ow on ow.id = o.week_id
     where o.customer_id = p_customer and o.canceled_at is null
  ),
  volta as (
    select distinct on (p.starts_on) p.* from ped p where p.pago
     order by p.starts_on, p.created_at
  ),
  calc as (
    select v.id as order_id, v.week_id, v.coupon_code,
           ((v.starts_on - greatest(
               (select max(q.starts_on) from ped q where q.starts_on < v.starts_on),
               case when v_imp < v.starts_on then v_imp end)) / 7)::int as semanas
      from volta v
  ),
  fora as (
    delete from crm_reativacoes r
     where r.customer_id = p_customer
       and r.order_id not in (select order_id from calc where semanas > v_n)
  )
  insert into crm_reativacoes (order_id, customer_id, week_id, semanas_fora, cupom)
  select order_id, p_customer, week_id, semanas, coupon_code from calc where semanas > v_n
  on conflict (order_id) do update
     set week_id = excluded.week_id, semanas_fora = excluded.semanas_fora, cupom = excluded.cupom;
end $fn$;

create or replace function tg_crm_reativacao() returns trigger
language plpgsql security definer set search_path = public as $fn$
begin
  -- nunca derruba pedido, como a conversão do lead
  begin
    if tg_op in ('UPDATE', 'DELETE') then perform fn_crm_reativacoes_do_cliente(old.customer_id); end if;
    if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.customer_id is distinct from old.customer_id) then
      perform fn_crm_reativacoes_do_cliente(new.customer_id);
    end if;
  exception when others then
    insert into audit_log (entity, entity_id, action, after)
    values ('order', coalesce(new.id, old.id), 'reativacao_falhou', jsonb_build_object('erro', sqlerrm));
  end;
  return null;
end $fn$;

drop trigger if exists orders_crm_reativacao on orders;
create trigger orders_crm_reativacao
  after insert or delete or update of payment_status, canceled_at, total_cents, customer_id, week_id
  on orders for each row execute function tg_crm_reativacao();

-- quem já voltou antes desta migration também conta
select fn_crm_reativacoes_do_cliente(c.id)
  from customers c where exists (select 1 from orders o where o.customer_id = c.id);

-- ------------------------------------------------ 5. origens automáticas
/** Configurações › Origens: a origem com que o lead do WhatsApp nasce, a de
 *  quem chega por anúncio e as frases prontas dos anúncios, numa chamada só.
 *
 *  Função, e não upsert em settings: `value` não aceita nulo, e "nenhuma" é o
 *  null de JSON. Um texto vazio passaria pelo `jsonb_typeof = 'string'` dos
 *  gatilhos e quebraria no cast para uuid, e o lead deixaria de nascer sem
 *  ninguém ver (o gatilho engole o erro para não perder a mensagem). O guarda
 *  é aqui dentro: a RLS barraria a Operação com zero linhas e sem erro.
 *
 *  As frases saem sem espaço de sobra, sem vazias e sem repetidas pela forma
 *  normalizada, que é a que casa. Frase curta é RECUSADA, não ignorada:
 *  `fn_crm_frase_de_anuncio` não usaria, e a equipe acharia que cadastrou. */
create or replace function fn_crm_salvar_origens_automaticas(
  p_whatsapp uuid, p_anuncio uuid, p_frases text[])
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  v_frases jsonb;
  v_curta  text;
  v_antes  jsonb;
  v_depois jsonb;
begin
  if not is_admin() then
    raise exception 'Só o Administrador muda as origens automáticas.' using errcode = 'LB403';
  end if;
  if p_whatsapp is not null and not exists (select 1 from sources where id = p_whatsapp) then
    raise exception 'A origem do WhatsApp não existe mais. Recarregue a tela.' using errcode = 'LB404';
  end if;
  if p_anuncio is not null and not exists (select 1 from sources where id = p_anuncio) then
    raise exception 'A origem do anúncio não existe mais. Recarregue a tela.' using errcode = 'LB404';
  end if;

  select coalesce(jsonb_agg(x.f order by x.pos), '[]'::jsonb) into v_frases
    from (select distinct on (fn_crm_normalizar(btrim(t.f))) btrim(t.f) as f, t.pos
            from unnest(coalesce(p_frases, '{}'::text[])) with ordinality as t(f, pos)
           where btrim(coalesce(t.f, '')) <> ''
           order by fn_crm_normalizar(btrim(t.f)), t.pos) x;

  if jsonb_array_length(v_frases) > 50 then
    raise exception 'São no máximo 50 frases.' using errcode = 'LB400';
  end if;
  select f into v_curta from jsonb_array_elements_text(v_frases) f
   where length(fn_crm_normalizar(f)) < 4 limit 1;
  if v_curta is not null then
    raise exception 'A frase "%" é curta demais: são pelo menos 4 letras, senão qualquer "oi" contaria como anúncio.',
      v_curta using errcode = 'LB400';
  end if;
  select f into v_curta from jsonb_array_elements_text(v_frases) f where length(f) > 200 limit 1;
  if v_curta is not null then
    raise exception 'Cada frase tem no máximo 200 letras.' using errcode = 'LB400';
  end if;

  select jsonb_object_agg(key, value) into v_antes from settings
   where key in ('wa_lead_source_id', 'wa_ads_source_id', 'wa_ads_frases');

  insert into settings (key, value, updated_by) values
    ('wa_lead_source_id', coalesce(to_jsonb(p_whatsapp), 'null'::jsonb), auth.uid()),
    ('wa_ads_source_id',  coalesce(to_jsonb(p_anuncio),  'null'::jsonb), auth.uid()),
    ('wa_ads_frases',     v_frases,                                      auth.uid())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by;

  v_depois := jsonb_build_object('wa_lead_source_id', to_jsonb(p_whatsapp),
                                 'wa_ads_source_id', to_jsonb(p_anuncio), 'wa_ads_frases', v_frases);
  insert into audit_log (entity, action, before, after, user_id)
  values ('settings', 'origens_automaticas', v_antes, v_depois, auth.uid());
  return v_depois;
end $fn$;

-- ------------------------------------------------------------- permissões
-- Função nova nasce aberta para PUBLIC e, no Supabase, para o anon: fecha.
revoke execute on function
  fn_crm_normalizar(text), fn_crm_frase_de_anuncio(text),
  fn_crm_definir_origem(uuid, uuid, uuid, text),
  tg_lead_origem_no_cliente(),
  fn_crm_lembrete_salvar(uuid, uuid, uuid, uuid, date, time, text),
  fn_crm_lembrete_concluir(uuid, boolean), fn_crm_lembrete_apagar(uuid),
  fn_crm_leads_pendentes(uuid), fn_crm_reativacao(uuid),
  fn_crm_reativacoes_do_cliente(uuid), tg_crm_reativacao(),
  fn_crm_salvar_origens_automaticas(uuid, uuid, text[])
  from public, anon;

revoke execute on function
  fn_crm_normalizar(text), fn_crm_frase_de_anuncio(text),
  tg_lead_origem_no_cliente(), fn_crm_reativacoes_do_cliente(uuid), tg_crm_reativacao()
  from authenticated;

grant execute on function
  fn_crm_definir_origem(uuid, uuid, uuid, text),
  fn_crm_lembrete_salvar(uuid, uuid, uuid, uuid, date, time, text),
  fn_crm_lembrete_concluir(uuid, boolean), fn_crm_lembrete_apagar(uuid),
  fn_crm_leads_pendentes(uuid), fn_crm_reativacao(uuid),
  fn_crm_salvar_origens_automaticas(uuid, uuid, text[])
  to authenticated;
