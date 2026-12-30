/* Envios automáticos (CRM, etapa 3): o que a tela calcula sem perguntar ao
 * banco. Sem React, para o teste unitário alcançar.
 *
 * Quem decide quem recebe, o texto e a hora é o servidor (fn_envio_*). Daqui
 * sai só o que a tela mostra: rótulos, a lista de variáveis de cada rotina e
 * a estimativa de quanto tempo uma rodada leva no ritmo cadastrado. */

export type RotinaKey = 'menu' | 'lembrete' | 'ultimo_dia' | 'cobranca'

export type Ritmo = {
  atraso_min_seg: number
  atraso_max_seg: number
  lote: number
  pausa_min: number
  inicio: string
  fim: string
}

export const ROTINAS: { key: RotinaKey; titulo: string; icone: string; descricao: string }[] = [
  { key: 'menu', titulo: 'Menu da semana', icone: '📋',
    descricao: 'O link do cardápio para quem está em Aguardando seleção.' },
  { key: 'lembrete', titulo: 'Lembrete de escolher os pratos', icone: '⏰',
    descricao: 'Para quem ainda não escolheu. Use um texto diferente do de segunda.' },
  { key: 'ultimo_dia', titulo: 'Último dia', icone: '🔔',
    descricao: 'No dia do fechamento, com o prazo em destaque. Ligado, ele toma o lugar do lembrete nesse dia.' },
  { key: 'cobranca', titulo: 'Cobrança', icone: '💳',
    descricao: 'A equipe manda, pela Semana, para os pedidos aguardando pagamento. Não sai sozinha.' },
]

export const tituloDa = (k: string) => ROTINAS.find((r) => r.key === k)?.titulo ?? k

const DA_SELECAO = [
  { chave: 'nome', rotulo: 'Primeiro nome' },
  { chave: 'link_cardapio', rotulo: 'Link do cardápio' },
  { chave: 'link_pedido', rotulo: 'Link do pedido' },
  { chave: 'fechamento', rotulo: 'Quando fecha' },
  { chave: 'data_entrega', rotulo: 'Dia da entrega' },
  { chave: 'semana', rotulo: 'Semana' },
]
const DA_COBRANCA = [
  { chave: 'nome', rotulo: 'Primeiro nome' },
  { chave: 'numero_pedido', rotulo: 'Número do pedido' },
  { chave: 'valor', rotulo: 'Valor a pagar' },
  { chave: 'total', rotulo: 'Total do pedido' },
  { chave: 'forma_pagamento', rotulo: 'Forma de pagamento' },
  { chave: 'instrucoes_pagamento', rotulo: 'Como pagar' },
  { chave: 'link_pagamento', rotulo: 'Link de pagamento' },
  { chave: 'data_entrega', rotulo: 'Dia da entrega' },
  { chave: 'semana', rotulo: 'Semana' },
]

/** As variáveis que a rotina aceita (a mesma lista de
 *  fn_envio_variaveis_aceitas, que é quem recusa de verdade). */
export const variaveisDa = (k: RotinaKey) => (k === 'cobranca' ? DA_COBRANCA : DA_SELECAO)

export const chavesDoTexto = (t: string) =>
  [...new Set([...t.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]))].sort()

/** Variável escrita errado iria crua para o cliente, com chave e tudo. */
export const variaveisDesconhecidas = (k: RotinaKey, t: string) =>
  chavesDoTexto(t).filter((c) => !variaveisDa(k).some((v) => v.chave === c))

export const DIAS = [
  { n: 1, curto: 'seg' }, { n: 2, curto: 'ter' }, { n: 3, curto: 'qua' }, { n: 4, curto: 'qui' },
  { n: 5, curto: 'sex' }, { n: 6, curto: 'sáb' }, { n: 7, curto: 'dom' },
]

/** "seg", "ter, qua e qui". */
export function rotuloDosDias(dias: number[]): string {
  const nomes = DIAS.filter((d) => dias.includes(d.n)).map((d) => d.curto)
  if (nomes.length <= 1) return nomes[0] ?? ''
  return `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`
}

/** Quando a rotina roda, em uma frase. */
export function quandoRoda(k: RotinaKey, dias: number[], hora: string): string {
  const h = hora.slice(0, 5)
  if (k === 'cobranca') return 'Quando a equipe manda, pela Semana'
  if (k === 'ultimo_dia') return `No dia do fechamento, a partir das ${h}`
  if (dias.length === 0) return 'Nenhum dia escolhido'
  return `${dias.length === 7 ? 'Todo dia' : rotuloDosDias(dias)}, a partir das ${h}`
}

/** Quanto tempo uma rodada de N pessoas leva, em média, no ritmo dado. A
 *  primeira sai logo; depois, um intervalo médio entre cada uma, e uma pausa
 *  a cada lote completo que ainda tem gente depois. */
export function duracaoEstimadaMin(n: number, r: Ritmo): number {
  if (n <= 1) return 0
  const medioSeg = (r.atraso_min_seg + r.atraso_max_seg) / 2
  const pausas = Math.floor((n - 1) / Math.max(r.lote, 1))
  return Math.round(((n - 1) * medioSeg) / 60 + pausas * r.pausa_min)
}

export const rotuloDuracao = (min: number) =>
  min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`

const emMinutos = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + (m || 0)
}

/** Começando às `hhmm`, a rodada termina antes do fim da janela? O que
 *  passar do fim não sai (fn_envio_tick cancela), e a tela avisa antes. */
export function cabeNaJanela(comeco: string, n: number, r: Ritmo): boolean {
  return emMinutos(comeco) + duracaoEstimadaMin(n, r) < emMinutos(r.fim)
}

export const STATUS_ITEM: Record<string, string> = {
  na_fila: 'Na fila',
  enviado: 'Enviada',
  pulado: 'Ficou de fora',
  cancelado: 'Não saiu',
  falhou: 'Falhou',
}

export type ItemResumo = { status: string; mensagem?: { status: string } | null }

/** Os números de uma rodada. "Falhou" é o envio que a Evolution recusou,
 *  que só se sabe pela mensagem. */
export function resumoDaRodada(itens: ItemResumo[]) {
  const r = { total: itens.length, fila: 0, enviadas: 0, falhas: 0, fora: 0, naoSairam: 0 }
  for (const i of itens) {
    if (i.status === 'na_fila') r.fila++
    else if (i.status === 'pulado') r.fora++
    else if (i.status === 'cancelado') r.naoSairam++
    else if (i.status === 'falhou' || i.mensagem?.status === 'falhou') r.falhas++
    else if (i.status === 'enviado') r.enviadas++
  }
  return r
}

/** O relógio do n8n bate a cada minuto. Mais de 5 sem bater, com gente na
 *  fila, é o relógio parado, não a fila. */
export function relogioParado(ultimo: string | null, agora: Date, haFila: boolean): boolean {
  if (!haFila) return false
  if (!ultimo) return true
  return agora.getTime() - new Date(ultimo).getTime() > 5 * 60_000
}
