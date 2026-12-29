import type { Rascunho } from './api'
import { supabase } from '../../lib/supabase'
import { somarDias } from '../../lib/datas'

/* Dados do painel da Semana. Ref: protótipo 10a e 9a.
 *
 * O embed de `sizes` precisa nomear a FK: orders tem DUAS chaves para sizes
 * (size_id e breakfast_size_id, porque breakfast tem tamanho próprio), e sem
 * o nome o PostgREST recusa com "more than one relationship was found".
 *
 * O resumo agregado vem da view v_week_summary, que já aplica a regra do §6.4:
 * Total Pedidos = Novo Pedido + Renovação; Skip, Cancelamento e Parceria ficam
 * de fora. Faturado conta só pagamento confirmado. */

export type ResumoSemana = {
  week_id: string
  iso_code: string
  novo_pedido: number
  renovacao: number
  skip: number
  cancelamento: number
  parceria: number
  follow_up: number
  aguardando_selecao: number
  total_pedidos: number
  /** Total Pedidos conta PEDIDOS; Novo e Renovação contam PESSOAS. Os dois
   *  divergem quando alguém pede duas vezes na semana, o que passou a ser
   *  permitido (reunião de 22/09/2026). */
  clientes_com_pedido: number
  pedidos_cents: number
  faturado_cents: number
  a_receber_cents: number
  parceria_valor_comercial_cents: number
}

export type LinhaPedido = {
  customer_id: string
  order_status: string
  cliente: string
  telefone: string
  rota: string | null
  order: {
    id: string
    code: string
    total_cents: number
    payment_status: string
    post_cutoff: boolean
    plano: string | null
    size: string | null
    forma: string | null
    /** total alterado à mão: o cartão avisa, para ninguém estranhar o valor */
    valor_alterado: boolean
    paid_amount_cents: number
  } | null
  /** Só no cartão sem pedido: a semana ('2026-W52') do último pedido ativo
   *  antes desta, olhando as últimas `SEMANAS_ULTIMO_PEDIDO`. Separa, em
   *  Aguardando seleção, quem acabou de receber de quem já vinha sem pedir —
   *  a mensagem de segunda é diferente para cada um (áudio da cliente,
   *  29/12/2026). */
  ultimo_pedido?: string | null
}

/** Quantas semanas para trás o cartão procura o último pedido. A Aguardando
 *  só traz quem pediu nas últimas `aguardando_semanas` (4) ou deu Skip na
 *  anterior; oito cobre isso com folga e não chega perto do teto de mil
 *  linhas do PostgREST, que cortaria a resposta sem erro. */
const SEMANAS_ULTIMO_PEDIDO = 8

export type PainelSemana = {
  resumo: ResumoSemana
  linhas: LinhaPedido[]
  /** cancelados ficam fora do quadro, mas a ficha deles tem de abrir: é por
   *  ela que se APAGA o pedido de teste que alguém cancelou antes */
  cancelados: { id: string; code: string; cliente: string }[]
  metaCents: number | null
}

const PERIODO_META = (iso: string) => iso   // '2026-W39'

/** As linhas do quadro: UMA POR PEDIDO ATIVO, mais uma por pessoa da semana
 *  sem pedido ativo (Skip, Follow-up, Cancelamento…).
 *
 *  Até 08/12/2026 isto lia `customer_weeks` com o pedido embutido pela FK
 *  `order_id` — que aponta para UM pedido só, o primeiro. Duas consequências
 *  caladas: o segundo pedido da mesma pessoa não aparecia no quadro, e o
 *  pedido CANCELADO continuava na coluna de pagamento, porque o atalho segue
 *  apontando para ele. Agora os pedidos vêm de `orders`, sem os cancelados. */
export async function fetchPainel(weekId: string, isoCode: string, inicioSemana: string) {
  // "Aguardando seleção" = quem comprou há pouco e ainda não pediu. A função
  // só insere quem falta e nunca sobrescreve, então rodar a cada abertura é
  // barato. Best-effort, como a conferência de avisos: se falhar, o quadro
  // ainda mostra o que existe.
  await supabase.rpc('fn_preencher_aguardando', { p_week: weekId })
  const [resumo, semanas, pedidos, meta, cancelados] = await Promise.all([
    supabase.from('v_week_summary').select('*').eq('week_id', weekId).single(),
    supabase
      .from('customer_weeks')
      .select(`
        customer_id, order_status,
        customers!inner(first_name, last_name, phone_e164, routes(name))
      `)
      .eq('week_id', weekId),
    supabase
      .from('orders')
      .select(`
        id, customer_id, code, total_cents, payment_status, post_cutoff, phone_e164,
        total_override_at, paid_amount_cents,
        plans(name_pt),
        sizes!orders_size_id_fkey(code),
        payment_methods(name_pt)
      `)
      .eq('week_id', weekId)
      .is('canceled_at', null)
      .order('created_at'),
    supabase.from('goals').select('amount_cents')
      .eq('period_type', 'week').eq('period_key', PERIODO_META(isoCode)).maybeSingle(),
    supabase.from('orders')
      .select('id, code, customers(first_name, last_name)')
      .eq('week_id', weekId)
      .not('canceled_at', 'is', null)
      .order('created_at'),
  ])

  if (resumo.error) return { data: null, error: { message: resumo.error.message } }
  if (semanas.error) return { data: null, error: { message: semanas.error.message } }
  if (pedidos.error) return { data: null, error: { message: pedidos.error.message } }

  type Semana = {
    customer_id: string
    order_status: string
    customers: {
      first_name: string; last_name: string | null; phone_e164: string
      routes: { name: string } | null
    }
  }
  type Pedido = {
    id: string; customer_id: string; code: string; total_cents: number
    payment_status: string; post_cutoff: boolean; phone_e164: string | null
    total_override_at: string | null; paid_amount_cents: number
    plans: { name_pt: string } | null
    sizes: { code: string } | null
    payment_methods: { name_pt: string } | null
  }

  const porCliente = new Map<string, Pedido[]>()
  for (const o of pedidos.data as unknown as Pedido[]) {
    porCliente.set(o.customer_id, [...(porCliente.get(o.customer_id) ?? []), o])
  }

  const linhas = (semanas.data as unknown as Semana[]).flatMap((l): LinhaPedido[] => {
    const base = {
      customer_id: l.customer_id,
      order_status: l.order_status,
      cliente: `${l.customers.first_name} ${l.customers.last_name ?? ''}`.trim(),
      rota: l.customers.routes?.name ?? null,
    }
    const dela = porCliente.get(l.customer_id) ?? []
    if (dela.length === 0) return [{ ...base, telefone: l.customers.phone_e164, order: null }]
    return dela.map((o) => ({
      ...base,
      // o número PARA ONDE a confirmação daquele pedido foi. É nessa conversa
      // que o comprovante chega, e é ela que a equipe abre para conferir —
      // o cadastro pode ter mudado de número desde então.
      telefone: o.phone_e164 ?? l.customers.phone_e164,
      order: {
        id: o.id,
        code: o.code,
        total_cents: o.total_cents,
        payment_status: o.payment_status,
        post_cutoff: o.post_cutoff,
        plano: o.plans?.name_pt ?? null,
        size: o.sizes?.code ?? null,
        forma: o.payment_methods?.name_pt ?? null,
        valor_alterado: o.total_override_at !== null,
        paid_amount_cents: o.paid_amount_cents,
      },
    }))
  })

  // O último pedido de quem está sem pedido nesta semana. Pedido cancelado
  // não conta: a pessoa não recebeu nada.
  const semPedido = [...new Set(linhas.filter((l) => !l.order).map((l) => l.customer_id))]
  if (semPedido.length > 0) {
    const anteriores = await supabase
      .from('orders')
      .select('customer_id, weeks!inner(iso_code, starts_on)')
      .in('customer_id', semPedido)
      .is('canceled_at', null)
      .lt('weeks.starts_on', inicioSemana)
      .gte('weeks.starts_on', somarDias(inicioSemana, -7 * SEMANAS_ULTIMO_PEDIDO))
    if (anteriores.error) return { data: null, error: { message: anteriores.error.message } }
    const ultimo = new Map<string, { iso: string; inicio: string }>()
    for (const o of anteriores.data as unknown as {
      customer_id: string; weeks: { iso_code: string; starts_on: string }
    }[]) {
      const atual = ultimo.get(o.customer_id)
      if (!atual || o.weeks.starts_on > atual.inicio) {
        ultimo.set(o.customer_id, { iso: o.weeks.iso_code, inicio: o.weeks.starts_on })
      }
    }
    for (const l of linhas) {
      if (!l.order) l.ultimo_pedido = ultimo.get(l.customer_id)?.iso ?? null
    }
  }

  return {
    error: null,
    data: {
      resumo: resumo.data as ResumoSemana,
      metaCents: (meta.data as { amount_cents: number } | null)?.amount_cents ?? null,
      linhas,
      cancelados: ((cancelados.data ?? []) as unknown as {
        id: string; code: string
        customers: { first_name: string; last_name: string | null } | null
      }[]).map((o) => ({
        id: o.id,
        code: o.code,
        cliente: `${o.customers?.first_name ?? ''} ${o.customers?.last_name ?? ''}`.trim(),
      })),
    } satisfies PainelSemana,
  }
}

export const salvarMeta = (isoCode: string, amount_cents: number) =>
  supabase.from('goals').upsert(
    { period_type: 'week', period_key: PERIODO_META(isoCode), amount_cents },
    { onConflict: 'period_type,period_key' },
  )

/* ------------------------------------------------- ficha de um pedido (9b) */

export type ItemFicha = {
  item_type: string
  dish_id: string | null
  addon_id: string | null
  variant_id: string | null
  size_id: string | null
  qty: number
  unit_price_cents: number
  name_snapshot: string
  category_snapshot: string | null
  taxable: boolean
  charges_delivery: boolean
  position: number | null
  /** tamanho DO ITEM: no Personalizado o mesmo pedido tem Small e Large */
  tamanho: string | null
  tamanho_codigo: string | null
  tamanho_posicao: number | null
}

export type ComprovanteFicha = {
  id: string
  storage_path: string
  transaction_id: string | null
  check_result: string
  check_detail: string | null
  status: string
  received_at: string
  extracted: Record<string, unknown> | null
}

export type DetalhePedido = {
  id: string
  code: string
  fulfillment: string
  post_cutoff: boolean
  is_partnership: boolean
  taxable_cents: number
  tax_cents: number
  delivery_cents: number
  non_taxable_cents: number
  total_cents: number
  paid_amount_cents: number
  payment_status: string
  confirmed_by_kind: string | null
  confirmed_at: string | null
  created_at: string
  phone_e164: string | null
  canceled_at: string | null
  cancel_reason: string | null
  notes: string | null
  customer_id: string
  week_id: string
  kind: 'plan' | 'custom' | 'addons_only'
  plan_id: string | null
  size_id: string | null
  breakfast_size_id: string | null
  payment_method_id: string | null
  commercial_value_cents: number
  total_override_at: string | null
  total_override_reason: string | null
  edited_at: string | null
  coupon_code: string | null
  discount_reason: string | null
  /** nome do desconto no cadastro (o código fica em coupon_code) */
  desconto_nome: string | null
  discount_cents: number
  cliente: string
  telefone: string
  order_status: string | null
  semana: string
  plano: string | null
  tamanho: string | null
  forma: string | null
  itens: ItemFicha[]
  comprovantes: ComprovanteFicha[]
}

/** Tudo de um pedido, para a ficha (§9.2, protótipo 9b).
 *
 *  Os itens vêm de `order_items`, que guarda SNAPSHOT de nome e preço: a ficha
 *  mostra o pedido como ele foi fechado, não como o catálogo está hoje. É o que
 *  faz um pedido de três semanas atrás continuar explicável depois de a LifeBox
 *  mexer no cardápio. */
export async function fetchDetalhePedido(
  orderId: string,
): Promise<{ data: DetalhePedido | null; error: { message: string } | null }> {
  const { data, error } = await supabase
    .from('orders')
    .select(`
      id, code, kind, fulfillment, post_cutoff, is_partnership,
      taxable_cents, tax_cents, delivery_cents, non_taxable_cents, total_cents,
      paid_amount_cents, payment_status, confirmed_by_kind, confirmed_at,
      created_at, phone_e164, canceled_at, cancel_reason, customer_id, week_id, notes,
      plan_id, size_id, breakfast_size_id, payment_method_id, commercial_value_cents,
      total_override_at, total_override_reason, edited_at, coupon_code, discount_cents, discount_reason,
      customers ( first_name, last_name, phone_e164 ),
      coupons ( description ),
      weeks ( iso_code ),
      plans ( name_pt ),
      sizes!orders_size_id_fkey ( name ),
      payment_methods ( name_pt ),
      order_items ( item_type, dish_id, addon_id, variant_id, size_id,
                    qty, unit_price_cents, name_snapshot,
                    category_snapshot, taxable, charges_delivery, position,
                    sizes ( name, code, position ) ),
      payment_receipts ( id, storage_path, transaction_id, check_result,
                         check_detail, status, received_at, extracted )
    `)
    .eq('id', orderId)
    .single()
  if (error) return { data: null, error }

  const o = data as unknown as Record<string, any>
  const c = o.customers ?? {}

  // o status da SEMANA é da pessoa, não do pedido — por isso vem à parte
  // pela pessoa e pela semana, não por `order_id`: esse atalho aponta só
  // para o PRIMEIRO pedido, e o segundo da mesma semana ficava sem status
  const { data: cw } = await supabase
    .from('customer_weeks')
    .select('order_status')
    .eq('customer_id', o.customer_id)
    .eq('week_id', o.week_id)
    .maybeSingle()

  const ficha = {
    ...(o as object),
    cliente: [c.first_name, c.last_name].filter(Boolean).join(' '),
    // o telefone do PEDIDO é o que a confirmação usou; o do cadastro pode ter
    // mudado desde então
    telefone: o.phone_e164 ?? c.phone_e164 ?? '',
    order_status: cw?.order_status ?? null,
    semana: o.weeks?.iso_code ?? '',
    plano: o.plans?.name_pt ?? null,
    tamanho: o.sizes?.name ?? null,
    forma: o.payment_methods?.name_pt ?? null,
    desconto_nome: o.coupons?.description ?? null,
    itens: (o.order_items ?? [])
      .map(({ sizes: s, ...i }: Record<string, any>) => ({
        ...i,
        tamanho: s?.name ?? null,
        tamanho_codigo: s?.code ?? null,
        tamanho_posicao: s?.position ?? null,
      }) as ItemFicha)
      .sort((a: ItemFicha, b: ItemFicha) => (a.position ?? 0) - (b.position ?? 0)),
    comprovantes: (o.payment_receipts ?? []).slice().sort(
      (a: ComprovanteFicha, b: ComprovanteFicha) =>
        b.received_at.localeCompare(a.received_at)),
  } as DetalhePedido

  return { data: ficha, error: null }
}

/* ------------------------------------------------- rotina de sexta (§6.4) */

export type PendenciaPagamento = {
  order_id: string
  code: string
  cliente: string
  telefone: string
  total_cents: number
  criado_em: string
  prazo_ate: string | null
}

/** Pedidos da semana sem pagamento — o que a sexta tem de decidir. */
export async function fetchPendencias(weekId: string) {
  const { data, error } = await supabase.rpc('fn_pendencias_pagamento', { p_week: weekId })
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []) as PendenciaPagamento[], error: null }
}

export const cancelarSemPagamento = (orderId: string, motivo?: string) =>
  supabase.rpc('fn_cancelar_sem_pagamento', { p_order: orderId, p_motivo: motivo ?? null })

/** Observação DESTE pedido. Confere a linha que voltou: RLS barra UPDATE
 *  devolvendo zero linhas, sem erro, e a tela diria "salvo" sem ter salvo. */
export async function salvarObservacao(orderId: string, notes: string) {
  const { data, error } = await supabase.from('orders')
    .update({ notes: notes.trim() || null }).eq('id', orderId).select('id')
  if (error) return { error: { message: error.message } }
  if (!data?.length) return { error: { message: 'Sem permissão para alterar este pedido.' } }
  return { error: null }
}

export const definirParceria = (orderId: string, parceria: boolean) =>
  supabase.rpc('fn_definir_parceria', { p_order: orderId, p_parceria: parceria })

/** Apaga de vez (só Administrador). Ver fn_apagar_pedido. */
export const apagarPedido = (orderId: string) =>
  supabase.rpc('fn_apagar_pedido', { p_order: orderId })

export const darPrazoPagamento = (orderId: string) =>
  supabase.rpc('fn_dar_prazo_pagamento', { p_order: orderId })

/* ---------------------------------------------- avisos da automação (§9.2) */

export type AvisoPedido = {
  order_id: string
  code: string
  enviado_em: string
  situacao: 'entregue' | 'enviando' | 'falhou'
  erro: string | null
}

/** Os avisos que NÃO chegaram nesta semana.
 *
 *  Confere antes de ler: `net._http_response` some em 6 horas, e o resultado
 *  precisa ser copiado enquanto existe. `fn_conferir_avisos` é idempotente e
 *  só toca nos pendentes, então chamar a cada abertura da tela é barato.
 *
 *  A conferência é best-effort: se ela falhar, a tela ainda mostra o que já
 *  estava registrado. Uma faixa de aviso que derruba a Semana inteira seria
 *  pior do que a falha que ela reporta. */
export async function fetchAvisosFalhos(weekId: string) {
  await supabase.rpc('fn_conferir_avisos')
  const { data, error } = await supabase
    .from('v_avisos_semana')
    .select('order_id, code, enviado_em, situacao, erro')
    .eq('week_id', weekId)
    .eq('situacao', 'falhou')
    .order('enviado_em', { ascending: false })
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []) as AvisoPedido[], error: null }
}

export const reenviarAviso = (orderId: string) =>
  supabase.rpc('fn_reenviar_aviso', { p_order: orderId })

export const mudarPagamento = (orderId: string, payment_status: string) =>
  supabase.from('orders').update({
    payment_status,
    confirmed_at: payment_status === 'confirmado' ? new Date().toISOString() : null,
    confirmed_by_kind: payment_status === 'confirmado' ? 'user' : null,
  }).eq('id', orderId)

export const mudarStatusSemana = (customerId: string, weekId: string, status: string) =>
  supabase.rpc('fn_set_week_status', {
    p_customer: customerId, p_week: weekId, p_status: status,
  })

/** Linhas do modo planilha, no formato que a equipe exporta (§9.1). */
export function paraCSV(linhas: LinhaPedido[]): string {
  const cab = ['Cliente', 'Telefone', 'Situação', 'Pedido', 'Plano', 'Tamanho',
               'Valor', 'Pagamento', 'Forma', 'Rota', 'Pós-cutoff']
  const escapar = (v: string) => `"${v.replace(/"/g, '""')}"`
  const corpo = linhas.map((l) => [
    l.cliente, l.telefone, l.order_status,
    l.order?.code ?? '', l.order?.plano ?? '', l.order?.size ?? '',
    l.order ? (l.order.total_cents / 100).toFixed(2) : '',
    l.order?.payment_status ?? '', l.order?.forma ?? '',
    l.rota ?? '', l.order?.post_cutoff ? 'sim' : '',
  ].map((c) => escapar(String(c))).join(','))
  return [cab.map(escapar).join(','), ...corpo].join('\n')
}

/** Edita um pedido já lançado: os itens vão ao servidor, que reprecifica
 *  (§2) e mantém o código. Pedido pago que sobe de valor vira `parcial`. */
export async function editarPedido(orderId: string, p: Rascunho & {
  payment_method_id?: string | null; discount_reason?: string
}) {
  const { data, error } = await supabase.rpc('fn_editar_pedido', { p_order: orderId, p })
  if (error) return { data: null, error: { message: error.message } }
  return {
    data: data as {
      code: string; total_cents: number; payment_status: string
      a_receber_cents: number; valor_alterado_removido: boolean
    },
    error: null,
  }
}

/** Valor digitado pelo Administrador; `null` volta ao calculado. */
export const definirValorPedido = (orderId: string, totalCents: number | null, motivo: string) =>
  supabase.rpc('fn_definir_valor_pedido', {
    p_order: orderId, p_total_cents: totalCents, p_motivo: motivo || null,
  })
