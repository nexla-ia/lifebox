import { supabase } from '../../lib/supabase'
import { caminhoDoAnexo, tipoDoAnexo, type Estado } from './formato'

/* Caixa de conversas (CRM, etapa 1) · migrations 20261229120000 e
 * 20261230100000. A tela só LÊ as tabelas; toda escrita passa por função,
 * com o guarda de papel dentro (a RLS barra UPDATE com zero linhas e sem
 * erro). Quem grava o que chega do WhatsApp é o n8n. */

export type Conversa = {
  id: string
  phone_e164: string
  jid: string | null
  contact_name: string | null
  customer_id: string | null
  lead_id: string | null
  state: Estado
  assigned_to: string | null
  assigned_at: string | null
  last_message_at: string | null
  last_preview: string | null
  last_direction: 'in' | 'out' | null
  unread: number
  closed_at: string | null
  customers: { first_name: string; last_name: string | null } | null
}

export type Mensagem = {
  id: string
  conversation_id: string
  direction: 'in' | 'out'
  author: 'cliente' | 'bot' | 'equipe' | 'sistema'
  sent_by: string | null
  body: string | null
  media_kind: 'image' | 'audio' | 'video' | 'document' | 'sticker' | null
  media_path: string | null
  media_mime: string | null
  media_name: string | null
  quoted_id: string | null
  status: 'recebida' | 'pendente' | 'enviada' | 'falhou'
  error: string | null
  created_at: string
}

export type Membro = { id: string; nome: string; papel: 'admin' | 'operacao' | 'cozinha' }

export type Caixa = {
  conversas: Conversa[]
  equipe: Membro[]
  botAtivo: boolean
  /** a lista bateu no teto do PostgREST e as mais antigas ficaram de fora */
  cortada: boolean
}

const TETO = 1000
const COLUNAS = 'id, phone_e164, jid, contact_name, customer_id, lead_id, state, assigned_to, '
  + 'assigned_at, last_message_at, last_preview, last_direction, unread, closed_at, '
  + 'customers(first_name, last_name)'

/** A lista inteira numa consulta: são centenas de conversas, não milhares, e
 *  as abas e a busca saem dela sem ir ao banco a cada tecla. O teto do
 *  PostgREST corta em silêncio, então a tela avisa quando chega nele. */
export async function fetchCaixa(): Promise<{ data: Caixa | null; error: { message: string } | null }> {
  const [c, e, b] = await Promise.all([
    supabase.from('wa_conversations').select(COLUNAS)
      .order('last_message_at', { ascending: false, nullsFirst: false }).limit(TETO),
    supabase.rpc('fn_wa_equipe'),
    supabase.from('settings').select('value').eq('key', 'wa_bot_ativo').maybeSingle(),
  ])
  const erro = c.error ?? e.error ?? b.error
  if (erro) return { data: null, error: { message: erro.message } }
  const conversas = (c.data ?? []) as unknown as Conversa[]
  return {
    data: {
      conversas,
      equipe: (e.data ?? []) as Membro[],
      botAtivo: b.data?.value === true,
      cortada: conversas.length >= TETO,
    },
    error: null,
  }
}

export const PAGINA = 60

/** As mensagens mais novas da conversa (ou as de antes de `antesDe`), em
 *  ordem de leitura. */
export async function fetchMensagens(conversa: string, antesDe?: string) {
  let q = supabase.from('wa_messages')
    .select('id, conversation_id, direction, author, sent_by, body, media_kind, media_path, '
      + 'media_mime, media_name, quoted_id, status, error, created_at')
    .eq('conversation_id', conversa)
    .order('created_at', { ascending: false })
    .limit(PAGINA)
  if (antesDe) q = q.lt('created_at', antesDe)
  const r = await q
  if (r.error) return { data: null, error: { message: r.error.message } }
  return { data: ((r.data ?? []) as unknown as Mensagem[]).reverse(), error: null }
}

/** Foto, áudio e PDF moram num bucket PRIVADO: a tela abre por URL assinada,
 *  de uma hora. */
export async function urlsDosAnexos(caminhos: string[]): Promise<Record<string, string>> {
  if (caminhos.length === 0) return {}
  const r = await supabase.storage.from('wa-media').createSignedUrls(caminhos, 3600)
  const mapa: Record<string, string> = {}
  for (const u of r.data ?? []) if (u.path && u.signedUrl) mapa[u.path] = u.signedUrl
  return mapa
}

const rpcEstado = (fn: string) => async (conversa: string) => {
  const r = await supabase.rpc(fn, { p_conversation: conversa })
  return r.error ? r.error.message : null
}

export const assumir = rpcEstado('fn_wa_assumir')
export const devolver = rpcEstado('fn_wa_devolver')
export const finalizar = rpcEstado('fn_wa_finalizar')
export const marcarLida = rpcEstado('fn_wa_marcar_lida')

/** Responde pela caixa. O anexo sobe ANTES, para a pasta da conversa; se o
 *  upload falha, nada é enviado. Devolve a mensagem de erro, ou null. */
export async function enviar(conversa: string, texto: string, arquivo: File | null): Promise<string | null> {
  let midia: { kind: string; path: string; mime: string; name: string } | null = null
  if (arquivo) {
    const kind = tipoDoAnexo(arquivo.type)
    if (!kind) return 'Só dá para anexar foto (JPG, PNG) ou PDF.'
    const path = caminhoDoAnexo(conversa, arquivo.name)
    const up = await supabase.storage.from('wa-media')
      .upload(path, arquivo, { contentType: arquivo.type, upsert: false })
    if (up.error) return `O anexo não subiu: ${up.error.message}`
    midia = { kind, path, mime: arquivo.type, name: arquivo.name }
  }
  const r = await supabase.rpc('fn_wa_enviar', {
    p_conversation: conversa,
    p_body: texto,
    p_media_kind: midia?.kind ?? null,
    p_media_path: midia?.path ?? null,
    p_media_mime: midia?.mime ?? null,
    p_media_name: midia?.name ?? null,
  })
  return r.error ? r.error.message : null
}

/** Envio que o n8n não confirmou em 10 minutos vira falha explícita. */
export async function conferirEnvios() {
  await supabase.rpc('fn_wa_conferir_envios')
}

/** A conversa do cliente, para o "Abrir conversa" da ficha: pelo vínculo, e
 *  senão pelo número com e sem o 9, como o banco cruza. */
export async function conversaDoCliente(cliente: string): Promise<string | null> {
  const v = await supabase.from('wa_conversations').select('id')
    .eq('customer_id', cliente).order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1).maybeSingle()
  if (v.data) return v.data.id as string
  const c = await supabase.from('customers').select('phone_e164').eq('id', cliente).maybeSingle()
  const fone = c.data?.phone_e164 as string | undefined
  if (!fone) return null
  const variantes = await supabase.rpc('fn_telefone_variantes', { p_e164: fone })
  const lista = (variantes.data as string[] | null) ?? [fone]
  const p = await supabase.from('wa_conversations').select('id').in('phone_e164', lista)
    .limit(1).maybeSingle()
  return (p.data?.id as string | undefined) ?? null
}

/** Liga ou desliga a Dani (`fn_wa_definir_bot`: equipe, com registro no
 *  audit_log de quem mexeu). */
export async function definirDani(ligada: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('fn_wa_definir_bot', { p_ativo: ligada })
  return error ? error.message : null
}

/** Avisa quando algo muda na caixa. O Realtime respeita a RLS: a Cozinha não
 *  recebe nada. Devolve a função que desliga. */
export function escutarCaixa(aoMudar: (tabela: 'conversa' | 'mensagem', conversa: string | null) => void) {
  const canal = supabase.channel('caixa-de-conversas')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'wa_conversations' },
      (p) => aoMudar('conversa', ((p.new ?? p.old) as { id?: string } | null)?.id ?? null))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'wa_messages' },
      (p) => aoMudar('mensagem',
        ((p.new ?? p.old) as { conversation_id?: string } | null)?.conversation_id ?? null))
    .subscribe()
  return () => { void supabase.removeChannel(canal) }
}
