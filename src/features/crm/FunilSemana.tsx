import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { hojeIso } from '../../lib/datas'
import { formatarTelefone, linkWhatsApp } from '../../lib/telefone'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorState, Loading } from '../../ui/states'
import { quandoNaLista } from '../conversas/formato'
import {
  fetchFunil, salvarLembrete, textoDoAnuncio,
  type EmReativacao, type LeadPendente, type OpcaoOrigem, type Pessoa,
} from './api'
import {
  casaBusca, ehFiltro, FILTROS_LEADS, FILTROS_REATIVACAO, horaCurta, noFuso, passaNoFiltro, rotuloDoDia,
  semanas, vencido, type FiltroFunil,
} from './formato'
import { FormLembrete } from './Lembretes'
import { EditorDeOrigem, SeloAConferir } from './Origem'

/* Funil da Semana (CRM, etapa 2; documento "CRM da LifeBox", blocos 2 e 4).
 *
 * Leads: quem chegou nesta semana ou na anterior e ainda não pagou nada.
 * Reativação: quem passou da janela da Aguardando seleção sem pedir. Os dois
 * ficam junto do quadro porque é a mesma conversa da segunda-feira: o quadro
 * é quem já pediu ou costuma pedir, o funil é quem ainda não.
 *
 * Aba, filtro e busca moram na URL, como no resto do sistema. */

type Aba = 'leads' | 'reativacao'
const POR_PAGINA = 40

const PAGAMENTO: Record<string, string> = {
  aguardando_pagamento: 'aguardando pagamento', comprovante_recebido: 'comprovante recebido',
  confirmado: 'pago', parcial: 'pago em parte', recusado: 'pagamento recusado',
}

export function FunilSemana({ weekId }: { weekId: string }) {
  const { data, loading, error, reload } = useQuery(() => fetchFunil(weekId), [weekId])
  const [params, setParams] = useSearchParams()
  const aba: Aba = params.get('funil') === 'reativacao' ? 'reativacao' : 'leads'
  const filtro: FiltroFunil = ehFiltro(params.get('filtro')) ? (params.get('filtro') as FiltroFunil) : 'todos'
  const busca = params.get('busca_funil') ?? ''
  const [mostrar, setMostrar] = useState(POR_PAGINA)
  const hoje = hojeIso()

  const mudar = (f: (q: URLSearchParams) => void) => setParams((q) => { f(q); return q }, { replace: true })

  const filtros = aba === 'leads' ? FILTROS_LEADS : FILTROS_REATIVACAO
  const lista = useMemo(() => {
    const todos = aba === 'leads' ? data?.leads ?? [] : data?.reativacao ?? []
    return (todos as (LeadPendente | EmReativacao)[]).filter((l) => casaBusca(l.nome, l.telefone, busca))
  }, [data, aba, busca])
  const contar = (f: FiltroFunil) => lista.filter((l) => passaNoFiltro(l, f, hoje)).length
  const visiveis = lista.filter((l) => passaNoFiltro(l, filtro, hoje))

  if (loading) return <Loading shape="rows" label="Carregando leads e reativação…" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const vencidos = (l: (LeadPendente | EmReativacao)[]) => l.filter((x) => vencido(x.lembrete_em, hoje)).length

  return (
    <section aria-label="Leads e reativação" className="bg-surface border border-line rounded-xl">
      <header className="px-4 pt-3 flex items-center gap-3 flex-wrap">
        <h2 className="text-[13.5px] font-bold text-brand">Quem ainda não pediu</h2>
        <nav aria-label="Abas do funil" className="flex gap-1">
          {([
            ['leads', `🧲 Leads sem compra (${data.leads.length})`, vencidos(data.leads)],
            ['reativacao', `↺ Reativação (${data.reativacao.length})`, vencidos(data.reativacao)],
          ] as const).map(([id, rotulo, atrasados]) => (
            <button key={id} type="button" aria-current={aba === id ? 'page' : undefined}
              onClick={() => { setMostrar(POR_PAGINA); mudar((q) => { q.set('funil', id); q.delete('filtro') }) }}
              className={`rounded-lg px-3 py-1.5 text-[12px] border ${aba === id
                ? 'bg-brand text-cream border-brand font-semibold' : 'bg-surface border-line text-ink-2 hover:border-brand'}`}>
              {rotulo}
              {atrasados > 0 && (
                <span className="ml-1.5 rounded-full bg-danger text-white px-1.5 text-[10.5px] font-bold tnum"
                  aria-label={`${atrasados} com lembrete vencido`}>{atrasados}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="flex-1" />
        <input aria-label="Buscar no funil" placeholder="Buscar nome ou telefone…" value={busca}
          onChange={(e) => mudar((q) => { if (e.target.value) q.set('busca_funil', e.target.value); else q.delete('busca_funil') })}
          className="border border-line rounded-lg px-3 py-1.5 text-[12px] bg-surface outline-none focus:border-brand w-full sm:w-56" />
      </header>

      <p className="px-4 pt-2 text-[11.5px] text-ink-3">
        {aba === 'leads'
          ? 'Quem escreveu pela primeira vez nesta semana ou na anterior e ainda não tem pedido pago.'
          : 'Clientes com mais semanas sem pedir do que a Aguardando seleção acompanha. O último pedido sai do sistema ou da planilha de antes dele.'}
      </p>

      {aba === 'reativacao' && data.reativados.length > 0 && (
        <p className="mx-4 mt-2 bg-ok-bg border border-ok-line text-ok rounded-lg px-3 py-2 text-[12px]">
          ↺ {data.reativados.length === 1 ? 'Voltou' : 'Voltaram'} nesta semana:{' '}
          {data.reativados.map((r) => {
            const n = `${r.customers?.first_name ?? ''} ${r.customers?.last_name ?? ''}`.trim()
            return `${n} (${semanas(r.semanas_fora)} fora${r.cupom ? `, cupom ${r.cupom}` : ''})`
          }).join(' · ')}
        </p>
      )}

      <div className="px-4 pt-3 flex gap-1.5 flex-wrap" role="group" aria-label="Filtros do funil">
        {filtros.map((f) => (
          <button key={f.id} type="button" aria-pressed={filtro === f.id}
            onClick={() => { setMostrar(POR_PAGINA); mudar((q) => { if (f.id === 'todos') q.delete('filtro'); else q.set('filtro', f.id) }) }}
            className={`rounded-full px-2.5 py-1 text-[11.5px] border ${filtro === f.id
              ? 'bg-brand-mid text-cream border-brand-mid' : 'bg-surface border-line text-ink-2 hover:border-brand'}`}>
            {f.rotulo} <span className="tnum">({contar(f.id)})</span>
          </button>
        ))}
      </div>

      <div className="p-4 flex flex-col gap-2">
        {visiveis.length === 0 ? (
          <EmptyState
            icon={aba === 'leads' ? '🧲' : '↺'}
            title={busca || filtro !== 'todos' ? 'Ninguém com esse filtro'
              : aba === 'leads' ? 'Nenhum lead sem compra nestas duas semanas'
              : 'Ninguém fora da janela da Aguardando'}
            body={aba === 'leads' && !busca && filtro === 'todos'
              ? 'O lead nasce na primeira mensagem de quem ainda não é cliente, pela caixa de Conversas.'
              : undefined}
          />
        ) : (
          visiveis.slice(0, mostrar).map((l) => aba === 'leads'
            ? <LinhaLead key={(l as LeadPendente).lead_id} l={l as LeadPendente} opcoes={data.opcoes} onMudou={reload} />
            : <LinhaReativacao key={(l as EmReativacao).customer_id} l={l as EmReativacao} onMudou={reload} />)
        )}
        {visiveis.length > mostrar && (
          <button type="button" onClick={() => setMostrar((n) => n + POR_PAGINA)}
            className="self-start text-[12px] text-brand-mid hover:underline acao-toque">
            Ver mais {Math.min(POR_PAGINA, visiveis.length - mostrar)} de {visiveis.length - mostrar}
          </button>
        )}
      </div>
    </section>
  )
}

function ProximoPasso({ l, pessoa, onMudou }: {
  l: { lembrete_id: string | null; lembrete_em: string | null; lembrete_hora: string | null; lembrete_nota: string | null }
  pessoa: Pessoa
  onMudou: () => void
}) {
  const [criando, setCriando] = useState(false)
  const hoje = hojeIso()
  const atrasado = vencido(l.lembrete_em, hoje)
  if (criando) {
    return (
      <FormLembrete
        onCancelar={() => setCriando(false)}
        onSalvar={async (v) => {
          const e = await salvarLembrete({ ...pessoa, ...v })
          if (!e) { setCriando(false); onMudou() }
          return e
        }}
      />
    )
  }
  return (
    <div className="flex items-baseline gap-2 flex-wrap text-[12px]">
      <span className="text-ink-muted">Próximo passo:</span>
      {l.lembrete_id && l.lembrete_em ? (
        <span className={atrasado ? 'text-danger font-semibold' : 'text-ink-2'}>
          {atrasado && '⚠ '}{rotuloDoDia(l.lembrete_em, hoje)}{l.lembrete_hora && ` ${horaCurta(l.lembrete_hora)}`}
          {' — '}{l.lembrete_nota}
        </span>
      ) : (
        <span className="text-ink-3">nenhum combinado</span>
      )}
      <button type="button" onClick={() => setCriando(true)}
        className="text-[11.5px] text-brand-mid hover:underline acao-toque">＋ Lembrete</button>
    </div>
  )
}

function Conversa({ conversa, cliente, telefone }: { conversa: string | null; cliente: string | null; telefone: string }) {
  const para = conversa ? `/conversas?c=${conversa}` : cliente ? `/conversas?cliente=${cliente}` : null
  return para ? (
    <Link to={para}
      className="shrink-0 bg-surface border border-line-strong hover:border-brand text-ink-2 rounded-lg px-3 py-1.5 text-[12px] font-semibold">
      💬 Abrir conversa
    </Link>
  ) : (
    <a href={linkWhatsApp(telefone)} target="_blank" rel="noreferrer"
      className="shrink-0 bg-surface border border-line-strong hover:border-brand text-ink-2 rounded-lg px-3 py-1.5 text-[12px] font-semibold">
      WhatsApp
    </a>
  )
}

function UltimoContato({ quando, direcao }: { quando: string | null; direcao?: 'in' | 'out' | null }) {
  if (!quando) return <span className="text-ink-3">sem conversa guardada</span>
  return (
    <span className="text-ink-2">
      {quandoNaLista(quando)}
      {direcao && <span className="text-ink-3"> · {direcao === 'in' ? 'a pessoa escreveu' : 'nós respondemos'}</span>}
    </span>
  )
}

function LinhaLead({ l, opcoes, onMudou }: { l: LeadPendente; opcoes: OpcaoOrigem[]; onMudou: () => void }) {
  const [origem, setOrigem] = useState(false)
  const hoje = hojeIso()
  const anuncio = textoDoAnuncio(l.anuncio)
  const nome = l.nome?.trim() || formatarTelefone(l.telefone)
  // instante em UTC: o dia é o de Boston, não o do corte da string
  const chegou = noFuso(l.primeiro_contato).dia
  return (
    <article aria-label={`Lead ${nome}`} className="border border-line-soft rounded-lg px-3 py-2.5 flex flex-col gap-1.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2 flex-wrap">
            <h3 className="text-[13px] font-bold text-ink">{nome}</h3>
            <span className="text-[11.5px] text-ink-3 tnum">{formatarTelefone(l.telefone)}</span>
            <span className="text-[11.5px] text-ink-3">· chegou {rotuloDoDia(chegou, hoje).toLowerCase()}</span>
          </div>
          <div className="text-[12px] flex gap-2 flex-wrap items-baseline mt-0.5">
            <span className="text-ink-muted">Último contato:</span>
            <UltimoContato quando={l.ultimo_contato} direcao={l.ultima_direcao} />
            {l.pedido_code && (
              <span className="rounded px-1.5 py-px border border-warn-line bg-warn-bg text-warn text-[11px] font-semibold">
                pedido {l.pedido_code} · {PAGAMENTO[l.pedido_pagamento ?? ''] ?? l.pedido_pagamento}
              </span>
            )}
          </div>
        </div>
        <Conversa conversa={l.conversa_id} cliente={l.customer_id} telefone={l.telefone} />
      </div>
      {origem ? (
        <EditorDeOrigem lead={l.lead_id} cliente={l.customer_id} origemId={l.origem_id} detalhe={l.detalhe}
          anuncio={anuncio} opcoes={opcoes} onCancelar={() => setOrigem(false)}
          onSalvo={() => { setOrigem(false); onMudou() }} />
      ) : (
        <div className="flex items-baseline gap-2 flex-wrap text-[12px]">
          <span className="text-ink-muted">Origem:</span>
          <strong className="text-ink">{l.origem ?? 'sem origem'}</strong>
          {l.detalhe && <span className="text-ink-3">· {l.detalhe}</span>}
          {!l.origem_conferida && <SeloAConferir />}
          {anuncio && <span className="text-[11px] text-ink-3">· {anuncio}</span>}
          <button type="button" onClick={() => setOrigem(true)}
            aria-label={`${l.origem_conferida ? 'Corrigir' : 'Conferir'} a origem de ${nome}`}
            className="text-[11.5px] text-brand-mid hover:underline acao-toque">
            {l.origem_conferida ? 'Corrigir' : 'Conferir'}
          </button>
        </div>
      )}
      <ProximoPasso l={l} pessoa={{ lead: l.lead_id, cliente: l.customer_id, conversa: l.conversa_id }} onMudou={onMudou} />
    </article>
  )
}

function LinhaReativacao({ l, onMudou }: { l: EmReativacao; onMudou: () => void }) {
  return (
    <article aria-label={`Reativação ${l.nome}`} className="border border-line-soft rounded-lg px-3 py-2.5 flex flex-col gap-1.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2 flex-wrap">
            <Link to={`/clientes?cliente=${l.customer_id}`} className="text-[13px] font-bold text-ink hover:underline">
              {l.nome}
            </Link>
            <span className="text-[11.5px] text-ink-3 tnum">{formatarTelefone(l.telefone)}</span>
            {l.status === 'pausado' && (
              <span className="text-[10.5px] rounded px-1.5 py-px border border-line text-ink-3">pausado</span>
            )}
          </div>
          <p className="text-[12px] text-ink-2 mt-0.5">
            Último pedido <strong>{l.ultimo_iso.replace(/^\d+-/, '')}</strong>
            {l.da_planilha && <span className="text-ink-3"> (planilha)</span>}
            {' · '}<strong className="text-accent">{semanas(l.semanas)}</strong> sem pedir
          </p>
          <div className="text-[12px] flex gap-2 flex-wrap items-baseline">
            <span className="text-ink-muted">Último contato:</span>
            <UltimoContato quando={l.ultimo_contato} />
          </div>
        </div>
        <Conversa conversa={l.conversa_id} cliente={l.customer_id} telefone={l.telefone} />
      </div>
      <ProximoPasso l={l} pessoa={{ cliente: l.customer_id, conversa: l.conversa_id }} onMudou={onMudou} />
    </article>
  )
}
