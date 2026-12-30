import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { FaixaDaConversa } from '../crm/FaixaDaConversa'
import { formatarTelefone, linkWhatsApp } from '../../lib/telefone'
import {
  assumir, devolver, enviar, fetchMensagens, finalizar, marcarLida, PAGINA, urlsDosAnexos,
  type Conversa, type Membro, type Mensagem,
} from './api'
import {
  diaDe, horaDaMensagem, LIMITE_ANEXO_BYTES, nomeDaConversa, quandoNaLista, rotuloDoDia, tipoDoAnexo,
} from './formato'

/* A conversa aberta: cabeçalho com as três mudanças de aba, as mensagens e o
 * campo de resposta. Fica montado enquanto a mesma conversa está aberta
 * (key = id), então recarregar a lista não apaga o que se está digitando. */

type Props = {
  conversa: Conversa
  equipe: Membro[]
  botAtivo: boolean
  /** muda quando chega aviso de mensagem nova: o painel relê */
  versao: number
  onVoltar: () => void
  onMudou: () => void
}

export function PainelConversa({ conversa: c, equipe, botAtivo, versao, onVoltar, onMudou }: Props) {
  const { profile } = useAuth()
  const [mensagens, setMensagens] = useState<Mensagem[] | null>(null)
  const [temMais, setTemMais] = useState(false)
  const [erroLer, setErroLer] = useState<string | null>(null)
  /** caminho → URL assinada; `null` é "pedi e não veio" (arquivo que falta) */
  const [urls, setUrls] = useState<Record<string, string | null>>({})
  const [acao, setAcao] = useState<string | null>(null)
  const [erroAcao, setErroAcao] = useState<string | null>(null)
  const fim = useRef<HTMLDivElement>(null)
  const rolagem = useRef<HTMLDivElement>(null)
  const colarNoFim = useRef(true)

  const nomeDe = (id: string | null) => equipe.find((m) => m.id === id)?.nome ?? null

  // Mescla pelo id: a página nova não apaga as antigas que a pessoa já
  // carregou com "Ver anteriores".
  const mesclar = (novas: Mensagem[]) => setMensagens((atuais) => {
    const mapa = new Map((atuais ?? []).map((m) => [m.id, m]))
    for (const m of novas) mapa.set(m.id, m)
    return [...mapa.values()].sort((a, b) => a.created_at.localeCompare(b.created_at))
  })

  useEffect(() => {
    let vivo = true
    fetchMensagens(c.id).then((r) => {
      if (!vivo) return
      if (r.error) { setErroLer(r.error.message); return }
      setErroLer(null)
      if (mensagens === null) setTemMais((r.data ?? []).length >= PAGINA)
      mesclar(r.data ?? [])
    })
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, versao])

  // abrir a conversa é ler: zera o contador
  useEffect(() => {
    if (c.unread > 0) void marcarLida(c.id).then(() => onMudou())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, c.unread > 0])

  // Os anexos abrem por URL assinada, e cada caminho é pedido UMA vez. O que
  // não volta (arquivo que falta no bucket) fica marcado como null: sem isso
  // o caminho continuava "faltando", o setUrls trocava o objeto, o efeito
  // rodava de novo e pedia a mesma URL sem parar.
  useEffect(() => {
    const faltam = (mensagens ?? []).map((m) => m.media_path).filter((p): p is string => !!p && !(p in urls))
    if (faltam.length === 0) return
    let vivo = true
    urlsDosAnexos(faltam).then((novas) => {
      if (!vivo) return
      setUrls((u) => {
        const n = { ...u }
        for (const p of faltam) n[p] = novas[p] ?? null
        return n
      })
    })
    return () => { vivo = false }
  }, [mensagens, urls])

  // desce para a última mensagem, a não ser que a pessoa tenha subido para ler
  useLayoutEffect(() => {
    if (colarNoFim.current) fim.current?.scrollIntoView({ block: 'end' })
  }, [mensagens])

  const aoRolar = () => {
    const el = rolagem.current
    if (el) colarNoFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  const verAnteriores = async () => {
    const primeira = mensagens?.[0]
    if (!primeira) return
    colarNoFim.current = false
    const r = await fetchMensagens(c.id, primeira.created_at)
    if (r.error) { setErroLer(r.error.message); return }
    setTemMais((r.data ?? []).length >= PAGINA)
    mesclar(r.data ?? [])
  }

  const mudar = async (rotulo: string, f: (id: string) => Promise<string | null>) => {
    setAcao(rotulo)
    setErroAcao(null)
    const erro = await f(c.id)
    setAcao(null)
    if (erro) setErroAcao(erro)
    else onMudou()
  }

  const porId = useMemo(() => new Map((mensagens ?? []).map((m) => [m.id, m])), [mensagens])

  const nome = nomeDaConversa(c)
  const responsavel = nomeDe(c.assigned_to)
  const souEu = c.assigned_to === profile?.id

  const situacao = c.state === 'recepcao'
    ? (botAtivo
        ? 'Na Recepção: a Dani responde fora do horário da equipe.'
        : 'Na Recepção, esperando a equipe (a Dani está desligada).')
    : c.state === 'atendimento'
      ? (responsavel
          ? `Em atendimento com ${souEu ? 'você' : responsavel}${c.assigned_at ? ` desde ${quandoNaLista(c.assigned_at)}` : ''}.`
          : 'Em atendimento: respondida pelo celular da LifeBox.')
      : `Finalizada${c.closed_at ? ` ${quandoNaLista(c.closed_at)}` : ''}. Se a pessoa escrever, volta para a Recepção.`

  const botao = 'rounded-lg px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap disabled:opacity-50'
  const secundario = `${botao} bg-surface border border-line-strong hover:border-brand text-ink-2`

  return (
    <>
      <header className="px-4 py-3 border-b border-line bg-surface flex items-start gap-3 flex-wrap">
        <button onClick={onVoltar} className="md:hidden text-[12.5px] text-brand-mid hover:underline acao-toque">
          ← Conversas
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-[14px] font-bold text-ink truncate">{nome}</h2>
            {c.customer_id ? (
              <Link to={`/clientes?cliente=${c.customer_id}`}
                className="text-[11.5px] text-brand-mid hover:underline acao-toque">
                Abrir ficha
              </Link>
            ) : (
              <span className="text-[10.5px] rounded px-1.5 py-px border border-accent-line text-accent bg-accent-bg">
                {c.lead_id ? 'lead' : 'contato'}
              </span>
            )}
          </div>
          <div className="text-[11.5px] text-ink-3 flex gap-2 flex-wrap">
            <span className="tnum">{formatarTelefone(c.phone_e164)}</span>
            <a href={linkWhatsApp(c.phone_e164)} target="_blank" rel="noreferrer"
              className="text-brand-mid hover:underline">abrir no WhatsApp</a>
          </div>
          <p className="text-[11.5px] text-ink-2 mt-0.5">{situacao}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {(c.state !== 'atendimento' || !souEu) && (
            <button disabled={!!acao} onClick={() => mudar('assumir', assumir)}
              className={`${botao} bg-brand hover:bg-brand-hover text-cream`}>
              {acao === 'assumir' ? 'Assumindo…' : c.state === 'atendimento' ? 'Assumir eu' : 'Assumir'}
            </button>
          )}
          {c.state === 'atendimento' && (
            <button disabled={!!acao} onClick={() => mudar('devolver', devolver)} className={secundario}
              title={botAtivo ? undefined : 'A Dani está desligada: a conversa volta para a Recepção e espera a equipe.'}>
              {acao === 'devolver' ? 'Devolvendo…' : 'Devolver para a Dani'}
            </button>
          )}
          {c.state !== 'finalizada' && (
            <button disabled={!!acao} onClick={() => mudar('finalizar', finalizar)} className={secundario}>
              {acao === 'finalizar' ? 'Finalizando…' : 'Finalizar'}
            </button>
          )}
        </div>
        {erroAcao && <p role="alert" className="w-full text-[12px] text-danger">{erroAcao}</p>}
      </header>

      <FaixaDaConversa conversa={c.id} cliente={c.customer_id} lead={c.lead_id} />

      <div ref={rolagem} onScroll={aoRolar} className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
        {erroLer && <p role="alert" className="text-[12px] text-danger text-center py-2">{erroLer}</p>}
        {mensagens === null && !erroLer && (
          <p className="text-center text-[12px] text-ink-muted py-6" aria-busy="true">Carregando mensagens…</p>
        )}
        {temMais && (
          <div className="text-center pb-2">
            <button onClick={verAnteriores} className="text-[12px] text-brand-mid hover:underline acao-toque">
              Ver mensagens anteriores
            </button>
          </div>
        )}
        {mensagens?.length === 0 && (
          <p className="text-center text-[12px] text-ink-muted py-6">Nenhuma mensagem guardada nesta conversa.</p>
        )}
        {(mensagens ?? []).map((m, i, todas) => {
          const dia = diaDe(m.created_at)
          const novoDia = i === 0 || diaDe(todas[i - 1].created_at) !== dia
          return (
            <div key={m.id}>
              {novoDia && (
                <div className="text-center my-3">
                  <span className="text-[10.5px] text-ink-3 bg-surface border border-line rounded-full px-2.5 py-0.5">
                    {rotuloDoDia(dia)}
                  </span>
                </div>
              )}
              <Balao m={m} url={m.media_path ? urls[m.media_path] : undefined}
                citada={m.quoted_id ? porId.get(m.quoted_id) ?? null : null}
                autor={m.author === 'equipe' ? (nomeDe(m.sent_by) ?? 'Pelo celular') : null} />
            </div>
          )
        })}
        <div ref={fim} />
      </div>

      <Resposta conversa={c} onEnviou={() => { colarNoFim.current = true; onMudou() }} />
    </>
  )
}

/** `citada`: a mensagem que o CLIENTE citou ao responder. Responder citando
 *  pela caixa não existe: o nó da Evolution do n8n não tem o campo, e a
 *  citação chegaria ao cliente sem a citação. */
function Balao({ m, url, citada, autor }: {
  m: Mensagem; url?: string | null; citada: Mensagem | null; autor: string | null
}) {
  const nossa = m.direction === 'out'
  const quem = m.author === 'bot' ? '🤖 Dani' : m.author === 'sistema' ? 'Envio automático' : autor
  return (
    <div className={`flex mb-1.5 ${nossa ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] md:max-w-[70%] rounded-xl px-3 py-2 text-[13px] shadow-sm ${
        nossa ? 'bg-leaf-bg border border-leaf-line' : 'bg-surface border border-line'}`}>
        {nossa && quem && <div className="text-[10.5px] font-semibold text-ink-3 mb-0.5">{quem}</div>}
        {citada && (
          <div className="border-l-2 border-brand-mid pl-2 mb-1 text-[11.5px] text-ink-3 line-clamp-2">
            {citada.body ?? (citada.media_kind ? 'Anexo' : '')}
          </div>
        )}
        <Anexo m={m} url={url} />
        {m.body && <p className="whitespace-pre-wrap break-words text-ink">{m.body}</p>}
        <div className="flex items-center gap-2 justify-end mt-0.5">
          <span className="text-[10px] text-ink-muted tnum">{horaDaMensagem(m.created_at)}</span>
          {nossa && <Status m={m} />}
        </div>
        {m.status === 'falhou' && (
          <p role="alert" className="text-[11px] text-danger mt-0.5">
            Não foi enviada{m.error ? `: ${m.error}` : '.'}
          </p>
        )}
      </div>
    </div>
  )
}

function Status({ m }: { m: Mensagem }) {
  if (m.status === 'pendente') return <span className="text-[10px] text-ink-muted" title="Enviando">⏳</span>
  if (m.status === 'falhou') return <span className="text-[10px] text-danger" title="Não foi enviada">⚠</span>
  return <span className="text-[10px] text-ok" title="Enviada">✓</span>
}

const rotuloDoAnexo = (m: Mensagem) =>
  m.media_kind === 'audio' ? '🎤 Áudio' : m.media_kind === 'image' ? '📷 Foto'
    : m.media_kind === 'video' ? '🎬 Vídeo' : m.media_kind === 'sticker' ? 'Figurinha'
    : `📄 ${m.media_name ?? 'Arquivo'}`

function Anexo({ m, url }: { m: Mensagem; url?: string | null }) {
  if (!m.media_kind) return null
  if (!m.media_path) {
    return <p className="text-[12px] text-ink-3 italic">{rotuloDoAnexo(m)} (não guardado)</p>
  }
  if (url === undefined) return <p className="text-[12px] text-ink-muted">Carregando anexo…</p>
  if (url === null) {
    return <p className="text-[12px] text-ink-3 italic">{rotuloDoAnexo(m)} (o arquivo não abriu)</p>
  }
  if (m.media_kind === 'image' || m.media_kind === 'sticker') {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="block mb-1">
        <img src={url} alt={m.media_kind === 'sticker' ? 'Figurinha' : 'Foto'}
          className={`${m.media_kind === 'sticker' ? 'max-w-32' : 'max-w-full max-h-72'} rounded-lg`} />
      </a>
    )
  }
  if (m.media_kind === 'audio') return <audio controls src={url} className="max-w-full mb-1" />
  if (m.media_kind === 'video') return <video controls src={url} className="max-w-full max-h-72 rounded-lg mb-1" />
  return (
    <a href={url} target="_blank" rel="noreferrer"
      className="flex items-center gap-2 mb-1 text-[12.5px] text-brand-mid hover:underline">
      📄 {m.media_name ?? 'Arquivo'}
    </a>
  )
}

function Resposta({ conversa, onEnviou }: { conversa: Conversa; onEnviou: () => void }) {
  const [texto, setTexto] = useState('')
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const entrada = useRef<HTMLInputElement>(null)

  const escolher = (f: File | null) => {
    setErro(null)
    if (!f) { setArquivo(null); return }
    if (!tipoDoAnexo(f.type)) { setErro('Só dá para anexar foto (JPG, PNG) ou PDF.'); return }
    if (f.size > LIMITE_ANEXO_BYTES) { setErro('Arquivo acima de 16 MB: o WhatsApp não aceita.'); return }
    setArquivo(f)
  }

  const pode = !enviando && (texto.trim() !== '' || arquivo !== null)

  const mandar = async () => {
    if (!pode) return
    setEnviando(true)
    setErro(null)
    const e = await enviar(conversa.id, texto, arquivo)
    setEnviando(false)
    if (e) { setErro(e); return }
    setTexto('')
    setArquivo(null)
    if (entrada.current) entrada.current.value = ''
    onEnviou()
  }

  return (
    <div className="border-t border-line bg-surface px-3 py-2">
      {arquivo && (
        <div className="flex items-center gap-2 text-[12px] text-ink-2 mb-1.5">
          <span className="truncate">📎 {arquivo.name}</span>
          <button onClick={() => { escolher(null); if (entrada.current) entrada.current.value = '' }}
            aria-label="Tirar o anexo" className="acao-toque text-ink-3">✕</button>
        </div>
      )}
      {erro && <p role="alert" className="text-[12px] text-danger mb-1.5">{erro}</p>}
      <div className="flex items-end gap-2">
        <label className="acao-toque shrink-0 cursor-pointer text-[18px] leading-none px-1 py-2" title="Anexar foto ou PDF">
          <span aria-hidden>📎</span>
          <span className="sr-only">Anexar foto ou PDF</span>
          <input ref={entrada} type="file" accept="image/jpeg,image/png,image/webp,application/pdf"
            className="hidden" onChange={(e) => escolher(e.target.files?.[0] ?? null)} />
        </label>
        <textarea
          aria-label="Mensagem"
          placeholder={arquivo ? 'Legenda (opcional)…' : 'Escreva a resposta…'}
          rows={1}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            // Enter manda, Shift+Enter quebra a linha, como no WhatsApp Web
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void mandar()
            }
          }}
          className="flex-1 resize-none max-h-40 border border-line rounded-lg px-3 py-2 text-[13px] bg-cream outline-none focus:border-brand"
          style={{ fieldSizing: 'content' } as React.CSSProperties}
        />
        <button onClick={mandar} disabled={!pode}
          className="shrink-0 bg-brand hover:bg-brand-hover text-cream rounded-lg px-4 py-2 text-[13px] font-semibold disabled:opacity-50">
          {enviando ? 'Enviando…' : 'Enviar'}
        </button>
      </div>
    </div>
  )
}
