import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import { noFuso } from '../crm/formato'
import { cobrar, fetchRitmo, quemRecebe, type QuemRecebe } from './api'
import { cabeNaJanela, duracaoEstimadaMin, rotuloDuracao, type Ritmo, type RotinaKey } from './formato'

/* Quem receberia uma rotina AGORA, e quem fica de fora com o porquê. A mesma
 * lista serve à tela de Envios (só olhar) e à cobrança da Semana (marcar e
 * mandar): o servidor decide, a tela mostra. */

/** Na tela de Envios: a rotina como está cadastrada, sobre a semana corrente. */
export function QuemRecebePainel({ rotina, ritmo, comeco }: {
  rotina: RotinaKey; ritmo: Ritmo; comeco?: string
}) {
  const { data, loading, error, reload } = useQuery(() => quemRecebe(rotina), [rotina])
  if (loading) return <Loading shape="rows" label="Conferindo quem recebe…" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null
  return <ListaQuemRecebe dados={data} ritmo={ritmo} comeco={comeco} />
}

const idDa = (p: QuemRecebe['pessoas'][number]) => p.order_id ?? p.customer_id

function ListaQuemRecebe({ dados, ritmo, comeco, marcados, onMarcar }: {
  dados: QuemRecebe
  ritmo: Ritmo
  /** hh:mm em que a rodada começa; sem ele, agora */
  comeco?: string
  marcados?: Set<string>
  onMarcar?: (id: string, on: boolean) => void
}) {
  const recebem = dados.pessoas.filter((p) => !p.motivo)
  const fora = dados.pessoas.filter((p) => p.motivo)
  const porMotivo = new Map<string, string[]>()
  for (const p of fora) porMotivo.set(p.motivo!, [...(porMotivo.get(p.motivo!) ?? []), p.nome])
  const n = marcados ? recebem.filter((p) => marcados.has(idDa(p))).length : recebem.length
  const inicio = comeco ?? noFuso(new Date().toISOString()).hora
  const naoCabe = n > 1 && !cabeNaJanela(inicio, n, ritmo)

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface-alt px-3 py-2.5">
      {dados.fechou && !marcados && (
        <p className="text-[12px] text-ink-3">
          A {dados.semana.replace(/^\d+-/, '')} já fechou: menu e lembretes não saem mais nesta semana.
        </p>
      )}
      <p className="text-[12.5px] text-ink">
        <strong className="tnum">{n}</strong> {n === 1 ? 'pessoa recebe' : 'pessoas recebem'}
        {n > 1 && <> · leva cerca de <span className="tnum">{rotuloDuracao(duracaoEstimadaMin(n, ritmo))}</span> no ritmo atual</>}
      </p>
      {naoCabe && (
        <p className="text-[12px] text-danger">
          Começando às {inicio}, passa das {ritmo.fim}, quando os envios param: quem sobrar na fila não recebe hoje.
        </p>
      )}
      {recebem.length > 0 && (
        <ul className="flex flex-col gap-0.5 max-h-48 overflow-y-auto text-[12px] text-ink-2">
          {recebem.map((p) => {
            const rotulo = <>{p.nome}{p.codigo ? <span className="text-ink-3 tnum"> · {p.codigo}</span> : null}</>
            return (
              <li key={idDa(p)}>
                {marcados && onMarcar ? (
                  <label className="flex items-center gap-2 py-0.5">
                    <input type="checkbox" checked={marcados.has(idDa(p))}
                      onChange={(e) => onMarcar(idDa(p), e.target.checked)} />
                    {rotulo}
                  </label>
                ) : rotulo}
              </li>
            )
          })}
        </ul>
      )}
      {porMotivo.size > 0 && (
        <details className="text-[12px] text-ink-3">
          <summary className="cursor-pointer">{fora.length} {fora.length === 1 ? 'fica' : 'ficam'} de fora</summary>
          <ul className="mt-1 flex flex-col gap-1">
            {[...porMotivo].map(([m, nomes]) => (
              <li key={m}><strong className="font-semibold">{m}:</strong> {nomes.join(', ')}</li>
            ))}
          </ul>
        </details>
      )}
      {dados.exemplo && (
        <div className="flex flex-col gap-1">
          <span className="text-[11.5px] text-ink-3">
            Como fica para {recebem[0]?.nome.split(' ')[0]}. Cada pessoa recebe esta ideia escrita de outro jeito.
          </span>
          <p className="whitespace-pre-wrap text-[12.5px] text-ink bg-surface border border-line rounded-lg px-3 py-2">
            {dados.exemplo}
          </p>
        </div>
      )}
    </div>
  )
}

/** "📲 Cobrar" na coluna Aguardando pagamento da Semana. A janela lista
 *  quem deve, todos marcados, e quem não recebe com o porquê (mandou o
 *  comprovante, já pagou). A cobrança sai no ritmo dos envios, não de uma vez. */
export function BotaoCobrar({ weekId }: { weekId: string }) {
  const [aberta, setAberta] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setAberta(true)}
        className="text-[11.5px] font-semibold text-brand hover:underline acao-toque">
        📲 Cobrar
      </button>
      {aberta && <JanelaCobranca weekId={weekId} onFechar={() => setAberta(false)} />}
    </>
  )
}

function JanelaCobranca({ weekId, onFechar }: { weekId: string; onFechar: () => void }) {
  const { data, loading, error, reload } = useQuery(async () => {
    const [q, r] = await Promise.all([quemRecebe('cobranca', weekId), fetchRitmo()])
    if (q.error) return { data: null, error: q.error }
    if (r.error) return { data: null, error: r.error }
    return { data: { quem: q.data!, ritmo: r.data! }, error: null }
  }, [weekId])
  const [marcados, setMarcados] = useState<Set<string> | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [feito, setFeito] = useState<number | null>(null)

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onFechar() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onFechar])

  // todos marcados ao abrir; depois é a equipe que desmarca
  const elegiveis = (data?.quem.pessoas ?? []).filter((p) => !p.motivo).map(idDa)
  const marcadosAgora = marcados ?? new Set(elegiveis)

  async function mandar() {
    const ids = elegiveis.filter((id) => marcadosAgora.has(id))
    setOcupado(true)
    setErro(null)
    const r = await cobrar(ids)
    setOcupado(false)
    if (r.erro) setErro(r.erro)
    else setFeito(ids.length)
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/30 grid place-items-center p-4" onClick={onFechar}>
      <div role="dialog" aria-modal="true" aria-label="Cobrar pelo WhatsApp"
        onClick={(e) => e.stopPropagation()}
        className="bg-surface rounded-xl border border-line shadow-lg p-4 w-full max-w-md flex flex-col gap-3 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start gap-2">
          <h3 className="text-[14px] font-bold text-brand flex-1">📲 Cobrar pelo WhatsApp</h3>
          <button type="button" onClick={onFechar} aria-label="Fechar"
            className="text-ink-muted hover:text-ink text-[16px] leading-none acao-toque">✕</button>
        </div>

        {feito !== null ? (
          <>
            <p className="text-[12.5px] text-ok">
              ✓ {feito} {feito === 1 ? 'cobrança entrou' : 'cobranças entraram'} na fila. Saem uma de cada vez,
              no ritmo dos envios, e antes de cada uma o sistema confere de novo se o pedido ainda está sem pagamento.
            </p>
            <div className="flex gap-3">
              <Link to="/envios" className="text-[12.5px] text-brand hover:underline acao-toque">Acompanhar em Envios</Link>
              <button type="button" onClick={onFechar} className="text-[12.5px] text-ink-2 hover:underline acao-toque">Fechar</button>
            </div>
          </>
        ) : loading ? <Loading shape="rows" label="Conferindo quem deve…" />
          : error ? <ErrorState message={error} onRetry={reload} />
          : data && (
            <>
              <ListaQuemRecebe dados={data.quem} ritmo={data.ritmo} marcados={marcadosAgora}
                onMarcar={(id, on) => {
                  const s = new Set(marcadosAgora)
                  if (on) s.add(id)
                  else s.delete(id)
                  setMarcados(s)
                }} />
              <p className="text-[11.5px] text-ink-muted leading-relaxed">
                O texto é o da rotina Cobrança, em Envios. Quem mandar o comprovante ou pagar
                antes da vez dele sai da fila sozinho.
              </p>
              {erro && <p role="alert" className="text-[12px] text-danger">{erro}</p>}
              <div className="flex gap-2">
                <button type="button" onClick={() => void mandar()}
                  disabled={ocupado || elegiveis.every((id) => !marcadosAgora.has(id))}
                  className="bg-brand hover:bg-brand-hover disabled:bg-line-strong text-cream rounded-lg px-4 py-2 text-[12.5px] font-semibold">
                  {ocupado ? 'Mandando…' : 'Mandar cobrança'}
                </button>
                <button type="button" onClick={onFechar}
                  className="rounded-lg px-4 py-2 text-[12.5px] border border-line-strong text-ink-2 hover:border-brand">
                  Cancelar
                </button>
              </div>
            </>
          )}
      </div>
    </div>
  )
}
