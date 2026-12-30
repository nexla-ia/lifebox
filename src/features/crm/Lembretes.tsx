import { useState } from 'react'
import { Link } from 'react-router-dom'
import { hojeIso } from '../../lib/datas'
import { useQuery } from '../../lib/useQuery'
import {
  apagarLembrete, concluirLembrete, fetchLembretesDaPessoa, salvarLembrete,
  type Lembrete, type Pessoa,
} from './api'
import { horaCurta, nomeDaPessoa, rotuloDoDia, sugestoesDeData, vencido } from './formato'

/* Lembretes do atendimento (CRM, etapa 2). "Até quinta eu decido" vira um
 * lembrete preso à pessoa: aparece na conversa, na ficha, no funil da Semana
 * e na Agenda, de onde quer que tenha sido criado. */

const campo = 'border border-line rounded-lg px-3 py-1.5 text-[12.5px] bg-surface outline-none focus:border-brand'
const botao = 'rounded-lg px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap disabled:opacity-50'
const primario = `${botao} bg-brand hover:bg-brand-hover text-cream`
const secundario = `${botao} bg-surface border border-line-strong hover:border-brand text-ink-2`

type Valores = { data: string; hora: string | null; nota: string }

export function FormLembrete({ inicial, onSalvar, onCancelar, rotulo = 'Salvar lembrete' }: {
  inicial?: Valores
  onSalvar: (v: Valores) => Promise<string | null>
  onCancelar: () => void
  rotulo?: string
}) {
  const hoje = hojeIso()
  const [data, setData] = useState(inicial?.data ?? sugestoesDeData(hoje)[0].data)
  const [hora, setHora] = useState(horaCurta(inicial?.hora))
  const [nota, setNota] = useState(inicial?.nota ?? '')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const pode = !salvando && !!data && nota.trim() !== ''

  const salvar = async () => {
    if (!pode) return
    setSalvando(true)
    setErro(null)
    const e = await onSalvar({ data, hora: hora || null, nota: nota.trim() })
    setSalvando(false)
    if (e) setErro(e)
  }

  return (
    <div className="bg-surface-alt border border-line-soft rounded-lg p-3 flex flex-col gap-2">
      <div className="flex gap-1.5 flex-wrap" role="group" aria-label="Atalhos de data">
        {sugestoesDeData(hoje).map((s) => (
          <button key={s.rotulo} type="button" onClick={() => setData(s.data)}
            aria-pressed={data === s.data}
            className={`rounded-full px-2.5 py-1 text-[11.5px] border ${data === s.data
              ? 'bg-brand text-cream border-brand' : 'bg-surface border-line text-ink-2 hover:border-brand'}`}>
            {s.rotulo}
          </button>
        ))}
      </div>
      <div className="flex gap-2 flex-wrap">
        <label className="flex flex-col gap-0.5 text-[10.5px] font-semibold text-ink-muted">
          Dia
          <input type="date" aria-label="Dia do lembrete" value={data} min={hoje}
            onChange={(e) => setData(e.target.value)} className={campo} />
        </label>
        <label className="flex flex-col gap-0.5 text-[10.5px] font-semibold text-ink-muted">
          Hora (se tiver)
          <input type="time" aria-label="Hora do lembrete" value={hora}
            onChange={(e) => setHora(e.target.value)} className={campo} />
        </label>
      </div>
      <label className="flex flex-col gap-0.5 text-[10.5px] font-semibold text-ink-muted">
        O que fazer
        <textarea aria-label="O que fazer" rows={2} maxLength={500} value={nota}
          placeholder="Ex.: ela disse que decide até quinta — mandar o menu de novo"
          onChange={(e) => setNota(e.target.value)} className={`${campo} resize-y`} />
      </label>
      {erro && <p role="alert" className="text-[12px] text-danger">{erro}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={salvar} disabled={!pode} className={primario}>
          {salvando ? 'Salvando…' : rotulo}
        </button>
        <button type="button" onClick={onCancelar} className={secundario}>Cancelar</button>
      </div>
    </div>
  )
}

/** Onde abrir a conversa da pessoa do lembrete. */
export function linkDaConversa(l: Pick<Lembrete, 'conversation_id' | 'customer_id'>): string | null {
  if (l.conversation_id) return `/conversas?c=${l.conversation_id}`
  if (l.customer_id) return `/conversas?cliente=${l.customer_id}`
  return null
}

export function ItemLembrete({ l, onMudou, comPessoa = false }: {
  l: Lembrete
  onMudou: () => void
  /** na Agenda o lembrete diz de quem é; na conversa, já se sabe */
  comPessoa?: boolean
}) {
  const hoje = hojeIso()
  const [editando, setEditando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const feito = l.done_at != null
  const atrasado = vencido(l.due_on, hoje, feito)

  const agir = async (f: () => Promise<string | null>) => {
    setOcupado(true)
    setErro(null)
    const e = await f()
    setOcupado(false)
    if (e) setErro(e)
    else onMudou()
  }

  if (editando) {
    return (
      <FormLembrete
        rotulo="Salvar"
        inicial={{ data: l.due_on, hora: l.due_time, nota: l.note }}
        onCancelar={() => setEditando(false)}
        onSalvar={async (v) => {
          const e = await salvarLembrete({ id: l.id, ...v })
          if (!e) { setEditando(false); onMudou() }
          return e
        }}
      />
    )
  }

  const conversa = linkDaConversa(l)
  const nome = nomeDaPessoa(l)

  return (
    <div className={`rounded-lg border px-3 py-2 text-[12.5px] ${
      feito ? 'bg-surface border-line-soft opacity-70'
        : atrasado ? 'bg-danger-bg border-danger-line' : 'bg-surface border-line'}`}>
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className={`font-semibold tnum ${atrasado ? 'text-danger' : 'text-ink-2'}`}>
          {atrasado && '⚠ '}{rotuloDoDia(l.due_on, hoje)}{l.due_time && ` · ${horaCurta(l.due_time)}`}
        </span>
        {comPessoa && (
          conversa
            ? <Link to={conversa} className="font-semibold text-brand-mid hover:underline">{nome}</Link>
            : <span className="font-semibold text-ink">{nome}</span>
        )}
        {feito && <span className="text-[10.5px] text-ok font-semibold">✓ feito</span>}
      </div>
      <p className={`whitespace-pre-wrap break-words mt-0.5 ${feito ? 'line-through text-ink-3' : 'text-ink'}`}>
        {l.note}
      </p>
      {erro && <p role="alert" className="text-[12px] text-danger mt-1">{erro}</p>}
      <div className="flex gap-3 mt-1 flex-wrap">
        {feito ? (
          <button type="button" disabled={ocupado} onClick={() => agir(() => concluirLembrete(l.id, false))}
            aria-label={`Reabrir o lembrete de ${nome}`}
            className="text-[11.5px] text-brand-mid hover:underline acao-toque">Reabrir</button>
        ) : (
          <>
            <button type="button" disabled={ocupado} onClick={() => agir(() => concluirLembrete(l.id))}
              aria-label={`Concluir o lembrete de ${nome}`}
              className="text-[11.5px] font-semibold text-ok hover:underline acao-toque">✓ Feito</button>
            <button type="button" disabled={ocupado} onClick={() => setEditando(true)}
              aria-label={`Reagendar o lembrete de ${nome}`}
              className="text-[11.5px] text-brand-mid hover:underline acao-toque">Reagendar</button>
          </>
        )}
        {comPessoa && conversa && !feito && (
          <Link to={conversa} className="text-[11.5px] text-brand-mid hover:underline acao-toque">
            💬 Abrir conversa
          </Link>
        )}
        <button type="button" disabled={ocupado}
          onClick={() => { if (window.confirm('Apagar este lembrete?')) void agir(() => apagarLembrete(l.id)) }}
          aria-label={`Apagar o lembrete de ${nome}`}
          className="text-[11.5px] text-ink-3 hover:text-danger hover:underline acao-toque">Apagar</button>
      </div>
    </div>
  )
}

/** Os lembretes de uma pessoa, com o botão de criar. */
export function LembretesDaPessoa({ pessoa, onMudou, vazio = true }: {
  pessoa: Pessoa
  onMudou?: () => void
  /** mostra a frase de "nenhum lembrete" (a ficha mostra; a conversa, não) */
  vazio?: boolean
}) {
  const chave = `${pessoa.cliente ?? ''}:${pessoa.lead ?? ''}:${pessoa.conversa ?? ''}`
  const { data, loading, error, reload } = useQuery(() => fetchLembretesDaPessoa(pessoa), [chave])
  const [criando, setCriando] = useState(false)
  const [verFeitos, setVerFeitos] = useState(false)
  const mudou = () => { reload(); onMudou?.() }

  const abertos = (data ?? []).filter((l) => !l.done_at)
  const feitos = (data ?? []).filter((l) => l.done_at)

  return (
    <div className="flex flex-col gap-2">
      {loading && <p className="text-[12px] text-ink-muted" aria-busy="true">Carregando lembretes…</p>}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      {!loading && !error && abertos.length === 0 && !criando && vazio && (
        <p className="text-[12px] text-ink-muted">Nenhum lembrete aberto.</p>
      )}
      {abertos.map((l) => <ItemLembrete key={l.id} l={l} onMudou={mudou} />)}
      {criando ? (
        <FormLembrete
          onCancelar={() => setCriando(false)}
          onSalvar={async (v) => {
            const e = await salvarLembrete({ ...pessoa, ...v })
            if (!e) { setCriando(false); mudou() }
            return e
          }}
        />
      ) : (
        <div>
          <button type="button" onClick={() => setCriando(true)} className={secundario}>＋ Lembrete</button>
        </div>
      )}
      {feitos.length > 0 && (
        <div>
          <button type="button" onClick={() => setVerFeitos((v) => !v)}
            className="text-[11.5px] text-ink-3 hover:underline acao-toque">
            {verFeitos ? 'Esconder' : 'Ver'} {feitos.length} {feitos.length === 1 ? 'feito' : 'feitos'}
          </button>
          {verFeitos && (
            <div className="flex flex-col gap-2 mt-1">
              {feitos.map((l) => <ItemLembrete key={l.id} l={l} onMudou={mudou} />)}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
