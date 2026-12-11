import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { formatarTelefone, linkWhatsApp } from '../../lib/telefone'
import { money } from '../../lib/supabase'
import { EmptyState, ErrorState, Loading } from '../../ui/states'
import {
  fetchClientes, fetchClientesSumindo, type Cliente, type StatusCliente,
} from './api'
import { FormCliente } from './FormCliente'
import { SeletorRota } from './SeletorRota'
import { FichaCliente } from './FichaCliente'
import { SeloLead, SeloStatus } from './selos'
import { filtrarClientes } from './filtro'

/* Tela 9.4 · Clientes. Ref: protótipo 4a, 4b, 4c, 4d.
 *
 * Admin e Operação; a Cozinha não chega aqui (§3). O cliente é permanente e
 * nunca se duplica: 1 cliente → N pedidos ao longo das semanas (§1, §6.1). */

const FILTROS: { id: StatusCliente | 'todos'; rotulo: string }[] = [
  { id: 'todos', rotulo: 'Todos' },
  { id: 'ativo', rotulo: 'Ativos' },
  { id: 'pausado', rotulo: '⏰ Pausados' },
  { id: 'cancelado', rotulo: '❌ Cancelados' },
  { id: 'lead', rotulo: '🧲 Leads' },
]

type Vista =
  | { tela: 'lista' }
  | { tela: 'ficha'; id: string }
  | { tela: 'form'; cliente: Cliente | null; nomeInicial?: string }

export function ClientesPage() {
  const { data, loading, error, reload } = useQuery(fetchClientes, [])
  // `?cliente=<id>` abre direto a ficha: é por onde o quadro da Semana manda
  // a equipe ("Abrir ficha" no cartão de quem ainda não pediu)
  const [params, setParams] = useSearchParams()
  const [vista, setVistaEstado] = useState<Vista>(() => {
    const id = params.get('cliente')
    return id ? { tela: 'ficha', id } : { tela: 'lista' }
  })
  const setVista = (v: Vista) => {
    setVistaEstado(v)
    if (v.tela !== 'ficha' && params.has('cliente')) {
      setParams((q) => { q.delete('cliente'); return q }, { replace: true })
    }
  }
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState<StatusCliente | 'todos'>('todos')
  const [rotaFiltro, setRotaFiltro] = useState('')

  const clientes = data?.clientes ?? []

  const visiveis = useMemo(
    () => filtrarClientes(clientes, { busca, status: filtro, rotaId: rotaFiltro }),
    [clientes, busca, filtro, rotaFiltro],
  )

  if (loading) return <div className="p-5"><Loading shape="rows" label="Carregando clientes…" /></div>
  if (error) return <div className="p-5"><ErrorState message={error} onRetry={reload} /></div>
  if (!data) return null

  if (vista.tela === 'form') {
    return (
      <div className="p-5">
        <FormCliente
          dados={data}
          cliente={vista.cliente}
          nomeInicial={vista.nomeInicial}
          onCancelar={() => setVista(vista.cliente ? { tela: 'ficha', id: vista.cliente.id } : { tela: 'lista' })}
          onSalvo={(id) => { reload(); setVista({ tela: 'ficha', id }) }}
        />
      </div>
    )
  }

  if (vista.tela === 'ficha') {
    const cliente = clientes.find((c) => c.id === vista.id)
    if (!cliente) return <div className="p-5"><Loading label="Carregando ficha…" /></div>
    return (
      <div className="p-5">
        <FichaCliente
          cliente={cliente}
          dados={data}
          onVoltar={() => setVista({ tela: 'lista' })}
          onEditar={() => setVista({ tela: 'form', cliente })}
          onMudou={reload}
        />
      </div>
    )
  }

  const contar = (id: StatusCliente | 'todos') =>
    id === 'todos' ? clientes.length : clientes.filter((c) => c.status === id).length

  return (
    <div className="p-5 flex flex-col gap-4">
      <header className="flex items-center gap-3 flex-wrap">
        <h1 className="text-base font-bold text-brand">Clientes</h1>
        <span className="text-[12.5px] text-ink-3">
          {clientes.length} cadastro{clientes.length === 1 ? '' : 's'}
        </span>
        <div className="flex-1" />
        <input
          aria-label="Buscar cliente"
          placeholder="Buscar por nome, telefone ou ZIP…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          className="border border-line rounded-lg px-3 py-1.5 text-[12.5px] bg-surface outline-none focus:border-brand w-64"
        />
        <button
          onClick={() => setVista({ tela: 'form', cliente: null })}
          className="bg-brand hover:bg-brand-hover text-cream rounded-lg px-4 py-2 text-[13px] font-semibold whitespace-nowrap"
        >
          ＋ Novo cliente
        </button>
      </header>

      <Sumindo />

      <div className="flex gap-2 items-center flex-wrap">
        {FILTROS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFiltro(f.id)}
            className={`rounded-full px-3 py-1 text-[12px] border ${
              filtro === f.id
                ? 'bg-brand border-brand text-cream font-semibold'
                : 'bg-surface border-line text-ink-2 hover:border-brand'
            }`}
          >
            {f.rotulo} · {contar(f.id)}
          </button>
        ))}
        <span className="w-px h-5 bg-line mx-1" />
        <select
          aria-label="Filtrar por rota"
          value={rotaFiltro}
          onChange={(e) => setRotaFiltro(e.target.value)}
          className="border border-line rounded-lg px-3 py-1 text-[12px] bg-surface outline-none focus:border-brand"
        >
          <option value="">Rota: todas</option>
          {data.rotas.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>

      <section className="bg-surface border border-line rounded-xl overflow-hidden">
        {clientes.length === 0 ? (
          <EmptyState
            icon="👤"
            title="Nenhum cliente cadastrado"
            body="Cadastre aqui, ou deixe o link público criar sozinho quando alguém fizer o primeiro pedido."
            action={
              <button
                onClick={() => setVista({ tela: 'form', cliente: null })}
                className="bg-brand hover:bg-brand-hover text-cream rounded-lg px-4 py-2 text-sm font-semibold"
              >
                Cadastrar o primeiro
              </button>
            }
          />
        ) : visiveis.length === 0 ? (
          <EmptyState
            icon="🔍"
            title={busca ? `Nenhum cliente para “${busca}”` : 'Nenhum cliente com esses filtros'}
            body="Limpe os filtros ou cadastre agora — o cadastro já abre com o nome buscado."
            action={
              <div className="flex gap-2">
                <button
                  onClick={() => { setBusca(''); setFiltro('todos'); setRotaFiltro('') }}
                  className="bg-surface border border-line-strong text-ink-2 rounded-lg px-4 py-2 text-sm font-semibold"
                >
                  Limpar filtros
                </button>
                {busca && (
                  <button
                    onClick={() => setVista({ tela: 'form', cliente: null, nomeInicial: busca })}
                    className="bg-brand hover:bg-brand-hover text-cream rounded-lg px-4 py-2 text-sm font-semibold"
                  >
                    ＋ Cadastrar “{busca}”
                  </button>
                )}
              </div>
            }
          />
        ) : (
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="bg-surface-alt text-[10.5px] uppercase tracking-wide text-ink-muted">
                <th className="text-left font-semibold px-4 py-2.5">Cliente</th>
                <th className="text-left font-semibold px-3">Telefone</th>
                <th className="text-left font-semibold px-3">Cidade</th>
                <th className="text-left font-semibold px-3">Rota</th>
                <th className="text-left font-semibold px-3">Status</th>
                <th className="px-3" />
              </tr>
            </thead>
            <tbody>
              {visiveis.map((c) => (
                <tr key={c.id} className="border-t border-line-soft hover:bg-cream/60">
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-ink">
                      {c.first_name} {c.last_name ?? ''}
                    </div>
                    <div className="mt-0.5"><SeloLead tipo={c.lead_semana ?? c.lead_type} /></div>
                  </td>
                  <td className="px-3 text-ink-2 tnum whitespace-nowrap">
                    {formatarTelefone(c.phone_e164)}
                  </td>
                  <td className="px-3 text-ink-2">
                    {c.city ?? '—'}
                    {c.zip_code && <span className="text-ink-muted tnum"> · {c.zip_code}</span>}
                  </td>
                  <td className="px-3 text-ink-2">
                    <SeletorRota customerId={c.id} routeId={c.route_id} rotas={data.rotas}
                      nome={`${c.first_name} ${c.last_name ?? ''}`.trim()}
                      onMudou={reload} onErro={(m) => window.alert(m)} />
                  </td>
                  <td className="px-3"><SeloStatus status={c.status} /></td>
                  <td className="px-3 text-right whitespace-nowrap">
                    <button
                      onClick={() => setVista({ tela: 'ficha', id: c.id })}
                      className="text-[12px] text-brand-mid hover:underline acao-toque"
                    >
                      Abrir ficha
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}

/** Quem comprava e parou (reunião de 22/09/2026).
 *
 *  "Para a gente ver algum cliente que comprou em uma semana, mas não está
 *  comprando mais e evitar correr o risco de perder."
 *
 *  Este cliente não aparecia em tela nenhuma, e por um motivo que engana: ele
 *  não tem pendência. Não tem pedido sem pagar, não tem comprovante para
 *  conferir — ele não tem pedido. Some sem fazer barulho.
 *
 *  Skip e Cancelamento ficam fora: um avisou que volta, o outro já tem o
 *  follow-up da semana seguinte (§6.4) e apareceria duas vezes. */
function Sumindo() {
  const [semanas, setSemanas] = useState(2)
  const { data } = useQuery(() => fetchClientesSumindo(semanas), [semanas])
  const [aberto, setAberto] = useState(true)

  const lista = data ?? []
  if (lista.length === 0) return null

  return (
    <section className="bg-warn-bg border border-warn-line rounded-xl px-4 py-3">
      <div className="flex items-baseline gap-2 flex-wrap">
        <button onClick={() => setAberto((v) => !v)}
          className="text-[13px] font-bold text-warn">
          {aberto ? '▾' : '▸'} 📉 {lista.length} cliente{lista.length === 1 ? '' : 's'}
          {' '}parou{lista.length === 1 ? '' : 'ram'} de comprar
        </button>
        <label className="text-[11.5px] text-ink-3 flex items-center gap-1 ml-auto">
          sem pedir há
          <select
            value={semanas}
            onChange={(e) => setSemanas(Number(e.target.value))}
            aria-label="Semanas sem pedido"
            className="bg-surface border border-line rounded-md px-1.5 py-0.5 text-[11.5px]">
            {[1, 2, 3, 4, 6, 8].map((n) => (
              <option key={n} value={n}>{n} semana{n === 1 ? '' : 's'}</option>
            ))}
          </select>
        </label>
      </div>

      {aberto && (
        <ul className="flex flex-col gap-1 mt-2">
          {lista.map((c) => (
            <li key={c.customer_id}
              className="flex items-center gap-2 flex-wrap text-[12px] border-t border-warn-line/60 pt-1.5 first:border-0 first:pt-0">
              <strong className="text-ink">{c.cliente}</strong>
              <span className="text-ink-3">
                {c.semanas_sem_pedido} semana{c.semanas_sem_pedido === 1 ? '' : 's'} sem pedir
              </span>
              <span className="text-ink-muted">
                · último em {new Date(c.ultimo_pedido_em).toLocaleDateString('pt-BR')}
                {c.ultimo_total_cents != null && ` · ${money(c.ultimo_total_cents)}`}
                {' · '}{c.pedidos_no_total} pedido{c.pedidos_no_total === 1 ? '' : 's'} no total
              </span>
              <a href={linkWhatsApp(c.telefone)} target="_blank" rel="noreferrer"
                className="ml-auto text-brand-mid hover:underline acao-toque">
                chamar no WhatsApp ↗
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
