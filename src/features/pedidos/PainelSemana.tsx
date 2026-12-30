import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { baixarCSV } from '../../lib/csv'
import { money } from '../../lib/supabase'
import { formatarTelefone, linkWhatsApp } from '../../lib/telefone'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorState, Loading } from '../../ui/states'
import { moneyInput, parseMoney } from '../../lib/precos'
import {
  apagarPedido, cancelarSemPagamento, darPrazoPagamento, fetchAvisosFalhos, fetchPendencias,
  fetchPainel, mudarPagamento, paraCSV, reenviarAviso, salvarMeta,
  type AvisoPedido, type LinhaPedido, type PainelSemana as Dados,
  type PendenciaPagamento,
} from './semanaApi'
import { definirStatusSemana, dispensarDaSemana } from '../clientes/api'
import { useAuth } from '../../lib/auth'
import { BagsDoCliente } from '../montagem/BagsDoCliente'
import { semanaIsoDe, somarDias } from '../../lib/datas'
import { FunilSemana } from '../crm/FunilSemana'
import { BotaoCobrar } from '../envios/QuemRecebe'

/* Painel da Semana. Ref: protótipo 10a (painel) e 9a (modo planilha).
 *
 * A tela mais usada não é uma tabela: cards que filtram, uma lista do que
 * precisa de ação agora, e um quadro por status de pagamento. A planilha fica
 * a um clique, com o mesmo conteúdo (§8).
 *
 * §6.4: Total Pedidos = Novo Pedido + Renovação. Skip, Cancelamento e Parceria
 * ficam fora do total — aparecem no card "fora do total". */

const COLUNAS = [
  { id: 'sem_pedido', rotulo: '✋ Aguardando seleção', cls: 'bg-muted-bg border-line' },
  { id: 'aguardando_pagamento', rotulo: '💵 Aguardando pagamento', cls: 'bg-warn-bg border-warn-line' },
  { id: 'comprovante_recebido', rotulo: '📎 Comprovante recebido', cls: 'bg-danger-bg border-danger-line' },
  { id: 'confirmado', rotulo: '✓ Confirmado', cls: 'bg-ok-bg border-ok-line' },
] as const

const FORA_DO_TOTAL = ['skip', 'cancelamento', 'parceria', 'follow_up']

type Props = {
  weekId: string
  isoCode: string
  /** segunda-feira da semana (yyyy-mm-dd): é a chave do status à mão */
  inicioSemana: string
  podeEditarMeta: boolean
  /** com cliente: a ficha já abre com a pessoa (cartão de Aguardando seleção) */
  onNovoPedido: (clienteId?: string) => void
  onAbrirPedido: (orderId: string) => void
  /** semana que já terminou: dá para olhar e acertar pagamento, não para
   *  lançar pedido novo nela */
  passada?: boolean
}

export function PainelSemana({
  weekId, isoCode, inicioSemana, podeEditarMeta, onNovoPedido, onAbrirPedido, passada = false,
}: Props) {
  const { data, loading, error, reload } = useQuery(
    () => fetchPainel(weekId, isoCode, inicioSemana), [weekId, isoCode, inicioSemana])
  // A faixa "Sem pagamento" mora AQUI, não dentro dela: o quadro e a faixa
  // olham o mesmo pedido, e recarregar um sem o outro deixou a cliente com o
  // pedido em Confirmado no quadro e "Sem pagamento" em cima, com o botão
  // Cancelar ao lado de um pedido pago (07/12/2026). Toda mudança recarrega
  // os dois juntos.
  const pendencias = useQuery(() => fetchPendencias(weekId), [weekId])
  const recarregar = () => { reload(); pendencias.reload() }
  const [modo, setModo] = useState<'painel' | 'planilha'>('painel')
  const [filtroRota, setFiltroRota] = useState('')
  const [busca, setBusca] = useState('')

  const linhasFiltradas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    const digitos = q.replace(/\D/g, '')
    return (data?.linhas ?? []).filter((l) => {
      if (filtroRota && l.rota !== filtroRota) return false
      if (!q) return true
      if (l.cliente.toLowerCase().includes(q)) return true
      return Boolean(digitos) && l.telefone.includes(digitos)
    })
  }, [data, filtroRota, busca])

  if (loading) return <Loading shape="cards" label="Carregando a semana…" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const rotas = [...new Set((data.linhas.map((l) => l.rota).filter(Boolean) as string[]))]

  return (
    <div className="flex flex-col gap-4">
      <Cards dados={data} isoCode={isoCode} podeEditarMeta={podeEditarMeta} onSaved={reload} />

      <div className="flex gap-2 items-center flex-wrap">
        <div className="flex bg-surface border border-line rounded-lg p-0.5 gap-0.5">
          {(['painel', 'planilha'] as const).map((m) => (
            <button key={m} onClick={() => setModo(m)}
              className={`rounded-md px-3.5 py-1 text-[12px] capitalize ${
                modo === m ? 'bg-brand text-cream font-semibold' : 'text-ink-2 hover:bg-cream'}`}>
              {m === 'painel' ? 'Painel' : 'Planilha'}
            </button>
          ))}
        </div>
        {rotas.length > 0 && (
          <select aria-label="Filtrar por rota" value={filtroRota}
            onChange={(e) => setFiltroRota(e.target.value)}
            className="border border-line rounded-lg px-3 py-1 text-[12px] bg-surface outline-none focus:border-brand">
            <option value="">Rota: todas</option>
            {rotas.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        )}
        <input aria-label="Buscar na semana" placeholder="Buscar cliente ou telefone…"
          value={busca} onChange={(e) => setBusca(e.target.value)}
          className="border border-line rounded-lg px-3 py-1.5 text-[12px] bg-surface outline-none focus:border-brand w-56" />
        <div className="flex-1" />
        {modo === 'planilha' && (
          <button onClick={() => exportar(linhasFiltradas, isoCode)}
            className="bg-surface border border-line-strong hover:border-brand text-ink-2 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold">
            Exportar CSV
          </button>
        )}
        {!passada && (
          <button onClick={() => onNovoPedido()}
            className="bg-brand hover:bg-brand-hover text-cream rounded-lg px-4 py-2 text-[13px] font-semibold">
            ＋ Novo pedido
          </button>
        )}
      </div>

      {/* Antes de qualquer número: mensagem que não saiu é ação pendente, e a
          equipe não tem como descobrir sozinha — o pedido fica lá bonito. */}
      <AvisosFalhos weekId={weekId} />

      {modo === 'painel' ? (
        <>
          <RotinaDeSexta pendencias={pendencias.data ?? []} onMudou={recarregar} />
          <PrecisaDeAcao linhas={data.linhas} />
          <Quadro linhas={linhasFiltradas} onMudou={recarregar} onAbrir={onAbrirPedido}
                  inicioSemana={inicioSemana} weekId={weekId} onNovoPedido={onNovoPedido}
                  cancelados={data.cancelados} />
          {/* CRM etapa 2: quem ainda não pediu (leads e reativação), embaixo
              do quadro, que é quem já pediu ou costuma pedir. */}
          <FunilSemana weekId={weekId} />
        </>
      ) : (
        <Planilha linhas={linhasFiltradas} />
      )}
    </div>
  )
}

function Cards({
  dados, isoCode, podeEditarMeta, onSaved,
}: { dados: Dados; isoCode: string; podeEditarMeta: boolean; onSaved: () => void }) {
  const r = dados.resumo
  const meta = dados.metaCents
  const pct = meta && meta > 0 ? Math.min(100, (r.pedidos_cents / meta) * 100) : null

  const pagamentos = useMemo(() => {
    const c = { aguardando_pagamento: 0, comprovante_recebido: 0, confirmado: 0 }
    for (const l of dados.linhas) {
      const s = l.order?.payment_status
      if (s && s in c) c[s as keyof typeof c]++
    }
    return c
  }, [dados.linhas])

  // clientes, não pedidos: é quantas PESSOAS responderam à semana
  const ativos = r.clientes_com_pedido + r.aguardando_selecao

  return (
    <div className="grid md:grid-cols-3 xl:grid-cols-5 gap-2.5">
      <div className="bg-brand rounded-xl px-3.5 py-3 text-cream">
        <div className="text-[10.5px] uppercase tracking-wide text-nav-item">Pedidos da semana</div>
        <div className="text-[23px] font-bold text-lime leading-tight tnum">
          {money(r.pedidos_cents)}
        </div>
        {pct !== null ? (
          <>
            <div className="h-1.5 rounded-full bg-white/20 my-1.5 overflow-hidden">
              <div className="h-full bg-lime" style={{ width: `${pct}%` }} />
            </div>
            <div className="text-[10.5px] text-nav-item tnum">
              {pct.toFixed(1)}% da meta de {money(meta!)}
              {r.pedidos_cents < meta! && ` · faltam ${money(meta! - r.pedidos_cents)}`}
            </div>
          </>
        ) : (
          <div className="text-[10.5px] text-nav-item mt-1">sem meta definida</div>
        )}
        {podeEditarMeta && <EditarMeta isoCode={isoCode} atual={meta} onSaved={onSaved} />}
        {/* aria-label no valor: sem ele o leitor de tela anuncia só o número,
            e o teste teria que caçar o rótulo pela estrutura do DOM */}
        <div className="flex gap-3 mt-2 pt-2 border-t border-white/15">
          <div className="flex-1">
            <div className="text-[9.5px] uppercase text-nav-item">Faturado</div>
            <div aria-label="Faturado" className="text-[14px] font-bold tnum">
              {money(r.faturado_cents)}
            </div>
          </div>
          <div className="flex-1">
            <div className="text-[9.5px] uppercase text-warn-line">A receber</div>
            <div aria-label="A receber" className="text-[14px] font-bold text-warn-line tnum">
              {money(r.a_receber_cents)}
            </div>
          </div>
        </div>
      </div>

      <Card titulo="Total Pedidos" valor={String(r.total_pedidos)}
        detalhe={`✅ ${r.novo_pedido} Novo · 🔁 ${r.renovacao} Renovação`}
        nota={r.total_pedidos !== r.clientes_com_pedido
          // Novo e Renovação contam PESSOAS; o total conta PEDIDOS. Quando
          // alguém pede duas vezes os números deixam de bater, e o certo é
          // dizer por quê em vez de deixar a equipe achando que errou a conta
          ? `de ${r.clientes_com_pedido} clientes — alguém pediu mais de uma vez`
          : 'conta na semana do pedido, mesmo sem pagamento'} />

      <Card titulo="Seleção"
        valor={`${r.aguardando_selecao}`} valorSufixo="aguardando"
        detalhe={ativos > 0
          ? `${r.clientes_com_pedido} de ${ativos} clientes responderam`
          : 'nenhum cliente na semana ainda'}
        tom={r.aguardando_selecao > 0 ? 'warn' : undefined} />

      <Card titulo="Pagamentos"
        valor={`${pagamentos.aguardando_pagamento} · ${pagamentos.comprovante_recebido} · ${pagamentos.confirmado}`}
        detalhe="aguardando · comprovante · confirmado"
        nota={pagamentos.comprovante_recebido > 0
          ? `${pagamentos.comprovante_recebido} para conferir`
          : undefined}
        tom={pagamentos.comprovante_recebido > 0 ? 'danger' : undefined} />

      <div className="bg-surface border border-line rounded-xl px-3.5 py-3">
        <div className="text-[10.5px] uppercase tracking-wide text-ink-muted font-semibold">
          Fora do total
        </div>
        <div className="flex flex-col gap-0.5 mt-1 text-[12px]">
          <LinhaFora rotulo="🕒 Skip" n={r.skip} cor="text-warn" />
          <LinhaFora rotulo="❌ Cancelamento" n={r.cancelamento} cor="text-danger" />
          <LinhaFora rotulo="🎁 Parceria" n={r.parceria} cor="text-accent" />
          <LinhaFora rotulo="🟠 Follow-up" n={r.follow_up} cor="text-late-text" />
        </div>
        {r.parceria > 0 && (
          <div className="text-[10.5px] text-accent mt-1.5 tnum">
            valor comercial {money(r.parceria_valor_comercial_cents)}
          </div>
        )}
      </div>
    </div>
  )
}

function EditarMeta({
  isoCode, atual, onSaved,
}: { isoCode: string; atual: number | null; onSaved: () => void }) {
  const [editando, setEditando] = useState(false)
  const [texto, setTexto] = useState(atual ? moneyInput(atual) : '')
  const [erro, setErro] = useState<string | null>(null)

  if (!editando) {
    return (
      <button onClick={() => setEditando(true)}
        className="text-[10.5px] text-lime hover:underline acao-toque mt-1">
        {atual ? 'editar meta' : 'definir meta'}
      </button>
    )
  }
  return (
    <div className="flex gap-1 mt-1.5">
      <input aria-label="Meta da semana" value={texto} onChange={(e) => setTexto(e.target.value)}
        className="w-24 rounded-md px-2 py-1 text-[12px] text-ink bg-white outline-none tnum" />
      <button onClick={async () => {
        const c = parseMoney(texto)
        if (c === null) { setErro('Valor inválido.'); return }
        // gravar calado era o pior caso: a meta "salvava" e sumia no F5
        const { error } = await salvarMeta(isoCode, c)
        if (error) { setErro(error.message); return }
        setErro(null)
        setEditando(false)
        onSaved()
      }} className="bg-lime text-brand rounded-md px-2.5 py-1 text-[11.5px] font-semibold">
        Salvar
      </button>
      {erro && <span role="alert" className="text-[11px] text-danger self-center">{erro}</span>}
    </div>
  )
}

/** §9.1: a lista esvazia conforme a equipe resolve. */
function PrecisaDeAcao({ linhas }: { linhas: LinhaPedido[] }) {
  const semSelecao = linhas.filter((l) => !l.order && !FORA_DO_TOTAL.includes(l.order_status))
  const aConferir = linhas.filter((l) => l.order?.payment_status === 'comprovante_recebido')
  const semPagamento = linhas.filter((l) => l.order?.payment_status === 'aguardando_pagamento')
  const posCutoff = linhas.filter((l) => l.order?.post_cutoff)

  const itens = [
    semSelecao.length > 0 && {
      icone: '✋', tom: 'warn' as const,
      titulo: `Aguardando seleção · ${semSelecao.length}`,
      detalhe: semSelecao.map((l) => l.cliente).join(', '),
      acao: semSelecao[0] && {
        rotulo: 'Chamar no WhatsApp',
        href: linkWhatsApp(semSelecao[0].telefone),
      },
    },
    aConferir.length > 0 && {
      icone: '📎', tom: 'danger' as const,
      titulo: `Comprovante para conferir · ${aConferir.length}`,
      detalhe: aConferir.map((l) => `${l.cliente} (${money(l.order!.total_cents)})`).join(' · '),
    },
    semPagamento.length > 0 && {
      icone: '💵', tom: 'warn' as const,
      titulo: `Aguardando pagamento · ${semPagamento.length}`,
      detalhe: semPagamento.map((l) => l.cliente).join(', '),
    },
    posCutoff.length > 0 && {
      icone: '⏰', tom: 'late' as const,
      titulo: `Pedido lançado após o cutoff · ${posCutoff.length}`,
      detalhe: 'A cozinha precisa refazer a contagem — reimprima a folha de produção.',
    },
  ].filter(Boolean) as {
    icone: string; tom: 'warn' | 'danger' | 'late'; titulo: string
    detalhe: string; acao?: { rotulo: string; href: string }
  }[]

  return (
    <section className="bg-surface border border-line rounded-xl px-4 py-3.5">
      <div className="flex items-baseline gap-2 mb-2.5">
        <h2 className="text-[13.5px] font-bold text-brand">Precisa de ação agora</h2>
        <span className="text-[11.5px] text-ink-muted">
          {itens.length === 0 ? 'nada pendente' : `${itens.length} itens`}
        </span>
      </div>

      {itens.length === 0 ? (
        <div className="text-center py-6">
          <div className="text-2xl mb-1">🎉</div>
          <p className="text-[14px] font-bold text-ink">Tudo em dia</p>
          <p className="text-[12.5px] text-ink-3 max-w-sm mx-auto mt-0.5">
            Nenhuma seleção pendente, nenhum comprovante para conferir e nenhum
            pagamento em aberto.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {itens.map((i, k) => {
            const cls = { warn: 'bg-warn-bg border-warn-line text-warn',
                          danger: 'bg-danger-bg border-danger-line text-danger',
                          late: 'bg-late-bg border-late-line text-late-text' }[i.tom]
            return (
              <li key={k} className={`flex items-center gap-3 border rounded-lg px-3 py-2.5 ${cls}`}>
                <span aria-hidden className="text-base">{i.icone}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-[12.5px] font-bold">{i.titulo}</div>
                  <div className="text-[11.5px] text-ink-3 truncate">{i.detalhe}</div>
                </div>
                {i.acao && (
                  <a href={i.acao.href} target="_blank" rel="noreferrer"
                    className="bg-[#25D366] text-white rounded-md px-3 py-1.5 text-[11.5px] font-semibold whitespace-nowrap">
                    {i.acao.rotulo}
                  </a>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Quadro({ linhas, onMudou, onAbrir, inicioSemana, weekId, onNovoPedido, cancelados }: {
  linhas: LinhaPedido[]; onMudou: () => void; onAbrir: (orderId: string) => void
  inicioSemana: string; weekId: string; onNovoPedido: (clienteId?: string) => void
  cancelados: Dados['cancelados']
}) {
  // quem está fora do total (Skip, Cancelamento, Follow-up) também muda de
  // status por aqui: clicar no nome abre as mesmas ações do cartão
  const [foraAberto, setForaAberto] = useState<string | null>(null)
  const coluna = (id: string) =>
    id === 'sem_pedido'
      ? linhas.filter((l) => !l.order && !FORA_DO_TOTAL.includes(l.order_status))
      // parcial é dinheiro a receber: mora na coluna de quem ainda deve
      : linhas.filter((l) => (l.order?.payment_status === 'parcial'
          ? 'aguardando_pagamento' : l.order?.payment_status) === id)

  const fora = linhas.filter((l) => FORA_DO_TOTAL.includes(l.order_status))
  // a semana de antes desta, '2026-W52': é ela que separa os dois grupos
  const anterior = semanaIsoDe(somarDias(inicioSemana, -7))

  return (
    <section>
      <div className="flex items-baseline gap-2 mb-2">
        <h2 className="text-[13.5px] font-bold text-brand">Quadro por pagamento</h2>
        <span className="text-[11.5px] text-ink-muted">
          clique no cartão para avançar o status
        </span>
      </div>

      <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-2.5 items-start">
        {COLUNAS.map((c) => {
          const lista = coluna(c.id)
          return (
            <div key={c.id} className={`rounded-xl border p-2.5 ${c.cls}`}>
              <div className="flex justify-between items-center gap-2 mb-2">
                <span className="text-[12px] font-bold text-ink-2 flex-1">{c.rotulo}</span>
                {/* CRM etapa 3: a cobrança pelo WhatsApp sai daqui, no ritmo
                    dos envios automáticos */}
                {c.id === 'aguardando_pagamento' && lista.length > 0 && <BotaoCobrar weekId={weekId} />}
                <span className="bg-surface border border-line text-ink-3 rounded-full px-2 py-0.5 text-[11px] font-bold">
                  {lista.length}
                </span>
              </div>
              {lista.length === 0 ? (
                <p className="border border-dashed border-line rounded-lg py-5 text-center text-[11.5px] text-ink-muted">
                  vazio
                </p>
              ) : c.id === 'sem_pedido' ? (
                // rolagem DENTRO da coluna (14/12/2026): Aguardando chegou a
                // 61 cartões e empurrava o resto da tela para muito abaixo
                <div className="flex flex-col gap-2 max-h-[70vh] overflow-y-auto pr-0.5 -mr-0.5">
                  {gruposAguardando(lista, anterior).map((g) => g.lista.length > 0 && (
                    <div key={g.id} className="flex flex-col gap-2">
                      {/* o título acompanha a rolagem: com 60 cartões, o
                          segundo grupo começa bem abaixo da dobra */}
                      <h3 className="sticky top-0 z-[1] bg-muted-bg py-0.5 flex justify-between items-baseline gap-2 text-[11px] font-bold text-ink-3">
                        <span>{g.titulo}</span>
                        <span className="tnum">{g.lista.length}</span>
                      </h3>
                      <ul className="flex flex-col gap-2">
                        {g.lista.map((l) => (
                          <CartaoPedido key={l.customer_id} linha={l} nota={g.nota(l)}
                                        coluna={c.id} onMudou={onMudou} onAbrir={onAbrir}
                                        inicioSemana={inicioSemana} weekId={weekId} onNovoPedido={onNovoPedido} />
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : (
                <ul className="flex flex-col gap-2 max-h-[70vh] overflow-y-auto pr-0.5 -mr-0.5">
                  {lista.map((l) => (
                    // a chave é o PEDIDO, não a pessoa: o mesmo cliente pode
                    // ter dois pedidos na semana e cairiam com a mesma chave
                    <CartaoPedido key={l.order?.id ?? l.customer_id} linha={l}
                                  coluna={c.id} onMudou={onMudou} onAbrir={onAbrir}
                                  inicioSemana={inicioSemana} weekId={weekId} onNovoPedido={onNovoPedido} />
                  ))}
                </ul>
              )}
            </div>
          )
        })}
      </div>

      {fora.length > 0 && (
        <div className="bg-surface border border-line rounded-lg px-3.5 py-2.5 mt-2.5 flex items-center gap-3 flex-wrap">
          <span className="text-[12.5px] font-semibold text-ink-2">
            {fora.length} fora da semana
          </span>
          <span className="flex-1 flex flex-wrap gap-1">
            {fora.map((l) => (
              <button key={l.order?.id ?? l.customer_id} type="button"
                aria-expanded={foraAberto === l.customer_id}
                // Parceria tem pedido: abre a ficha dele, como qualquer cartão
                onClick={() => (l.order ? onAbrir(l.order.id)
                  : setForaAberto((v) => (v === l.customer_id ? null : l.customer_id)))}
                className={`rounded-full border px-2 py-0.5 text-[11.5px] ${
                  foraAberto === l.customer_id ? 'border-brand text-brand bg-leaf-bg'
                    : 'border-line text-ink-3 hover:border-brand'}`}>
                {rotuloStatus(l.order_status)} {l.cliente}
              </button>
            ))}
          </span>
          <span className="text-[11px] text-ink-muted">não entram no Total Pedidos</span>
          {(() => {
            const l = fora.find((x) => x.customer_id === foraAberto && !x.order)
            return l && (
              <div className="basis-full">
                <AcoesCliente linha={l} inicioSemana={inicioSemana} weekId={weekId}
                  onMudou={() => { setForaAberto(null); onMudou() }} onNovoPedido={onNovoPedido} />
              </div>
            )
          })()}
        </div>
      )}

      {cancelados.length > 0 && (
        <div className="bg-surface border border-line rounded-lg px-3.5 py-2.5 mt-2.5 flex items-center gap-3 flex-wrap">
          <span className="text-[12.5px] font-semibold text-ink-2">
            {cancelados.length} {cancelados.length === 1 ? 'pedido cancelado' : 'pedidos cancelados'}
          </span>
          <span className="flex-1 flex flex-wrap gap-1">
            {cancelados.map((o) => (
              <button key={o.id} type="button" onClick={() => onAbrir(o.id)}
                aria-label={`Abrir pedido cancelado ${o.code} de ${o.cliente}`}
                className="rounded-full border border-line text-ink-3 hover:border-brand px-2 py-0.5 text-[11.5px] line-through decoration-ink-muted">
                {o.code} · {o.cliente}
              </button>
            ))}
          </span>
          <span className="text-[11px] text-ink-muted">abra para apagar de vez</span>
        </div>
      )}
    </section>
  )
}

/** Aguardando seleção em dois grupos (áudio da cliente, 29/12/2026). Na
 *  segunda, quem RECEBEU no domingo ganha o "chegou tudo certinho?", e o menu
 *  vai com outra conversa para quem já vinha sem pedir — para separar, ela
 *  abria a semana anterior e conferia um por um. Quem não recebeu vem do
 *  pedido mais recente para o mais antigo: é a ordem de quem está mais perto
 *  de voltar. */
function gruposAguardando(lista: LinhaPedido[], anterior: string) {
  const curta = (iso: string) => iso.slice(5)   // '2026-W52' → 'W52'
  const porNome = (a: LinhaPedido, b: LinhaPedido) => a.cliente.localeCompare(b.cliente, 'pt-BR')
  const recebeu = lista.filter((l) => l.ultimo_pedido === anterior).sort(porNome)
  const naoRecebeu = lista.filter((l) => l.ultimo_pedido !== anterior).sort((a, b) =>
    (b.ultimo_pedido ?? '').localeCompare(a.ultimo_pedido ?? '') || porNome(a, b))
  return [
    { id: 'recebeu', titulo: `📦 Recebeu na ${curta(anterior)}`, lista: recebeu,
      nota: () => undefined },
    { id: 'nao_recebeu', titulo: `Sem pedido na ${curta(anterior)}`, lista: naoRecebeu,
      nota: (l: LinhaPedido) => (l.ultimo_pedido
        ? `último pedido ${curta(l.ultimo_pedido)}` : 'sem pedido recente') },
  ]
}

const PROXIMO: Record<string, string> = {
  aguardando_pagamento: 'comprovante_recebido',
  comprovante_recebido: 'confirmado',
  parcial: 'confirmado',
}

/** Número do pedido, para abrir a conversa e conferir o comprovante.
 *
 *  A LifeBox decidiu NÃO guardar a imagem do comprovante no banco (28/09/2026):
 *  quem confere abre o WhatsApp e olha lá. Então o número tem de estar à mão no
 *  cartão — sem ele a conferência vira procurar a pessoa na agenda pelo nome.
 *
 *  Copiar existe porque o `wa.me` nem sempre resolve: no computador ele abre o
 *  WhatsApp Web, que pode não estar logado, e quem usa o aplicativo do celular
 *  prefere colar na busca. */
function Telefone({ e164 }: { e164: string }) {
  const [copiado, setCopiado] = useState(false)

  return (
    <div className="flex items-center gap-1.5 mt-1">
      <a
        href={linkWhatsApp(e164)}
        target="_blank"
        rel="noreferrer"
        title="Abrir a conversa no WhatsApp"
        className="text-[11px] text-brand-mid hover:underline acao-toque tnum"
      >
        {formatarTelefone(e164)}
      </a>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(e164)
            setCopiado(true)
            setTimeout(() => setCopiado(false), 1500)
          } catch {
            // navegador sem permissão de área de transferência (ou sem HTTPS):
            // o número continua visível e selecionável ao lado, então não há
            // o que consertar aqui além de não fingir que copiou
            setCopiado(false)
          }
        }}
        aria-label={`Copiar telefone ${formatarTelefone(e164)}`}
        className="text-[10px] text-ink-muted hover:text-ink-2 border border-line rounded px-1.5 py-0.5"
      >
        {copiado ? 'copiado' : 'copiar'}
      </button>
    </div>
  )
}

/** "Apagar" o cartão sem pedido (pedido da cliente, 11/12/2026: "todos têm que
 *  dar para apagar"). Não apaga cliente: tira desta semana, e a dispensa fica
 *  gravada para a próxima abertura do quadro não o trazer de volta. */
async function dispensar(linha: LinhaPedido, weekId: string): Promise<string | null> {
  if (!window.confirm(
    `Tirar ${linha.cliente} de ${rotuloStatus(linha.order_status)} nesta semana?\n\n`
    + 'O cadastro continua. Se a pessoa fizer pedido pelo link, ela volta ao quadro com o pedido.')) return null
  const { error } = await dispensarDaSemana(linha.customer_id, weekId)
  return error ? error.message : ''
}

function CartaoPedido({
  linha, coluna, onMudou, onAbrir, inicioSemana, weekId, onNovoPedido, nota,
}: {
  linha: LinhaPedido; coluna: string; onMudou: () => void
  /** etiqueta a mais no cartão (o último pedido, em Aguardando seleção) */
  nota?: string
  onAbrir: (orderId: string) => void
  inicioSemana: string; weekId: string; onNovoPedido: (clienteId?: string) => void
}) {
  const [ocupado, setOcupado] = useState(false)
  // sem pedido, o cartão abre as ações de status em vez da ficha do pedido
  // (pedido da cliente, 09/12/2026: "clicar em qualquer lugar do cartão")
  const [acoes, setAcoes] = useState(false)
  const [janelaBags, setJanelaBags] = useState(false)
  const proximo = linha.order ? PROXIMO[linha.order.payment_status] : undefined
  const admin = useAuth().profile?.role === 'admin'

  /** Apagar de vez: o pedido de teste ou lançado por engano não conta em nada
   *  (fn_apagar_pedido, só Administrador). Mesma confirmação da ficha. */
  async function apagar() {
    const o = linha.order!
    const pago = coluna === 'confirmado' && o.total_cents > 0
    if (!window.confirm(
      `APAGAR o pedido ${o.code} de ${linha.cliente}?\n\n`
      + 'Ele some de tudo — quadro, produção, montagem, Overview e histórico do cliente — '
      + 'como se nunca tivesse existido. Não tem como desfazer.'
      + (pago ? `\n\n⚠️ Este pedido está PAGO: ${money(o.total_cents)} sai do faturamento.` : ''))) return
    setOcupado(true)
    const { data: r, error } = await apagarPedido(o.id)
    setOcupado(false)
    if (error) { window.alert(error.message); return }
    if (((r as { bags_registradas?: number } | null)?.bags_registradas ?? 0) > 0) {
      window.alert(`${o.code} apagado. A bag que saiu com ele continua registrada com o cliente — se ela não foi entregue, ajuste em Bags.`)
    }
    onMudou()
  }

  // O cartão inteiro abre a ficha (protótipo 9b). É BOTÃO, não div com
  // onClick: sem papel de botão o teclado não alcança e o leitor de tela não
  // anuncia. O botão de avançar status fica FORA dele — botão dentro de botão
  // é HTML inválido, e o clique vira loteria de qual dos dois disparou.
  return (
    <li className="bg-surface border border-line rounded-lg px-2.5 py-2">
      <button
        type="button"
        onClick={() => (linha.order ? onAbrir(linha.order.id) : setAcoes((v) => !v))}
        aria-label={linha.order ? `Abrir pedido de ${linha.cliente}` : `Mudar status de ${linha.cliente}`}
        aria-expanded={linha.order ? undefined : acoes}
        className="w-full text-left"
      >
      <div className="flex justify-between items-baseline gap-2">
        <span className="text-[12.5px] font-bold text-ink truncate">{linha.cliente}</span>
        {linha.order && (
          <span className="text-[11.5px] font-bold text-brand-mid tnum whitespace-nowrap">
            {money(linha.order.total_cents)}
          </span>
        )}
      </div>
      <div className="flex gap-1 flex-wrap mt-1">
        <span className="bg-muted-bg text-ink-3 rounded-full px-2 py-0.5 text-[10px] font-semibold">
          {rotuloStatus(linha.order_status)}
        </span>
        {nota && (
          <span className="border border-line text-ink-3 rounded-full px-2 py-0.5 text-[10px]">
            {nota}
          </span>
        )}
        {linha.order?.post_cutoff && (
          <span className="bg-late text-white rounded-full px-2 py-0.5 text-[9.5px] font-bold">
            pós-cutoff
          </span>
        )}
        {linha.order?.valor_alterado && (
          <span className="bg-warn-bg border border-warn-line text-warn rounded-full px-2 py-0.5 text-[9.5px] font-bold">
            valor alterado
          </span>
        )}
        {linha.order?.payment_status === 'parcial' && (
          <span className="bg-warn-bg border border-warn-line text-warn rounded-full px-2 py-0.5 text-[9.5px] font-bold">
            parcial · falta {money(linha.order.total_cents - linha.order.paid_amount_cents)}
          </span>
        )}
      </div>
      <div className="text-[11px] text-ink-3 mt-1 truncate">
        {[linha.order?.plano, linha.order?.size, linha.rota, linha.order?.forma]
          .filter(Boolean).join(' · ') || formatarTelefone(linha.telefone)}
      </div>
      </button>
      {/* O telefone fica FORA do botão da ficha: link dentro de botão é HTML
          inválido e o clique vira loteria de qual dos dois disparou. É o
          número DO PEDIDO — a conversa em que o comprovante chegou. */}
      {linha.order && (linha.telefone || admin) && (
        <div className="flex items-center gap-2">
          {linha.telefone && <Telefone e164={linha.telefone} />}
          {/* Apagar no próprio cartão (relato da cliente, 10/12/2026): no fim
              da ficha, depois de pagamento e comprovantes, ela não achava. */}
          {admin && (
            <button type="button" disabled={ocupado} onClick={apagar}
              aria-label={`Apagar pedido de ${linha.cliente}`}
              className="ml-auto mt-1 text-[11px] text-danger hover:underline acao-toque">
              Apagar
            </button>
          )}
        </div>
      )}
      {/* Apagar também sem pedido: no Confirmado tinha, em Aguardando não.
          E o botão de bags ao lado (14/12/2026): na segunda a equipe confere
          quantas bags cada um ainda tem em casa, para a coleta. */}
      {!linha.order && linha.order_status === 'aguardando_selecao' && (
        <div className="flex items-center">
          <button type="button" onClick={() => setJanelaBags(true)}
            aria-label={`Bags em casa de ${linha.cliente}`}
            className="mt-1 text-[11px] font-semibold text-brand-mid hover:underline acao-toque">
            🎒 Bags
          </button>
          <button type="button" disabled={ocupado}
            onClick={async () => {
              setOcupado(true)
              const r = await dispensar(linha, weekId)
              setOcupado(false)
              if (r) window.alert(r)
              else if (r === '') onMudou()
            }}
            aria-label={`Apagar ${linha.cliente} de Aguardando seleção`}
            className="ml-auto mt-1 text-[11px] text-danger hover:underline acao-toque">
            Apagar
          </button>
        </div>
      )}
      {janelaBags && (
        <JanelaBags customerId={linha.customer_id} nome={linha.cliente}
          onFechar={() => setJanelaBags(false)} />
      )}
      {!linha.order && acoes && (
        <AcoesCliente linha={linha} inicioSemana={inicioSemana} weekId={weekId}
          onMudou={() => { setAcoes(false); onMudou() }} onNovoPedido={onNovoPedido} />
      )}
      {proximo && (
        <button
          disabled={ocupado}
          onClick={async () => {
            setOcupado(true)
            await mudarPagamento(linha.order!.id, proximo)
            setOcupado(false)
            onMudou()
          }}
          className="mt-1.5 w-full bg-brand hover:bg-brand-hover disabled:opacity-60 text-cream rounded-md py-1 text-[11px] font-semibold"
        >
          {ocupado ? '…' : `→ ${rotuloPagamento(proximo)}`}
        </button>
      )}
    </li>
  )
}

/** "Quantas bags essa pessoa tem em casa?" (reunião de 14/12/2026). Abre
 *  pelo botão 🎒 do cartão de Aguardando seleção: é a lista que a equipe
 *  repassa na segunda para saber o que coletar. */
function JanelaBags({ customerId, nome, onFechar }: {
  customerId: string; nome: string; onFechar: () => void
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onFechar() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onFechar])
  return (
    <div className="fixed inset-0 z-50 bg-black/30 grid place-items-center p-4" onClick={onFechar}>
      <div role="dialog" aria-modal="true" aria-label={`Bags em casa de ${nome}`}
        onClick={(e) => e.stopPropagation()}
        className="bg-surface rounded-xl border border-line shadow-lg p-4 w-full max-w-sm flex flex-col gap-3">
        <div className="flex items-start gap-2">
          <h3 className="text-[14px] font-bold text-brand flex-1">🎒 Bags de {nome}</h3>
          <button type="button" onClick={onFechar} aria-label="Fechar"
            className="text-ink-muted hover:text-ink text-[16px] leading-none acao-toque">✕</button>
        </div>
        <BagsDoCliente customerId={customerId} nome={nome} />
        <p className="text-[11.5px] text-ink-muted leading-relaxed">
          Quantas bags térmicas a pessoa ainda tem em casa. O número vira o saldo
          dela, e a lista de coleta em Bags passa a contar com ele.
        </p>
      </div>
    </div>
  )
}

/** O que a equipe decide sobre quem ainda não pediu: pedir, pular a semana
 *  (Skip) ou sair (Cancelamento). É a mesma regra da ficha do cliente
 *  (fn_definir_status_semana) — o servidor recusa quem tem pedido ativo. */
function AcoesCliente({ linha, inicioSemana, weekId, onMudou, onNovoPedido }: {
  linha: LinhaPedido; inicioSemana: string; weekId: string
  onMudou: () => void; onNovoPedido: (clienteId?: string) => void
}) {
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const atual = linha.order_status

  async function marcar(status: 'skip' | 'cancelamento' | null) {
    setOcupado(true)
    setErro(null)
    const { error } = await definirStatusSemana(linha.customer_id, inicioSemana, status)
    setOcupado(false)
    if (error) { setErro(error.message); return }
    onMudou()
  }

  const botao = 'rounded-md border px-2.5 py-1 text-[11.5px] font-semibold disabled:opacity-60'
  return (
    <div className="mt-2 pt-2 border-t border-line flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-1.5">
        <button type="button" disabled={ocupado} onClick={() => onNovoPedido(linha.customer_id)}
          className={`${botao} bg-brand border-brand text-cream hover:bg-brand-hover`}>
          ＋ Lançar pedido
        </button>
        {(['skip', 'cancelamento'] as const).map((st) => (
          <button key={st} type="button" disabled={ocupado || atual === st}
            aria-pressed={atual === st}
            aria-label={`Marcar ${st === 'skip' ? 'Skip' : 'Cancelamento'} para ${linha.cliente}`}
            onClick={() => marcar(st)}
            className={`${botao} ${atual === st ? 'bg-muted-bg border-line text-ink-3'
              : 'bg-surface border-line-strong text-ink-2 hover:border-brand'}`}>
            {rotuloStatus(st)}
          </button>
        ))}
        {(atual === 'skip' || atual === 'cancelamento') && (
          <button type="button" disabled={ocupado} onClick={() => marcar(null)}
            className={`${botao} bg-surface border-line text-ink-3 hover:border-brand`}>
            Desfazer
          </button>
        )}
        {atual === 'follow_up' && (
          <button type="button" disabled={ocupado}
            onClick={async () => {
              setOcupado(true)
              setErro(null)
              const r = await dispensar(linha, weekId)
              setOcupado(false)
              if (r) setErro(r)
              else if (r === '') onMudou()
            }}
            aria-label={`Tirar ${linha.cliente} de Follow-up nesta semana`}
            className={`${botao} bg-surface border-danger-line text-danger hover:border-danger`}>
            Tirar desta semana
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-3 text-[11.5px]">
        <Link to={`/clientes?cliente=${linha.customer_id}`} className="text-brand-mid hover:underline acao-toque">
          Abrir ficha do cliente
        </Link>
        {linha.telefone && (
          <a href={linkWhatsApp(linha.telefone)} target="_blank" rel="noreferrer"
             className="text-brand-mid hover:underline acao-toque">
            Chamar no WhatsApp ↗
          </a>
        )}
      </div>
      {erro && <p role="alert" className="text-[11.5px] text-danger">{erro}</p>}
    </div>
  )
}

function Planilha({ linhas }: { linhas: LinhaPedido[] }) {
  if (linhas.length === 0) {
    return (
      <section className="bg-surface border border-line rounded-xl">
        <EmptyState icon="📋" title="Nenhuma linha nesta semana"
          body="A semana abriu na segunda. Lance o primeiro pedido ou envie o link pelo WhatsApp." />
      </section>
    )
  }
  return (
    <section className="bg-surface border border-line rounded-xl overflow-x-auto">
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="bg-surface-alt text-[10.5px] uppercase tracking-wide text-ink-muted">
            {['Cliente', 'Telefone', 'Situação', 'Pedido', 'Plano', 'Valor', 'Pagamento', 'Rota']
              .map((h) => (
                <th key={h} className={`font-semibold px-3 py-2.5 ${h === 'Valor' ? 'text-right' : 'text-left'}`}>
                  {h}
                </th>
              ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.customer_id}
              className={`border-t border-line-soft ${l.order?.post_cutoff ? 'bg-late-bg' : ''}`}>
              <td className="px-3 py-2 font-semibold text-ink">{l.cliente}</td>
              <td className="px-3 text-ink-2 tnum whitespace-nowrap">{formatarTelefone(l.telefone)}</td>
              <td className="px-3 text-ink-2 whitespace-nowrap">{rotuloStatus(l.order_status)}</td>
              <td className="px-3 text-ink-3 tnum whitespace-nowrap">{l.order?.code ?? '—'}</td>
              <td className="px-3 text-ink-2">
                {l.order?.plano ?? '—'}
                {l.order?.size && <span className="text-ink-muted"> · {l.order.size}</span>}
              </td>
              <td className="px-3 text-right text-brand-mid font-semibold tnum">
                {l.order ? money(l.order.total_cents) : '—'}
              </td>
              <td className="px-3 text-ink-2 whitespace-nowrap">
                {l.order ? rotuloPagamento(l.order.payment_status) : '—'}
              </td>
              <td className="px-3 text-ink-2">{l.rota ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function Card({
  titulo, valor, valorSufixo, detalhe, nota, tom,
}: {
  titulo: string; valor: string; valorSufixo?: string
  detalhe?: string; nota?: string; tom?: 'warn' | 'danger'
}) {
  const borda = tom === 'warn' ? 'border-warn-line'
              : tom === 'danger' ? 'border-danger-line' : 'border-line'
  const cor = tom === 'warn' ? 'text-warn' : tom === 'danger' ? 'text-danger' : 'text-ink'
  return (
    <div className={`bg-surface border rounded-xl px-3.5 py-3 ${borda}`}>
      <div className="text-[10.5px] uppercase tracking-wide text-ink-muted font-semibold">{titulo}</div>
      <div className={`text-[21px] font-bold leading-tight tnum ${cor}`}>
        {valor}
        {valorSufixo && <span className="text-[12px] font-semibold text-ink-muted"> {valorSufixo}</span>}
      </div>
      {detalhe && <div className="text-[11.5px] text-ink-2 mt-0.5">{detalhe}</div>}
      {nota && <div className="text-[10.5px] text-ink-muted mt-0.5">{nota}</div>}
    </div>
  )
}

const LinhaFora = ({ rotulo, n, cor }: { rotulo: string; n: number; cor: string }) => (
  <div className={`flex justify-between ${cor}`}>
    <span>{rotulo}</span><strong className="tnum">{n}</strong>
  </div>
)

const ROTULOS: Record<string, string> = {
  novo_pedido: '✅ Novo Pedido', renovacao: '🔁 Renovação', follow_up: '🟠 Follow-up',
  skip: '🕒 Skip', cancelamento: '❌ Cancelamento', parceria: '🎁 Parceria',
  aguardando_selecao: '✋ Aguardando seleção',
}
const rotuloStatus = (s: string) => ROTULOS[s] ?? s

const PAGAMENTOS: Record<string, string> = {
  aguardando_pagamento: 'Aguardando', comprovante_recebido: 'Comprovante recebido',
  confirmado: 'Confirmado', parcial: 'Parcial', recusado: 'Recusado',
}
const rotuloPagamento = (s: string) => PAGAMENTOS[s] ?? s

function exportar(linhas: LinhaPedido[], isoCode: string) {
  baixarCSV(`lifebox-${isoCode}`, paraCSV(linhas))
}

/** A mensagem que a automação não conseguiu entregar (§9.2).
 *
 *  Existe porque o webhook é assíncrono: `fn_notificar_pedido` devolve antes de
 *  saber o desfecho, e gravava no audit que tinha enviado. A falha caía em
 *  `net._http_response`, que ninguém lia e que o pg_net apaga em 6 horas — o
 *  cliente ficava sem as instruções de pagamento e só se descobria quando ele
 *  não pagava.
 *
 *  Some quando não há nada: faixa permanente vira parte do cenário e para de
 *  ser lida. */
function AvisosFalhos({ weekId }: { weekId: string }) {
  const { data, reload } = useQuery(() => fetchAvisosFalhos(weekId), [weekId])
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const avisos = data ?? []
  if (avisos.length === 0 && !erro) return null

  async function reenviar(a: AvisoPedido) {
    setOcupado(a.order_id)
    setErro(null)
    const { error } = await reenviarAviso(a.order_id)
    setOcupado(null)
    // o motivo mais comum é a URL do webhook estar vazia em Configurações, e a
    // função diz isso — engolir deixaria o clique sem efeito
    if (error) { setErro(error.message); return }
    reload()
  }

  return (
    <section className="bg-warn-bg border border-warn-line rounded-xl px-4 py-3 flex flex-col gap-2">
      <div className="flex items-baseline gap-2 flex-wrap">
        <strong className="text-[13px] text-warn">
          ⚠️ {avisos.length} aviso{avisos.length === 1 ? '' : 's'} de pedido
          não chegou{avisos.length === 1 ? '' : 'ram'} na automação
        </strong>
        <span className="text-[11.5px] text-ink-3">
          o cliente pode não ter recebido as instruções de pagamento
        </span>
      </div>

      {erro && <p role="alert" className="text-[12px] text-danger">{erro}</p>}

      <ul className="flex flex-col gap-1.5">
        {avisos.map((a) => (
          <li key={a.order_id} className="flex items-center gap-2 flex-wrap text-[12px]">
            <strong className="text-ink">{a.code}</strong>
            <span className="text-ink-3">
              {new Date(a.enviado_em).toLocaleString('pt-BR')}
            </span>
            {a.erro && <span className="text-ink-muted">· {a.erro}</span>}
            <button
              disabled={ocupado === a.order_id}
              onClick={() => reenviar(a)}
              className="ml-auto bg-brand hover:bg-brand-hover disabled:opacity-60 text-cream rounded-md px-2.5 py-1 text-[11.5px] font-semibold">
              {ocupado === a.order_id ? '…' : 'Reenviar'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Rotina de sexta (§6.4): pedido sem pagamento, com Cancelar e Dar prazo.
 *
 *  Até aqui a equipe via "Aguardando pagamento · 3" e não tinha o que fazer
 *  com a informação — decidia por fora e o sistema não registrava nada. O
 *  documento-mestre pede exatamente estes dois botões.
 *
 *  Cancelar é caro e não tem desfazer nesta tela, então pergunta antes. Dar
 *  prazo não pergunta: é o lado seguro, e errar custa ver o pedido de novo
 *  amanhã. */
function RotinaDeSexta({ pendencias, onMudou }: {
  pendencias: PendenciaPagamento[]; onMudou: () => void
}) {
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)

  if (pendencias.length === 0 && !erro && !aviso) return null

  async function agir(p: PendenciaPagamento, acao: 'cancelar' | 'prazo') {
    if (acao === 'cancelar' && !window.confirm(
      `Cancelar o pedido ${p.code} de ${p.cliente}?

`
      + 'Ele sai da produção, da montagem e do faturamento da semana, '
      + 'e o cliente entra em Follow-up na semana seguinte.')) return

    setOcupado(p.order_id)
    setErro(null)
    const { data: r, error } = acao === 'cancelar'
      ? await cancelarSemPagamento(p.order_id)
      : await darPrazoPagamento(p.order_id)
    setOcupado(null)
    if (error) { setErro(error.message); return }

    const info = r as {
      follow_up_em?: string; ja_montado?: boolean; bags_com_o_cliente?: number
    } | null

    setAviso(acao === 'cancelar'
      ? `${p.code} cancelado. ${p.cliente} entra em Follow-up na ${
          info?.follow_up_em ?? 'semana seguinte'}.`
        // A bag já tinha saído: cancelar pagamento não a traz de volta, e a
        // parada some da folha de montagem no mesmo instante. Sem dizer isto
        // aqui, a bag some do controle e só aparece semanas depois faltando
        // na cozinha.
        + (info?.ja_montado
          ? ` ⚠️ A sacola já tinha sido montada — ${info.bags_com_o_cliente} bag(s)`
            + ' continuam com o cliente e precisam ser coletadas.'
          : '')
      : `${p.code} ganhou prazo — volta a cobrar depois disso.`)
    onMudou()
  }

  return (
    <section className="bg-warn-bg border border-warn-line rounded-xl px-4 py-3.5 flex flex-col gap-2">
      <div className="flex items-baseline gap-2 flex-wrap">
        <h2 className="text-[13.5px] font-bold text-warn">
          💵 Sem pagamento · {pendencias.length}
        </h2>
        <span className="text-[11.5px] text-ink-3">
          cancelar da semana ou dar mais prazo
        </span>
      </div>

      {aviso && (
        <p className="text-[12px] text-ok bg-ok-bg border border-ok-line rounded-lg px-3 py-1.5">
          ✅ {aviso}
        </p>
      )}
      {erro && <p role="alert" className="text-[12px] text-danger">{erro}</p>}

      <ul className="flex flex-col gap-1.5">
        {pendencias.map((p) => (
          <li key={p.order_id}
            className="flex items-center gap-2 flex-wrap text-[12px] border-t border-warn-line/60 pt-1.5 first:border-0 first:pt-0">
            <strong className="text-ink">{p.cliente}</strong>
            <span className="text-ink-3">{p.code}</span>
            <span className="text-ink-2 tnum font-semibold">{money(p.total_cents)}</span>
            <a href={linkWhatsApp(p.telefone)} target="_blank" rel="noreferrer"
              className="text-brand-mid hover:underline acao-toque">
              cobrar no WhatsApp ↗
            </a>
            <div className="ml-auto flex gap-1.5">
              <button
                disabled={ocupado === p.order_id}
                onClick={() => agir(p, 'prazo')}
                className="border border-line-strong text-ink-2 hover:bg-surface disabled:opacity-60 rounded-md px-2.5 py-1 text-[11.5px] font-semibold">
                Dar mais prazo
              </button>
              <button
                disabled={ocupado === p.order_id}
                onClick={() => agir(p, 'cancelar')}
                className="bg-danger hover:opacity-90 disabled:opacity-60 text-white rounded-md px-2.5 py-1 text-[11.5px] font-semibold">
                {ocupado === p.order_id ? '…' : 'Cancelar'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
