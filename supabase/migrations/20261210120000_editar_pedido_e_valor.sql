-- LifeBox · editar pedido já lançado e alterar o valor à mão
-- Ref: LIFEBOX_PROJECT.md §2, §6 · pedidos da cliente, 09 e 10/12/2026
--
-- Dois pedidos da equipe, que mexem no mesmo lugar:
--
-- 1. EDITAR OS ITENS. A pessoa pede mais um prato depois de fechar, ou troca
--    um, e o único caminho era cancelar e lançar de novo — com código novo, e
--    a conversa do WhatsApp apontando para o velho. `fn_editar_pedido`
--    reprecifica pelo `fn_price_order` (o preço continua do servidor, §2),
--    troca os itens e mantém o código.
--
-- 2. ALTERAR O VALOR. Às vezes o cliente recebeu um desconto que o catálogo
--    não sabe dar, e o total do sistema fica acima do que ele vai pagar — a
--    conferência do comprovante acusaria diferença. `fn_definir_valor_pedido`
--    grava o valor digitado, MAS deixa marcado que foi alterado, por quem,
--    quando e por quê: "valor mudou e ninguém sabe por quê" é o que não pode.
--    O valor calculado continua em `commercial_value_cents`, então a diferença
--    é sempre visível e dá para voltar a ele.
--
--    É o único lugar em que um valor digitado vira total de pedido. Por isso
--    é só do Administrador, que é quem edita preço (§3), e cada troca vai para
--    o audit_log.
--
-- Pedido PAGO que muda de valor (decidido em 09/12/2026): se o total novo
-- passa do que já entrou, a diferença fica a receber e o pedido vira
-- `parcial`; o que já foi pago continua contando no faturado. Se o total novo
-- é menor ou igual, segue confirmado — devolver troco é estorno, conversa com
-- o cliente, e o sistema não finge que resolve.

alter table orders
  add column if not exists total_override_at     timestamptz,
  add column if not exists total_override_by     uuid references profiles(id),
  add column if not exists total_override_reason text,
  add column if not exists edited_at             timestamptz,
  add column if not exists edited_by             uuid references profiles(id);

comment on column orders.total_override_at is
  'Total alterado à mão (fn_definir_valor_pedido). O calculado fica em commercial_value_cents.';
comment on column orders.edited_at is
  'Última vez que os itens foram editados depois de lançado (fn_editar_pedido).';

---------------------------------------------------------- pagamento x total
/** Reacomoda o pagamento quando o total de um pedido muda.
 *
 *  `mudarPagamento` na tela confirma sem gravar `paid_amount_cents`, então
 *  "confirmado" com pago zerado quer dizer "pagou o total de antes". */
create or replace function fn_ajustar_pagamento_ao_total(p_order uuid, p_total_antes int)
returns void
language plpgsql security definer set search_path = public as $fn$
declare
  o      orders%rowtype;
  v_pago int;
begin
  select * into o from orders where id = p_order;
  if o.is_partnership then return; end if;

  v_pago := case o.payment_status
              when 'confirmado' then greatest(o.paid_amount_cents, p_total_antes)
              when 'parcial'    then o.paid_amount_cents
              else 0 end;
  if v_pago <= 0 then return; end if;   -- nada recebido: nada a reacomodar

  if o.total_cents > v_pago then
    update orders set payment_status = 'parcial', paid_amount_cents = v_pago
     where id = p_order;
  else
    update orders set payment_status = 'confirmado', paid_amount_cents = v_pago,
                      confirmed_at = coalesce(confirmed_at, now()),
                      confirmed_by_kind = coalesce(confirmed_by_kind, 'user')
     where id = p_order;
  end if;
end $fn$;

revoke execute on function fn_ajustar_pagamento_ao_total(uuid, int) from public, anon, authenticated;

----------------------------------------------------------- 1. editar itens
create or replace function fn_editar_pedido(p_order uuid, p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  o         orders%rowtype;
  v_kind    order_kind;
  v_ful     fulfillment_type;
  v_preco   jsonb;
  v_linha   jsonb;
  v_antes   jsonb;
  v_tinha_override boolean;
begin
  if not is_staff() then
    raise exception 'Só a equipe edita pedido.' using errcode = 'LB403';
  end if;
  select * into o from orders where id = p_order for update;
  if o.id is null then
    raise exception 'Pedido não encontrado.' using errcode = 'LB404';
  end if;
  if o.canceled_at is not null then
    raise exception 'Pedido cancelado não se edita. Lance um pedido novo.' using errcode = 'LB409';
  end if;

  v_kind := coalesce(nullif(p->>'kind',''), o.kind::text)::order_kind;
  v_ful  := coalesce(nullif(p->>'fulfillment',''), o.fulfillment::text)::fulfillment_type;

  if jsonb_array_length(coalesce(p->'items', '[]'::jsonb)) = 0 then
    raise exception 'O pedido ficaria vazio. Para desistir dele, use Cancelar.' using errcode = 'LB400';
  end if;

  -- o preço é do servidor, como no lançamento (§2)
  v_preco := fn_price_order(
    v_kind,
    nullif(p->>'plan_id','')::uuid,
    nullif(p->>'size_id','')::uuid,
    nullif(p->>'breakfast_size_id','')::uuid,
    v_ful,
    p->'items');

  -- o que havia, para o audit_log: editar sem rastro seria pior que não editar
  select jsonb_build_object(
           'total_cents', o.total_cents,
           'commercial_value_cents', o.commercial_value_cents,
           'payment_status', o.payment_status,
           'itens', coalesce(jsonb_agg(jsonb_build_object(
             'tipo', i.item_type, 'nome', i.name_snapshot, 'qty', i.qty,
             'tamanho', i.size_id) order by i.position), '[]'::jsonb))
    into v_antes
    from order_items i where i.order_id = p_order;

  delete from order_items where order_id = p_order;

  -- mesmo laço do fn_create_order: snapshot de nome e preço (§2)
  for v_linha in select * from jsonb_array_elements(v_preco->'lines')
  loop
    continue when (v_linha->>'item_type') = 'plan_base';
    insert into order_items (
      order_id, item_type, dish_id, addon_id, variant_id, size_id,
      qty, unit_price_cents, name_snapshot, category_snapshot,
      taxable, charges_delivery, position
    ) values (
      p_order,
      (v_linha->>'item_type')::item_type,
      nullif(v_linha->>'dish_id','')::uuid,
      nullif(v_linha->>'addon_id','')::uuid,
      nullif(v_linha->>'variant_id','')::uuid,
      nullif(v_linha->>'size_id','')::uuid,
      (v_linha->>'qty')::int,
      (v_linha->>'unit_price_cents')::int,
      v_linha->>'name_snapshot',
      nullif(v_linha->>'category_snapshot','')::dish_category,
      coalesce((v_linha->>'taxable')::boolean, true),
      coalesce((v_linha->>'charges_delivery')::boolean, false),
      coalesce((v_linha->>'position')::int, 0)
    );
  end loop;

  -- o valor alterado à mão valia para o pedido de ANTES; com outros itens,
  -- o desconto precisa ser decidido de novo, e a tela avisa
  v_tinha_override := o.total_override_at is not null;

  update orders set
    kind              = v_kind,
    plan_id           = nullif(p->>'plan_id','')::uuid,
    size_id           = nullif(p->>'size_id','')::uuid,
    breakfast_size_id = nullif(p->>'breakfast_size_id','')::uuid,
    fulfillment       = v_ful,
    payment_method_id = case when p ? 'payment_method_id'
                             then nullif(p->>'payment_method_id','')::uuid
                             else payment_method_id end,
    taxable_cents     = (v_preco->>'taxable_cents')::int,
    tax_cents         = (v_preco->>'tax_cents')::int,
    delivery_cents    = (v_preco->>'delivery_cents')::int,
    non_taxable_cents = (v_preco->>'non_taxable_cents')::int,
    commercial_value_cents = (v_preco->>'total_cents')::int,
    total_cents       = case when is_partnership then 0 else (v_preco->>'total_cents')::int end,
    total_override_at = null, total_override_by = null, total_override_reason = null,
    edited_at = now(), edited_by = auth.uid(), updated_at = now()
  where id = p_order;

  perform fn_ajustar_pagamento_ao_total(p_order, o.total_cents);

  select * into o from orders where id = p_order;

  insert into audit_log (entity, entity_id, action, before, after, user_id)
  values ('order', p_order, 'editado', v_antes,
          jsonb_build_object('total_cents', o.total_cents, 'payment_status', o.payment_status,
                             'paid_amount_cents', o.paid_amount_cents),
          auth.uid());

  return jsonb_build_object(
    'code', o.code,
    'total_cents', o.total_cents,
    'payment_status', o.payment_status,
    'a_receber_cents', case o.payment_status
                         when 'parcial' then o.total_cents - o.paid_amount_cents
                         when 'confirmado' then 0 else o.total_cents end,
    'valor_alterado_removido', v_tinha_override);
end $fn$;

revoke execute on function fn_editar_pedido(uuid, jsonb) from public, anon;
grant  execute on function fn_editar_pedido(uuid, jsonb) to authenticated;

---------------------------------------------------------- 2. alterar valor
/** `p_total_cents` nulo volta ao valor calculado. */
create or replace function fn_definir_valor_pedido(
  p_order uuid, p_total_cents int, p_motivo text default null)
returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  o orders%rowtype;
  v_novo int;
begin
  if not is_admin() then
    raise exception 'Só o Administrador altera o valor de um pedido.' using errcode = 'LB403';
  end if;
  select * into o from orders where id = p_order for update;
  if o.id is null then
    raise exception 'Pedido não encontrado.' using errcode = 'LB404';
  end if;
  if o.canceled_at is not null then
    raise exception 'Pedido cancelado não muda de valor.' using errcode = 'LB409';
  end if;
  if o.is_partnership then
    raise exception 'Parceria não tem valor a cobrar. Tire a parceria antes.' using errcode = 'LB409';
  end if;
  if p_total_cents is not null and p_total_cents < 0 then
    raise exception 'Valor negativo não faz sentido.' using errcode = 'LB400';
  end if;

  v_novo := coalesce(p_total_cents, o.commercial_value_cents);

  -- igual ao calculado não é alteração: limpa a marca em vez de acender
  if v_novo = o.commercial_value_cents then
    update orders set total_cents = v_novo,
           total_override_at = null, total_override_by = null, total_override_reason = null,
           updated_at = now()
     where id = p_order;
  else
    update orders set total_cents = v_novo,
           total_override_at = now(), total_override_by = auth.uid(),
           total_override_reason = nullif(trim(coalesce(p_motivo, '')), ''),
           updated_at = now()
     where id = p_order;
  end if;

  perform fn_ajustar_pagamento_ao_total(p_order, o.total_cents);
  select * into o from orders where id = p_order;

  insert into audit_log (entity, entity_id, action, before, after, user_id)
  values ('order', p_order, 'valor_alterado',
          jsonb_build_object('total_cents', o.commercial_value_cents),
          jsonb_build_object('total_cents', o.total_cents, 'motivo', p_motivo,
                             'payment_status', o.payment_status),
          auth.uid());

  return jsonb_build_object('total_cents', o.total_cents, 'payment_status', o.payment_status,
                            'alterado', o.total_override_at is not null);
end $fn$;

revoke execute on function fn_definir_valor_pedido(uuid, int, text) from public, anon;
grant  execute on function fn_definir_valor_pedido(uuid, int, text) to authenticated;

---------------------------------------------- parcial conta o que entrou
-- Igual à de 20260930140000, só com o `parcial`: o que já foi pago entra no
-- faturado e só a diferença fica a receber. Antes, parcial contava inteiro
-- como a receber — e o Overview, que soma esta view, fazia o mesmo.
create or replace view v_week_summary
with (security_invoker = true) as
with pessoas as (
  select cw.week_id,
         count(*) filter (where cw.order_status = 'novo_pedido')        as novo_pedido,
         count(*) filter (where cw.order_status = 'renovacao')          as renovacao,
         count(*) filter (where cw.order_status = 'skip')               as skip,
         count(*) filter (where cw.order_status = 'cancelamento')       as cancelamento,
         count(*) filter (where cw.order_status = 'parceria')           as parceria,
         count(*) filter (where cw.order_status = 'follow_up')          as follow_up,
         count(*) filter (where cw.order_status = 'aguardando_selecao') as aguardando_selecao,
         count(*) filter (where cw.order_status in ('novo_pedido','renovacao'))
           as clientes_com_pedido
    from customer_weeks cw
   group by cw.week_id
),
dinheiro as (
  select o.week_id,
         count(*) filter (where cw.order_status in ('novo_pedido','renovacao'))
           as total_pedidos,
         coalesce(sum(o.total_cents) filter (
           where cw.order_status in ('novo_pedido','renovacao')), 0)::int as pedidos_cents,
         coalesce(sum(case o.payment_status
                        when 'confirmado' then o.total_cents
                        when 'parcial'    then least(o.paid_amount_cents, o.total_cents)
                        else 0 end) filter (
           where cw.order_status in ('novo_pedido','renovacao')), 0)::int as faturado_cents,
         coalesce(sum(case o.payment_status
                        when 'confirmado' then 0
                        when 'parcial'    then greatest(o.total_cents - o.paid_amount_cents, 0)
                        else o.total_cents end) filter (
           where cw.order_status in ('novo_pedido','renovacao')), 0)::int as a_receber_cents,
         coalesce(sum(o.commercial_value_cents) filter (
           where cw.order_status = 'parceria'), 0)::int as parceria_valor_comercial_cents
    from orders o
    join customer_weeks cw
      on cw.customer_id = o.customer_id and cw.week_id = o.week_id
   where o.canceled_at is null
   group by o.week_id
)
select w.id as week_id,
       w.iso_code,
       coalesce(p.novo_pedido, 0)        as novo_pedido,
       coalesce(p.renovacao, 0)          as renovacao,
       coalesce(p.skip, 0)               as skip,
       coalesce(p.cancelamento, 0)       as cancelamento,
       coalesce(p.parceria, 0)           as parceria,
       coalesce(p.follow_up, 0)          as follow_up,
       coalesce(p.aguardando_selecao, 0) as aguardando_selecao,
       coalesce(d.total_pedidos, 0)      as total_pedidos,
       coalesce(d.pedidos_cents, 0)      as pedidos_cents,
       coalesce(d.faturado_cents, 0)     as faturado_cents,
       coalesce(d.a_receber_cents, 0)    as a_receber_cents,
       coalesce(d.parceria_valor_comercial_cents, 0) as parceria_valor_comercial_cents,
       coalesce(p.clientes_com_pedido, 0) as clientes_com_pedido
  from weeks w
  left join pessoas p  on p.week_id = w.id
  left join dinheiro d on d.week_id = w.id;

------------------------------------- cancelar recusa o que já recebeu dinheiro
-- Igual à de 20261008110000, com a trava de "pago" medida pelo DINHEIRO:
-- `parcial` também recebeu (seria estorno), e Parceria, que nasce
-- "confirmado" com total 0, não recebeu nada — antes não dava para cancelar.
create or replace function fn_cancelar_sem_pagamento(p_order uuid, p_motivo text default null)
returns jsonb
language plpgsql security invoker as $fn$
declare
  o orders%rowtype;
  v_restantes int;
  v_prox uuid;
  v_fim date;
begin
  if not is_staff() then
    raise exception 'Só a equipe cancela pedido.' using errcode = 'LB403';
  end if;

  select * into o from orders where id = p_order;
  if o.id is null then
    raise exception 'Pedido não encontrado.' using errcode = 'LB409';
  end if;
  if o.canceled_at is not null then
    raise exception 'Esse pedido já foi cancelado.' using errcode = 'LB409';
  end if;
  if (o.payment_status = 'confirmado' and o.total_cents > 0)
     or o.payment_status = 'parcial' or o.paid_amount_cents > 0 then
    raise exception 'Esse pedido já tem pagamento. Cancelar pagamento é outra operação.'
      using errcode = 'LB409';
  end if;

  update orders
     set canceled_at = now(),
         cancel_reason = coalesce(nullif(trim(p_motivo), ''), 'sem pagamento até sexta'),
         updated_at = now()
   where id = p_order;

  select count(*) into v_restantes
    from orders
   where customer_id = o.customer_id and week_id = o.week_id and canceled_at is null;

  if v_restantes = 0 then
    update customer_weeks set order_status = 'cancelamento'
     where customer_id = o.customer_id and week_id = o.week_id;

    select ends_on into v_fim from weeks where id = o.week_id;
    v_prox := fn_ensure_week(v_fim + 1);
    insert into customer_weeks (customer_id, week_id, order_status)
    values (o.customer_id, v_prox, 'follow_up')
        on conflict (customer_id, week_id) do nothing;
  end if;

  insert into audit_log (entity, entity_id, action, after)
  values ('order', p_order, 'cancelado_sem_pagamento',
          jsonb_build_object('motivo', p_motivo, 'restantes', v_restantes));

  return jsonb_build_object(
    'order_id', p_order,
    'cliente_cancelado', v_restantes = 0,
    'follow_up_em', (select iso_code from weeks where id = v_prox),
    'ja_montado', o.assembled_at is not null,
    'bags_com_o_cliente', case when o.assembled_at is not null then o.bag_qty else 0 end);
end $fn$;
