import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorState, Loading } from '../../ui/states'
import { conferirEnvios, conversaDoCliente, escutarCaixa, fetchCaixa, type Conversa } from './api'
import { ABAS, casaBusca, ehEstado, nomeDaConversa, quandoNaLista, type Estado } from './formato'
import { PainelConversa } from './PainelConversa'

/* Caixa de conversas do WhatsApp (CRM, etapa 1). Ref: docs/PLANO-CRM-ETAPA1.md.
 *
 * Três abas e só três (29/12/2026, sem setores): Recepção, onde a Dani
 * responde; Em atendimento, quando alguém da equipe assumiu; Finalizadas.
 * Administrador e Operação; a Cozinha não chega aqui (a RLS devolveria vazio).
 *
 * Aba, conversa aberta e busca moram na URL: recarregar no meio de um
 * atendimento volta para a mesma conversa, e "abre a conversa da Maria" é um
 * link. */

/** Fallback do Realtime, como a folha da Montagem: se o canal cair, a caixa
 *  ainda se atualiza sozinha. */
const ATUALIZAR_A_CADA_MS = 15_000

export function ConversasPage() {
  const { data, loading, error, reload } = useQuery(fetchCaixa, [])
  const [params, setParams] = useSearchParams()
  const aba: Estado = ehEstado(params.get('aba')) ? (params.get('aba') as Estado) : 'recepcao'
  const aberta = params.get('c')
  const busca = params.get('busca') ?? ''
  const doCliente = params.get('cliente')
  const [semConversa, setSemConversa] = useState(false)
  // muda a cada aviso de mensagem nova na conversa aberta: o painel relê
  const [versao, setVersao] = useState(0)

  const mudarUrl = (f: (q: URLSearchParams) => void, replace = false) =>
    setParams((q) => { f(q); return q }, { replace })

  const recarregar = useRef(reload)
  recarregar.current = reload
  const abertaRef = useRef(aberta)
  abertaRef.current = aberta

  // Realtime + fallback por tempo. Os avisos chegam em rajada (a mensagem e o
  // resumo da conversa), então junta tudo numa recarga só.
  useEffect(() => {
    let espera: number | undefined
    const agendar = () => {
      window.clearTimeout(espera)
      espera = window.setTimeout(() => { recarregar.current(); setVersao((v) => v + 1) }, 300)
    }
    const parar = escutarCaixa((_t, conversa) => {
      if (!conversa || conversa === abertaRef.current || _t === 'conversa') agendar()
    })
    const tick = () => { if (document.visibilityState === 'visible') agendar() }
    const id = window.setInterval(tick, ATUALIZAR_A_CADA_MS)
    document.addEventListener('visibilitychange', tick)
    return () => {
      parar()
      window.clearInterval(id)
      window.clearTimeout(espera)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  // envio que o n8n não confirmou vira falha explícita, ao abrir a caixa
  useEffect(() => { void conferirEnvios() }, [])

  // "Abrir conversa" da ficha do cliente chega com ?cliente=<id>
  useEffect(() => {
    if (!doCliente) return
    let vivo = true
    conversaDoCliente(doCliente).then((id) => {
      if (!vivo) return
      setSemConversa(!id)
      if (id) mudarUrl((q) => { q.delete('cliente'); q.set('c', id) }, true)
    })
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doCliente])

  const conversas = useMemo(() => data?.conversas ?? [], [data])
  const achadas = useMemo(() => conversas.filter((c) => casaBusca(c, busca)), [conversas, busca])
  const daAba = achadas.filter((c) => c.state === aba)
  const atual = aberta ? conversas.find((c) => c.id === aberta) ?? null : null

  // Conversa aberta que mudou de estado (alguém assumiu, ou chegou mensagem e
  // reabriu): a aba acompanha, senão ela some da lista que está na frente.
  useEffect(() => {
    if (atual && atual.state !== aba) mudarUrl((q) => q.set('aba', atual.state), true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atual?.state])

  if (loading) return <div className="p-5"><Loading shape="rows" label="Carregando conversas…" /></div>
  if (error) return <div className="p-5"><ErrorState message={error} onRetry={reload} /></div>
  if (!data) return null

  const nomeDe = (id: string | null) => data.equipe.find((m) => m.id === id)?.nome ?? null
  const contar = (e: Estado) => achadas.filter((c) => c.state === e).length
  const naoLidas = (e: Estado) => conversas.filter((c) => c.state === e && c.unread > 0).length

  const abrir = (c: Conversa) => mudarUrl((q) => q.set('c', c.id))
  const fechar = () => mudarUrl((q) => q.delete('c'))

  return (
    <div className="h-[calc(100dvh-3rem)] md:h-dvh flex flex-col">
      <header className="px-5 pt-4 pb-3 flex items-center gap-3 flex-wrap border-b border-line bg-cream">
        <h1 className="text-base font-bold text-brand">Conversas</h1>
        <span
          className={`text-[11.5px] rounded-full px-2.5 py-0.5 border ${
            data.botAtivo ? 'bg-ok-bg border-ok-line text-ok' : 'bg-muted-bg border-line text-ink-3'}`}
          title={data.botAtivo
            ? 'A Dani responde quem está na Recepção.'
            : 'A Dani não responde ninguém: toda conversa fica com a equipe.'}
        >
          🤖 Dani {data.botAtivo ? 'ligada' : 'desligada'}
        </span>
        <div className="flex-1" />
        <input
          aria-label="Buscar conversa"
          placeholder="Buscar por nome ou telefone…"
          value={busca}
          onChange={(e) => mudarUrl((q) => {
            if (e.target.value) q.set('busca', e.target.value); else q.delete('busca')
          }, true)}
          className="border border-line rounded-lg px-3 py-1.5 text-[12.5px] bg-surface outline-none focus:border-brand w-full sm:w-64"
        />
      </header>

      <div className="flex-1 min-h-0 flex">
        {/* a lista: no celular some quando há conversa aberta */}
        <section
          aria-label="Lista de conversas"
          className={`${atual || doCliente ? 'hidden md:flex' : 'flex'} flex-col w-full md:w-80 md:shrink-0 border-r border-line bg-surface min-h-0`}
        >
          <nav aria-label="Abas da caixa" className="flex border-b border-line">
            {ABAS.map((a) => (
              <button
                key={a.id}
                onClick={() => mudarUrl((q) => { q.set('aba', a.id); q.delete('c') })}
                aria-current={aba === a.id ? 'page' : undefined}
                className={`flex-1 px-2 py-2.5 text-[12px] border-b-2 -mb-px ${
                  aba === a.id ? 'border-brand text-brand font-semibold' : 'border-transparent text-ink-3 hover:text-ink'}`}
              >
                {a.rotulo} <span className="tnum">({contar(a.id)})</span>
                {naoLidas(a.id) > 0 && (
                  <span className="ml-1 inline-block w-2 h-2 rounded-full bg-accent align-middle"
                    aria-label={`${naoLidas(a.id)} com mensagem nova`} />
                )}
              </button>
            ))}
          </nav>

          {aba === 'recepcao' && !data.botAtivo && conversas.length > 0 && (
            <p className="px-4 py-2 text-[11.5px] text-ink-3 bg-surface-alt border-b border-line">
              A Dani está desligada: estas conversas esperam alguém da equipe.
            </p>
          )}

          <div className="flex-1 min-h-0 overflow-y-auto">
            {conversas.length === 0 ? (
              <EmptyState
                icon="💬"
                title="Nenhuma conversa ainda"
                body="As mensagens do WhatsApp da LifeBox aparecem aqui a partir de quando a caixa for ligada ao número. As conversas de antes não vêm."
              />
            ) : daAba.length === 0 ? (
              <EmptyState
                icon={busca ? '🔍' : '✓'}
                title={busca ? `Nada nesta aba para “${busca}”`
                  : aba === 'recepcao' ? 'Ninguém esperando na Recepção'
                  : aba === 'atendimento' ? 'Nenhuma conversa em atendimento'
                  : 'Nenhuma conversa finalizada'}
                body={busca ? 'Confira as outras abas: o número entre parênteses é quantas acharam.' : undefined}
              />
            ) : (
              <ul>
                {daAba.map((c) => (
                  <li key={c.id}>
                    <ItemDaLista c={c} ativa={c.id === aberta} responsavel={nomeDe(c.assigned_to)}
                      onAbrir={() => abrir(c)} />
                  </li>
                ))}
              </ul>
            )}
            {data.cortada && (
              <p className="px-4 py-3 text-[11px] text-ink-muted">
                Mostrando as 1.000 conversas mais recentes. As mais antigas aparecem pela busca na ficha do cliente.
              </p>
            )}
          </div>
        </section>

        {/* a conversa */}
        <section aria-label="Conversa" className={`${atual || doCliente ? 'flex' : 'hidden md:flex'} flex-1 min-w-0 flex-col bg-cream`}>
          {atual ? (
            <PainelConversa
              key={atual.id}
              conversa={atual}
              equipe={data.equipe}
              botAtivo={data.botAtivo}
              versao={versao}
              onVoltar={fechar}
              onMudou={() => { reload(); setVersao((v) => v + 1) }}
            />
          ) : doCliente ? (
            semConversa ? (
              <div className="m-auto max-w-sm text-center p-6">
                <EmptyState
                  icon="💬"
                  title="Ainda não há conversa com este cliente"
                  body="A caixa guarda as mensagens a partir de quando foi ligada ao WhatsApp. Quando esta pessoa escrever, ou alguém da equipe falar com ela pelo celular, a conversa aparece aqui."
                />
                <button onClick={() => mudarUrl((q) => q.delete('cliente'))}
                  className="text-[12.5px] text-brand-mid hover:underline acao-toque">
                  Ver todas as conversas
                </button>
              </div>
            ) : (
              <Loading label="Procurando a conversa…" />
            )
          ) : aberta ? (
            <div className="m-auto p-6 text-center text-[12.5px] text-ink-3">
              Esta conversa não está na lista.{' '}
              <button onClick={fechar} className="text-brand-mid hover:underline acao-toque">Voltar</button>
            </div>
          ) : (
            <p className="m-auto text-[12.5px] text-ink-muted">Escolha uma conversa na lista.</p>
          )}
        </section>
      </div>
    </div>
  )
}

function ItemDaLista({ c, ativa, responsavel, onAbrir }: {
  c: Conversa; ativa: boolean; responsavel: string | null; onAbrir: () => void
}) {
  const nome = nomeDaConversa(c)
  const iniciais = nome.replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '').join('') || '#'
  return (
    <button
      onClick={onAbrir}
      aria-current={ativa ? 'true' : undefined}
      className={`w-full text-left flex gap-3 px-4 py-3 border-b border-line-soft ${
        ativa ? 'bg-accent-bg' : 'hover:bg-surface-alt'}`}
    >
      <span aria-hidden className="w-9 h-9 shrink-0 rounded-full bg-brand-mid text-cream grid place-items-center text-[12px] font-semibold">
        {iniciais}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={`truncate text-[13px] ${c.unread > 0 ? 'font-bold text-ink' : 'font-semibold text-ink-2'}`}>
            {nome}
          </span>
          <span className="flex-1" />
          <span className={`text-[10.5px] tnum shrink-0 ${c.unread > 0 ? 'text-accent font-semibold' : 'text-ink-muted'}`}>
            {quandoNaLista(c.last_message_at)}
          </span>
        </span>
        <span className="flex items-center gap-2 mt-0.5">
          <span className="truncate text-[12px] text-ink-3">
            {c.last_direction === 'out' && <span className="text-ink-muted">Você: </span>}
            {c.last_preview ?? ''}
          </span>
          <span className="flex-1" />
          {c.unread > 0 && (
            <span className="shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-accent text-white text-[10.5px] font-bold grid place-items-center tnum"
              aria-label={`${c.unread} ${c.unread === 1 ? 'mensagem nova' : 'mensagens novas'}`}>
              {c.unread}
            </span>
          )}
        </span>
        <span className="flex gap-1.5 mt-1">
          <span className={`text-[10px] rounded px-1.5 py-px border ${
            c.customer_id ? 'border-line text-ink-3' : 'border-accent-line text-accent bg-accent-bg'}`}>
            {c.customer_id ? 'cliente' : c.lead_id ? 'lead' : 'contato'}
          </span>
          {c.state === 'atendimento' && (
            <span className="text-[10px] text-ink-3 truncate">
              {responsavel ? `com ${responsavel}` : 'respondida pelo celular'}
            </span>
          )}
        </span>
      </span>
    </button>
  )
}
