-- LifeBox · caixa de conversas: o que a TELA precisa (CRM, etapa 1)
-- Ref: docs/PLANO-CRM-ETAPA1.md · migration 20261229120000
--
-- Três ajustes, todos pequenos:
--
-- 1. `fn_wa_equipe`: o nome de quem atende. `profiles` só deixa cada um ler a
--    própria linha (o Administrador lê todas), então a Letícia, na Operação,
--    veria "Em atendimento" sem saber com quem está cada conversa.
-- 2. O eco casa pelo texto SEM ligar para espaço e quebra de linha. O
--    WhatsApp pode devolver o texto sem a quebra do fim, e um eco que não casa
--    vira "a equipe respondeu" — a conversa sai da Dani sem ninguém ter
--    respondido.
-- 3. `fn_notificar_pedido` registra a confirmação do pedido na caixa antes de
--    mandar, pelo mesmo motivo. O fluxo "Lifebox" do n8n, que entrega a
--    confirmação, não muda.

-- --------------------------------------------------------------- equipe
/** Nome e perfil de quem é da equipe, para a caixa dizer quem assumiu e quem
 *  mandou cada mensagem. Só nome e perfil: e-mail e status ficam onde estão. */
create or replace function fn_wa_equipe()
returns table (id uuid, nome text, papel user_role)
language plpgsql stable security definer set search_path = public as $fn$
begin
  if not is_staff() then
    raise exception 'Só a equipe vê a caixa de conversas.' using errcode = 'LB403';
  end if;
  return query
    select p.id, p.full_name, p.role from profiles p order by p.full_name;
end $fn$;

-- ---------------------------------------------------------------- eco
/** Dois textos são o mesmo envio quando só diferem em espaço e quebra de
 *  linha. */
create or replace function fn_wa_texto_igual(a text, b text) returns boolean
language sql immutable set search_path = public as $fn$
  select btrim(regexp_replace(coalesce(a, ''), '\s+', ' ', 'g'))
       = btrim(regexp_replace(coalesce(b, ''), '\s+', ' ', 'g'))
$fn$;

-- O mesmo fn_wa_receber da migration 20261229120000; muda só a comparação
-- do texto no passo 2 (o eco).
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


-- ------------------------------------------------- confirmação do pedido
-- O mesmo fn_notificar_pedido da migration 20260930090000, com o registro
-- na caixa depois do envio.
create or replace function fn_notificar_pedido(p_order uuid, p_lang lang default 'pt')
returns bigint
language plpgsql security definer set search_path = public as $fn$
declare
  v_url  text;
  v_msg  jsonb;
  o      orders%rowtype;
  c      customers%rowtype;
  v_req  bigint;
begin
  v_url := (select value #>> '{}' from settings where key = 'webhook_order_confirmation');
  if coalesce(trim(v_url), '') = '' then return null; end if;

  select * into o from orders where id = p_order;
  select * into c from customers where id = o.customer_id;
  v_msg := fn_mensagem_pedido(p_order, p_lang);

  select net.http_post(
    url := v_url,
    body := jsonb_build_object(
      'evento',      'pedido_confirmado',
      'order_id',    o.id,
      'code',        o.code,
      'week',        (select iso_code from weeks where id = o.week_id),
      'telefone',    c.phone_e164,          -- E.164: é a chave do WhatsApp (§2)
      'nome',        c.first_name,
      'idioma',      p_lang::text,
      'total_cents', o.total_cents,
      'entrega',     (select ends_on from weeks where id = o.week_id),
      'origem',      o.source::text,
      -- texto já montado com o template de Configurações: a automação entrega,
      -- não reescreve. As variáveis vão junto para quem quiser outro formato.
      'mensagem',    v_msg->>'texto',
      'variaveis',   v_msg->'variaveis'),
    timeout_milliseconds := 5000
  ) into v_req;

  -- rastro de que saiu, e com qual id de requisição
  insert into audit_log (entity, entity_id, action, after)
  values ('order', o.id, 'webhook_confirmacao',
          jsonb_build_object('url', v_url, 'request_id', v_req));

  -- E a linha que fica: `net._http_response` some em 6 horas, e era por isso
  -- que a falha era invisível. Aqui o aviso nasce PENDENTE; quem escreve o
  -- resultado é fn_conferir_avisos, depois.
  insert into webhook_avisos (request_id, order_id)
  values (v_req, o.id) on conflict (request_id) do nothing;

  -- A confirmação volta da Evolution como mensagem NOSSA (fromMe). Registrada
  -- antes, o eco casa com ela pelo texto e entra como envio automático; sem o
  -- registro, a caixa de conversas a leria como a equipe respondendo pelo
  -- celular, punha a conversa Em atendimento e calava a Dani. Só com a caixa
  -- ligada (webhook de envio preenchido): antes disso nenhum eco chega, e a
  -- linha pendente viraria uma falha falsa em cada pedido. Erro aqui não
  -- derruba o aviso.
  if coalesce(trim((select value #>> '{}' from settings where key = 'webhook_wa_enviar')), '') <> '' then
    begin
      perform fn_wa_registrar_envio(jsonb_build_object(
        'phone', c.phone_e164, 'author', 'sistema', 'body', v_msg->>'texto'));
    exception when others then
      insert into audit_log (entity, entity_id, action, after)
      values ('order', o.id, 'registro_na_caixa_falhou', jsonb_build_object('erro', sqlerrm));
    end;
  end if;

  return v_req;
exception when others then
  insert into audit_log (entity, entity_id, action, after)
  values ('order', p_order, 'webhook_confirmacao_falhou',
          jsonb_build_object('erro', sqlerrm));
  return null;
end $fn$;


-- ------------------------------------------------------------- permissões
-- Função nova nasce aberta para PUBLIC e, no Supabase, para o anon: fecha.
-- `create or replace` mantém as permissões de fn_wa_receber e
-- fn_notificar_pedido como estavam.
revoke execute on function fn_wa_equipe(), fn_wa_texto_igual(text, text) from public, anon;
grant execute on function fn_wa_equipe() to authenticated;
grant execute on function fn_wa_texto_igual(text, text) to service_role;
