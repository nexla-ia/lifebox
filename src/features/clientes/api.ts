import { supabase } from '../../lib/supabase'
import type { Plan, Size } from '../../lib/types'
import type { Rota } from '../config/api'
import { leadDaSemana } from './lead'

export type LeadType = 'new' | 'old'
export type StatusCliente = 'ativo' | 'pausado' | 'cancelado' | 'lead'
export type Fulfillment = 'delivery' | 'pickup'

export type Cliente = {
  id: string
  first_name: string
  last_name: string | null
  phone_e164: string
  email: string | null
  street_address: string | null
  city: string | null
  state: string | null
  zip_code: string | null
  route_id: string | null
  source_id: string | null
  /** campanha, influenciador ou parceiro (CRM etapa 2). Opcional até a
   *  migration 20261231100000 chegar ao banco. */
  source_detail?: string | null
  lead_type: LeadType
  status: StatusCliente
  fulfillment_preference: Fulfillment
  default_plan_id: string | null
  default_size_id: string | null
  delivery_notes: string | null
  office_notes: string | null
  kitchen_notes: string | null
  /** parceiro ou influenciador: todo pedido dele sai como parceria (§6.3).
   *  Opcional até a migration 20261209100000 chegar ao banco. */
  is_partner?: boolean
  /** pediu para não receber os envios automáticos (CRM etapa 3). A cobrança
   *  continua. Opcional até a migration 20261231120000 chegar ao banco. */
  wa_sem_envios_at?: string | null
  created_at: string
  /** o selo exibido, derivado dos pedidos (lead.ts); `lead_type` é o cadastro */
  lead_semana?: LeadType
}

export type Origem = { id: string; name: string; kind: 'channel' | 'influencer' }

export type DadosClientes = {
  clientes: Cliente[]
  rotas: Rota[]
  origens: Origem[]
  planos: Plan[]
  tamanhos: Size[]
}

export async function fetchClientes() {
  const [clientes, rotas, origens, planos, tamanhos, pedidos, semana] = await Promise.all([
    supabase.from('customers').select('*').order('first_name'),
    supabase.from('routes').select('*').eq('active', true).order('position'),
    supabase.from('sources').select('id, name, kind').eq('active', true).order('name'),
    supabase.from('plans').select('*').eq('active', true).order('position'),
    supabase.from('sizes').select('*').eq('active', true).order('position'),
    // para o selo de Lead (lead.ts): em que semanas cada um tem pedido ativo
    supabase.from('orders').select('customer_id, weeks(starts_on)').is('canceled_at', null),
    supabase.rpc('fn_semana_corrente').maybeSingle(),
  ])
  const falha = [clientes, rotas, origens, planos, tamanhos, pedidos, semana].find((r) => r.error)
  if (falha?.error) return { data: null, error: { message: falha.error.message } }

  const semanasPorCliente = new Map<string, string[]>()
  for (const o of (pedidos.data ?? []) as unknown as
         { customer_id: string; weeks: { starts_on: string } | null }[]) {
    if (!o.weeks) continue
    const l = semanasPorCliente.get(o.customer_id) ?? []
    l.push(o.weeks.starts_on)
    semanasPorCliente.set(o.customer_id, l)
  }
  const inicio = (semana.data as { starts_on: string } | null)?.starts_on ?? null

  return {
    error: null,
    data: {
      clientes: ((clientes.data ?? []) as Cliente[]).map((c) => ({
        ...c,
        lead_semana: leadDaSemana(c.lead_type, semanasPorCliente.get(c.id) ?? [], inicio),
      })),
      rotas: (rotas.data ?? []) as Rota[],
      origens: (origens.data ?? []) as Origem[],
      planos: (planos.data ?? []) as Plan[],
      tamanhos: (tamanhos.data ?? []) as Size[],
    } satisfies DadosClientes,
  }
}

export type LinhaHistorico = {
  week_iso: string
  week_starts: string
  order_code: string | null
  plano: string | null
  total_cents: number
  payment_status: string
  order_status: string
  post_cutoff: boolean
}

/** Histórico por semana (tela 4b). Vem de customer_weeks, não de orders: é lá
 *  que Skip, Follow-up e Cancelamento existem sem pedido (§6.3). */
export async function fetchHistorico(customerId: string) {
  const { data, error } = await supabase
    .from('customer_weeks')
    .select(`
      order_status,
      weeks!inner(iso_code, starts_on),
      orders(code, total_cents, payment_status, post_cutoff, plans(name_pt))
    `)
    .eq('customer_id', customerId)
    .order('starts_on', { referencedTable: 'weeks', ascending: false })

  if (error) return { data: null, error: { message: error.message } }

  type Bruto = {
    order_status: string
    weeks: { iso_code: string; starts_on: string }
    orders: {
      code: string; total_cents: number; payment_status: string
      post_cutoff: boolean; plans: { name_pt: string } | null
    } | null
  }

  return {
    error: null,
    data: (data as unknown as Bruto[]).map((l) => ({
      week_iso: l.weeks.iso_code,
      week_starts: l.weeks.starts_on,
      order_code: l.orders?.code ?? null,
      plano: l.orders?.plans?.name_pt ?? null,
      total_cents: l.orders?.total_cents ?? 0,
      payment_status: l.orders?.payment_status ?? '—',
      order_status: l.order_status,
      post_cutoff: l.orders?.post_cutoff ?? false,
    })) satisfies LinhaHistorico[],
  }
}

/** §6.1: o ZIP sugere a rota e diz se atendemos. Quem responde é a tabela —
 *  a consulta externa só preenche cidade (ver src/lib/zip.ts). */
export async function conferirZip(zip: string) {
  const { data, error } = await supabase
    .from('zip_codes')
    .select('zip, city, state, route_id, active')
    .eq('zip', zip)
    .maybeSingle()
  if (error) return { atendido: false, linha: null, error: { message: error.message } }
  return {
    atendido: Boolean(data?.active),
    linha: data as { zip: string; city: string; state: string; route_id: string } | null,
    error: null,
  }
}

export type ClienteParaSalvar = Omit<Cliente, 'id' | 'created_at' | 'lead_type'> & {
  id?: string
  /** só na criação: depois o trigger impede voltar para 'new' (§6.2) */
  lead_type?: LeadType
}

export const salvarCliente = (c: ClienteParaSalvar) =>
  c.id
    ? supabase.from('customers').update(c).eq('id', c.id).select('id').single()
    : supabase.from('customers').insert(c).select('id').single()

/* ------------------------------------------ quem comprava e parou (22/09) */

export type ClienteSumindo = {
  customer_id: string
  cliente: string
  telefone: string
  semanas_sem_pedido: number
  ultimo_pedido_em: string
  ultimo_total_cents: number | null
  pedidos_no_total: number
}

/** Clientes ativos que compravam e pararam.
 *
 *  `semanas` é pergunta de tela, não cadastro: a equipe muda o número para
 *  olhar mais perto ou mais longe, e cada pessoa olha de um jeito numa segunda
 *  de manhã. */
export async function fetchClientesSumindo(semanas = 2) {
  const { data, error } = await supabase.rpc('fn_clientes_sumindo', {
    p_semanas_sem: semanas,
  })
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []) as ClienteSumindo[], error: null }
}

/* ------------------------------------- Skip e Cancelamento (08/12/2026) */

export type SemanaDoCliente = {
  /** nulo quando a semana ainda não foi criada — a ficha não a cria só por
   *  abrir, porque o menu da semana é gravado no nascimento dela */
  week_id: string | null
  iso_code: string
  starts_on: string
  ends_on: string
  order_status: string | null
  pedidos_ativos: number
  pedidos_cancelados: number
}

/** A semana corrente e a seguinte, com o status do cliente em cada uma —
 *  Skip costuma ser avisado para a seguinte. */
export async function fetchSemanasDoCliente(customerId: string) {
  const { data, error } = await supabase.rpc('fn_semanas_do_cliente', { p_customer: customerId })
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []) as SemanaDoCliente[], error: null }
}

/** `null` desfaz. Quem confere as regras (pedido ativo, semana fechada) é o
 *  servidor, e a mensagem dele é escrita para a tela. */
export const definirStatusSemana = (
  customerId: string, inicioSemana: string, status: 'skip' | 'cancelamento' | null,
) => supabase.rpc('fn_definir_status_semana', {
  p_customer: customerId, p_semana: inicioSemana, p_status: status,
})

/** Tira a pessoa de Aguardando seleção (ou Follow-up) NESTA semana, sem mexer
 *  no cadastro. A dispensa fica gravada: abrir a Semana de novo não a traz de
 *  volta, e se ela pedir pelo link volta ao quadro com o pedido. */
export const dispensarDaSemana = (customerId: string, weekId: string) =>
  supabase.rpc('fn_dispensar_da_semana', { p_customer: customerId, p_week: weekId })

/** Troca a rota do cliente numa chamada (fn_definir_rota): a parada desta
 *  semana vai para o FIM da rota nova, em vez de cair no meio do trajeto. */
export const definirRota = (customerId: string, routeId: string | null) =>
  supabase.rpc('fn_definir_rota', { p_customer: customerId, p_route: routeId })

export type CampoNota = 'delivery_notes' | 'kitchen_notes' | 'office_notes'

/** Grava UMA nota do cadastro, direto da ficha. Confere a linha que voltou:
 *  RLS que barra UPDATE devolve zero linhas, sem erro. */
export async function salvarNotaCliente(customerId: string, campo: CampoNota, texto: string) {
  const { data, error } = await supabase.from('customers')
    .update({ [campo]: texto.trim() || null }).eq('id', customerId).select('id')
  if (error) return { error: error.message }
  if (!data?.length) return { error: 'Não foi possível salvar: sem permissão para editar este cliente.' }
  return { error: null }
}
