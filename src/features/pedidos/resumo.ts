/** Pratos do pedido em blocos por categoria e tamanho (pedido da cliente,
 *  10/12/2026). É o formato da planilha da LifeBox e o mesmo de
 *  `fn_resumo_pedido`, que monta a mensagem do WhatsApp: a equipe confere a
 *  ficha contra a conversa, então as duas têm de ter a mesma cara.
 *
 *  Sem o tamanho na linha, um Personalizado com Small e Large virava uma lista
 *  em que não dava para saber qual prato era de qual porção. */

export type ItemResumo = {
  qty: number
  name_snapshot: string
  category_snapshot: string | null
  position: number | null
  tamanho: string | null
  tamanho_codigo: string | null
  tamanho_posicao: number | null
}

export type BlocoPratos = {
  categoria: string
  tamanho: string | null
  tamanho_codigo: string | null
  total: number
  titulo: string
  linhas: { qty: number; nome: string }[]
}

const ORDEM_CATEGORIA: Record<string, number> = { classico: 1, brasileiro: 2, breakfast: 3 }

export function blocosDePratos(itens: ItemResumo[]): BlocoPratos[] {
  const mapa = new Map<string, BlocoPratos & { ordem: number; pos: number }>()
  const ordenados = itens.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
  for (const i of ordenados) {
    const cat = i.category_snapshot ?? 'classico'
    const chave = `${cat}|${i.tamanho ?? ''}`
    let b = mapa.get(chave)
    if (!b) {
      b = {
        categoria: cat,
        tamanho: i.tamanho,
        tamanho_codigo: i.tamanho_codigo,
        total: 0,
        titulo: '',
        linhas: [],
        ordem: ORDEM_CATEGORIA[cat] ?? 9,
        pos: i.tamanho_posicao ?? 999,
      }
      mapa.set(chave, b)
    }
    b.total += i.qty
    b.linhas.push({ qty: i.qty, nome: i.name_snapshot })
  }
  return [...mapa.values()]
    .sort((a, b) => a.ordem - b.ordem || a.pos - b.pos)
    .map(({ ordem: _o, pos: _p, ...b }) => ({
      ...b,
      titulo: [
        b.total,
        b.categoria === 'breakfast' ? 'BREAKFAST' : 'MEALS',
        b.tamanho?.toUpperCase(),
        b.categoria === 'brasileiro' ? '(BRASILEIRO)' : null,
      ].filter(Boolean).join(' '),
    }))
}
