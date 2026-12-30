import { useState } from 'react'
import { hojeIso } from '../../lib/datas'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import { noFuso, rotuloDoDia } from '../crm/formato'
import { definirSemEnvios, fetchEnviosDoCliente } from './api'
import { STATUS_ITEM, tituloDa } from './formato'

/* Na ficha do cliente: o que os envios automáticos fizeram com a pessoa (o
 * "registrar o envio ou a falha no perfil" do documento da cliente) e a chave
 * de quem pediu para não receber. A cobrança não obedece a chave: é sobre um
 * pedido que a pessoa fez. */

export function EnviosDoCliente({ clienteId, semEnvios, onMudou }: {
  clienteId: string; semEnvios: string | null; onMudou: () => void
}) {
  const { data, loading, error, reload } = useQuery(() => fetchEnviosDoCliente(clienteId), [clienteId])
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const hoje = hojeIso()

  async function alternar() {
    const sem = !semEnvios
    if (sem && !window.confirm('Parar os envios automáticos para esta pessoa? Menu e lembretes deixam de ir para ela. A cobrança de pedido continua.')) return
    setOcupado(true)
    setErro(null)
    const e = await definirSemEnvios(clienteId, sem)
    setOcupado(false)
    if (e) setErro(e)
    else onMudou()
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-start gap-2 flex-wrap">
        <p className="text-[12.5px] text-ink flex-1 min-w-0">
          {semEnvios
            ? <>🔕 Não recebe menu nem lembretes <span className="text-ink-muted">desde {new Date(semEnvios).toLocaleDateString('pt-BR')}</span></>
            : 'Recebe menu e lembretes quando estiver em Aguardando seleção.'}
        </p>
        <button type="button" onClick={() => void alternar()} disabled={ocupado}
          className="text-[12px] text-brand hover:underline acao-toque">
          {semEnvios ? 'Voltar a mandar' : 'Não mandar mais'}
        </button>
      </div>
      {erro && <p role="alert" className="text-[12px] text-danger">{erro}</p>}

      {loading ? <Loading shape="rows" label="Carregando envios…" />
        : error ? <ErrorState message={error} onRetry={reload} />
        : (data ?? []).length === 0 ? (
          <p className="text-[12px] text-ink-muted">Nenhum envio automático para esta pessoa ainda.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {(data ?? []).map((e) => {
              const falhou = e.status === 'falhou' || e.mensagem?.status === 'falhou'
              const quando = e.enviado_em ? noFuso(e.enviado_em) : null
              return (
                <li key={e.id} className="py-1.5 text-[12px] flex flex-col gap-0.5">
                  <div className="flex gap-2 flex-wrap">
                    <span className="font-semibold text-ink">{tituloDa(e.rodada?.rotina ?? '')}</span>
                    <span className="text-ink-3">
                      {e.rodada ? rotuloDoDia(e.rodada.dia, hoje) : ''}
                      {quando && ` · ${quando.hora}`}
                    </span>
                    <span className={falhou ? 'text-danger' : 'text-ink-3'}>
                      {falhou ? 'Falhou' : STATUS_ITEM[e.status]}
                      {e.motivo && ` · ${e.motivo}`}
                      {falhou && e.mensagem?.error && ` · ${e.mensagem.error}`}
                    </span>
                  </div>
                  {e.texto_enviado && (
                    <details>
                      <summary className="cursor-pointer text-ink-muted">mensagem</summary>
                      <p className="whitespace-pre-wrap text-ink-2 bg-cream/60 rounded px-2 py-1 mt-1">{e.texto_enviado}</p>
                    </details>
                  )}
                </li>
              )
            })}
          </ul>
        )}
    </div>
  )
}
