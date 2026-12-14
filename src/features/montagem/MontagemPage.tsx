import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { apenasDigitos } from '../../lib/numero'
import { formatarTelefone } from '../../lib/telefone'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorState, Loading } from '../../ui/states'
import { fetchSemanaCorrente } from '../producao/api'
import {
  fetchBags, fetchCozinha, fetchMontagem, fetchSemanas, marcarGelo, marcarMontado, ordenarEntrega,
  type ParadaMontagem, type SaldoBag, type SemanaMontagem,
} from './api'
import { blocosDaSacola } from './ordem'
import { dataDoDia } from '../../lib/datas'
import { SeletorRota } from '../clientes/SeletorRota'
import { baixarCSV } from '../../lib/csv'
import { abasDaMontagem, planilhaMontagem, planilhaRota } from './exportar'
import { baixarXlsx, montarXlsx } from '../../lib/xlsx'

/* Tela 9.9 · Montagem de domingo. Ref: protótipo 11a e 11f.
 *
 * DUAS FOLHAS, e é para imprimir (reunião de 22/09/2026):
 *
 *   · Cozinha — o pedido inteiro, montado, bags, gelo, coletar e as notas de
 *     montagem. É quem monta a sacola.
 *   · Driver  — nome, telefone, endereço, bags e as notas de entrega. SEM o
 *     pedido: o que vai dentro da sacola não é da conta de quem dirige, e a
 *     folha do carro fica curta o bastante para caber numa página.
 *
 * §6.7: marcar Montado REGISTRA o envio das bags — as duas coisas na mesma
 * função do banco, senão o saldo mente. Quem não usa bag térmica e quem
 * retira na cozinha ficam fora do controle, com 0 bags. */

export function MontagemPage() {
  const corrente = useQuery(fetchSemanaCorrente, [])
  const semanas = useQuery(fetchSemanas, [corrente.data?.id])
  // A semana mora na URL, como a rota e a visão: abrir a montagem da W49 é
  // mandar um link. Sem o parâmetro, a do calendário (reunião de 14/12/2026).
  const [params, setParams] = useSearchParams()
  const pedida = params.get('semana')

  if (corrente.loading || semanas.loading) {
    return <div className="p-5"><Loading shape="rows" label="Carregando a semana…" /></div>
  }
  if (corrente.error) return <div className="p-5"><ErrorState message={corrente.error} onRetry={corrente.reload} /></div>
  if (semanas.error) return <div className="p-5"><ErrorState message={semanas.error} onRetry={semanas.reload} /></div>

  const lista = semanas.data ?? []
  const atual = corrente.data
  const semana = lista.find((w) => w.iso_code === pedida)
    ?? (atual ? lista.find((w) => w.id === atual.id) ?? { ...atual } : lista[lista.length - 1])
  if (!semana) {
    return (
      <div className="p-5">
        <EmptyState icon="📦" title="Nenhuma semana aberta ainda"
          body="A folha de montagem aparece quando houver pedidos na semana." />
      </div>
    )
  }

  const i = lista.findIndex((w) => w.id === semana.id)
  // semana que já passou é para CONSULTA: reordenar trajeto ou desmarcar
  // montado depois do domingo só bagunçaria o saldo de bag
  const passada = !!atual && semana.starts_on < atual.starts_on
  const irPara = (w: SemanaMontagem | undefined) => w && setParams((q) => {
    if (atual && w.id === atual.id) q.delete('semana'); else q.set('semana', w.iso_code)
    q.delete('rota')
    return q
  })

  return (
    <Folha key={semana.id} weekId={semana.id} entrega={semana.ends_on} iso={semana.iso_code}
      passada={passada}
      navegacao={{
        anterior: i > 0 ? () => irPara(lista[i - 1]) : null,
        proxima: i >= 0 && i < lista.length - 1 ? () => irPara(lista[i + 1]) : null,
        voltarAtual: atual && semana.id !== atual.id
          ? () => irPara(lista.find((w) => w.id === atual.id) ?? { ...atual })
          : null,
      }} />
  )
}

type Navegacao = {
  anterior: (() => void) | null
  proxima: (() => void) | null
  voltarAtual: (() => void) | null
}

/** De quanto em quanto tempo a folha se atualiza sozinha (reunião de
 *  14/12/2026: "se mover um, o outro move lá também"). A ordem e o Montado já
 *  são do banco, compartilhados; o que faltava era a OUTRA tela saber que
 *  mudou — quem está na cozinha com o tablet não vai apertar F5. */
const ATUALIZAR_A_CADA_MS = 15_000

type Visao = 'cozinha' | 'driver'

function Folha({ weekId, entrega, iso, passada, navegacao }: {
  weekId: string; entrega: string; iso: string; passada: boolean; navegacao: Navegacao
}) {
  const { data, loading, error, reload } = useQuery(() => fetchMontagem(weekId), [weekId])
  const bags = useQuery(fetchBags, [])
  const cozinha = useQuery(fetchCozinha, [])
  // Rota e visão moram na URL: imprimir a folha do driver de uma rota é mandar
  // um link, e recarregar no meio da conferência não volta para a primeira aba.
  const [params, setParams] = useSearchParams()
  const aba = params.get('rota') ?? ''
  const visao: Visao = params.get('visao') === 'driver' ? 'driver' : 'cozinha'
  const [erro, setErro] = useState<string | null>(null)

  const abas = useMemo(() => abasDaMontagem(data ?? []), [data])

  // Atualiza sozinha com a aba visível, e na hora em que a pessoa volta para
  // ela. Não atualiza com um campo em foco (a pessoa digitando o número de
  // bags) nem com a aba escondida — aí não tem ninguém olhando.
  const recarregar = useRef(() => {})
  recarregar.current = () => { reload(); bags.reload() }
  useEffect(() => {
    const ocupado = () => {
      const el = document.activeElement
      return el instanceof HTMLInputElement || el instanceof HTMLSelectElement
    }
    const tick = () => {
      if (document.visibilityState === 'visible' && !ocupado()) recarregar.current()
    }
    const id = window.setInterval(tick, ATUALIZAR_A_CADA_MS)
    const aoVoltar = () => { if (document.visibilityState === 'visible') recarregar.current() }
    document.addEventListener('visibilitychange', aoVoltar)
    window.addEventListener('focus', aoVoltar)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', aoVoltar)
      window.removeEventListener('focus', aoVoltar)
    }
  }, [])

  const abaAtual = aba || abas[0] || ''
  const coletarDe = (p: ParadaMontagem) => coletarPorCliente.get(p.cliente)?.balance ?? 0
  const pickup = abaAtual === 'Pick-up'
  const paradas = useMemo(() => (data ?? []).filter((p) =>
    pickup ? p.fulfillment === 'pickup'
      : p.fulfillment === 'delivery' && (p.rota ?? 'Sem rota') === abaAtual),
  [data, abaAtual, pickup])

  // §6.7: a coluna Coletar vem da lista priorizada de bags
  const coletarPorCliente = useMemo(() => {
    const m = new Map<string, SaldoBag>()
    for (const c of bags.data?.coleta ?? []) {
      if (c.prioridade <= 2) m.set(`${c.first_name} ${c.last_name ?? ''}`.trim(), c)
    }
    return m
  }, [bags.data])

  if (loading) return <div className="p-5"><Loading shape="rows" label="Montando a folha…" /></div>
  if (error) return <div className="p-5"><ErrorState message={error} onRetry={reload} /></div>

  const montados = paradas.filter((p) => p.montado).length
  // todo cliente recebe bag; só o pick-up fica fora (reunião de 22/09/2026)
  const bagsAEnviar = paradas.reduce(
    (s, p) => s + (p.montado || p.fulfillment !== 'delivery' ? 0 : p.bag_qty), 0)

  const trocarAba = (r: string) => setParams((q) => { q.set('rota', r); return q })
  const trocarVisao = (v: Visao) => setParams((q) => { q.set('visao', v); return q })

  return (
    <div className="p-5 flex flex-col gap-4">
      <header className="flex items-center gap-3 flex-wrap print:hidden">
        <h1 className="text-base font-bold text-brand">Montagem de domingo</h1>
        <div className="flex items-center gap-1">
          <button onClick={navegacao.anterior ?? undefined} disabled={!navegacao.anterior}
            aria-label="Semana anterior"
            className="acao-toque border border-line rounded-lg px-2 py-1 text-[12.5px] text-ink-2 hover:border-brand disabled:opacity-30">◀</button>
          <span className="bg-surface border border-line rounded-lg px-3 py-1 text-[12.5px] text-ink-2">
            <strong className="text-brand">{iso.replace(/^\d+-/, '')}</strong>
            {' · entrega dom '}{dataDoDia(entrega)}
          </span>
          <button onClick={navegacao.proxima ?? undefined} disabled={!navegacao.proxima}
            aria-label="Próxima semana"
            className="acao-toque border border-line rounded-lg px-2 py-1 text-[12.5px] text-ink-2 hover:border-brand disabled:opacity-30">▶</button>
          {navegacao.voltarAtual && (
            <button onClick={navegacao.voltarAtual}
              className="acao-toque text-[12px] text-brand-mid hover:underline ml-1">
              Voltar para a semana atual
            </button>
          )}
        </div>

        <div className="flex rounded-lg border border-line overflow-hidden">
          {(['cozinha', 'driver'] as Visao[]).map((v) => (
            <button key={v} onClick={() => trocarVisao(v)}
              aria-pressed={visao === v}
              className={`px-3.5 py-1.5 text-[12.5px] font-semibold ${
                visao === v ? 'bg-brand text-cream' : 'bg-surface text-ink-2 hover:bg-muted-bg'}`}>
              {v === 'cozinha' ? '👩‍🍳 Cozinha' : '🚚 Driver'}
            </button>
          ))}
        </div>

        <div className="flex-1" />
        {/* a semana inteira, todas as rotas, no recorte da folha aberta
            (pedido da cliente, 11/12/2026) — ver exportar.ts */}
        <button
          disabled={abas.length === 0}
          onClick={() => baixarCSV(`lifebox-montagem-${visao}-${iso.replace(/^\d+-/, '')}`,
                                   planilhaMontagem(data ?? [], abas, visao, coletarDe))}
          className="bg-surface border border-line-strong hover:border-brand text-ink-2 rounded-lg px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50">
          📊 Exportar para Excel
        </button>
        {/* a planilha que sobe no programa de rota, no modelo da equipe:
            uma rota por arquivo, quatro colunas, a cozinha na primeira linha
            (pedido da cliente, 13/12/2026) — ver planilhaRota */}
        {visao === 'driver' && !pickup && abaAtual && (
          <button
            onClick={() => baixarXlsx(
              `rota-${abaAtual}-${iso.replace(/^\d+-/, '')}`,
              montarXlsx(planilhaRota(paradas, cozinha.data ?? null), abaAtual, [18, 15, 32, 14]))}
            className="bg-surface border border-line-strong hover:border-brand text-ink-2 rounded-lg px-4 py-2 text-[12.5px] font-semibold">
            🗺️ Planilha da rota {abaAtual}
          </button>
        )}
        {/* as etiquetas da ROTA aberta, na ordem do trajeto e com o número
            da parada (reunião de 14/12/2026); lá dá para trocar de rota */}
        <Link to={`/etiquetas/bags?semana=${weekId}${abaAtual ? `&rota=${encodeURIComponent(abaAtual)}` : ''}`}
          className="border border-brand text-brand hover:bg-cream rounded-lg px-4 py-2 text-[12.5px] font-semibold">
          🏷️ Etiquetas das bags
        </Link>
        <button onClick={() => window.print()}
          className="bg-brand hover:bg-brand-hover text-cream rounded-lg px-4 py-2 text-[12.5px] font-semibold">
          Imprimir folha {visao === 'driver' ? 'do driver' : 'da cozinha'}
        </button>
      </header>

      {/* só no papel: sem isto a folha impressa não diz de quem é nem de quando */}
      <div className="hidden print:block mb-2">
        <strong className="text-[14px]">
          {visao === 'driver' ? 'Folha do driver' : 'Folha da cozinha'} · {abaAtual}
        </strong>
        <span className="text-[12px]">
          {' — '}{iso.replace(/^\d+-/, '')}, entrega dom{' '}
          {dataDoDia(entrega)}
        </span>
      </div>

      {passada && (
        <div className="bg-warn-bg border border-warn-line text-warn rounded-lg px-4 py-2.5 text-[12.5px] print:hidden">
          Semana que já passou — a folha está aberta só para consulta. Montado,
          bags, gelo e a ordem do trajeto não se mexem por aqui.
        </div>
      )}

      {abas.length === 0 ? (
        <section className="bg-surface border border-line rounded-xl">
          <EmptyState icon="📦" title="Nenhum pedido para montar"
            body="A folha se monta sozinha conforme os pedidos entram na Semana." />
        </section>
      ) : (
        <>
          <div className="flex gap-2 flex-wrap items-center print:hidden">
            {abas.map((r) => {
              const n = (data ?? []).filter((p) =>
                r === 'Pick-up' ? p.fulfillment === 'pickup'
                  : p.fulfillment === 'delivery' && (p.rota ?? 'Sem rota') === r).length
              const ok = (data ?? []).filter((p) =>
                (r === 'Pick-up' ? p.fulfillment === 'pickup'
                  : p.fulfillment === 'delivery' && (p.rota ?? 'Sem rota') === r) && p.montado).length
              return (
                <button key={r} onClick={() => trocarAba(r)}
                  className={`rounded-lg px-3.5 py-1.5 text-[12.5px] border ${
                    abaAtual === r ? 'bg-brand border-brand text-cream font-semibold'
                                   : 'bg-surface border-line text-ink-2 hover:border-brand'}`}>
                  {r} · {n} parada{n === 1 ? '' : 's'} · {ok} conferida{ok === 1 ? '' : 's'}
                </button>
              )
            })}
          </div>

          <div className="bg-surface border border-line rounded-xl px-4 py-2.5 flex items-center gap-4 flex-wrap print:hidden">
            <span className="text-[12.5px] font-semibold text-brand">
              {abaAtual} · {montados} de {paradas.length} montados
            </span>
            <div className="flex-1 h-2 rounded-full bg-muted-bg overflow-hidden min-w-32">
              <div className="h-full bg-brand-mid"
                style={{ width: `${paradas.length ? (montados / paradas.length) * 100 : 0}%` }} />
            </div>
            {!pickup && <span className="text-[12px] text-ink-3">{bagsAEnviar} bags a enviar</span>}
          </div>

          {erro && (
            <div role="alert"
              className="bg-danger-bg border border-danger-line text-danger rounded-lg px-4 py-2.5 text-[12.5px]">
              {erro}
            </div>
          )}

          <Tabela
            paradas={paradas} visao={visao} pickup={pickup} travada={passada}
            coletarPorCliente={coletarPorCliente}
            rotas={bags.data?.rotas ?? []}
            onErro={setErro}
            onMudou={() => { setErro(null); reload(); bags.reload() }}
          />

          <p className="text-[11.5px] text-ink-muted print:hidden">
            {visao === 'cozinha' ? (
              <>
                A folha da cozinha traz o pedido e as notas do pedido; bags e endereço
                ficam na folha do driver. Um bloco por tamanho:{' '}
                <strong className="text-late-text">Large</strong> em laranja,{' '}
                <strong className="text-ink">Small</strong> em preto, e o{' '}
                <strong className="text-leaf">Menu Brasileiro</strong> sempre em verde.
              </>
            ) : (
              <>
                A folha do driver não traz o pedido — só o que é preciso para entregar.
                Marcar <strong className="text-ink-2">Montado</strong> registra o envio das
                bags no controle; a coluna <strong className="text-late-text">Coletar</strong>{' '}
                vem da lista priorizada em Bags. Arraste as linhas para pôr na ordem do
                trajeto; a ordem vale para as duas folhas e fica salva.
              </>
            )}
          </p>
        </>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ tabela */

function Tabela({
  paradas, visao, pickup, travada, coletarPorCliente, rotas, onMudou, onErro,
}: {
  paradas: ParadaMontagem[]
  visao: Visao
  pickup: boolean
  /** semana passada: só leitura */
  travada: boolean
  coletarPorCliente: Map<string, SaldoBag>
  rotas: { id: string; name: string }[]
  onMudou: () => void
  onErro: (m: string) => void
}) {
  // Ordem local para o arrasto não piscar: soltar reordena na hora e só
  // depois o banco confirma. Sem isso a linha volta para o lugar antigo até a
  // consulta terminar, e parece que o arrasto não pegou.
  const [ordem, setOrdem] = useState<string[]>(() => paradas.map((p) => p.order_id))
  const [arrastando, setArrastando] = useState<string | null>(null)

  useEffect(() => { setOrdem(paradas.map((p) => p.order_id)) }, [paradas])

  const porId = new Map(paradas.map((p) => [p.order_id, p]))

  // A ordem local só vale quando cobre EXATAMENTE as paradas desta aba. Trocar
  // de rota troca `paradas` antes de o efeito rodar, e mapear a ordem antiga
  // dava uma tabela vazia por um quadro — pisca na tela, e um teste que olha
  // nesse instante conclui que a parada não existe.
  const local = ordem.length === paradas.length
    && paradas.every((p) => ordem.includes(p.order_id))
  const lista = local ? (ordem.map((id) => porId.get(id)!)) : paradas

  async function mover(de: number, para: number) {
    if (travada || de === para || para < 0 || para >= ordem.length) return
    const nova = ordem.slice()
    const [id] = nova.splice(de, 1)
    nova.splice(para, 0, id)
    setOrdem(nova)
    const { error } = await ordenarEntrega(nova)
    if (error) { onErro(error.message); return }
    onMudou()
  }

  return (
    <section className="bg-surface border border-line rounded-xl overflow-x-auto">
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="bg-surface-alt text-[10px] uppercase tracking-wide text-ink-muted">
            <th className="w-8 text-center font-semibold py-2">#</th>
            <th className="text-left font-semibold px-3 min-w-44">Cliente</th>
            {/* Pedido da cliente, 11/12/2026: a folha da COZINHA é cliente,
                pedido e notas do pedido; endereço e tudo de bag (Montado,
                Bags, Gelo, Coletar) moram na do DRIVER. */}
            {visao === 'driver' && !pickup && (
              <th className="text-left font-semibold px-3 min-w-40">Endereço</th>
            )}
            {visao === 'cozinha' && (
              <th className="text-left font-semibold px-3 min-w-72">Pedido</th>
            )}
            {visao === 'driver' && <th className="w-16 text-center font-semibold">Montado</th>}
            {visao === 'driver' && !pickup && <th className="w-14 text-center font-semibold">Bags</th>}
            {visao === 'driver' && <th className="w-12 text-center font-semibold">Gelo</th>}
            {visao === 'driver' && !pickup && (
              <th className="w-16 text-center font-semibold">Coletar</th>
            )}
            <th className="text-left font-semibold px-3 min-w-36">
              {visao === 'driver' ? 'Notas de entrega' : 'Notas do pedido'}
            </th>
          </tr>
        </thead>
        <tbody>
          {lista.map((p, i) => (
            <Linha
              key={p.order_id} n={i + 1} p={p} visao={visao} pickup={pickup} travada={travada}
              coletar={coletarPorCliente.get(p.cliente)?.balance ?? 0}
              rotas={rotas}
              arrastando={arrastando === p.order_id}
              onArrastar={() => setArrastando(p.order_id)}
              onSoltar={() => {
                const de = ordem.indexOf(arrastando ?? '')
                setArrastando(null)
                if (de >= 0) void mover(de, i)
              }}
              onSubir={() => void mover(i, i - 1)}
              onDescer={() => void mover(i, i + 1)}
              onErro={onErro}
              onMudou={onMudou}
            />
          ))}
        </tbody>
      </table>
    </section>
  )
}

/** A cor do bloco na folha da cozinha: Large alaranjado, Small preto, e o
 *  Menu Brasileiro SEMPRE verde, com fundo — mesmo num pedido só de
 *  brasileiro (reunião de 14/12/2026; antes era só quando o pedido misturava
 *  as duas categorias). Verde ganha do tamanho. */
function corDoBloco(categoria: string, tamanho: string | null) {
  if (categoria === 'brasileiro') return 'text-leaf bg-leaf-bg'
  if (tamanho === 'L') return 'text-late-text'
  return 'text-ink'
}

function Linha({
  n, p, visao, pickup, travada, coletar, rotas, arrastando,
  onArrastar, onSoltar, onSubir, onDescer, onMudou, onErro,
}: {
  n: number; p: ParadaMontagem; visao: Visao; pickup: boolean; travada: boolean; coletar: number
  rotas: { id: string; name: string }[]
  arrastando: boolean
  onArrastar: () => void; onSoltar: () => void
  onSubir: () => void; onDescer: () => void
  onMudou: () => void; onErro: (m: string) => void
}) {
  const [ocupado, setOcupado] = useState(false)
  const [bags, setBags] = useState(String(p.bag_qty))
  const [salvandoBags, setSalvandoBags] = useState(false)

  useEffect(() => { setBags(String(p.bag_qty)) }, [p.order_id, p.bag_qty])

  /** O banco recusa desmarcar quando já houve devolução, e a mensagem é escrita
   *  para quem está na folha ("ajuste a devolução primeiro"). Engolir o erro
   *  deixaria o clique sem efeito e sem explicação — parece tela travada. */
  async function alternarMontado() {
    setOcupado(true)
    const { error } = await marcarMontado(p.order_id, Number(bags) || 0, !p.montado)
    setOcupado(false)
    if (error) { onErro(error.message); return }
    onMudou()
  }

  /** Salvar no blur sem retorno visual perde o número se a pessoa sair da tela
   *  no meio — numa folha de conferência isso é uma bag some do controle. O
   *  input trava enquanto grava, então dá para ver que ainda não terminou. */
  async function salvarBags() {
    if (Number(bags) === p.bag_qty) return
    setSalvandoBags(true)
    const { error } = await marcarMontado(p.order_id, Number(bags) || 0, p.montado)
    setSalvandoBags(false)
    if (error) { onErro(error.message); return }
    onMudou()
  }

  return (
    <tr
      draggable={!pickup && !travada}
      onDragStart={onArrastar}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onSoltar}
      className={`border-t border-line-soft ${p.montado ? 'bg-ok-bg/40' : ''} ${
        arrastando ? 'opacity-50' : ''}`}
    >
      <td className="text-center py-2 font-bold text-brand tnum align-top">
        {n}
        {/* Arrastar sozinho não serve: não funciona no toque de muitos
            navegadores e o teclado não alcança. Os dois botões são o mesmo
            recurso por outro caminho. */}
        {!pickup && !travada && (
          <div className="flex flex-col items-center print:hidden">
            <button onClick={onSubir} aria-label={`Subir ${p.cliente} na ordem de entrega`}
              className="text-[9px] text-ink-muted hover:text-brand leading-none">▲</button>
            <button onClick={onDescer} aria-label={`Descer ${p.cliente} na ordem de entrega`}
              className="text-[9px] text-ink-muted hover:text-brand leading-none">▼</button>
          </div>
        )}
      </td>

      <td className="px-3 py-2 align-top">
        <div className="text-[13px] font-bold text-ink">{p.cliente}</div>
        <div className="text-[11px] text-ink-3 tnum">{formatarTelefone(p.telefone)}</div>
        <div className="flex gap-1 flex-wrap mt-1">
          {p.entregar_com && <Selo tom="info">JUNTO COM {p.entregar_com}</Selo>}
          {p.post_cutoff && <Selo tom="late">PÓS-CUTOFF</Selo>}
          {pickup && <Selo tom="accent">RETIRA NA COZINHA</Selo>}
        </div>
      </td>

      {visao === 'driver' && !pickup && (
        <td className="px-3 py-2 text-ink-2 align-top">
          <div>{p.endereco ?? '—'}</div>
          <div className="text-[11px] text-ink-muted">{p.cidade ?? ''}</div>
          {/* trocar de rota aqui mesmo: a parada vai para o fim da rota nova
              e some desta aba (pedido da cliente, 11/12/2026) */}
          {!travada && <SeletorRota customerId={p.customer_id} routeId={p.rota_id} rotas={rotas}
            nome={p.cliente} onMudou={onMudou} onErro={onErro} className="mt-1" />}
        </td>
      )}

      {visao === 'cozinha' && (
        <td className="px-3 py-2 align-top">
          <div className="text-[12.5px] font-bold text-ink">
            {/* o tamanho já está no título de cada bloco */}
            {p.plano ?? '—'}
          </div>
          {/* um bloco por categoria e tamanho, um prato por linha, a
              quantidade na frente — como na planilha dela (14/12/2026) */}
          {p.pratos.length === 0 ? <div className="text-[11.5px]">—</div> : (
            <div className="flex flex-col gap-1.5 mt-1">
              {blocosDaSacola(p.pratos).map((b) => (
                <div key={b.titulo} className={`rounded px-1.5 py-0.5 ${corDoBloco(b.categoria, b.tamanho_codigo)}`}>
                  <div className="text-[11px] font-bold tracking-wide">{b.titulo}</div>
                  <ul className={`text-[12px] leading-snug ${b.tamanho_codigo === 'L' || b.categoria === 'brasileiro' ? 'font-semibold' : ''}`}>
                    {b.linhas.map((l, k) => (
                      <li key={k} className="flex gap-2">
                        <strong className="tnum w-5 text-right shrink-0">{l.qty}</strong>
                        <span>{l.nome}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
          {p.adicionais && (
            <div className="text-[11.5px] text-accent leading-snug mt-0.5">＋ {p.adicionais}</div>
          )}
        </td>
      )}

      {visao === 'driver' && (
        <td className="text-center py-2 align-top">
          <button onClick={alternarMontado} disabled={ocupado || travada}
            aria-label={`${p.montado ? 'Desmarcar' : 'Marcar'} ${p.cliente} como montado`}
            className={`w-6 h-6 rounded-md border-2 grid place-items-center text-[14px] font-bold ${
              p.montado ? 'bg-brand border-brand text-lime' : 'bg-surface border-line-strong'}`}>
            {p.montado ? '✓' : ''}
          </button>
        </td>
      )}

      {visao === 'driver' && !pickup && (
        <td className="text-center py-2 align-top">
          <input
              aria-label={`Bags de ${p.cliente}`}
              value={bags}
              disabled={salvandoBags || travada}
              inputMode="numeric"
              onChange={(e) => setBags(apenasDigitos(e.target.value))}
              onBlur={salvarBags}
              onKeyDown={(e) => { if (e.key === 'Enter') void salvarBags() }}
              className={`w-10 text-center border rounded-md py-0.5 outline-none tnum font-bold ${
                salvandoBags
                  ? 'border-brand bg-leaf-bg text-brand'
                  : 'border-line-strong bg-surface-alt focus:border-brand'}`}
            />
        </td>
      )}

      {visao === 'driver' && (
        <td className="text-center py-2 align-top">
          <button
            onClick={async () => {
              const { error } = await marcarGelo(p.order_id, !p.gelo)
              if (error) { onErro(error.message); return }
              onMudou()
            }}
            disabled={travada}
            aria-label={`${p.gelo ? 'Desmarcar' : 'Marcar'} gelo de ${p.cliente}`}
            className={`w-6 h-6 rounded-md border-2 grid place-items-center text-[14px] font-bold ${
              p.gelo ? 'bg-brand border-brand text-lime' : 'bg-surface border-line-strong'}`}>
            {p.gelo ? '✓' : ''}
          </button>
        </td>
      )}

      {visao === 'driver' && !pickup && (
        <td className={`text-center py-2 font-bold tnum align-top ${
          coletar ? 'text-late-text' : 'text-line-strong'}`}>
          {coletar || '—'}
        </td>
      )}

      <td className="px-3 py-2 text-[11.5px] text-ink-3 leading-snug align-top">
        {/* nota de ENTREGA é do driver; a cozinha não precisa dela
            (11/12/2026) */}
        {visao === 'driver' && p.delivery_notes && <div>🚚 {p.delivery_notes}</div>}
        {/* nota de escritório é recado interno de montagem — não vai na folha
            do carro, que a pessoa lê na porta do cliente */}
        {visao === 'cozinha' && p.office_notes && (
          <div className="text-ink-muted">🗒️ {p.office_notes}</div>
        )}
        {/* a observação do PEDIDO é de quem monta a sacola (quais sucos do
            kit, por exemplo): vai na folha da cozinha, em destaque */}
        {visao === 'cozinha' && p.observacao && (
          <div className="text-ink-2 font-semibold">📝 {p.observacao}</div>
        )}
        {(visao === 'driver' ? !p.delivery_notes : !p.office_notes && !p.observacao) && '—'}
      </td>
    </tr>
  )
}

function Selo({ tom, children }: { tom: 'warn' | 'info' | 'late' | 'accent'; children: React.ReactNode }) {
  const cls = {
    warn: 'bg-warn-bg border-warn-line text-warn',
    info: 'bg-info-bg border-info-line text-info',
    late: 'bg-late text-white border-late',
    accent: 'bg-accent-bg border-accent-line text-accent',
  }[tom]
  return (
    <span className={`border rounded-full px-2 py-0.5 text-[9.5px] font-bold ${cls}`}>
      {children}
    </span>
  )
}
