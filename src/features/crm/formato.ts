import { diaDaSemana, somarDias } from '../../lib/datas'
import { formatarTelefone } from '../../lib/telefone'

/* Regras de exibição do CRM (etapa 2), sem React e sem banco: é o que os
 * testes unitários prendem. Datas são 'YYYY-MM-DD' no fuso da operação. */

const DIAS = ['', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']

/** 'qui 17/04', ou Hoje / Amanhã / Ontem perto de hoje. */
export function rotuloDoDia(iso: string, hoje: string): string {
  if (iso === hoje) return 'Hoje'
  if (iso === somarDias(hoje, 1)) return 'Amanhã'
  if (iso === somarDias(hoje, -1)) return 'Ontem'
  const [, m, d] = iso.split('-')
  return `${DIAS[diaDaSemana(iso)]} ${d}/${m}`
}

/** '10:30:00' → '10:30'. */
export const horaCurta = (t: string | null | undefined) => (t ? t.slice(0, 5) : '')

/** O próximo dia `alvo` (1 = segunda … 7 = domingo) DEPOIS de hoje. */
export function proximo(alvo: number, hoje: string): string {
  const dias = ((alvo - diaDaSemana(hoje) + 7) % 7) || 7
  return somarDias(hoje, dias)
}

/** Os atalhos do formulário. "Até quinta eu decido" é o caso que o documento
 *  da cliente cita, por isso a quinta tem botão próprio. */
export function sugestoesDeData(hoje: string): { rotulo: string; data: string }[] {
  return [
    { rotulo: 'Amanhã', data: somarDias(hoje, 1) },
    { rotulo: 'Quinta', data: proximo(4, hoje) },
    { rotulo: 'Segunda que vem', data: proximo(1, hoje) },
    { rotulo: 'Daqui a 2 semanas', data: somarDias(hoje, 14) },
  ]
}

/** A segunda-feira da semana de `iso`. */
export const segundaDe = (iso: string) => somarDias(iso, 1 - diaDaSemana(iso))

/** Os sete dias da semana que começa em `segunda`. */
export const diasDaSemana = (segunda: string) => Array.from({ length: 7 }, (_, i) => somarDias(segunda, i))

export const vencido = (dia: string | null, hoje: string, feito = false) =>
  !feito && !!dia && dia < hoje

type ComPessoa = {
  customers?: { first_name: string; last_name: string | null; phone_e164?: string } | null
  leads?: { name: string | null; phone_e164: string } | null
  wa_conversations?: { contact_name: string | null; phone_e164: string } | null
}

/** Quem é a pessoa do lembrete: o cadastro, senão o nome do lead, senão o
 *  nome do perfil do WhatsApp, senão o número. */
export function nomeDaPessoa(l: ComPessoa): string {
  const c = l.customers
  if (c) return `${c.first_name} ${c.last_name ?? ''}`.trim()
  if (l.leads?.name?.trim()) return l.leads.name.trim()
  if (l.wa_conversations?.contact_name?.trim()) return l.wa_conversations.contact_name.trim()
  const fone = l.leads?.phone_e164 ?? l.wa_conversations?.phone_e164
  return fone ? formatarTelefone(fone) : 'Sem nome'
}

/** "há 5 semanas". */
export const semanas = (n: number) => `${n} semana${n === 1 ? '' : 's'}`

// ------------------------------------------------------------ filtros
export type FiltroFunil = 'todos' | 'sem_passo' | 'vencido' | 'a_conferir' | 'anuncio'

export const FILTROS_LEADS: { id: FiltroFunil; rotulo: string }[] = [
  { id: 'todos', rotulo: 'Todos' },
  { id: 'sem_passo', rotulo: 'Sem próximo passo' },
  { id: 'vencido', rotulo: 'Lembrete vencido' },
  { id: 'a_conferir', rotulo: 'Origem a conferir' },
  { id: 'anuncio', rotulo: 'Vieram de anúncio' },
]

export const FILTROS_REATIVACAO = FILTROS_LEADS.filter((f) => ['todos', 'sem_passo', 'vencido'].includes(f.id))

export const ehFiltro = (s: string | null): s is FiltroFunil =>
  FILTROS_LEADS.some((f) => f.id === s)

type Filtravel = {
  lembrete_id: string | null
  lembrete_em: string | null
  origem_conferida?: boolean
  anuncio?: unknown
}

export function passaNoFiltro(l: Filtravel, f: FiltroFunil, hoje: string): boolean {
  switch (f) {
    case 'sem_passo': return !l.lembrete_id
    case 'vencido': return vencido(l.lembrete_em, hoje)
    case 'a_conferir': return l.origem_conferida === false
    case 'anuncio': return l.anuncio != null
    default: return true
  }
}

/** Busca sem acento e sem caixa, por nome ou pelos dígitos do telefone. */
export function casaBusca(nome: string | null, telefone: string, busca: string): boolean {
  const q = semAcento(busca.trim())
  if (!q) return true
  if (semAcento(nome ?? '').includes(q)) return true
  const dig = busca.replace(/\D/g, '')
  return dig.length >= 3 && telefone.replace(/\D/g, '').includes(dig)
}

const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

// ------------------------------------------------------------ agenda
export type Rotina = { dia: string; hora: string | null; rotulo: string; icone: string }

type SemanaDaAgenda = { iso_code: string; starts_on: string; ends_on: string; cutoff_at: string }

/** Dia e hora de um instante no fuso da operação. */
export function noFuso(instante: string): { dia: string; hora: string } {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instante))
  const v = (t: string) => p.find((x) => x.type === t)!.value
  return { dia: `${v('year')}-${v('month')}-${v('day')}`, hora: `${v('hour')}:${v('minute')}` }
}

/** Uma rotina de envio automático (wa_rotinas), do jeito que a Agenda precisa. */
export type EnvioAgendado = { key: string; ativa: boolean; dias: number[]; hora: string }

const ENVIO_ROTULO: Record<string, string> = {
  menu: 'Envio automático: menu da semana',
  lembrete: 'Envio automático: lembrete de escolher os pratos',
  ultimo_dia: 'Envio automático: último dia para pedir',
}

/** As rotinas que a plataforma já tem, tiradas da própria semana: o cutoff
 *  cadastrado, a conferência de pagamentos de sexta (§6.4) e a entrega de
 *  domingo. E os envios automáticos LIGADOS, na mesma regra do relógio
 *  (fn_envio_tick): nos dias da rotina, só antes do fechamento, e no dia do
 *  fechamento o "último dia", se ligado, toma o lugar do lembrete. A cobrança
 *  não entra: quem manda é a equipe. */
export function rotinasDasSemanas(lista: SemanaDaAgenda[], envios: EnvioAgendado[] = []): Rotina[] {
  const ligada = (k: string) => envios.find((e) => e.key === k && e.ativa)
  return lista.flatMap((w) => {
    const corte = noFuso(w.cutoff_at)
    const cod = w.iso_code.replace(/^\d+-/, '')
    const antesDoCorte = (dia: string, hora: string) =>
      dia < corte.dia || (dia === corte.dia && hora < corte.hora)
    const automaticos: Rotina[] = []
    for (const k of ['menu', 'lembrete'] as const) {
      const e = ligada(k)
      if (!e) continue
      for (const n of [...e.dias].sort()) {
        const dia = somarDias(w.starts_on, n - 1)
        const hora = e.hora.slice(0, 5)
        if (!antesDoCorte(dia, hora)) continue
        if (k === 'lembrete' && dia === corte.dia && ligada('ultimo_dia')) continue
        automaticos.push({ dia, hora, rotulo: ENVIO_ROTULO[k], icone: '📣' })
      }
    }
    const u = ligada('ultimo_dia')
    if (u && antesDoCorte(corte.dia, u.hora.slice(0, 5))) {
      automaticos.push({ dia: corte.dia, hora: u.hora.slice(0, 5), rotulo: ENVIO_ROTULO.ultimo_dia, icone: '📣' })
    }
    return [
      ...automaticos,
      { dia: corte.dia, hora: corte.hora, rotulo: `Cutoff da ${cod}: o link fecha`, icone: '⏰' },
      { dia: somarDias(w.starts_on, 4), hora: null, rotulo: 'Rotina de sexta: pedidos sem pagamento', icone: '💵' },
      { dia: w.ends_on, hora: null, rotulo: `Entrega e retirada da ${cod}`, icone: '🚚' },
    ]
  })
}
