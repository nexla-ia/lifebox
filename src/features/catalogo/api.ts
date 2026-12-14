import { supabase } from '../../lib/supabase'
import type {
  Addon, AddonVariant, CustomUnitPrice, ExtraKind, ExtraPrice,
  Plan, PlanPrice, PricingSettings, Size,
} from '../../lib/types'

export type Catalogo = {
  sizes: Size[]
  /** os tamanhos desativados: não vendem em plano nem no link, mas podem ter
   *  preço de Personalizado — é assim que o Medium continua existindo para
   *  quem ainda pedia (14/12/2026) */
  tamanhosInativos: Size[]
  plans: Plan[]
  planPrices: PlanPrice[]
  extraPrices: ExtraPrice[]
  customPrices: CustomUnitPrice[]
  settings: PricingSettings
  /** Quantos pedidos e clientes apontam para cada plano. A confirmação de
   *  "Apagar" usa para dizer que os pedidos antigos não mudam. */
  usoPlanos: Record<string, { pedidos: number; clientes: number }>
}

const num = (v: unknown, fallback: number) =>
  typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : fallback

export async function fetchCatalogo(): Promise<{ data: Catalogo | null; error: { message: string } | null }> {
  const [sizes, plans, planPrices, extraPrices, customPrices, settings, uso] = await Promise.all([
    supabase.from('sizes').select('*').order('position'),
    // TODOS os planos, inclusive os inativos: senão quem desativa por engano
    // não tem onde reativar. Inativo vai para o fim. As telas que LANÇAM
    // pedido (Clientes, Pedidos) continuam pedindo só os ativos.
    // Apagado com pedido fica no banco para o histórico, mas não aqui.
    supabase.from('plans').select('*').is('deleted_at', null)
      .order('active', { ascending: false }).order('position'),
    supabase.from('plan_prices').select('*'),
    supabase.from('extra_prices').select('*'),
    supabase.from('custom_unit_prices').select('*'),
    supabase.from('settings').select('key, value')
      .in('key', ['tax_rate', 'delivery_fee_cents', 'service_fee_cents']),
    supabase.rpc('fn_planos_em_uso'),
  ])

  const first = [sizes, plans, planPrices, extraPrices, customPrices, settings, uso].find((r) => r.error)
  if (first?.error) return { data: null, error: { message: first.error.message } }

  const cfg = Object.fromEntries((settings.data ?? []).map((s) => [s.key, s.value]))

  return {
    error: null,
    data: {
      sizes: ((sizes.data ?? []) as Size[]).filter((s) => s.active),
      tamanhosInativos: ((sizes.data ?? []) as Size[]).filter((s) => !s.active),
      plans: (plans.data ?? []) as Plan[],
      planPrices: (planPrices.data ?? []) as PlanPrice[],
      extraPrices: (extraPrices.data ?? []) as ExtraPrice[],
      customPrices: (customPrices.data ?? []) as CustomUnitPrice[],
      settings: {
        tax_rate: num(cfg.tax_rate, 0),
        delivery_fee_cents: num(cfg.delivery_fee_cents, 0),
        service_fee_cents: num(cfg.service_fee_cents, 0),
      },
      usoPlanos: Object.fromEntries(
        ((uso.data ?? []) as { plan_id: string; pedidos: number; clientes: number }[])
          .map((u) => [u.plan_id, { pedidos: Number(u.pedidos), clientes: Number(u.clientes) }]),
      ),
    },
  }
}

export async function fetchAddons() {
  const [addons, variants] = await Promise.all([
    supabase.from('addons').select('*').order('position'),
    supabase.from('addon_variants').select('*').order('position'),
  ])
  if (addons.error) return { data: null, error: { message: addons.error.message } }
  if (variants.error) return { data: null, error: { message: variants.error.message } }
  return {
    error: null,
    data: {
      addons: (addons.data ?? []) as Addon[],
      variants: (variants.data ?? []) as AddonVariant[],
    },
  }
}

/* ------------------------------------------------------------------ escrita
 * Só o Administrador escreve preço — quem garante isso é a RLS (§3). A tela
 * esconde o campo, mas se alguém contornar, o banco recusa. */

export const savePlanPrice = (plan_id: string, size_id: string, base_price_cents: number) =>
  supabase.from('plan_prices').upsert(
    { plan_id, size_id, base_price_cents }, { onConflict: 'plan_id,size_id' })

export const saveExtraPrice = (
  plan_id: string, size_id: string, item_kind: ExtraKind, unit_price_cents: number,
) =>
  supabase.from('extra_prices').upsert(
    { plan_id, size_id, item_kind, unit_price_cents },
    { onConflict: 'plan_id,size_id,item_kind' })

export const saveCustomPrice = (size_id: string, unit_price_cents: number) =>
  supabase.from('custom_unit_prices').upsert(
    { size_id, unit_price_cents }, { onConflict: 'size_id' })

export const savePlan = (p: Partial<Plan>) =>
  p.id
    ? supabase.from('plans').update(p).eq('id', p.id)
    : supabase.from('plans').insert(p)

/** Devolve erro quando o UPDATE não pegou linha nenhuma. A RLS barra UPDATE
 *  de quem não é Administrador com ZERO linhas e sem erro — sem conferir o
 *  que voltou, a tela diria "desativado" e o plano seguiria no link. */
export async function definirPlanoAtivo(id: string, active: boolean) {
  const { data, error } = await supabase.from('plans').update({ active }).eq('id', id).select('id')
  if (error) return { error: { message: error.message } }
  if (!data?.length) return { error: { message: 'O plano não foi alterado. Só o Administrador mexe em planos.' } }
  return { error: null }
}

/** Plano sem pedido sai do banco; com pedido, sai de toda tela e fica no
 *  banco para o histórico (fn_remover_plano). */
export const removerPlano = (id: string) => supabase.rpc('fn_remover_plano', { p_plan: id })

/** Devolve o id — a foto só sobe depois de o adicional existir, como no
 *  prato. E `single()` acusa a gravação que não pegou linha nenhuma: UPDATE
 *  barrado pela RLS volta vazio, sem erro, e a tela diria "salvo". */
export async function saveAddon(a: Partial<Addon>) {
  const q = a.id
    ? supabase.from('addons').update(a).eq('id', a.id)
    : supabase.from('addons').insert(a)
  const { data, error } = await q.select('id').single()
  if (error) return { id: null, error: { message: error.message } }
  return { id: (data as { id: string }).id, error: null }
}

export const setAddonActive = (id: string, active: boolean) =>
  supabase.from('addons').update({ active }).eq('id', id)

/* ------------------------------------------------ cupons (10/12/2026) */

export type Cupom = {
  id: string
  code: string
  description: string | null
  percent_off: number | null
  amount_off_cents: number | null
  active: boolean
  /** vale como cupom digitado no link; falso = desconto só da equipe */
  link_enabled: boolean
}

export async function fetchCupons() {
  const { data, error } = await supabase.from('coupons')
    .select('id, code, description, percent_off, amount_off_cents, active, link_enabled')
    .order('active', { ascending: false }).order('code')
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []) as Cupom[], error: null }
}

/** Grava e CONFERE a linha que voltou: a RLS barra a Operação devolvendo
 *  zero linhas, sem erro, e a tela diria "salvo" sem ter salvo. */
export async function salvarCupom(c: Omit<Cupom, 'id'> & { id?: string }) {
  const corpo = {
    code: c.code, description: c.description, active: c.active,
    percent_off: c.percent_off, amount_off_cents: c.amount_off_cents,
    link_enabled: c.link_enabled,
  }
  const q = c.id
    ? supabase.from('coupons').update(corpo).eq('id', c.id).select('id')
    : supabase.from('coupons').insert(corpo).select('id')
  const { data, error } = await q
  if (error) {
    // código repetido cai no índice único; a mensagem do banco não diz isso
    if (error.code === '23505') return { error: { message: `Já existe um desconto com o código ${c.code}.` } }
    return { error: { message: error.message } }
  }
  if (!data || data.length === 0) return { error: { message: 'Sem permissão para salvar desconto.' } }
  return { error: null }
}
