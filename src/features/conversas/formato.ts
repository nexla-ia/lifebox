import { formatarTelefone } from '../../lib/telefone'

/* Caixa de conversas (CRM, etapa 1): o que a tela calcula sem perguntar ao
 * banco. Fica aqui, sem React, para o teste unitário alcançar. */

export type Estado = 'recepcao' | 'atendimento' | 'finalizada'

/** As três abas, e só três (decisão de 29/12/2026: sem setores). */
export const ABAS: { id: Estado; rotulo: string }[] = [
  { id: 'recepcao', rotulo: 'Recepção' },
  { id: 'atendimento', rotulo: 'Em atendimento' },
  { id: 'finalizada', rotulo: 'Finalizadas' },
]

export const ehEstado = (v: string | null): v is Estado =>
  v === 'recepcao' || v === 'atendimento' || v === 'finalizada'

/** Quando a Dani responde, ligada: fora do horário da equipe (item 35 das
 *  DECISOES). O horário mora no fluxo do n8n ("lifebox - bot", CONFIG
 *  HORARIO_EQUIPE do nó Normalizar), não no banco; mudou lá, muda aqui. */
export const QUANDO_A_DANI_RESPONDE =
  'quando a equipe não está: de segunda a sexta antes das 9h e depois das 18h, e o fim de semana inteiro'

/** O fuso da operação: quem lê a caixa está em Boston. */
const FUSO = 'America/New_York'

const partes = (d: Date) => {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d)
  return p // AAAA-MM-DD
}

/** O dia (no fuso da operação) em que a mensagem caiu, para agrupar. */
export const diaDe = (iso: string) => partes(new Date(iso))

const diasEntre = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)

const hora = (d: Date) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' }).format(d)

const semanaCurta = (d: Date) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, weekday: 'short' }).format(d).replace('.', '')

const diaMes = (d: Date) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit' }).format(d)

/** A hora na lista, como o WhatsApp: hoje é a hora, ontem é "ontem", na
 *  semana é o dia, e antes disso a data. */
export function quandoNaLista(iso: string | null, agora = new Date()): string {
  if (!iso) return ''
  const d = new Date(iso)
  const n = diasEntre(diaDe(iso), partes(agora))
  if (n <= 0) return hora(d)
  if (n === 1) return 'ontem'
  if (n < 7) return semanaCurta(d)
  return diaMes(d)
}

/** O separador de dia dentro da conversa. */
export function rotuloDoDia(dia: string, agora = new Date()): string {
  const n = diasEntre(dia, partes(agora))
  if (n === 0) return 'Hoje'
  if (n === 1) return 'Ontem'
  const [a, m, d] = dia.split('-').map(Number)
  const data = new Date(Date.UTC(a, m - 1, d, 12))
  const sem = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short' })
    .format(data).replace('.', '')
  return `${sem}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}${
    a === Number(partes(agora).slice(0, 4)) ? '' : `/${a}`}`
}

export const horaDaMensagem = (iso: string) => hora(new Date(iso))

type ParaNome = {
  phone_e164: string
  contact_name: string | null
  customers: { first_name: string; last_name: string | null } | null
}

/** Quem é: o cadastro manda, porque o nome do perfil do WhatsApp é o que a
 *  pessoa escolheu ("Mãe do Pedro", "🌸"). Sem cadastro, o perfil; sem
 *  perfil, o número. */
export function nomeDaConversa(c: ParaNome): string {
  if (c.customers) {
    return [c.customers.first_name, c.customers.last_name].filter(Boolean).join(' ').trim()
      || formatarTelefone(c.phone_e164)
  }
  return c.contact_name?.trim() || formatarTelefone(c.phone_e164)
}

const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Busca por nome (cadastro ou perfil) e por número, sem acento e sem caixa.
 *  Número casa pelos dígitos: "508 555" acha +15085550164. */
export function casaBusca(c: ParaNome, termo: string): boolean {
  const t = semAcento(termo.trim())
  if (!t) return true
  const digitos = t.replace(/\D/g, '')
  if (digitos.length >= 3 && c.phone_e164.replace(/\D/g, '').includes(digitos)) return true
  const nomes = [
    c.contact_name ?? '',
    c.customers ? `${c.customers.first_name} ${c.customers.last_name ?? ''}` : '',
  ].map(semAcento).join(' ')
  return t.split(/\s+/).every((p) => nomes.includes(p))
}

/** O WhatsApp recusa foto e documento acima disso, e o erro só voltaria
 *  depois do envio. */
export const LIMITE_ANEXO_BYTES = 16 * 1024 * 1024

/** Foto e PDF, como o plano pede. Outro tipo de arquivo não vai. */
export function tipoDoAnexo(mime: string): 'image' | 'document' | null {
  if (/^image\/(jpeg|png|webp)$/.test(mime)) return 'image'
  if (mime === 'application/pdf') return 'document'
  return null
}

/** O anexo sobe para a pasta DA conversa: é o que `fn_wa_enviar` confere,
 *  para ninguém mandar a um cliente o arquivo de outro. */
export function caminhoDoAnexo(conversa: string, nome: string, agora = Date.now()): string {
  const limpo = semAcento(nome).replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '') || 'arquivo'
  return `${conversa}/${agora}-${limpo.slice(-80)}`
}
