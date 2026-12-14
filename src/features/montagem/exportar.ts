import type { Celula, OpcoesXlsx, Trecho } from '../../lib/xlsx'
import { formatarTelefone } from '../../lib/telefone'
import type { ParadaMontagem } from './api'
import { blocosDaSacola } from './ordem'

/* A folha da Montagem em planilha, no MODELO da cliente (reunião de
 * 14/12/2026, com a planilha "W49" dela).
 *
 * Uma rota por arquivo — a que está aberta na tela. Até 14/12 saía a semana
 * inteira com a coluna Rota na frente; ela abriu a planilha e as rotas
 * vieram juntas mesmo com uma só selecionada, e não é assim que a equipe
 * trabalha: cada rota é uma folha, de um motorista.
 *
 * As colunas são as da planilha dela, com os rótulos dela: Nº, Customer,
 * Phone, Address, City, ORDER, DELIVERY & PICK UP NOTES, BAG, ICE. Título com
 * o nome da rota, cabeçalho preto, o pedido em blocos por tamanho com a cor
 * de cada um (Large laranja, Medium azul, Small preto, Brasileiro verde, kit
 * rosa) e a nota com fundo laranja. Sem ZIP e sem Montado, que o modelo não
 * tem. */

export type VisaoMontagem = 'cozinha' | 'driver'

/** A aba em que a parada aparece na tela. */
export const abaDaParada = (p: ParadaMontagem) =>
  p.fulfillment === 'pickup' ? 'Pick-up' : (p.rota ?? 'Sem rota')

/** As abas da Montagem: as rotas em ordem alfabética e o pick-up no fim. A
 *  mesma lista serve à etiqueta das bags, que numera a parada igual à folha. */
export function abasDaMontagem(paradas: ParadaMontagem[]): string[] {
  const rotas = [...new Set(paradas.filter((p) => p.fulfillment === 'delivery')
    .map(abaDaParada))].sort()
  const temPickup = paradas.some((p) => p.fulfillment === 'pickup')
  return [...rotas, ...(temPickup ? ['Pick-up'] : [])]
}

/** As paradas na ordem da folha — aba a aba, e dentro dela a do trajeto —,
 *  cada uma com o número que tem na tela (o "#", que recomeça em cada rota). */
export function paradasNumeradas(paradas: ParadaMontagem[], abas = abasDaMontagem(paradas)) {
  return abas.flatMap((aba) => paradas
    .filter((p) => abaDaParada(p) === aba)
    .map((p, i) => ({ p, aba, n: i + 1 })))
}

/** Cores da planilha dela, RRGGBB. */
export const COR_PLANILHA = {
  large: 'FF6D01', medium: '4285F4', brasileiro: '34A853', kit: 'D30D67',
  nota: 'FF9900', cabecalho: '000000',
} as const

/** A cor de um bloco do pedido: verde ganha do tamanho, como na tela. */
export function corDoBlocoPlanilha(categoria: string, tamanho: string | null): string | undefined {
  if (categoria === 'brasileiro') return COR_PLANILHA.brasileiro
  if (tamanho === 'L') return COR_PLANILHA.large
  if (tamanho === 'M') return COR_PLANILHA.medium
  return undefined
}

/** O pedido numa célula, como ela escreve: o título do bloco e embaixo um
 *  prato por linha, a quantidade na frente. Cada bloco na cor dele. */
export function pedidoEmTrechos(p: ParadaMontagem): Trecho[] {
  const trechos: Trecho[] = []
  const quebra = () => { if (trechos.length) trechos.push({ texto: '\n' }) }
  for (const b of blocosDaSacola(p.pratos)) {
    const cor = corDoBlocoPlanilha(b.categoria, b.tamanho_codigo)
    quebra()
    trechos.push({ texto: b.titulo, cor, negrito: true })
    for (const l of b.linhas) trechos.push({ texto: `\n${l.qty}      ${l.nome}`, cor })
  }
  for (const a of p.adicionaisLista) {
    quebra()
    trechos.push({ texto: `${a.qty} ${a.nome.toUpperCase()}`, cor: COR_PLANILHA.kit, negrito: true })
  }
  return trechos
}

export const LARGURAS_FOLHA = [5, 20, 15, 22, 13, 70, 30, 6, 6]

export function planilhaFolha(paradas: ParadaMontagem[], aba: string) {
  const negrito = { negrito: true, tamanho: 12 }
  const cab = { negrito: true, cor: 'FFFFFF', fundo: COR_PLANILHA.cabecalho }
  const quebra = { quebra: true }
  const linhas: Celula[][] = [
    [{ texto: aba.toUpperCase(), estilo: negrito }],
    ['Nº', 'Customer', 'Phone', 'Address', 'City', 'ORDER', 'DELIVERY & PICK UP NOTES', 'BAG', 'ICE']
      .map((t) => ({ texto: t, estilo: cab })),
  ]
  const alturas: (number | undefined)[] = [undefined, undefined]
  paradas.filter((p) => abaDaParada(p) === aba).forEach((p, i) => {
    const nota = [p.delivery_notes, p.observacao].filter(Boolean).join('\n')
    const pedido = pedidoEmTrechos(p)
    // quantas linhas a célula mais alta ocupa: o pedido conta as quebras, a
    // nota e o endereço quebram também pela largura da coluna
    const nLinhas = Math.max(1,
      pedido.map((t) => t.texto).join('').split('\n').length,
      Math.ceil(nota.length / 32) + (nota.match(/\n/g)?.length ?? 0),
      Math.ceil((p.endereco ?? '').length / 22) + ((p.endereco ?? '').match(/\n/g)?.length ?? 0))
    alturas.push(nLinhas * 15)
    linhas.push([
      { numero: i + 1, estilo: { negrito: true } },
      p.cliente,
      formatarTelefone(p.telefone),
      { texto: p.endereco ?? '', estilo: quebra },
      p.cidade ?? '',
      { trechos: pedido, estilo: quebra },
      nota ? { texto: nota, estilo: { quebra: true, fundo: COR_PLANILHA.nota } } : '',
      p.fulfillment === 'pickup' ? '' : p.bag_qty,
      p.gelo ? 'x' : '',
    ])
  })
  return { linhas, opcoes: { larguras: LARGURAS_FOLHA, mesclar: ['A1:F1'], alturas } satisfies OpcoesXlsx }
}

// ------------------------------------------------- programa de rota (13/12)

export type EnderecoCozinha = { street: string; city: string }

/** A planilha que a LifeBox sobe no programa de rota, no modelo que ela mandou
 *  ("MY ROTE - RASCUNHO", 13/12/2026): SEM cabeçalho; nome, telefone,
 *  endereço, cidade, e a primeira linha é a COZINHA, o ponto de saída, escrita
 *  como no modelo ("COZINHA", "TELEFONE", rua, cidade).
 *
 *  Depois das quatro, as NOTAS de entrega e as BAGS (reunião de 14/12/2026,
 *  com a planilha dela de exemplo): o motorista lê as duas na porta. As quatro
 *  primeiras ficam onde estavam, que é o que o programa de rota lê; ZIP, gelo e
 *  coletar continuam fora, como no modelo. Uma rota por arquivo, porque cada
 *  rota é uma viagem no programa; na ordem do trajeto da tela. Sem endereço da
 *  cozinha cadastrado, a linha dela sai — melhor que uma linha vazia que o
 *  programa leria como parada. */
export function planilhaRota(
  paradas: ParadaMontagem[], cozinha: EnderecoCozinha | null,
): string[][] {
  const linhas: string[][] = []
  if (cozinha?.street) linhas.push(['COZINHA', 'TELEFONE', cozinha.street, cozinha.city ?? ''])
  for (const p of paradas) {
    if (p.fulfillment !== 'delivery') continue
    linhas.push([
      p.cliente, formatarTelefone(p.telefone), p.endereco ?? '', p.cidade ?? '',
      p.delivery_notes ?? '', String(p.bag_qty),
    ])
  }
  return linhas
}
