/* Etiquetas de impressão — as regras, separadas do desenho para dar teste.
 *
 * Pedido da cliente, 08/12/2026: "um botão que abre a etiqueta de todos os
 * pratos para imprimir". Dois papéis Avery, nos modelos que ela mandou:
 *
 *   marmita  4×2"      10 por folha  (2 colunas × 5)   uma por MARMITA
 *   bag      2⅝×1"     30 por folha  (3 colunas × 10)  uma por BAG
 *
 * A etiqueta vai para a mão do cliente, então sai em inglês, como o site —
 * inclusive o nome do prato (pedido da cliente, 13/12/2026), que é o
 * `name_en` do cadastro. O `name_snapshot` em português continua sendo o da
 * folha da cozinha (§5.5); sem nome em inglês cadastrado, a etiqueta usa ele
 * em vez de sair sem nome. */

// ------------------------------------------------------------------ geometria

/** Geometria de uma folha Avery, em polegadas. Papel US Letter, 8½×11". */
export type Geometria = {
  colunas: number
  linhas: number
  largura: number
  altura: number
  margemTopo: number
  margemLado: number
  vaoColuna: number
  vaoLinha: number
}

/** 4×2", 10 por folha — família 5163/5263/8163. Medidas da Avery: ½" em
 *  cima e embaixo, 5/32" nas laterais, 3/16" entre colunas, sem vão entre
 *  linhas. A conta fecha: 2×4 + 3/16 + 2×5/32 = 8½ e 5×2 + 2×½ = 11. */
export const AVERY_MARMITA: Geometria = {
  colunas: 2, linhas: 5, largura: 4, altura: 2,
  margemTopo: 0.5, margemLado: 0.15625, vaoColuna: 0.1875, vaoLinha: 0,
}

/** 2⅝×1", 30 por folha — família 5160. Medidas que a cliente mandou: 3/16"
 *  nas laterais, ½" em cima e embaixo, ⅛" entre colunas, sem vão entre
 *  linhas. 3×2⅝ + 2×⅛ + 2×3/16 = 8½ e 10×1 + 2×½ = 11. */
export const AVERY_BAG: Geometria = {
  colunas: 3, linhas: 10, largura: 2.625, altura: 1,
  margemTopo: 0.5, margemLado: 0.1875, vaoColuna: 0.125, vaoLinha: 0,
}

export const porFolha = (g: Geometria) => g.colunas * g.linhas

/** Posição da etiqueta `i` (0-based, dentro da folha), em polegadas. */
export function posicao(g: Geometria, i: number) {
  const col = i % g.colunas
  const lin = Math.floor(i / g.colunas)
  return {
    x: g.margemLado + col * (g.largura + g.vaoColuna),
    y: g.margemTopo + lin * (g.altura + g.vaoLinha),
  }
}

/** Distribui as etiquetas em folhas. `inicio` (1-based) pula as posições já
 *  usadas da PRIMEIRA folha: a folha Avery meio gasta volta para a impressora,
 *  e sem isso a sobra vira lixo toda semana. Posição pulada vira `null`. */
export function paginar<T>(itens: T[], g: Geometria, inicio = 1): (T | null)[][] {
  const n = porFolha(g)
  const pular = Math.min(Math.max(Math.trunc(inicio) || 1, 1), n) - 1
  const todos: (T | null)[] = [...Array<null>(pular).fill(null), ...itens]
  const folhas: (T | null)[][] = []
  for (let i = 0; i < todos.length; i += n) folhas.push(todos.slice(i, i + n))
  return itens.length ? folhas : []
}

// ------------------------------------------------------------------- marmita

/** Uma linha de `fn_etiquetas_marmitas`: prato × tamanho, já sem cancelado.
 *  Macro vem `numeric` do Postgres — o PostgREST pode mandar número ou texto,
 *  e NULO é "não cadastrado", que é diferente de zero. */
export type LinhaEtiqueta = {
  dish_name: string
  category: string | null
  size_code: string | null
  size_position: number | null
  menu_position: number
  qty: number
  calories: number | string | null
  protein_g: number | string | null
  carbs_g: number | string | null
  fat_g: number | string | null
  /** `dishes.name_en` (migration 20261213100000); nulo sem tradução */
  dish_name_en?: string | null
}

export type Campo = { valor: string; rotulo: string }

export type EtiquetaMarmita = {
  prato: string
  /** texto do canto, ao lado do selo do tamanho */
  categoria: string
  size: string | null
  campos: Campo[]
  /** "Heating instructions" — só em refeição; breakfast não leva */
  aquecer: boolean
}

/** Os 8 modelos da cliente são Classic e Breakfast. O Menu Brasileiro é
 *  refeição que se esquenta, então sai no desenho do Classic, com o nome do
 *  menu no canto. Ver DECISOES-ABERTAS item 22. */
const CATEGORIA: Record<string, string> = {
  classico: 'Classic',
  brasileiro: 'Brazilian',
  breakfast: 'Breakfast',
}

/** Ordem da folha: o menu como a cozinha monta (clássico, brasileiro,
 *  breakfast), e dentro dele a ordem do menu da semana — a mesma da folha de
 *  produção, para quem cola não ter de caçar a marmita na bancada. */
const ORDEM_CATEGORIA = ['classico', 'brasileiro', 'breakfast']

/** Número como foi cadastrado: 38.1 fica 38.1, 45.0 vira 45. Nunca arredonda
 *  para inteiro — a planilha da cliente tem 4,5 g, e cortar é mudar o dado. */
export function fmtNumero(v: number | string): string {
  const n = Number(v)
  if (!Number.isFinite(n)) return String(v)
  return n.toLocaleString('en-US', { maximumFractionDigits: 2, useGrouping: false })
}

/** A faixa de nutrição. Regras da cliente (08/12/2026):
 *  - ordem fixa Calories, Protein, Carbs, Fat;
 *  - campo sem cadastro SAI, e os outros se redistribuem — por isso existem
 *    os modelos de 3 campos (sem Fat) e a faixa some se não sobrar nenhum;
 *  - "0 g" só aparece quando zero foi CADASTRADO. Nulo não é zero: imprimir
 *    "0 g Fat" para um prato sem dado afirmaria uma coisa que ninguém mediu. */
export function camposNutricao(l: Pick<LinhaEtiqueta,
  'calories' | 'protein_g' | 'carbs_g' | 'fat_g'>): Campo[] {
  const vazio = (v: unknown) => v === null || v === undefined || v === ''
  const campos: Campo[] = []
  if (!vazio(l.calories))  campos.push({ valor: fmtNumero(l.calories!),         rotulo: 'Calories' })
  if (!vazio(l.protein_g)) campos.push({ valor: `${fmtNumero(l.protein_g!)} g`, rotulo: 'Protein' })
  if (!vazio(l.carbs_g))   campos.push({ valor: `${fmtNumero(l.carbs_g!)} g`,   rotulo: 'Carbs' })
  if (!vazio(l.fat_g))     campos.push({ valor: `${fmtNumero(l.fat_g!)} g`,     rotulo: 'Fat' })
  return campos
}

/** Uma etiqueta por marmita, na ordem da bancada. */
export function etiquetasMarmitas(linhas: LinhaEtiqueta[]): EtiquetaMarmita[] {
  const ordemCat = (c: string | null) => {
    const i = ORDEM_CATEGORIA.indexOf(c ?? 'classico')
    return i < 0 ? ORDEM_CATEGORIA.length : i
  }
  const ordenadas = [...linhas].sort((a, b) =>
    ordemCat(a.category) - ordemCat(b.category)
    || a.menu_position - b.menu_position
    || a.dish_name.localeCompare(b.dish_name)
    || (a.size_position ?? 0) - (b.size_position ?? 0))

  const saida: EtiquetaMarmita[] = []
  for (const l of ordenadas) {
    const cat = l.category ?? 'classico'
    const campos = camposNutricao(l)
    // Breakfast SEM nutrição cadastrada não leva etiqueta (pedido da cliente,
    // 11/12/2026): sem a faixa e sem instrução de aquecer, a etiqueta só
    // repetiria o nome que já está na embalagem. Refeição continua levando —
    // ela tem o "Heating instructions".
    if (cat === 'breakfast' && campos.length === 0) continue
    const e: EtiquetaMarmita = {
      prato: l.dish_name_en || l.dish_name,
      categoria: CATEGORIA[cat] ?? cat,
      size: l.size_code,
      campos,
      aquecer: cat !== 'breakfast',
    }
    for (let i = 0; i < l.qty; i++) saida.push(e)
  }
  return saida
}

// ----------------------------------------------------------------------- bag

export type LinhaBag = { texto: string; size: string | null }

export type EtiquetaBag = {
  cliente: string
  linhas: LinhaBag[]
  /** "1/2", "2/2" — só quando o pedido vai em mais de uma bag */
  bag: { n: number; de: number } | null
  /** número da parada na rota, o "#" da Montagem (reunião de 14/12/2026):
   *  ao lado do nome, para a sacola casar com a linha da folha do driver */
  seq: number | null
}

/** Uma etiqueta POR BAG (confirmado pela cliente, 08/12/2026), cada uma com o
 *  conteúdo do pedido inteiro e a numeração "1/2", "2/2". Sem o número, duas
 *  etiquetas iguais na mesma porta se leem como pedido duplicado, e quem
 *  entrega não sabe que falta uma sacola.
 *
 *  `bag_qty` é o da folha de Montagem (padrão 1). Pedido com 0 — pick-up, ou
 *  quem não usa bag térmica — ainda sai em ALGUMA sacola e precisa de nome,
 *  então leva uma etiqueta, sem numeração. */
export function etiquetasPorBag(
  cliente: string, linhas: LinhaBag[], bagQty: number, seq: number | null = null,
): EtiquetaBag[] {
  const de = Math.max(Math.trunc(bagQty) || 0, 1)
  return Array.from({ length: de }, (_, i) => ({
    cliente, linhas, bag: de > 1 ? { n: i + 1, de } : null, seq,
  }))
}

type PratoDaBag = { qty: number; size: string | null; categoria: string | null }

/** O que vai escrito na etiqueta da sacola: "5 MEALS [L]", "2 BREAKFAST [S]",
 *  "3 DETOX JUICES". Refeição inclui o Menu Brasileiro — para quem confere a
 *  sacola, é marmita do mesmo jeito.
 *
 *  Uma linha por TAMANHO: o Personalizado mistura Small e Large no mesmo
 *  pedido (§5.3), e "6 MEALS" com um selo só esconderia isso de quem fecha a
 *  sacola. A ordem dos tamanhos é a do catálogo (`ordemTamanhos`), nunca a
 *  alfabética, que poria Large antes de Small. */
export function linhasDaBag(
  pratos: PratoDaBag[],
  adicionais: { qty: number; nome: string }[],
  ordemTamanhos: string[],
): LinhaBag[] {
  const somar = (breakfast: boolean) => {
    const porTamanho = new Map<string | null, number>()
    for (const p of pratos) {
      if ((p.categoria === 'breakfast') !== breakfast) continue
      porTamanho.set(p.size, (porTamanho.get(p.size) ?? 0) + p.qty)
    }
    const pos = (s: string | null) => {
      const i = s === null ? -1 : ordemTamanhos.indexOf(s)
      return i < 0 ? ordemTamanhos.length : i
    }
    return [...porTamanho.entries()].sort((a, b) => pos(a[0]) - pos(b[0]))
  }

  const linhas: LinhaBag[] = []
  for (const [size, n] of somar(false)) {
    linhas.push({ texto: `${n} ${n === 1 ? 'MEAL' : 'MEALS'}`, size })
  }
  for (const [size, n] of somar(true)) {
    linhas.push({ texto: `${n} BREAKFAST`, size })
  }
  for (const a of adicionais) {
    linhas.push({ texto: textoAdicional(a.qty, a.nome), size: null })
  }
  return linhas
}

/** "3 DETOX JUICES" — quantidade na frente do nome. Mas quando o nome já
 *  começa com número ("5 Juices", o pacote), grudar a quantidade dá
 *  "1 5 JUICES", que se lê como 15 (visto na tela da cliente, 08/12/2026).
 *  Um pacote sai só com o nome; mais de um leva "2 ×". */
export function textoAdicional(qty: number, nome: string): string {
  const n = nome.toUpperCase()
  if (!/^\d/.test(n)) return `${qty} ${n}`
  return qty === 1 ? n : `${qty} × ${n}`
}
