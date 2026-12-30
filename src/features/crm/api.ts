import { supabase } from '../../lib/supabase'
import type { EnvioAgendado } from './formato'

/* CRM, etapa 2 · migration 20261231100000. Lê as tabelas e as funções de
 * lista; toda escrita passa por função com o guarda de papel dentro (a RLS
 * barra UPDATE com zero linhas e sem erro). */

export type Lembrete = {
  id: string
  customer_id: string | null
  lead_id: string | null
  conversation_id: string | null
  due_on: string
  due_time: string | null
  note: string
  done_at: string | null
  created_at: string
  customers: { first_name: string; last_name: string | null; phone_e164: string } | null
  leads: { name: string | null; phone_e164: string } | null
  wa_conversations: { contact_name: string | null; phone_e164: string } | null
}

const COLUNAS_LEMBRETE = 'id, customer_id, lead_id, conversation_id, due_on, due_time, note, done_at, created_at, '
  + 'customers(first_name, last_name, phone_e164), leads(name, phone_e164), '
  + 'wa_conversations(contact_name, phone_e164)'

type R<T> = Promise<{ data: T | null; error: { message: string } | null }>

/** De quem é: qualquer combinação dos três; o banco completa o resto. */
export type Pessoa = { conversa?: string | null; cliente?: string | null; lead?: string | null }

/** Os lembretes da pessoa: abertos primeiro, depois os feitos.
 *
 *  O lembrete grava os três (cliente, lead, conversa) no que existia ao
 *  criá-lo. Quem era lead e virou cliente depois tem lembrete só com o lead,
 *  por isso a ficha do cliente procura também pelos leads e pelas conversas
 *  dele: senão o "até quinta eu decido" sumiria da ficha no dia da compra. */
export async function fetchLembretesDaPessoa(p: Pessoa): R<Lembrete[]> {
  const leads = p.lead ? [p.lead] : []
  const conversas = p.conversa ? [p.conversa] : []
  if (p.cliente) {
    const [l, c] = await Promise.all([
      supabase.from('leads').select('id').eq('customer_id', p.cliente),
      supabase.from('wa_conversations').select('id').eq('customer_id', p.cliente),
    ])
    const erro = l.error ?? c.error
    if (erro) return { data: null, error: { message: erro.message } }
    for (const x of l.data ?? []) if (!leads.includes(x.id)) leads.push(x.id)
    for (const x of c.data ?? []) if (!conversas.includes(x.id)) conversas.push(x.id)
  }
  const ou = [
    p.cliente && `customer_id.eq.${p.cliente}`,
    leads.length > 0 && `lead_id.in.(${leads.join(',')})`,
    conversas.length > 0 && `conversation_id.in.(${conversas.join(',')})`,
  ].filter(Boolean).join(',')
  if (!ou) return { data: [], error: null }
  const r = await supabase.from('crm_lembretes').select(COLUNAS_LEMBRETE).or(ou)
    .order('done_at', { ascending: false, nullsFirst: true })
    .order('due_on').order('due_time', { nullsFirst: true })
    .limit(100)
  if (r.error) return { data: null, error: { message: r.error.message } }
  return { data: (r.data ?? []) as unknown as Lembrete[], error: null }
}

export type SemanaDaAgenda = { iso_code: string; starts_on: string; ends_on: string; cutoff_at: string }

/** A agenda de `de` a `ate`: os abertos até `ate` (os vencidos vêm junto,
 *  porque são o que mais importa), os feitos dentro do período, e as semanas
 *  que tocam o período, de onde saem as rotinas. */
export async function fetchAgenda(de: string, ate: string): R<{
  lembretes: Lembrete[]; semanas: SemanaDaAgenda[]; envios: EnvioAgendado[]
}> {
  const [l, w, e] = await Promise.all([
    supabase.from('crm_lembretes').select(COLUNAS_LEMBRETE)
      .lte('due_on', ate)
      .or(`done_at.is.null,due_on.gte.${de}`)
      .order('due_on').order('due_time', { nullsFirst: true })
      .limit(1000),
    supabase.from('weeks').select('iso_code, starts_on, ends_on, cutoff_at')
      .lte('starts_on', ate).gte('ends_on', de).order('starts_on'),
    supabase.from('wa_rotinas').select('key, ativa, dias, hora').eq('ativa', true),
  ])
  const erro = l.error ?? w.error
  if (erro) return { data: null, error: { message: erro.message } }
  return {
    data: {
      lembretes: (l.data ?? []) as unknown as Lembrete[],
      semanas: (w.data ?? []) as SemanaDaAgenda[],
      // os envios são um enfeite da Agenda: falhar ao lê-los não pode
      // derrubar os lembretes, que são o que a tela existe para mostrar
      envios: e.error ? [] : ((e.data ?? []) as EnvioAgendado[]),
    },
    error: null,
  }
}

const msg = (e: { message: string } | null) => (e ? e.message : null)

/** Cria (sem `id`) ou muda data, hora e nota. Devolve o erro, ou null. */
export async function salvarLembrete(l: Pessoa & {
  id?: string; data: string; hora: string | null; nota: string
}): Promise<string | null> {
  const r = await supabase.rpc('fn_crm_lembrete_salvar', {
    p_id: l.id ?? null,
    p_conversation: l.conversa ?? null,
    p_customer: l.cliente ?? null,
    p_lead: l.lead ?? null,
    p_data: l.data,
    p_hora: l.hora || null,
    p_nota: l.nota,
  })
  return msg(r.error)
}

export const concluirLembrete = async (id: string, feito = true) =>
  msg((await supabase.rpc('fn_crm_lembrete_concluir', { p_id: id, p_feito: feito })).error)

export const apagarLembrete = async (id: string) =>
  msg((await supabase.rpc('fn_crm_lembrete_apagar', { p_id: id })).error)

// --------------------------------------------------------------- funil
export type LeadPendente = {
  lead_id: string
  nome: string | null
  telefone: string
  primeiro_contato: string
  origem_id: string | null
  origem: string | null
  detalhe: string | null
  origem_conferida: boolean
  anuncio: Record<string, unknown> | null
  conversa_id: string | null
  ultimo_contato: string | null
  ultima_direcao: 'in' | 'out' | null
  customer_id: string | null
  pedido_code: string | null
  pedido_pagamento: string | null
  lembrete_id: string | null
  lembrete_em: string | null
  lembrete_hora: string | null
  lembrete_nota: string | null
}

export type EmReativacao = {
  customer_id: string
  nome: string
  telefone: string
  status: string
  ultimo_iso: string
  ultimo_inicio: string
  da_planilha: boolean
  semanas: number
  conversa_id: string | null
  ultimo_contato: string | null
  lembrete_id: string | null
  lembrete_em: string | null
  lembrete_hora: string | null
  lembrete_nota: string | null
}

export type Reativado = {
  order_id: string
  semanas_fora: number
  cupom: string | null
  customers: { first_name: string; last_name: string | null } | null
}

export async function fetchFunil(weekId: string): R<{
  leads: LeadPendente[]; reativacao: EmReativacao[]; reativados: Reativado[]; opcoes: OpcaoOrigem[]
}> {
  const [l, r, v, o] = await Promise.all([
    supabase.rpc('fn_crm_leads_pendentes', { p_week: weekId }),
    supabase.rpc('fn_crm_reativacao', { p_week: weekId }),
    supabase.from('crm_reativacoes')
      .select('order_id, semanas_fora, cupom, customers(first_name, last_name)')
      .eq('week_id', weekId),
    supabase.from('sources').select('id, name').eq('active', true).order('name'),
  ])
  const erro = l.error ?? r.error ?? v.error ?? o.error
  if (erro) return { data: null, error: { message: erro.message } }
  return {
    data: {
      leads: (l.data ?? []) as LeadPendente[],
      reativacao: (r.data ?? []) as EmReativacao[],
      reativados: (v.data ?? []) as unknown as Reativado[],
      opcoes: (o.data ?? []) as OpcaoOrigem[],
    },
    error: null,
  }
}

// --------------------------------------------------------------- origem
export type OrigemAtual = {
  source_id: string | null
  source_detail: string | null
  /** só no lead: quando a equipe conferiu */
  conferida: boolean
  anuncio: Record<string, unknown> | null
  sources: { name: string } | null
}

export type OpcaoOrigem = { id: string; name: string }

/** A origem como está hoje: a do cliente, se a pessoa já é cliente; senão a
 *  do lead. E as origens ativas, para escolher. */
export async function fetchOrigem(p: { cliente?: string | null; lead?: string | null }): R<{
  atual: OrigemAtual | null; opcoes: OpcaoOrigem[]
}> {
  const opcoes = supabase.from('sources').select('id, name').eq('active', true).order('name')
  const [o, a] = await Promise.all([
    opcoes,
    p.cliente
      ? supabase.from('customers').select('source_id, source_detail, sources(name)').eq('id', p.cliente).maybeSingle()
      : p.lead
        ? supabase.from('leads').select('source_id, source_detail, source_confirmed_at, ad_ref, sources(name)')
            .eq('id', p.lead).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
  ])
  const erro = o.error ?? a.error
  if (erro) return { data: null, error: { message: erro.message } }
  const d = a.data as (OrigemAtual & { source_confirmed_at?: string | null; ad_ref?: Record<string, unknown> | null }) | null
  return {
    data: {
      opcoes: (o.data ?? []) as OpcaoOrigem[],
      atual: d && {
        source_id: d.source_id,
        source_detail: d.source_detail,
        sources: d.sources,
        // o cliente tem origem escrita pela equipe no cadastro: conta como conferida
        conferida: p.cliente ? d.source_id != null : d.source_confirmed_at != null,
        anuncio: d.ad_ref ?? null,
      },
    },
    error: null,
  }
}

export async function definirOrigem(p: {
  cliente?: string | null; lead?: string | null; origem: string; detalhe: string
}): Promise<string | null> {
  const r = await supabase.rpc('fn_crm_definir_origem', {
    p_lead: p.lead ?? null, p_customer: p.cliente ?? null, p_source: p.origem, p_detalhe: p.detalhe,
  })
  return msg(r.error)
}

/** O título do anúncio para mostrar, ou a frase que casou. */
export function textoDoAnuncio(a: Record<string, unknown> | null): string | null {
  if (!a) return null
  const t = typeof a.title === 'string' ? a.title.trim() : ''
  if (t) return `anúncio “${t}”`
  const f = typeof a.frase === 'string' ? a.frase.trim() : ''
  if (f) return `frase do anúncio “${f}”`
  return 'anúncio'
}
