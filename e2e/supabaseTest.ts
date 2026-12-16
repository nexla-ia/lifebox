import { readFileSync } from 'node:fs'

/** Limpeza do e2e via REST puro.
 *
 *  Usa fetch em vez de @supabase/supabase-js de propósito: o runner do
 *  Playwright resolve o pacote para os fontes .ts e quebra com
 *  "Unexpected module status 3". A API é simples o bastante para não
 *  valer a briga.
 *
 *  Lê .env.local (gitignored) para o teste rodar como `npm run dev` roda. */

function envLocal(): Record<string, string> {
  try {
    return Object.fromEntries(
      readFileSync('.env.local', 'utf8')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
        .map((l) => {
          const i = l.indexOf('=')
          return [l.slice(0, i), l.slice(i + 1)]
        }),
    )
  } catch {
    return {}
  }
}

type Conexao = { url: string; key: string; token: string }
let cache: Conexao | null = null

async function conectar(): Promise<Conexao | null> {
  if (cache) return cache
  const env = envLocal()
  const url = process.env.VITE_SUPABASE_URL ?? env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY
  const email = process.env.E2E_EMAIL
  const password = process.env.E2E_SENHA
  if (!url || !key || !email || !password) return null

  const r = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!r.ok) return null
  const { access_token } = (await r.json()) as { access_token?: string }
  if (!access_token) return null

  cache = { url, key, token: access_token }
  return cache
}

/** Apaga tudo que carrega a marca do teste. Preços e variações caem por
 *  cascade do plano / do adicional. */
export async function limparMarca(marca: string) {
  const c = await conectar()
  if (!c) return
  const headers = {
    apikey: c.key,
    Authorization: `Bearer ${c.token}`,
    Prefer: 'return=minimal',
  }
  for (const tabela of ['addons', 'plans']) {
    await fetch(
      `${c.url}/rest/v1/${tabela}?name_pt=like.${encodeURIComponent(`%${marca}%`)}`,
      { method: 'DELETE', headers },
    )
  }
}

/** Remove ZIPs específicos criados por um teste. */
export async function limparZips(zips: string[]) {
  const c = await conectar()
  if (!c || zips.length === 0) return
  await fetch(
    `${c.url}/rest/v1/zip_codes?zip=in.(${zips.join(',')})`,
    {
      method: 'DELETE',
      headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, Prefer: 'return=minimal' },
    },
  )
}

/** Remove pratos do teste. Vínculos de menu, tag, alérgeno e tamanho caem por
 *  cascade; a foto no bucket é lixo inofensivo de 1 px. */
export async function limparPratos(marca: string) {
  const c = await conectar()
  if (!c) return
  await fetch(
    `${c.url}/rest/v1/dishes?name_pt=like.${encodeURIComponent(`%${marca}%`)}`,
    {
      method: 'DELETE',
      headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, Prefer: 'return=minimal' },
    },
  )
}

async function rest(caminho: string, init: RequestInit = {}) {
  const c = await conectar()
  if (!c) return null
  return fetch(`${c.url}/rest/v1/${caminho}`, {
    ...init,
    headers: {
      apikey: c.key,
      Authorization: `Bearer ${c.token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers ?? {}),
    },
  })
}

/** Cria um ZIP atendido para o teste, na primeira rota ativa. */
export async function criarZipTeste(zip: string, city: string) {
  const r = await rest('routes?select=id&active=eq.true&limit=1')
  if (!r) return
  const [rota] = (await r.json()) as { id: string }[]
  await rest('zip_codes', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ zip, city, state: 'MA', route_id: rota.id, active: true }),
  })
}

export async function limparZip(zip: string) {
  await rest(`zip_codes?zip=eq.${zip}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
}

/** Remove clientes do teste pelo telefone, que é a chave única. */
export async function limparClientes(telefones: string[]) {
  if (!telefones.length) return
  // encodeURIComponent é obrigatório: o "+" do E.164 vira espaço numa query
  // string, o filtro não casa e o cliente de teste fica no banco da cliente.
  const lista = telefones.map((t) => encodeURIComponent(t)).join(',')
  await rest(`customers?phone_e164=in.(${lista})`, {
    method: 'DELETE', headers: { Prefer: 'return=minimal' },
  })
}

/** Massa para o teste de pedido: plano com preços, pratos no menu da semana
 *  corrente e um cliente. Devolve o que precisa ser apagado depois. */
export async function criarFixturePedido(marca: string) {
  const c = await conectar()
  if (!c) return null
  await limparSobrasDeTeste()
  const post = async (t: string, body: unknown) => {
    const r = await rest(t, { method: 'POST', body: JSON.stringify(body) })
    return (await r!.json()) as Record<string, string>[]
  }
  const get = async (q: string) => {
    const r = await rest(q)
    return (await r!.json()) as Record<string, string>[]
  }

  const [small] = await get('sizes?select=id&code=eq.S')
  const [plano] = await post('plans', {
    name_pt: `Plano ${marca}`, name_en: `Plan ${marca}`,
    meals_qty: 10, breakfasts_qty: 5, active: true,
  })
  await post('plan_prices', { plan_id: plano.id, size_id: small.id, base_price_cents: 12860 })
  await post('extra_prices', [
    { plan_id: plano.id, size_id: small.id, item_kind: 'meal', unit_price_cents: 1075 },
    { plan_id: plano.id, size_id: small.id, item_kind: 'breakfast', unit_price_cents: 423 },
  ])

  // Plano SEM breakfast: desde 07/12/2026 ele também passa pela etapa de
  // breakfast, e o que escolher lá é cobrado como extra. O nome em inglês não
  // começa com "Plan" de propósito — os testes acham o outro por `^Plan …`.
  const [soRefeicoes] = await post('plans', {
    name_pt: `Refeições ${marca}`, name_en: `Meals ${marca}`,
    meals_qty: 5, breakfasts_qty: 0, active: true,
  })
  await post('plan_prices', { plan_id: soRefeicoes.id, size_id: small.id, base_price_cents: 5600 })
  await post('extra_prices', [
    { plan_id: soRefeicoes.id, size_id: small.id, item_kind: 'meal', unit_price_cents: 1120 },
    { plan_id: soRefeicoes.id, size_id: small.id, item_kind: 'breakfast', unit_price_cents: 430 },
  ])

  const pratos = await post('dishes', [
    { name_pt: `Prato ${marca}`, name_en: `Dish ${marca}`, category: 'classico', active: true },
    { name_pt: `Bkf ${marca}`, name_en: `Bkf ${marca}`, category: 'breakfast', active: true },
  ])

  // liga os pratos no menu da semana corrente
  const r = await fetch(`${c.url}/rest/v1/rpc/fn_semana_atual`, {
    method: 'POST',
    headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: '{}',
  })
  const weekId = (await r.json()) as string
  const [semana] = await get(`weeks?select=menu_id,iso_code&id=eq.${weekId}`)
  await post('menu_dishes', pratos.map((p) => ({
    menu_id: semana.menu_id, dish_id: p.id, active: true,
  })))

  const telefone = `+1555${marca}`
  const [cliente] = await post('customers', {
    first_name: `Cliente ${marca}`, phone_e164: telefone, status: 'ativo',
  })

  return {
    planoId: plano.id, planoSemBkfId: soRefeicoes.id, sizeId: small.id, pratoId: pratos[0].id, bkfId: pratos[1].id,
    clienteId: cliente.id, telefone, weekId, isoCode: semana.iso_code,
  }
}

/** Limpa pela MARCA, sem depender da fixture ter sido criada.
 *
 *  `criarFixturePedido` cria plano, preços, pratos, menu e cliente em sequência.
 *  Se o servidor falhar no meio — e o Supabase devolve 503 de vez em quando —
 *  a função estoura, `fx` fica null, e o `afterAll` que chama
 *  `limparFixturePedido(marca, fx.telefone)` nem roda. O que já tinha sido
 *  criado fica no banco da CLIENTE.
 *
 *  Aconteceu: dois "Plano zzt-…" sobraram no catálogo dela em 14/10/2026.
 *  Esta função é o que o afterAll chama quando não há fixture para limpar. */
export async function limparPorMarca(marca: string) {
  await limparPratos(marca)
  await limparCupomTeste(marca)
  const r = await rest(`plans?select=id&name_pt=like.${encodeURIComponent(`%${marca}%`)}`)
  const planos = r ? ((await r.json()) as { id: string }[]) : []
  for (const p of planos) {
    // preço antes do plano: as duas tabelas apontam para ele e o DELETE do
    // plano falharia em silêncio, deixando tudo para trás
    await rest(`extra_prices?plan_id=eq.${p.id}`,
               { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
    await rest(`plan_prices?plan_id=eq.${p.id}`,
               { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
  }
  await rest(`plans?name_pt=like.${encodeURIComponent(`%${marca}%`)}`,
             { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
  // O DELETE falha calado quando um pedido DE VERDADE aponta para o plano —
  // aconteceu: um cliente pediu pelo link o "Refeições 911212" que sobrou de
  // uma rodada interrompida (W50-0077, 09/12/2026). Plano de teste que não
  // sai do banco tem ao menos de sair do link: desativa e marca como apagado.
  await rest(`plans?name_pt=like.${encodeURIComponent(`%${marca}%`)}&deleted_at=is.null`, {
    method: 'PATCH',
    body: JSON.stringify({ active: false, deleted_at: new Date().toISOString() }),
    headers: { Prefer: 'return=minimal' },
  })
}

/** Sobras de rodada INTERROMPIDA. O `afterAll` não roda quando o processo
 *  morre (Ctrl+C, timeout do runner), e o que fica é cadastro de teste ATIVO
 *  no banco da cliente: plano e prato no link público, pedido somando no
 *  "Aguardando pagamento" com nome "Cliente 911212" (relato de 10/12/2026).
 *  Roda antes de criar a massa nova, então a rodada seguinte limpa a anterior.
 *
 *  Casa só o padrão EXATO que `criarFixturePedido` gera — palavra + 6 dígitos
 *  e telefone +1555 + os mesmos 6 dígitos —, que ninguém cadastra à mão. */
export async function limparSobrasDeTeste() {
  const marcas = new Set<string>()
  const ler = async (q: string) => {
    const r = await rest(q)
    if (!r) return []
    // filtro malformado devolveria [] e a varredura "passaria" sem olhar nada
    if (!r.ok) throw new Error(`limparSobrasDeTeste: ${r.status} ${await r.text()} em ${q}`)
    return (await r.json()) as Record<string, string>[]
  }
  const seis = (s: string) => s.match(/(\d{6})$/)?.[1]

  for (const c of await ler(
    `customers?select=first_name,phone_e164&first_name=match.${encodeURIComponent('^Cliente [0-9]{6}$')}`)) {
    const m = seis(c.first_name)
    if (m && c.phone_e164 === `+1555${m}`) marcas.add(m)
  }
  for (const p of await ler(
    `plans?select=name_pt&deleted_at=is.null&name_pt=match.${encodeURIComponent('^(Plano|Refeições) [0-9]{6}$')}`)) {
    const m = seis(p.name_pt); if (m) marcas.add(m)
  }
  for (const d of await ler(
    `dishes?select=name_pt&name_pt=match.${encodeURIComponent('^(Prato|Bkf) [0-9]{6}$')}`)) {
    const m = seis(d.name_pt); if (m) marcas.add(m)
  }
  // cupom de teste ATIVO é desconto que qualquer um que adivinhe usa no link
  for (const c of await ler(
    `coupons?select=code&active=is.true&code=match.${encodeURIComponent('^ZZT[0-9]{6}$')}`)) {
    const m = seis(c.code); if (m) marcas.add(m)
  }

  for (const m of marcas) {
    console.warn(`[e2e] limpando sobra de rodada interrompida: marca ${m}`)
    await limparFixturePedido(m, `+1555${m}`)
  }
}

export async function limparFixturePedido(marca: string, telefone: string) {
  // ORDEM IMPORTA: orders.customer_id NÃO tem ON DELETE CASCADE, então apagar
  // o cliente antes é recusado em silêncio e tudo fica no banco da cliente.
  const r = await rest(`customers?select=id&phone_e164=eq.${encodeURIComponent(telefone)}`)
  const [cli] = r ? ((await r.json()) as { id: string }[]) : []
  if (cli) {
    await rest(`orders?customer_id=eq.${cli.id}`,
               { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
  }
  await limparClientes([telefone])
  await limparPorMarca(marca)
}

/** A meta da semana é da CLIENTE, não do teste: os specs que mexem nela
 *  guardam a de antes (`lerMeta`) e a devolvem (`devolverMeta`). Até
 *  16/12/2026 o afterAll APAGAVA a meta da semana corrente — a que ela tinha
 *  digitado — e ela via a meta sumir sem saber por quê.
 *
 *  `undefined` = não deu para ler; aí o afterAll não mexe em nada, porque
 *  apagar às cegas é exatamente o erro que isto conserta. */
export async function lerMeta(isoCode: string): Promise<number | null | undefined> {
  const r = await rest(`goals?select=amount_cents&period_type=eq.week&period_key=eq.${encodeURIComponent(isoCode)}`)
  if (!r || !r.ok) return undefined
  const [linha] = (await r.json()) as { amount_cents: number }[]
  return linha ? linha.amount_cents : null
}

export async function devolverMeta(isoCode: string, antes: number | null | undefined) {
  if (antes === undefined) return
  const filtro = `period_type=eq.week&period_key=eq.${encodeURIComponent(isoCode)}`
  const r = antes === null
    ? await rest(`goals?${filtro}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
    : await rest('goals?on_conflict=period_type,period_key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ period_type: 'week', period_key: isoCode, amount_cents: antes }),
      })
  if (r && !r.ok) {
    throw new Error(`não consegui devolver a meta de ${isoCode} (${r.status}): ${await r.text()}`)
  }
}

/** Cria um pedido direto pela RPC, sem passar pela tela — para testes que
 *  precisam de pedido pronto e não estão testando a ficha. */
export async function criarPedidoDireto(
  fx: { clienteId: string; weekId: string; planoId: string; sizeId: string
        pratoId: string; bkfId: string },
  refeicoes: number,
  breakfasts: number,
  kitchenNotes?: string,
  deliveryNotes?: string,
  /** lança o breakfast ANTES da refeição — para provar que a folha ordena
   *  pelo menu, e não pela ordem de entrada no pedido */
  breakfastPrimeiro = false,
) {
  const c = await conectar()
  if (!c) return
  const itens = [
    { type: 'dish', dish_id: fx.pratoId, qty: refeicoes },
    { type: 'dish', dish_id: fx.bkfId, qty: breakfasts },
  ]
  if (breakfastPrimeiro) itens.reverse()
  if (kitchenNotes || deliveryNotes) {
    await rest(`customers?id=eq.${fx.clienteId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        ...(kitchenNotes ? { kitchen_notes: kitchenNotes } : {}),
        ...(deliveryNotes ? { delivery_notes: deliveryNotes } : {}),
      }),
      headers: { Prefer: 'return=minimal' },
    })
  }
  await fetch(`${c.url}/rest/v1/rpc/fn_create_order`, {
    method: 'POST',
    headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p: {
        customer_id: fx.clienteId, week_id: fx.weekId, kind: 'plan',
        plan_id: fx.planoId, size_id: fx.sizeId, fulfillment: 'delivery',
        items: itens,
      },
    }),
  })
}

/** Quantas bags os pedidos do cliente levam — é o número que a folha de
 *  Montagem edita, e de onde sai uma etiqueta por bag. Confere a resposta:
 *  UPDATE barrado pela RLS volta vazio, sem erro, e o teste seguiria
 *  medindo um número que não mudou. */
export async function setBagsDoCliente(clienteId: string, bags: number) {
  const r = await rest(`orders?customer_id=eq.${clienteId}`, {
    method: 'PATCH',
    body: JSON.stringify({ bag_qty: bags }),
    headers: { Prefer: 'return=representation' },
  })
  const linhas = r ? ((await r.json()) as unknown[]) : []
  if (!linhas.length) throw new Error(`setBagsDoCliente: nenhum pedido alterado (${clienteId})`)
}

/** O adicional como o banco o guarda — para conferir a foto gravada. */
export async function lerAdicional(namePt: string) {
  const r = await rest(`addons?select=id,photo&name_pt=eq.${encodeURIComponent(namePt)}`)
  const [a] = r ? ((await r.json()) as { id: string; photo: string | null }[]) : []
  return a ?? null
}

/** Apaga do Storage as fotos que o teste subiu para um adicional. O bucket é
 *  o mesmo das fotos da cliente: lista SÓ a pasta daquele id, nunca o resto. */
export async function limparFotosAdicional(addonId: string) {
  const c = await conectar()
  if (!c || !addonId) return
  const h = { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' }
  const pasta = `addons/${addonId}`
  const l = await fetch(`${c.url}/storage/v1/object/list/dish-photos`, {
    method: 'POST', headers: h, body: JSON.stringify({ prefix: pasta, limit: 100 }),
  })
  const itens = l.ok ? ((await l.json()) as { name: string }[]) : []
  if (!itens.length) return
  const d = await fetch(`${c.url}/storage/v1/object/dish-photos`, {
    method: 'DELETE', headers: h,
    body: JSON.stringify({ prefixes: itens.map((i) => `${pasta}/${i.name}`) }),
  })
  if (!d.ok) throw new Error(`limparFotosAdicional: ${d.status} ${await d.text()}`)
}

/** Estoque total de bags. É `settings`, global e sem dono: o teste guarda o
 *  valor de antes e devolve no afterAll. Deixar 1 ali faria a tela avisar
 *  "mais bags na rua do que no estoque" para a equipe, sem nada ter acontecido. */
export async function lerEstoqueBags(): Promise<number> {
  const r = await rest('settings?select=value&key=eq.bag_stock_total')
  if (!r) return 0
  const [linha] = (await r.json()) as { value: unknown }[]
  return Number(linha?.value ?? 0)
}

export async function setEstoqueBags(total: number) {
  await rest('settings?key=eq.bag_stock_total', {
    method: 'PATCH',
    body: JSON.stringify({ value: total }),
    headers: { Prefer: 'return=minimal' },
  })
}

/** Cliente que o LINK criou sozinho: o teste não sabe o id, só o telefone.
 *  Pedido antes do cliente — orders.customer_id não tem ON DELETE CASCADE e
 *  o DELETE do cliente falha em silêncio. */
export async function limparPedidosECliente(telefone: string) {
  const r = await rest(`customers?select=id&phone_e164=eq.${encodeURIComponent(telefone)}`)
  const [cli] = r ? ((await r.json()) as { id: string }[]) : []
  if (cli) {
    await rest(`orders?customer_id=eq.${cli.id}`,
               { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
  }
  await limparClientes([telefone])
}

/** Cupom de teste: código `ZZT` + marca, que nenhuma campanha usa. */
export const codigoCupomTeste = (marca: string) => `ZZT${marca}`

export async function criarCupomTeste(marca: string, percentOff: number) {
  const r = await rest('coupons', {
    method: 'POST',
    body: JSON.stringify({
      code: codigoCupomTeste(marca), percent_off: percentOff,
      // cupom DO LINK: desde 11/12/2026 o desconto nasce só da equipe
      description: 'e2e', active: true, link_enabled: true,
    }),
  })
  if (r && !r.ok) throw new Error(`criarCupomTeste: ${r.status} ${await r.text()}`)
}

/** Apaga o cupom; se um pedido que não saiu ainda o prende pela FK, o
 *  DELETE falha calado e o cupom ao menos deixa de valer. */
export async function limparCupomTeste(marca: string) {
  const code = encodeURIComponent(codigoCupomTeste(marca))
  await rest(`coupons?code=eq.${code}`,
             { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
  await rest(`coupons?code=eq.${code}`, {
    method: 'PATCH', body: JSON.stringify({ active: false }),
    headers: { Prefer: 'return=minimal' },
  })
}

/** Adicional sem tax e sem delivery, como Suco e Detox (§5.4). Serve ao teste
 *  do link: é o item que entra DEPOIS do delivery na revisão (tela 6i). */
export async function criarAdicionalTeste(marca: string, precoCents: number) {
  const r = await rest('addons', {
    method: 'POST',
    body: JSON.stringify({
      name_pt: `Suco ${marca}`, name_en: `Juice ${marca}`,
      price_cents: precoCents, charges_tax: false, charges_delivery: false,
      requires_plan: false, active: true,
    }),
  })
  const [a] = r ? ((await r.json()) as { id: string }[]) : []
  return a?.id ?? null
}

// ------------------------------------------------------- Configurações (9.8)
/** Cutoff e template são configuração GLOBAL, sem dono: o teste guarda o que
 *  estava lá e devolve no afterAll. Deixar o cutoff em segunda 08:00 fecharia
 *  o link público da cliente na vida real. */
export async function lerCutoff() {
  const r = await rest('settings?select=key,value&key=in.(cutoff_weekday,cutoff_time)')
  const linhas = r ? ((await r.json()) as { key: string; value: unknown }[]) : []
  const m = new Map(linhas.map((l) => [l.key, l.value]))
  return { weekday: Number(m.get('cutoff_weekday') ?? 4), hora: String(m.get('cutoff_time') ?? '18:00') }
}

export async function setCutoff(weekday: number, hora: string) {
  const c = await conectar()
  if (!c) return
  await fetch(`${c.url}/rest/v1/rpc/fn_salvar_cutoff`, {
    method: 'POST',
    headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_weekday: weekday, p_hora: hora }),
  })
}

export async function lerTemplate(key: string, lang: 'pt' | 'en') {
  const r = await rest(`message_templates?select=body&key=eq.${key}&language=eq.${lang}`)
  const [t] = r ? ((await r.json()) as { body: string }[]) : []
  return t?.body ?? ''
}

export async function setTemplate(key: string, lang: 'pt' | 'en', body: string) {
  await rest(`message_templates?key=eq.${key}&language=eq.${lang}`, {
    method: 'PATCH', body: JSON.stringify({ body }), headers: { Prefer: 'return=minimal' },
  })
}

export async function limparOrigens(marca: string) {
  await rest(`sources?name=like.${encodeURIComponent(`%${marca}%`)}`,
             { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
}

export async function limparFormas(marca: string) {
  await rest(`payment_methods?name_pt=like.${encodeURIComponent(`%${marca}%`)}`,
             { method: 'DELETE', headers: { Prefer: 'return=minimal' } })
}

/** Remove usuário de teste. Só funciona porque ele nunca lançou nada —
 *  fn_remover_usuario recusa quem tem histórico, e é isso que queremos. */
export async function removerUsuarioTeste(email: string) {
  const c = await conectar()
  if (!c) return
  const r = await rest(`profiles?select=id&email=eq.${encodeURIComponent(email)}`)
  const [p] = r ? ((await r.json()) as { id: string }[]) : []
  if (!p) return
  await fetch(`${c.url}/rest/v1/rpc/fn_remover_usuario`, {
    method: 'POST',
    headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_user: p.id }),
  })
}

/** Webhook de pedido novo (§9.2). O e2e cria pedido de verdade pelo link, e
 *  com a URL ligada cada rodada mandaria a automação tentar um WhatsApp para
 *  número de teste. O spec desliga no beforeAll e devolve no afterAll — mesmo
 *  cuidado do cutoff e do template, que também são configuração global. */
export async function lerWebhookPedido(): Promise<string> {
  const r = await rest('settings?select=value&key=eq.webhook_order_confirmation')
  const [linha] = r ? ((await r.json()) as { value: unknown }[]) : []
  return typeof linha?.value === 'string' ? linha.value : ''
}

export async function setWebhookPedido(url: string) {
  await rest('settings?key=eq.webhook_order_confirmation', {
    method: 'PATCH',
    body: JSON.stringify({ value: url }),
    headers: { Prefer: 'return=minimal' },
  })
}

/** Números da semana corrente, direto da função do Overview.
 *
 *  Serve para o teste medir a DIFERENÇA que o próprio pedido causou. O banco
 *  é o da cliente e ela já lança pedido de verdade: assumir total absoluto faz
 *  o teste quebrar no dia em que alguém usa o sistema, sem haver bug. */
export async function lerOverviewSemana(): Promise<
  { total_cents: number; faturado_cents: number; a_receber_cents: number; pedidos: number }
> {
  const vazio = { total_cents: 0, faturado_cents: 0, a_receber_cents: 0, pedidos: 0 }
  const c = await conectar()
  if (!c) return vazio
  const semana = await fetch(`${c.url}/rest/v1/rpc/fn_link_semana`, {
    method: 'POST',
    headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: '{}',
  })
  const { iso_code } = (await semana.json()) as { iso_code: string }
  const r = await fetch(`${c.url}/rest/v1/rpc/fn_overview`, {
    method: 'POST',
    headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_tipo: 'week', p_chave: iso_code }),
  })
  if (!r.ok) return vazio
  const ov = (await r.json()) as {
    faturamento: { total_cents: number; faturado_cents: number; a_receber_cents: number }
    pedidos: { total: number }
  }
  // "A receber" NÃO é o total: pedido confirmado sai dele. Medir contra o
  // total só funcionava enquanto nada na semana estivesse pago, e passou a
  // falhar assim que alguém confirmou um pagamento pela tela.
  return {
    total_cents: ov.faturamento.total_cents,
    faturado_cents: ov.faturamento.faturado_cents,
    a_receber_cents: ov.faturamento.a_receber_cents,
    pedidos: ov.pedidos.total,
  }
}

/** Quantos itens a cozinha já tem para produzir na semana corrente. */
export async function lerItensProducao(): Promise<number> {
  // A SEMANA CORRENTE, não a view inteira. A tela de Produção mostra a folha
  // da semana de hoje; somar todas as semanas dava a linha de base certa
  // enquanto só existia uma, e passou a trazer a anterior junto na virada —
  // o teste acusava 20 itens a mais sem haver pedido nenhum novo.
  const c = await conectar()
  if (!c) return 0
  const w = await fetch(`${c.url}/rest/v1/rpc/fn_semana_atual`, {
    method: 'POST',
    headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: '{}',
  })
  const weekId = (await w.json()) as string
  const r = await rest(`v_production?select=qty&week_id=eq.${weekId}`)
  if (!r) return 0
  const linhas = (await r.json()) as { qty: number }[]
  return linhas.reduce((s, l) => s + Number(l.qty ?? 0), 0)
}

/** Quantas etiquetas de marmita a semana corrente rende, pela regra da tela:
 *  uma por marmita, menos o breakfast sem nutrição cadastrada (11/12/2026).
 *  Linha de base do teste — a semana tem pedidos de verdade. */
export async function lerEtiquetasMarmitas(): Promise<number> {
  const c = await conectar()
  if (!c) return 0
  const h = { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' }
  const w = await fetch(`${c.url}/rest/v1/rpc/fn_semana_atual`, { method: 'POST', headers: h, body: '{}' })
  const weekId = (await w.json()) as string
  const r = await fetch(`${c.url}/rest/v1/rpc/fn_etiquetas_marmitas`,
    { method: 'POST', headers: h, body: JSON.stringify({ p_week: weekId }) })
  if (!r.ok) throw new Error(`lerEtiquetasMarmitas: ${r.status} ${await r.text()}`)
  const linhas = (await r.json()) as {
    category: string | null; qty: number
    calories: unknown; protein_g: unknown; carbs_g: unknown; fat_g: unknown
  }[]
  const vazio = (v: unknown) => v === null || v === undefined || v === ''
  return linhas
    .filter((l) => !(l.category === 'breakfast'
      && [l.calories, l.protein_g, l.carbs_g, l.fat_g].every(vazio)))
    .reduce((s, l) => s + Number(l.qty ?? 0), 0)
}

/** Nutrição de um prato de teste. Sai junto com o prato (`on delete cascade`). */
export async function criarNutricaoTeste(dishId: string, sizeId: string, calories: number) {
  const r = await rest('dish_nutrition', {
    method: 'POST',
    body: JSON.stringify({ dish_id: dishId, size_id: sizeId, calories }),
    headers: { Prefer: 'return=minimal' },
  })
  if (r && !r.ok) throw new Error(`criarNutricaoTeste: ${r.status} ${await r.text()}`)
}

/** Zera o rate limit do link para um número.
 *
 *  O spec do link roda seis identificações com o mesmo telefone, que é
 *  exatamente o teto por 10 minutos — rodar duas vezes seguidas trombava no
 *  próprio limite. Usa a mesma função que a equipe usa quando um cliente liga
 *  dizendo que não consegue pedir. */
export async function liberarTentativas(chave: string) {
  const c = await conectar()
  if (!c) return
  await fetch(`${c.url}/rest/v1/rpc/fn_link_liberar_tentativas`, {
    method: 'POST',
    headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_chave: chave }),
  })
}

/** Zera o controle inteiro. O limite por IP é o que trava a suíte: uma rodada
 *  completa faz dezenas de identificações da mesma máquina, e rodar duas vezes
 *  em dez minutos estoura o teto. Mesma função que a equipe usa depois de um
 *  disparo de campanha. */
export async function limparTentativas() {
  const c = await conectar()
  if (!c) return
  const r = await fetch(`${c.url}/rest/v1/rpc/fn_link_limpar_tentativas`, {
    method: 'POST',
    headers: { apikey: c.key, Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: '{}',
  })
  // NÃO engole a falha. Esta chamada ficou quebrada em produção sem ninguém
  // saber: `delete from public_requests` sem WHERE, que o pg_safeupdate do
  // Supabase recusa com 21000. O helper chamava e seguia, e quem pagou foi um
  // teste a dez posições de distância, acusando "já tem pedido" em vez de
  // "o controle não foi limpo". Medido em 09/11/2026.
  if (!r.ok) {
    const txt = await r.text().catch(() => '')
    console.error(`limparTentativas FALHOU (${r.status}): ${txt}`)
  }
}

/** Os nomes de cliente que existem hoje no banco.
 *
 *  Serve para provar que um arquivo exportado NÃO os contém. Ler do banco em
 *  vez de inventar um nome: o que importa é que nenhum cliente REAL vaze, e a
 *  lista muda conforme a LifeBox cadastra. */
export async function nomesDeClientes(): Promise<string[]> {
  const r = await rest('customers?select=first_name,last_name')
  if (!r) return []
  const linhas = (await r.json()) as { first_name: string; last_name: string | null }[]
  return linhas
    .map((c) => `${c.first_name} ${c.last_name ?? ''}`.trim())
    .filter((n) => n.length > 2)
}

/** Skip na semana ANTERIOR à `weekId`: é o que põe a pessoa em "Aguardando
 *  seleção" na semana corrente (fn_preencher_aguardando). Mais curto que
 *  lançar um pedido numa semana que já fechou. A linha some com o cliente
 *  (customer_weeks tem ON DELETE CASCADE). */
export async function marcarSkipSemanaPassada(clienteId: string, weekId: string) {
  const r = await rest(`weeks?select=starts_on&id=eq.${weekId}`)
  const [w] = (await r!.json()) as { starts_on: string }[]
  const d = new Date(`${w.starts_on}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 7)
  const r2 = await rest(`weeks?select=id&starts_on=eq.${d.toISOString().slice(0, 10)}`)
  const [ant] = (await r2!.json()) as { id: string }[]
  if (!ant) throw new Error('a semana anterior não existe no banco — o teste precisa dela')
  const r3 = await rest('customer_weeks', {
    method: 'POST',
    body: JSON.stringify({ customer_id: clienteId, week_id: ant.id, order_status: 'skip' }),
  })
  if (!r3?.ok) throw new Error(`não gravou o Skip da semana passada: ${await r3?.text()}`)
}

/** Os pedidos do cliente na semana, para abrir a ficha pela URL e conferir
 *  que o apagar apagou de verdade. */
export async function pedidosDoCliente(clienteId: string): Promise<{ id: string; code: string }[]> {
  const r = await rest(`orders?select=id,code&customer_id=eq.${clienteId}&order=created_at`)
  return r ? ((await r.json()) as { id: string; code: string }[]) : []
}

/** A linha do pedido como o banco a guardou — para conferir o EFEITO de uma
 *  ação de tela, não só a mensagem que ela mostrou. */
export async function lerPedido(orderId: string) {
  const r = await rest(`orders?select=id,code,total_cents,commercial_value_cents,payment_status,`
    + `paid_amount_cents,total_override_at,total_override_reason,edited_at,`
    + `coupon_code,discount_cents,discount_reason&id=eq.${orderId}`)
  const [o] = r ? ((await r.json()) as {
    id: string; code: string; total_cents: number; commercial_value_cents: number
    payment_status: string; paid_amount_cents: number
    total_override_at: string | null; total_override_reason: string | null; edited_at: string | null
    coupon_code: string | null; discount_cents: number; discount_reason: string | null
  }[]) : []
  return o ?? null
}

/** Marca o pedido como pago, do jeito que a tela faz (sem paid_amount). */
export async function marcarPago(orderId: string) {
  const r = await rest(`orders?id=eq.${orderId}`, {
    method: 'PATCH',
    body: JSON.stringify({ payment_status: 'confirmado', confirmed_at: new Date().toISOString(),
                           confirmed_by_kind: 'user' }),
    headers: { Prefer: 'return=representation' },
  })
  const linhas = r ? ((await r.json()) as unknown[]) : []
  if (linhas.length !== 1) throw new Error(`marcarPago: ${linhas.length} linhas atualizadas`)
}

/** A semana que o link mostra agora, pela mesma função do anon. `aberto`
 *  falso = passou do cutoff, e o link só mostra "encerrado". */
export async function lerSemanaLink(): Promise<{ iso_code: string; aberto: boolean } | null> {
  const r = await rest('rpc/fn_link_semana', { method: 'POST', body: '{}' })
  if (!r?.ok) throw new Error(`fn_link_semana: ${r?.status} ${await r?.text()}`)
  return r.json()
}

/** O cadastro como está no banco — para conferir o EFEITO de uma edição. */
export async function lerCliente(id: string) {
  const r = await rest(`customers?id=eq.${id}&select=route_id,delivery_notes,kitchen_notes,office_notes`)
  if (!r?.ok) throw new Error(`customers: ${r?.status}`)
  const [c] = (await r.json()) as {
    route_id: string | null; delivery_notes: string | null
    kitchen_notes: string | null; office_notes: string | null
  }[]
  return c ?? null
}
