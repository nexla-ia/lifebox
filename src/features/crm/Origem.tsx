import { useState } from 'react'
import { useQuery } from '../../lib/useQuery'
import { definirOrigem, fetchOrigem, textoDoAnuncio, type OpcaoOrigem } from './api'

/* A origem do lead ou do cliente, conferida pela equipe (CRM, etapa 2).
 * A automática (padrão do WhatsApp, ou Ads pelo anúncio) entra marcada
 * "a conferir"; quem atende confirma ou corrige, e escreve a campanha, o
 * influenciador ou o parceiro. Lead e cliente da mesma pessoa andam juntos. */

const campo = 'border border-line rounded-lg px-3 py-1.5 text-[12.5px] bg-surface outline-none focus:border-brand'

/** O formulário, para quem já tem os dados na mão (o funil da Semana). */
export function EditorDeOrigem({ cliente, lead, origemId, detalhe: detalheInicial, anuncio, opcoes, onSalvo, onCancelar }: {
  cliente?: string | null
  lead?: string | null
  origemId: string | null
  detalhe: string | null
  anuncio?: string | null
  opcoes: OpcaoOrigem[]
  onSalvo: () => void
  onCancelar: () => void
}) {
  const [origem, setOrigem] = useState(origemId ?? '')
  const [detalhe, setDetalhe] = useState(detalheInicial ?? '')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const salvar = async () => {
    if (!origem) { setErro('Escolha a origem.'); return }
    setSalvando(true)
    setErro(null)
    const e = await definirOrigem({ cliente, lead, origem, detalhe })
    setSalvando(false)
    if (e) setErro(e)
    else onSalvo()
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2 flex-wrap items-end">
        <label className="flex flex-col gap-0.5 text-[10.5px] font-semibold text-ink-muted">
          Origem
          <select aria-label="Origem" value={origem} onChange={(e) => setOrigem(e.target.value)} className={campo}>
            <option value="">Escolha…</option>
            {opcoes.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-[10.5px] font-semibold text-ink-muted flex-1 min-w-40">
          Campanha, influenciador ou parceiro
          <input aria-label="Campanha, influenciador ou parceiro" value={detalhe} maxLength={120}
            placeholder="Ex.: @fulana, Campanha de dezembro"
            onChange={(e) => setDetalhe(e.target.value)} className={campo} />
        </label>
      </div>
      {anuncio && <p className="text-[11.5px] text-ink-3">Chegou por {anuncio}.</p>}
      {erro && <p role="alert" className="text-[12px] text-danger">{erro}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={salvar} disabled={salvando}
          className="rounded-lg px-3 py-1.5 text-[12px] font-semibold bg-brand hover:bg-brand-hover text-cream disabled:opacity-50">
          {salvando ? 'Salvando…' : 'Salvar origem'}
        </button>
        <button type="button" onClick={onCancelar}
          className="rounded-lg px-3 py-1.5 text-[12px] font-semibold bg-surface border border-line-strong text-ink-2">
          Cancelar
        </button>
      </div>
    </div>
  )
}

/** Selo "a conferir", o mesmo em todo lugar. */
export const SeloAConferir = () => (
  <span className="text-[10.5px] rounded px-1.5 py-px border border-warn-line bg-warn-bg text-warn font-semibold">
    origem a conferir
  </span>
)

/** A origem com o botão de conferir, buscando os próprios dados (conversa). */
export function OrigemDaPessoa({ cliente, lead, onMudou }: {
  cliente?: string | null
  lead?: string | null
  onMudou?: () => void
}) {
  const { data, loading, error, reload } = useQuery(
    () => fetchOrigem({ cliente, lead }), [cliente ?? '', lead ?? ''])
  const [editando, setEditando] = useState(false)

  if (!cliente && !lead) return null
  if (loading) return <p className="text-[12px] text-ink-muted" aria-busy="true">Carregando origem…</p>
  if (error) return <p role="alert" className="text-[12px] text-danger">{error}</p>
  if (!data) return null

  const a = data.atual
  const anuncio = textoDoAnuncio(a?.anuncio ?? null)

  if (editando) {
    return (
      <EditorDeOrigem cliente={cliente} lead={lead} origemId={a?.source_id ?? null}
        detalhe={a?.source_detail ?? null} anuncio={anuncio} opcoes={data.opcoes}
        onCancelar={() => setEditando(false)}
        onSalvo={() => { setEditando(false); reload(); onMudou?.() }} />
    )
  }

  const aConferir = !a?.conferida
  return (
    <div className="flex items-baseline gap-2 flex-wrap text-[12.5px]">
      <span className="text-ink-2">
        <span className="text-ink-muted">Origem:</span>{' '}
        <strong className="text-ink">{a?.sources?.name ?? 'sem origem'}</strong>
        {a?.source_detail && <span className="text-ink-3"> · {a.source_detail}</span>}
      </span>
      {aConferir && <SeloAConferir />}
      {anuncio && <span className="text-[11px] text-ink-3">· {anuncio}</span>}
      <button type="button" onClick={() => setEditando(true)}
        className="text-[11.5px] text-brand-mid hover:underline acao-toque">
        {aConferir ? 'Conferir' : 'Corrigir'}
      </button>
    </div>
  )
}
