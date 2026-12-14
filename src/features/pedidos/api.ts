import { supabase } from '../../lib/supabase'
import type { Addon, AddonVariant, Dish, Plan, Size } from '../../lib/types'
import type { Cliente } from '../clientes/api'

export type Semana = {
  id: string
  iso_code: string
  starts_on: string
  ends_on: string
  menu_id: string | null
  cutoff_at: string
  status: 'open' | 'closed'
}

export type FormaPagamento = { id: string; name_pt: string; active: boolean }

export type DadosPedido = {
  semana: Semana
  pratos: Dish[]
  planos: Plan[]
  precos: { plan_id: string; size_id: string; base_price_cents: number }[]
  /** unitário do Personalizado por tamanho (§5.3) — cadastro, não constante */
  unitarios: { size_id: string; unit_price_cents: number }[]
  tamanhos: Size[]
  /** tamanhos do Personalizado: os ativos e, além deles, o desativado que
   *  ainda tem preço unitário — o Medium, que saiu do link e dos planos mas
   *  a equipe ainda lança para quem pedia (14/12/2026) */
  tamanhosPersonalizado: Size[]
  addons: Addon[]
  variantes: AddonVariant[]
  formas: FormaPagamento[]
  clientes: Cliente[]
  /** descontos ligados (Catálogo › Descontos), para escolher na lista */
  descontos: Desconto[]
  passouCutoff: boolean
}

export type Desconto = {
  id: string; code: string; description: string | null
  percent_off: number | null; amount_off_cents: number | null
  /** falso = desconto só da equipe, e aí o motivo é obrigatório */
  link_enabled: boolean
}

/** Garante a semana corrente e traz tudo que a ficha precisa. */
export async function fetchDadosPedido(weekId?: string) {
  let id = weekId
  if (!id) {
    const { data, error } = await supabase.rpc('fn_semana_atual')
    if (error) return { data: null, error: { message: error.message } }
    id = data as string
  }

  const { data: semana, error: eSemana } = await supabase
    .from('weeks').select('*').eq('id', id).single()
  if (eSemana) return { data: null, error: { message: eSemana.message } }
  const s = semana as Semana

  const [pratos, planos, precos, unitarios, tamanhos, addons, variantes, formas, clientes, descontos] =
    await Promise.all([
      // só os pratos ativos no menu da semana (§4)
      s.menu_id
        ? supabase.from('menu_dishes')
            .select('dishes!inner(*)')
            .eq('menu_id', s.menu_id).eq('active', true)
        : Promise.resolve({ data: [], error: null }),
      supabase.from('plans').select('*').eq('active', true).order('position'),
      supabase.from('plan_prices').select('*'),
      supabase.from('custom_unit_prices').select('size_id, unit_price_cents'),
      supabase.from('sizes').select('*').order('position'),
      supabase.from('addons').select('*').eq('active', true).order('position'),
      supabase.from('addon_variants').select('*').eq('active', true).order('position'),
      supabase.from('payment_methods').select('id, name_pt, active').eq('active', true).order('position'),
      supabase.from('customers').select('*').order('first_name'),
      supabase.from('coupons')
        .select('id, code, description, percent_off, amount_off_cents, link_enabled')
        .eq('active', true).order('description'),
    ])

  const falha = [planos, precos, unitarios, tamanhos, addons, variantes, formas, clientes, descontos]
    .find((r) => r.error)
  if (falha?.error) return { data: null, error: { message: falha.error.message } }

  return {
    error: null,
    data: {
      semana: s,
      pratos: ((pratos.data ?? []) as unknown as { dishes: Dish }[])
        .map((r) => r.dishes)
        .sort((a, b) => a.name_pt.localeCompare(b.name_pt)),
      planos: (planos.data ?? []) as Plan[],
      precos: (precos.data ?? []) as DadosPedido['precos'],
      unitarios: (unitarios.data ?? []) as DadosPedido['unitarios'],
      tamanhos: ((tamanhos.data ?? []) as Size[]).filter((t) => t.active),
      tamanhosPersonalizado: ((tamanhos.data ?? []) as Size[]).filter((t) =>
        t.active || (unitarios.data ?? []).some((u) => u.size_id === t.id)),
      addons: (addons.data ?? []) as Addon[],
      variantes: (variantes.data ?? []) as AddonVariant[],
      formas: (formas.data ?? []) as FormaPagamento[],
      clientes: (clientes.data ?? []) as Cliente[],
      descontos: (descontos.data ?? []) as Desconto[],
      passouCutoff: new Date(s.cutoff_at) < new Date(),
    } satisfies DadosPedido,
  }
}

export type ItemPedido =
  | { type: 'dish'; dish_id: string; size_id?: string; qty: number }
  | { type: 'addon'; addon_id: string; variant_id?: string; qty: number }

export type Precificacao = {
  lines: {
    item_type: string
    name_snapshot: string
    qty: number
    unit_price_cents: number
    taxable: boolean
    /** no Personalizado a mesma linha existe em S e em L, com preços
     *  diferentes — sem o tamanho o resumo mostra dois "Frango grelhado" */
    size_id?: string | null
  }[]
  taxable_cents: number
  tax_cents: number
  delivery_cents: number
  non_taxable_cents: number
  total_cents: number
  meals_qty: number
  breakfasts_qty: number
  meals_extra: number
  breakfasts_extra: number
  tax_rate: number
  /** cupom aplicado (fn_aplicar_cupom): o desconto já saiu do tributável */
  discount_cents?: number
  coupon_code?: string
  taxable_bruto_cents?: number
}

export type Rascunho = {
  kind: 'plan' | 'custom' | 'addons_only'
  plan_id?: string
  size_id?: string
  breakfast_size_id?: string
  fulfillment: 'delivery' | 'pickup'
  items: ItemPedido[]
  /** só o CÓDIGO vai: o desconto é calculado no servidor (§2) */
  coupon_code?: string
}

/** Prévia do preço. §2: o front manda itens e recebe o total, nunca o envia. */
export async function precificar(r: Rascunho) {
  const { data, error } = await supabase.rpc('rpc_precificar', { p: r })
  if (error) return { data: null, error: { message: error.message } }
  return { data: data as Precificacao, error: null }
}

export async function criarPedido(p: Rascunho & {
  customer_id: string
  week_id: string
  payment_method_id?: string
  is_partnership?: boolean
  bag_qty?: number
  /** observação DESTE pedido (orders.notes), aparece na Montagem */
  notes?: string
  /** por que o desconto foi dado — obrigatório no desconto da equipe */
  discount_reason?: string
}) {
  const { data, error } = await supabase.rpc('fn_create_order', { p })
  if (error) return { data: null, error: { message: error.message } }
  return { data: data as { order_id: string; code: string; order_status: string }, error: null }
}
