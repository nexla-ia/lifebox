import { supabase } from '../../lib/supabase'

export type Rota = { id: string; name: string; position: number; active: boolean }
export type ZipRow = {
  zip: string
  city: string
  state: string
  route_id: string
  active: boolean
  /** mínimo do pedido para entregar aqui. NULO = sem mínimo, que é diferente
   *  de zero: zero se leria como regra já decidida (reunião de 22/09/2026) */
  min_order_cents: number | null
}

export async function fetchZipsERotas() {
  const [zips, rotas] = await Promise.all([
    supabase.from('zip_codes').select('*').order('zip'),
    supabase.from('routes').select('*').eq('active', true).order('position'),
  ])
  if (zips.error) return { data: null, error: { message: zips.error.message } }
  if (rotas.error) return { data: null, error: { message: rotas.error.message } }
  return {
    error: null,
    data: { zips: (zips.data ?? []) as ZipRow[], rotas: (rotas.data ?? []) as Rota[] },
  }
}

/** upsert em lote: reimportar uma cidade não duplica nem apaga a rota que a
 *  equipe já tinha corrigido à mão — apenas atualiza. */
/** Define (ou tira, com null) o mínimo de uma cidade inteira.
 *
 *  Por CIDADE porque é assim que a equipe pensa e cadastra: uma cidade rende
 *  cinco ZIPs, e marcar um a um seria cinco cliques para uma decisão só —
 *  bastaria esquecer um para a regra ter buraco. */
export const salvarMinimoCidade = (cidade: string, cents: number | null) =>
  supabase.rpc('fn_zip_minimo_cidade', { p_cidade: cidade, p_cents: cents })

export const salvarMinimoZip = (zip: string, cents: number | null) =>
  supabase.from('zip_codes').update({ min_order_cents: cents }).eq('zip', zip)

export const salvarZips = (linhas: Omit<ZipRow, 'active' | 'min_order_cents'>[]) =>
  supabase.from('zip_codes').upsert(
    linhas.map((l) => ({ ...l, active: true })),
    { onConflict: 'zip' },
  )

export const removerZip = (zip: string) =>
  supabase.from('zip_codes').delete().eq('zip', zip)

export const alternarZip = (zip: string, active: boolean) =>
  supabase.from('zip_codes').update({ active }).eq('zip', zip)

// ------------------------------------------------------------- origens (9d)
export type Origem = { id: string; name: string; kind: 'channel' | 'influencer'; active: boolean }

export async function fetchOrigens() {
  const { data, error } = await supabase.from('sources').select('*').order('kind').order('name')
  if (error) return { data: null, error: { message: error.message } }
  return { error: null, data: (data ?? []) as Origem[] }
}

// ------------------------------- origens automáticas (CRM etapa 2, 31/12)
/** A origem com que o lead do WhatsApp nasce, a de quem chega por anúncio e
 *  as frases prontas dos anúncios. `existe` é falso até a migration
 *  20261231100000 estar no banco: sem ela não há onde gravar as duas
 *  últimas, e a tela não oferece um campo que não grava. */
export type OrigensAutomaticas = {
  existe: boolean
  whatsapp: string | null
  anuncio: string | null
  frases: string[]
}

export async function fetchOrigensAutomaticas() {
  const { data, error } = await supabase.from('settings').select('key, value')
    .in('key', ['wa_lead_source_id', 'wa_ads_source_id', 'wa_ads_frases'])
  if (error) return { data: null, error: { message: error.message } }
  const v = (k: string) => (data ?? []).find((r) => r.key === k)?.value
  const id = (x: unknown) => (typeof x === 'string' && x ? x : null)
  const frases = v('wa_ads_frases')
  return {
    error: null,
    data: {
      existe: (data ?? []).some((r) => r.key === 'wa_ads_frases'),
      whatsapp: id(v('wa_lead_source_id')),
      anuncio: id(v('wa_ads_source_id')),
      frases: Array.isArray(frases) ? frases.filter((f): f is string => typeof f === 'string') : [],
    } as OrigensAutomaticas,
  }
}

/** Pela função, que tem o guarda de Administrador e grava o null de JSON
 *  (a coluna `value` não aceita nulo, e um texto vazio quebraria o gatilho
 *  que cria o lead). Devolve as frases como ficaram gravadas. */
export async function salvarOrigensAutomaticas(o: { whatsapp: string | null; anuncio: string | null; frases: string[] }) {
  const { data, error } = await supabase.rpc('fn_crm_salvar_origens_automaticas', {
    p_whatsapp: o.whatsapp, p_anuncio: o.anuncio, p_frases: o.frases,
  })
  if (error) return { data: null, error: { message: error.message } }
  const d = (data ?? {}) as { wa_ads_frases?: unknown }
  return {
    data: { frases: Array.isArray(d.wa_ads_frases) ? (d.wa_ads_frases as string[]) : [] },
    error: null,
  }
}

export const salvarOrigem = (o: Partial<Origem> & { name: string }) =>
  o.id
    ? supabase.from('sources').update({ name: o.name, kind: o.kind }).eq('id', o.id)
    : supabase.from('sources').insert({ name: o.name, kind: o.kind ?? 'channel' })

export const alternarOrigem = (id: string, active: boolean) =>
  supabase.from('sources').update({ active }).eq('id', id)

/** Origem não se apaga quando já classificou cliente: some do formulário mas
 *  o histórico do Overview continua explicável. Quem não tem cliente nenhum
 *  pode sair de vez — cadastro errado não precisa virar cicatriz. */
export async function clientesDaOrigem(id: string) {
  const { count } = await supabase
    .from('customers').select('id', { count: 'exact', head: true }).eq('source_id', id)
  return count ?? 0
}

export const removerOrigem = (id: string) => supabase.from('sources').delete().eq('id', id)

// -------------------------------------------------------------- cutoff (9d)
export async function fetchCutoff() {
  const { data, error } = await supabase
    .from('settings').select('key, value').in('key', ['cutoff_weekday', 'cutoff_time', 'timezone'])
  if (error) return { data: null, error: { message: error.message } }
  const m = new Map((data ?? []).map((r) => [r.key, r.value]))
  return {
    error: null,
    data: {
      weekday: Number(m.get('cutoff_weekday') ?? 4),
      hora: String(m.get('cutoff_time') ?? '18:00'),
      fuso: String(m.get('timezone') ?? 'America/New_York'),
    },
  }
}

/** Vai por RPC, não por update direto: mudar o cutoff também realinha as
 *  semanas que ainda não terminaram (migration 1500). Pela tabela, a equipe
 *  salvaria e a semana em andamento continuaria com o horário antigo. */
export const salvarCutoff = (weekday: number, hora: string) =>
  supabase.rpc('fn_salvar_cutoff', { p_weekday: weekday, p_hora: hora })

// ------------------------------------------- endereço da cozinha (13/12)
/** Primeira linha da planilha do programa de rota (Montagem › Driver). */
export async function fetchEnderecoCozinha() {
  const { data, error } = await supabase
    .from('settings').select('value').eq('key', 'kitchen_address').maybeSingle()
  if (error) return { data: null, error: { message: error.message } }
  const v = (data?.value ?? {}) as { street?: string; city?: string }
  return { data: { street: v.street ?? '', city: v.city ?? '' }, error: null }
}

// --------------------------------------- pedido mínimo do link (30/12/2026)
/** Em produtos, sem entrega e sem tax; `cents: null` é "sem mínimo". A chave
 *  falta até a migration 20261230120000 estar no banco: `existe` diz isso, e
 *  a tela não oferece um campo que não grava. */
export async function fetchPedidoMinimo() {
  const { data, error } = await supabase
    .from('settings').select('value').eq('key', 'min_order_cents').maybeSingle()
  if (error) return { data: null, error: { message: error.message } }
  const v = data?.value
  return { data: { existe: data != null, cents: typeof v === 'number' ? v : null }, error: null }
}

/** Pela função, que tem o guarda de Administrador dentro e grava o null de
 *  JSON (a coluna `value` não aceita nulo). */
export async function salvarPedidoMinimo(cents: number | null) {
  const { error } = await supabase.rpc('fn_salvar_pedido_minimo', { p_cents: cents })
  return { error: error ? { message: error.message } : null }
}

/** Confere a linha que voltou: sem ser Administrador, a RLS devolve zero
 *  linhas e nenhum erro, e a tela diria "salvo" sem ter salvo. */
export async function salvarEnderecoCozinha(street: string, city: string) {
  const { data, error } = await supabase.from('settings')
    .upsert({ key: 'kitchen_address', value: { street: street.trim(), city: city.trim() } })
    .select('key')
  if (error) return { error: { message: error.message } }
  if (!data?.length) return { error: { message: 'Só o Administrador muda o endereço da cozinha.' } }
  return { error: null }
}

// ---------------------------------- janelas de domingo (29/12/2026)
/** Entrega e retirada, como o link e o bot as leem (`fn_link_catalogo`).
 *  Até 29/12 eram configuração sem tela: a equipe pedia e alguém mudava no
 *  banco — e a retirada ficou 10h–13h no link enquanto a cozinha atendia das
 *  15h às 21h. */
export type Janela = { start: string; end: string }
export type JanelasDomingo = { entrega: Janela; retirada: Janela }

export async function fetchJanelas() {
  const { data, error } = await supabase
    .from('settings').select('key, value').in('key', ['delivery_window', 'pickup_window'])
  if (error) return { data: null, error: { message: error.message } }
  const ler = (k: string): Janela => {
    const v = ((data ?? []).find((r) => r.key === k)?.value ?? {}) as Partial<Janela>
    return { start: v.start ?? '', end: v.end ?? '' }
  }
  return { data: { entrega: ler('delivery_window'), retirada: ler('pickup_window') }, error: null }
}

/** As duas numa chamada, e confere as duas linhas que voltaram: sem ser
 *  Administrador, a RLS devolve zero linhas e nenhum erro. */
export async function salvarJanelas(j: JanelasDomingo) {
  const { data, error } = await supabase.from('settings').upsert([
    { key: 'delivery_window', value: j.entrega },
    { key: 'pickup_window', value: j.retirada },
  ]).select('key')
  if (error) return { error: { message: error.message } }
  if ((data?.length ?? 0) < 2) return { error: { message: 'Só o Administrador muda as janelas de domingo.' } }
  return { error: null }
}

// ------------------------------------------------ formas de pagamento (9d)
export type FormaPagamento = {
  id: string
  name_pt: string
  name_en: string
  instructions_pt: string | null
  instructions_en: string | null
  pay_link: string | null
  recipient_keys: string[]
  position: number
  active: boolean
}

export async function fetchFormas() {
  const { data, error } = await supabase.from('payment_methods').select('*').order('position')
  if (error) return { data: null, error: { message: error.message } }
  return { error: null, data: (data ?? []) as FormaPagamento[] }
}

export const salvarForma = (f: Partial<FormaPagamento>) =>
  f.id
    ? supabase.from('payment_methods').update({
        name_pt: f.name_pt, name_en: f.name_en,
        instructions_pt: f.instructions_pt, instructions_en: f.instructions_en,
        pay_link: f.pay_link, recipient_keys: f.recipient_keys,
      }).eq('id', f.id)
    : supabase.from('payment_methods').insert({
        name_pt: f.name_pt, name_en: f.name_en,
        instructions_pt: f.instructions_pt, instructions_en: f.instructions_en,
        pay_link: f.pay_link, recipient_keys: f.recipient_keys ?? [],
        position: f.position ?? 0,
      })

export const alternarForma = (id: string, active: boolean) =>
  supabase.from('payment_methods').update({ active }).eq('id', id)

export const removerForma = (id: string) =>
  supabase.from('payment_methods').delete().eq('id', id)

// ------------------------------------------------------------ mensagens (6p)
export type Template = { key: string; language: 'pt' | 'en'; body: string }

export async function fetchTemplates() {
  const { data, error } = await supabase
    .from('message_templates').select('key, language, body').order('key')
  if (error) return { data: null, error: { message: error.message } }
  return { error: null, data: (data ?? []) as Template[] }
}

export const salvarTemplate = (t: Template) =>
  supabase.from('message_templates')
    .upsert({ ...t, updated_at: new Date().toISOString() }, { onConflict: 'key,language' })

// -------------------------------------------------------- usuários (9d, 9e)
export type Usuario = {
  id: string
  full_name: string
  email: string
  role: 'admin' | 'operacao' | 'cozinha'
  status: 'ativo' | 'convite_pendente' | 'desativado'
  invited_at: string | null
  created_at: string
}

export async function fetchUsuarios() {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, email, role, status, invited_at, created_at')
    .order('full_name')
  if (error) return { data: null, error: { message: error.message } }
  return { error: null, data: (data ?? []) as Usuario[] }
}

/** Devolve o TOKEN, não manda e-mail: o convite é um link que o Administrador
 *  entrega pelo WhatsApp. Mandar e-mail exigiria SMTP no projeto, e a regra do
 *  §3 que importa — senha definida pela pessoa, expira em 7 dias, serve uma
 *  vez — não depende do meio. */
export const convidarUsuario = (email: string, nome: string, papel: Usuario['role']) =>
  supabase.rpc('fn_convidar_usuario', { p_email: email, p_nome: nome, p_papel: papel })

export const reenviarConvite = (id: string) =>
  supabase.rpc('fn_reenviar_convite', { p_user: id })

// Ambas por RPC, não por update na tabela: é lá que moram as travas de não
// mexer em si mesmo e de não deixar o sistema sem Administrador (migration 1600).
export const definirPapel = (id: string, papel: Usuario['role']) =>
  supabase.rpc('fn_definir_papel', { p_user: id, p_papel: papel })

export const definirStatus = (id: string, status: Usuario['status']) =>
  supabase.rpc('fn_definir_status', { p_user: id, p_status: status })

// ------------------------------------------------------- link público (9.7)
export type ProntidaoLink = {
  zips: number
  formas: number
  planos: number
  pratos: number
  semana: {
    iso_code: string
    aberto: boolean
    cutoff_at: string
    entrega: string
    proxima_abertura: string
    proxima_iso: string
  } | null
}

/** O que impede um cliente de fechar pedido agora.
 *
 *  Cada uma destas quatro coisas derruba o link de um jeito diferente, e todas
 *  em silêncio: sem ZIP ele recusa por área, sem forma de pagamento não há o
 *  que escolher, sem plano com preço não há o que pedir, sem prato no menu da
 *  semana a etapa 3 vem vazia. A equipe descobriria pelo cliente reclamando. */
export async function fetchProntidaoLink(): Promise<{
  data: ProntidaoLink | null; error: { message: string } | null
}> {
  const semana = await supabase.rpc('fn_link_semana')
  if (semana.error) return { data: null, error: { message: semana.error.message } }
  const s = semana.data as ProntidaoLink['semana'] & { week_id: string }

  const [zips, formas, precos, menu] = await Promise.all([
    supabase.from('zip_codes').select('zip', { count: 'exact', head: true }).eq('active', true),
    supabase.from('payment_methods').select('id', { count: 'exact', head: true }).eq('active', true),
    supabase.from('plan_prices').select('plan_id', { count: 'exact', head: true }),
    supabase.from('weeks').select('menu_id').eq('id', s.week_id).single(),
  ])

  let pratos = 0
  if (menu.data?.menu_id) {
    const { count } = await supabase
      .from('menu_dishes').select('dish_id', { count: 'exact', head: true })
      .eq('menu_id', menu.data.menu_id).eq('active', true)
    pratos = count ?? 0
  }

  return {
    error: null,
    data: {
      zips: zips.count ?? 0,
      formas: formas.count ?? 0,
      planos: precos.count ?? 0,
      pratos,
      semana: s,
    },
  }
}
