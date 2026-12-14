import { supabase } from '../../lib/supabase'
import { ordenarPratos } from './ordem'

/* Montagem de domingo e bags térmicas.
 * Ref: LIFEBOX_PROJECT.md §6.7, §9.9, §9.10 · telas 11a, 11b, 11c, 11f. */

/** Um prato da sacola, com o que a folha da cozinha precisa para COLORIR.
 *
 *  Large sai alaranjado e Small preto (reunião de 22/09/2026): quem monta
 *  separa por tamanho, e a cor evita trocar a marmita na hora de fechar. O
 *  brasileiro é SEMPRE verde, mesmo num pedido só de brasileiro (reunião de
 *  14/12/2026) — antes só ficava verde quando o pedido misturava. */
export type PratoMontagem = {
  nome: string
  qty: number
  size: string | null
  /** nome do tamanho ("Small"), para o título do bloco na folha da cozinha */
  tamanho: string | null
  /** `sizes.position`: Small antes de Large dentro da mesma categoria */
  sizePos: number | null
  categoria: string | null
}

export type ParadaMontagem = {
  order_id: string
  customer_id: string
  code: string
  cliente: string
  telefone: string
  endereco: string | null
  cidade: string | null
  zip: string | null
  rota: string | null
  rota_id: string | null
  fulfillment: 'delivery' | 'pickup'
  plano: string | null
  size: string | null
  pratos: PratoMontagem[]
  adicionais: string
  /** para a etiqueta da bag, que vai para o cliente: nome em INGLÊS, e só a
   *  linha do adicional — a composição do kit (linha com variante) é conta de
   *  quem monta, não do que a sacola diz por fora */
  adicionaisEtiqueta: { qty: number; nome: string }[]
  bag_qty: number
  montado: boolean
  gelo: boolean
  post_cutoff: boolean
  delivery_notes: string | null
  office_notes: string | null
  /** observação DESTE pedido (ex.: quais sucos do kit) — as duas de cima são
   *  do cadastro e valem toda semana */
  observacao: string | null
  entregar_com: string | null
  delivery_seq: number | null
}

export async function fetchMontagem(weekId: string) {
  // posição de cada prato no menu DESTA semana: é a ordem em que a cozinha
  // monta (ordem.ts). Mesma fonte da folha de Produção.
  const semana = await supabase.from('weeks').select('menu_id').eq('id', weekId).single()
  if (semana.error) return { data: null, error: { message: semana.error.message } }
  const menu = semana.data.menu_id
    ? await supabase.from('menu_dishes').select('dish_id, position').eq('menu_id', semana.data.menu_id)
    : { data: [], error: null }
  if (menu.error) return { data: null, error: { message: menu.error.message } }
  const menuPos = new Map((menu.data ?? []).map((m) => [m.dish_id as string, m.position as number]))

  const { data, error } = await supabase
    .from('orders')
    .select(`
      id, customer_id, code, bag_qty, assembled_at, ice_packed, post_cutoff, fulfillment,
      deliver_with_order_id, delivery_seq, notes,
      plans(name_pt), sizes!orders_size_id_fkey(code, name, position),
      customers!inner(first_name, last_name, phone_e164, street_address, city, zip_code,
                      delivery_notes, office_notes,
                      routes(id, name)),
      order_items(item_type, dish_id, name_snapshot, qty, position, category_snapshot,
                  variant_id, sizes(code, name, position), addons(name_en))
    `)
    .eq('week_id', weekId)
    // pedido cancelado na sexta não vira parada: a folha é o trabalho do
    // domingo, e ninguém monta sacola para quem foi cancelado
    .is('canceled_at', null)
    // quem ainda não foi classificado vai para o FIM, na ordem do código:
    // parada nova não pode cair no meio de um trajeto já organizado
    .order('delivery_seq', { ascending: true, nullsFirst: false })
    .order('code')

  if (error) return { data: null, error: { message: error.message } }

  type Bruto = {
    id: string; customer_id: string; code: string; bag_qty: number; assembled_at: string | null
    ice_packed: boolean
    post_cutoff: boolean; fulfillment: 'delivery' | 'pickup'
    deliver_with_order_id: string | null; delivery_seq: number | null
    notes: string | null
    plans: { name_pt: string } | null
    sizes: { code: string; name: string; position: number } | null
    customers: {
      first_name: string; last_name: string | null; phone_e164: string
      street_address: string | null; city: string | null; zip_code: string | null
      delivery_notes: string | null; office_notes: string | null
      routes: { id: string; name: string } | null
    }
    order_items: {
      item_type: string; dish_id: string | null; name_snapshot: string; qty: number
      position: number | null; category_snapshot: string | null
      variant_id: string | null
      sizes: { code: string; name: string; position: number } | null
      addons: { name_en: string } | null
    }[]
  }

  const brutos = data as unknown as Bruto[]
  const porId = new Map(brutos.map((o) => [o.id, o]))

  return {
    error: null,
    data: brutos.map((o) => {
      // na sequência do MENU da semana, não na de entrada no pedido (ordem.ts)
      const pratos = ordenarPratos(
        o.order_items
          .filter((i) => i.item_type === 'dish')
          .map((i) => ({
            ...i, categoria: i.category_snapshot, nome: i.name_snapshot,
            sizePos: i.sizes?.position ?? o.sizes?.position ?? null,
          })),
        menuPos)
      const addons = o.order_items.filter((i) => i.item_type === 'addon')
      const comp = o.deliver_with_order_id ? porId.get(o.deliver_with_order_id) : null
      return {
        order_id: o.id,
        customer_id: o.customer_id,
        code: o.code,
        cliente: `${o.customers.first_name} ${o.customers.last_name ?? ''}`.trim(),
        telefone: o.customers.phone_e164,
        endereco: o.customers.street_address,
        cidade: o.customers.city,
        zip: o.customers.zip_code,
        rota: o.customers.routes?.name ?? null,
        rota_id: o.customers.routes?.id ?? null,
        fulfillment: o.fulfillment,
        plano: o.plans?.name_pt ?? null,
        size: o.sizes?.code ?? null,
        // estruturado, não texto: a folha da cozinha colore prato a prato
        pratos: pratos.map((i) => ({
          nome: i.name_snapshot,
          qty: i.qty,
          size: i.sizes?.code ?? o.sizes?.code ?? null,
          tamanho: i.sizes?.name ?? o.sizes?.name ?? null,
          sizePos: i.sizePos,
          categoria: i.category_snapshot,
        })),
        adicionais: addons.map((i) => `${i.name_snapshot} ×${i.qty}`).join(' · '),
        adicionaisEtiqueta: addons
          .filter((i) => i.variant_id === null)
          .map((i) => ({ qty: i.qty, nome: i.addons?.name_en ?? i.name_snapshot })),
        bag_qty: o.bag_qty,
        montado: o.assembled_at !== null,
        gelo: o.ice_packed,
        post_cutoff: o.post_cutoff,
        delivery_notes: o.customers.delivery_notes,
        office_notes: o.customers.office_notes,
        observacao: o.notes,
        entregar_com: comp
          ? `${comp.customers.first_name} ${comp.customers.last_name ?? ''}`.trim()
          : null,
        delivery_seq: o.delivery_seq,
      }
    }) satisfies ParadaMontagem[],
  }
}

export type SemanaMontagem = { id: string; iso_code: string; starts_on: string; ends_on: string }

/** Todas as semanas, para voltar no passado (reunião de 14/12/2026). Leitura
 *  de `weeks` é aberta a qualquer autenticado (migration 1100). */
export async function fetchSemanas() {
  const { data, error } = await supabase
    .from('weeks').select('id, iso_code, starts_on, ends_on').order('starts_on')
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []) as SemanaMontagem[], error: null }
}

/** Grava a ordem da rota inteira numa chamada. Ver fn_ordenar_entrega. */
export const ordenarEntrega = (ids: string[]) =>
  supabase.rpc('fn_ordenar_entrega', { p_ids: ids })

export const marcarGelo = (orderId: string, ice_packed: boolean) =>
  supabase.from('orders').update({ ice_packed }).eq('id', orderId)

export const marcarMontado = (orderId: string, bags: number | null, montado: boolean) =>
  supabase.rpc('fn_marcar_montado', {
    p_order: orderId, p_bags: bags, p_montado: montado,
  })

// ---------------------------------------------------------------- bags §9.10
export type SaldoBag = {
  customer_id: string
  first_name: string
  last_name: string | null
  route_id: string | null
  balance: number
  semanas: number
  order_status: string | null
  prioridade: number
  motivo: string
}

export type EstoqueBag = {
  total: number
  na_rua: number
  clientes_com_bag: number
  a_coletar: number
}

export async function fetchBags() {
  const [coleta, estoque, rotas] = await Promise.all([
    supabase.from('v_bag_collect').select('*').order('prioridade').order('semanas', { ascending: false }),
    supabase.from('v_bag_estoque').select('*').single(),
    supabase.from('routes').select('id, name').eq('active', true).order('position'),
  ])
  if (coleta.error) return { data: null, error: { message: coleta.error.message } }
  if (estoque.error) return { data: null, error: { message: estoque.error.message } }
  return {
    error: null,
    data: {
      coleta: (coleta.data ?? []) as SaldoBag[],
      estoque: estoque.data as EstoqueBag,
      rotas: (rotas.data ?? []) as { id: string; name: string }[],
    },
  }
}

export const registrarDevolucao = (customerId: string, qtd: number) =>
  supabase.rpc('fn_registrar_devolucao', { p_customer: customerId, p_qtd: qtd })

/** Saldo de bag de UM cliente (0 quando ele nunca teve movimento). */
export async function fetchBagsDoCliente(customerId: string) {
  const { data, error } = await supabase
    .from('v_bag_balance').select('balance').eq('customer_id', customerId).maybeSingle()
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data?.balance as number | undefined) ?? 0, error: null }
}

/** "Esta pessoa tem N bags em casa" (reunião de 14/12/2026): grava o ajuste
 *  que leva o saldo até N. Ver fn_definir_bags_em_casa. */
export const definirBagsEmCasa = (customerId: string, qtd: number) =>
  supabase.rpc('fn_definir_bags_em_casa', { p_customer: customerId, p_qtd: qtd })

export const salvarEstoqueTotal = (total: number) =>
  supabase.from('settings').update({ value: total }).eq('key', 'bag_stock_total')

/** Endereço da cozinha, a primeira linha da planilha do programa de rota.
 *  Cadastro em Configurações › Cutoff e cozinha (migration 20261213100000). */
export async function fetchCozinha() {
  const { data, error } = await supabase
    .from('settings').select('value').eq('key', 'kitchen_address').maybeSingle()
  if (error) return { data: null, error: { message: error.message } }
  const v = data?.value as { street?: string; city?: string } | null
  return { data: v?.street ? { street: v.street, city: v.city ?? '' } : null, error: null }
}
