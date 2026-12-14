import { montarCSV } from '../../lib/csv'
import { formatarTelefone } from '../../lib/telefone'
import type { ParadaMontagem } from './api'
import { blocosDaSacola } from './ordem'

/* A folha da Montagem em planilha (pedido da cliente, 11/12/2026).
 *
 * Sai a semana INTEIRA, todas as rotas, com a coluna Rota na frente: a tela
 * mostra uma rota por vez, mas quem organiza o domingo divide e redistribui
 * paradas entre motoristas, e para isso precisa ver tudo junto — o filtro do
 * Excel separa por rota em um clique.
 *
 * Mesma ordem da tela (rota a rota, e dentro dela a ordem do trajeto) e mesmo
 * recorte de cada folha: a do driver não leva o pedido, a da cozinha não leva
 * endereço nem bag. Arquivo é caminho por onde dado SAI; a regra que vale
 * para quem olha a folha vale para quem a baixa. */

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

export function planilhaMontagem(
  paradas: ParadaMontagem[],
  abas: string[],
  visao: VisaoMontagem,
  coletar: (p: ParadaMontagem) => number,
): string {
  const linhas: unknown[][] = []
  for (const aba of abas) {
    const daAba = paradas.filter((p) => abaDaParada(p) === aba)
    daAba.forEach((p, i) => {
      const pickup = p.fulfillment === 'pickup'
      if (visao === 'driver') {
        linhas.push([
          aba, i + 1, p.cliente, formatarTelefone(p.telefone),
          pickup ? 'Retira na cozinha' : (p.endereco ?? ''),
          pickup ? '' : (p.cidade ?? ''),
          pickup ? '' : (p.zip ?? ''),
          p.montado ? 'Sim' : '',
          pickup ? '' : p.bag_qty,
          p.gelo ? 'Sim' : '',
          pickup ? '' : (coletar(p) || ''),
          p.entregar_com ?? '',
          p.delivery_notes ?? '',
        ])
      } else {
        linhas.push([
          aba, i + 1, p.cliente, p.code, p.plano ?? '', p.size ?? '',
          // os blocos da folha, numa célula: "5 MEALS SMALL: 3 Carne…, 2 Frango…"
          blocosDaSacola(p.pratos)
            .map((b) => `${b.titulo}: ${b.linhas.map((l) => `${l.qty} ${l.nome}`).join(', ')}`)
            .join(' | '),
          p.adicionais,
          [p.office_notes, p.observacao].filter(Boolean).join(' · '),
        ])
      }
    })
  }
  const cabecalho = visao === 'driver'
    ? ['Rota', 'Nº', 'Cliente', 'Telefone', 'Endereço', 'Cidade', 'ZIP',
       'Montado', 'Bags', 'Gelo', 'Coletar', 'Entregar junto com', 'Notas de entrega']
    : ['Rota', 'Nº', 'Cliente', 'Pedido', 'Plano', 'Tamanho', 'Pratos',
       'Adicionais', 'Notas do pedido']
  return montarCSV(cabecalho, linhas)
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
