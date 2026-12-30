import { supabase } from '../../lib/supabase'
import type { Ritmo, RotinaKey } from './formato'

/* Envios automáticos (CRM, etapa 3). Ref: docs/PLANO-CRM-ETAPA3.md.
 *
 * Tudo o que grava passa por função (fn_envio_*): as tabelas não têm policy
 * de escrita, e o guarda de papel está dentro de cada uma. Ler é da equipe. */

type R<T> = Promise<{ data: T | null; error: { message: string } | null }>

export type Rotina = {
  key: RotinaKey
  ativa: boolean
  dias: number[]
  hora: string
  texto: string
  updated_at: string
}

export type ItemRodada = {
  id: string
  customer_id: string
  order_id: string | null
  ordem: number
  status: 'na_fila' | 'enviado' | 'pulado' | 'cancelado' | 'falhou'
  motivo: string | null
  texto_enviado: string | null
  enviado_em: string | null
  variacao: string | null
  variacao_falhou: boolean
  customers: { first_name: string; last_name: string | null } | null
  mensagem: { status: string; error: string | null } | null
}

export type Rodada = {
  id: string
  rotina: RotinaKey
  dia: string
  status: 'enviando' | 'concluido' | 'cancelado'
  created_at: string
  proximo_em: string | null
  terminou_em: string | null
  criado_por: string | null
  itens: ItemRodada[]
}

export type Envios = {
  rotinas: Rotina[]
  ritmo: Ritmo
  site: string | null
  relogio: string | null
  rodadas: Rodada[]
}

const RITMO_PADRAO: Ritmo = {
  atraso_min_seg: 60, atraso_max_seg: 300, lote: 30, pausa_min: 30, inicio: '09:00', fim: '20:00',
}

const COLUNAS_RODADA = 'id, rotina, dia, status, created_at, proximo_em, terminou_em, criado_por, '
  + 'itens:wa_disparo_itens(id, customer_id, order_id, ordem, status, motivo, texto_enviado, '
  + 'enviado_em, variacao, variacao_falhou, customers(first_name, last_name), '
  + 'mensagem:wa_messages(status, error))'

/** As 20 rodadas mais novas bastam para a tela: é o histórico de duas ou três
 *  semanas, e o da pessoa fica na ficha dela. */
export async function fetchEnvios(): R<Envios> {
  const [r, s, d] = await Promise.all([
    supabase.from('wa_rotinas').select('key, ativa, dias, hora, texto, updated_at'),
    supabase.from('settings').select('key, value')
      .in('key', ['wa_envio_ritmo', 'site_url', 'wa_envio_relogio']),
    supabase.from('wa_disparos').select(COLUNAS_RODADA)
      .order('created_at', { ascending: false }).limit(20),
  ])
  const erro = r.error ?? s.error ?? d.error
  if (erro) return { data: null, error: { message: erro.message } }
  const valor = (k: string) => (s.data ?? []).find((x) => x.key === k)?.value
  const rodadas = ((d.data ?? []) as unknown as Rodada[])
    .map((x) => ({ ...x, itens: [...(x.itens ?? [])].sort((a, b) => a.ordem - b.ordem) }))
  return {
    data: {
      rotinas: (r.data ?? []) as Rotina[],
      ritmo: { ...RITMO_PADRAO, ...((valor('wa_envio_ritmo') as Partial<Ritmo> | undefined) ?? {}) },
      site: typeof valor('site_url') === 'string' ? (valor('site_url') as string) : null,
      relogio: typeof valor('wa_envio_relogio') === 'string' ? (valor('wa_envio_relogio') as string) : null,
      rodadas,
    },
    error: null,
  }
}

/** Só o ritmo: a janela de cobrança da Semana estima a duração com ele. */
export async function fetchRitmo(): R<Ritmo> {
  const { data, error } = await supabase.from('settings').select('value')
    .eq('key', 'wa_envio_ritmo').maybeSingle()
  if (error) return { data: null, error: { message: error.message } }
  return { data: { ...RITMO_PADRAO, ...((data?.value as Partial<Ritmo> | undefined) ?? {}) }, error: null }
}

const msg = (e: { message: string } | null) => (e ? e.message : null)

export async function salvarRotina(r: Pick<Rotina, 'key' | 'ativa' | 'dias' | 'hora' | 'texto'>) {
  const { error } = await supabase.rpc('fn_envio_salvar_rotina', {
    p_key: r.key, p_ativa: r.ativa, p_dias: r.dias, p_hora: r.hora, p_texto: r.texto,
  })
  return msg(error)
}

export async function salvarRitmo(r: Ritmo, site: string) {
  const { error } = await supabase.rpc('fn_envio_salvar_ritmo', { p: { ...r, site_url: site } })
  return msg(error)
}

export type Pessoa = {
  customer_id: string
  order_id: string | null
  codigo?: string
  nome: string
  telefone: string
  motivo: string | null
}
export type QuemRecebe = {
  week_id: string
  semana: string
  fechou: boolean
  pessoas: Pessoa[]
  exemplo: string | null
}

/** Quem receberia AGORA e quem fica de fora, com o porquê. Abre a primeira
 *  coluna da Semana se ela ainda não foi aberta, como a própria Semana faz. */
export async function quemRecebe(rotina: RotinaKey, weekId?: string): R<QuemRecebe> {
  const { data, error } = await supabase.rpc('fn_envio_publico', {
    p_rotina: rotina, ...(weekId ? { p_week: weekId } : {}),
  })
  if (error) return { data: null, error: { message: error.message } }
  return { data: data as QuemRecebe, error: null }
}

export async function cobrar(pedidos: string[]): Promise<{ id: string | null; erro: string | null }> {
  const { data, error } = await supabase.rpc('fn_envio_cobrar', { p_orders: pedidos })
  return { id: (data as string | null) ?? null, erro: msg(error) }
}

export async function pararRodada(id: string) {
  const { error } = await supabase.rpc('fn_envio_cancelar', { p_disparo: id })
  return msg(error)
}

export async function definirSemEnvios(cliente: string, sem: boolean) {
  const { error } = await supabase.rpc('fn_definir_sem_envios', { p_customer: cliente, p_sem: sem })
  return msg(error)
}

export type EnvioDaPessoa = {
  id: string
  status: ItemRodada['status']
  motivo: string | null
  enviado_em: string | null
  texto_enviado: string | null
  created_at: string
  rodada: { rotina: RotinaKey; dia: string } | null
  mensagem: { status: string; error: string | null } | null
}

/** O que os envios automáticos fizeram com esta pessoa: o "registrar o envio
 *  ou a falha no perfil" do documento da cliente. */
export async function fetchEnviosDoCliente(cliente: string): R<EnvioDaPessoa[]> {
  const { data, error } = await supabase.from('wa_disparo_itens')
    .select('id, status, motivo, enviado_em, texto_enviado, created_at, '
      + 'rodada:wa_disparos(rotina, dia), mensagem:wa_messages(status, error)')
    .eq('customer_id', cliente).order('created_at', { ascending: false }).limit(15)
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []) as unknown as EnvioDaPessoa[], error: null }
}
