/* Datas de calendário (coluna `date`, 'YYYY-MM-DD').
 *
 * `new Date('2026-12-13')` é MEIA-NOITE EM UTC, e em Boston isso ainda é dia
 * 12 às 19h: a tela dizia "entrega dom 12/12" para um domingo 13 — um sábado
 * (visto em 11/12/2026, na Produção e na Montagem). Data sem hora se monta
 * pelas partes, no dia que está escrito. */

export function dataDoDia(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(a, m - 1, d).toLocaleDateString('pt-BR')
}

/** Hoje no fuso da OPERAÇÃO, não no do navegador: quem abre de São Paulo
 *  às 23h de domingo já está na segunda, e Boston ainda não. */
function hojeNaOperacao(): { a: number; m: number; d: number } {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const v = (t: string) => Number(p.find((x) => x.type === t)!.value)
  return { a: v('year'), m: v('month'), d: v('day') }
}

/** 'YYYY-MM-DD' de hoje, no fuso da operação. */
export function hojeIso(): string {
  const { a, m, d } = hojeNaOperacao()
  return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** Dia da semana de 'YYYY-MM-DD', de 1 (segunda) a 7 (domingo), como a semana ISO. */
export function diaDaSemana(iso: string): number {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay() || 7
}

/** Período do calendário de hoje, no formato das chaves do Overview:
 *  '2026-W50' (semana ISO, começa na segunda), '2026-12', '2026'. */
export function periodoDeHoje(tipo: 'week' | 'month' | 'year'): string {
  const { a, m, d } = hojeNaOperacao()
  if (tipo === 'year') return String(a)
  if (tipo === 'month') return `${a}-${String(m).padStart(2, '0')}`
  return semanaIso(a, m, d)
}

/** '2026-W50'. A quinta-feira da semana decide o ano: 01/01/2027 é sexta e
 *  ainda é 2026-W53 (2026 tem 53 semanas). */
export function semanaIso(a: number, m: number, d: number): string {
  const dia = new Date(Date.UTC(a, m - 1, d))
  const dow = dia.getUTCDay() || 7
  dia.setUTCDate(dia.getUTCDate() + 4 - dow)
  const anoIso = dia.getUTCFullYear()
  const semana = Math.ceil(((dia.getTime() - Date.UTC(anoIso, 0, 1)) / 86400000 + 1) / 7)
  return `${anoIso}-W${String(semana).padStart(2, '0')}`
}

/** 'YYYY-MM-DD' + n dias, pelo calendário (UTC só para a conta, que não tem
 *  horário de verão no meio). n negativo volta. */
export function somarDias(iso: string, n: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  const dia = new Date(Date.UTC(a, m - 1, d + n))
  return dia.toISOString().slice(0, 10)
}

/** A semana ISO de 'YYYY-MM-DD'. */
export function semanaIsoDe(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  return semanaIso(a, m, d)
}
