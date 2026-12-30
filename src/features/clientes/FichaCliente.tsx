import { useState } from 'react'
import { Link } from 'react-router-dom'
import { money } from '../../lib/supabase'
import { formatarTelefone, linkWhatsApp } from '../../lib/telefone'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import {
  definirStatusSemana, fetchHistorico, fetchSemanasDoCliente, salvarNotaCliente,
  type CampoNota, type Cliente, type DadosClientes, type SemanaDoCliente,
} from './api'
import { SeletorRota } from './SeletorRota'
import { BagsDoCliente } from '../montagem/BagsDoCliente'
import { SeloStatus, SeloLead } from './selos'
import { LembretesDaPessoa } from '../crm/Lembretes'
import { EnviosDoCliente } from '../envios/EnviosDoCliente'

/* Ficha do cliente. Ref: protótipo 4b.
 *
 * O cliente é a entidade permanente: Skip e Cancelamento pertencem à SEMANA,
 * não a ele (§6.3). Por isso o histórico vem de customer_weeks — uma semana em
 * que a pessoa pausou aparece na lista mesmo sem pedido. */

export function FichaCliente({
  cliente, dados, onVoltar, onEditar, onMudou,
}: {
  cliente: Cliente
  dados: DadosClientes
  onVoltar: () => void
  onEditar: () => void
  /** recarrega o cadastro depois de trocar rota ou nota aqui mesmo */
  onMudou: () => void
}) {
  const [erro, setErro] = useState<string | null>(null)
  const { data: historico, loading, error, reload } =
    useQuery(() => fetchHistorico(cliente.id), [cliente.id])

  const rota = dados.rotas.find((r) => r.id === cliente.route_id)?.name
  const origem = dados.origens.find((o) => o.id === cliente.source_id)?.name
  const plano = dados.planos.find((p) => p.id === cliente.default_plan_id)?.name_pt
  const tamanho = dados.tamanhos.find((t) => t.id === cliente.default_size_id)?.name
  const pedidos = (historico ?? []).filter((h) => h.order_code).length

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-center gap-3 flex-wrap">
        <button onClick={onVoltar} className="text-[12.5px] text-brand-mid hover:underline acao-toque">
          ‹ Clientes
        </button>
        <div className="w-10 h-10 rounded-full bg-brand-mid text-cream grid place-items-center text-sm font-semibold">
          {iniciais(cliente)}
        </div>
        <div>
          <h2 className="text-[18px] font-bold text-ink leading-tight">
            {cliente.first_name} {cliente.last_name ?? ''}
          </h2>
          <p className="text-[12px] text-ink-3">
            Cliente desde {new Date(cliente.created_at).toLocaleDateString('pt-BR')}
            {pedidos > 0 && ` · ${pedidos} pedido${pedidos > 1 ? 's' : ''}`}
            {rota && ` · Rota ${rota}`}
          </p>
        </div>
        <SeloStatus status={cliente.status} />
        <SeloLead tipo={cliente.lead_semana ?? cliente.lead_type} />
        <div className="flex-1" />
        <button onClick={onEditar}
          className="bg-surface border border-line-strong hover:border-brand text-ink-2 rounded-lg px-4 py-2 text-[12.5px] font-semibold">
          Editar
        </button>
        {/* a conversa guardada na caixa; o WhatsApp ao lado abre o app */}
        <Link to={`/conversas?cliente=${cliente.id}`}
          className="bg-surface border border-line-strong hover:border-brand text-ink-2 rounded-lg px-4 py-2 text-[12.5px] font-semibold">
          💬 Abrir conversa
        </Link>
        <a href={linkWhatsApp(cliente.phone_e164)} target="_blank" rel="noreferrer"
          className="bg-brand hover:bg-brand-hover text-cream rounded-lg px-4 py-2 text-[12.5px] font-semibold">
          WhatsApp
        </a>
      </header>

      {erro && (
        <div role="alert" className="bg-danger-bg border border-danger-line text-danger rounded-xl px-4 py-3 text-[12.5px]">
          {erro}
        </div>
      )}

      <div className="grid lg:grid-cols-[1.4fr_1fr] gap-4 items-start">
        <div className="flex flex-col gap-4">
          <Bloco titulo="Cadastro">
            <dl className="grid sm:grid-cols-2 gap-x-5 gap-y-3">
              <Campo rotulo="Telefone / WhatsApp" valor={formatarTelefone(cliente.phone_e164)} tnum />
              <Campo rotulo="E-mail" valor={cliente.email} />
              <Campo rotulo="Endereço" valor={cliente.street_address} />
              <Campo rotulo="Cidade" valor={cliente.city ? `${cliente.city}, ${cliente.state ?? 'MA'}` : null} />
              <Campo rotulo="ZIP Code" valor={cliente.zip_code} tnum />
              <div>
                <dt className="text-[10.5px] font-semibold text-ink-muted">Rota</dt>
                <dd className="mt-0.5">
                  <SeletorRota customerId={cliente.id} routeId={cliente.route_id} rotas={dados.rotas}
                    nome={`${cliente.first_name} ${cliente.last_name ?? ''}`.trim()}
                    onMudou={onMudou} onErro={setErro} />
                </dd>
              </div>
              <Campo rotulo="Origem" valor={origem}
                dica={cliente.source_detail?.trim() || undefined} />
              <Campo
                rotulo="Recebimento"
                valor={cliente.fulfillment_preference === 'pickup' ? '🏠 Pick-up' : '🚚 Entrega'}
              />
            </dl>

            <div className="mt-3 bg-surface-alt border border-line-soft rounded-lg px-3 py-2">
              <NotaCliente cliente={cliente} campo="delivery_notes" onMudou={onMudou}
                titulo="🚚 Instruções de entrega" dica="saem só na folha do driver — a cozinha não vê"
                tituloCls="text-[10.5px] font-semibold text-ink-muted" textoCls="text-[12.5px] text-ink" />
            </div>
          </Bloco>

          <div className={`bg-surface rounded-xl px-4 py-3 ${cliente.kitchen_notes
            ? 'border-2 border-warn-strong' : 'border border-line'}`}>
            <NotaCliente cliente={cliente} campo="kitchen_notes" onMudou={onMudou}
              titulo="🔪 Kitchen Notes" dica="restrições e o que a pessoa não come — ficam no escritório"
              tituloCls="text-[11px] font-bold uppercase tracking-wide text-warn"
              textoCls="text-[14px] font-semibold text-ink" />
          </div>

          <Bloco titulo="Histórico por semana" nota="Skip e Cancelamento pertencem à semana, não ao cliente">
            {loading ? <Loading shape="rows" label="Carregando histórico…" />
              : error ? <ErrorState message={error} onRetry={reload} />
              : (historico ?? []).length === 0 ? (
                <p className="text-[12.5px] text-ink-muted py-6 text-center">
                  Nenhuma semana registrada ainda. O histórico aparece assim que o cliente
                  entrar numa semana — com pedido, Skip ou Follow-up.
                </p>
              ) : (
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wide text-ink-muted">
                      <th className="text-left font-semibold py-1.5">Semana</th>
                      <th className="text-left font-semibold">Situação</th>
                      <th className="text-left font-semibold">Plano</th>
                      <th className="text-right font-semibold">Valor</th>
                      <th className="text-left font-semibold pl-3">Pagamento</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(historico ?? []).map((h) => (
                      <tr key={h.week_iso} className="border-t border-line-soft">
                        <td className="py-2 font-semibold text-ink">
                          {h.week_iso.replace(/^\d+-/, '')}
                          {h.post_cutoff && (
                            <span className="ml-1.5 bg-late text-white rounded-full px-1.5 py-0.5 text-[9px] font-bold">
                              PÓS-CUTOFF
                            </span>
                          )}
                        </td>
                        <td><SeloSemana status={h.order_status} /></td>
                        <td className="text-ink-2">{h.plano ?? '—'}</td>
                        <td className="text-right text-brand-mid font-semibold tnum">
                          {h.order_code ? money(h.total_cents) : '—'}
                        </td>
                        <td className="pl-3 text-ink-3">{rotuloPagamento(h.payment_status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
          </Bloco>
        </div>

        <div className="flex flex-col gap-4">
          <StatusDaSemana clienteId={cliente.id} onMudou={reload} />

          <Bloco titulo="Próximos passos" nota="lembretes do atendimento">
            <LembretesDaPessoa pessoa={{ cliente: cliente.id }} />
          </Bloco>

          <Bloco titulo="Envios automáticos" nota="menu, lembretes e cobrança pelo WhatsApp">
            <EnviosDoCliente clienteId={cliente.id} semEnvios={cliente.wa_sem_envios_at ?? null}
              onMudou={onMudou} />
          </Bloco>

          <Bloco titulo="Plano e tamanho">
            {plano ? (
              <>
                <p className="text-[15px] font-bold text-ink">{plano}</p>
                <p className="text-[12.5px] text-ink-2">{tamanho ?? 'sem tamanho definido'}</p>
              </>
            ) : (
              <p className="text-[12.5px] text-ink-muted">Nenhum plano padrão definido.</p>
            )}
            <p className="text-[11px] text-ink-muted mt-2.5 leading-relaxed">
              É o padrão que puxa na renovação. Pode ser trocado no pedido da semana
              sem mudar o cadastro.
            </p>
          </Bloco>

          <Bloco titulo="Bags térmicas">
            <BagsDoCliente customerId={cliente.id}
              nome={`${cliente.first_name} ${cliente.last_name ?? ''}`.trim()} />
            <p className="text-[11px] text-ink-muted mt-2 leading-relaxed">
              O número vira o saldo da pessoa: a lista de coleta em Bags passa a contar
              com ele. Montado e devolução continuam mexendo nele sozinhos.
            </p>
          </Bloco>

          <div className="bg-surface border border-line rounded-xl px-4 py-3">
            <NotaCliente cliente={cliente} campo="office_notes" onMudou={onMudou}
              titulo="📦 Notas para a cozinha" dica="saem só na folha da cozinha da Montagem — o driver não vê"
              tituloCls="text-[13px] font-bold text-brand" textoCls="text-[12.5px] text-ink leading-relaxed" />
          </div>
        </div>
      </div>
    </div>
  )
}

/** Skip e Cancelamento à mão (relato da cliente, 08/12/2026: ela não achava
 *  onde marcar). O §6.3 tinha os dois status, o painel já os contava, e
 *  nenhuma tela gravava.
 *
 *  Corrente E seguinte, porque o aviso típico é "semana que vem eu pulo" — e
 *  depois do cutoff a corrente já fechou. Quem tem pedido ativo não tem os
 *  botões: Skip com pedido em produção faria o painel contar a pessoa fora do
 *  total e o dinheiro dentro. O servidor recusa do mesmo jeito; a tela só
 *  explica antes do clique. */
function StatusDaSemana({ clienteId, onMudou }: { clienteId: string; onMudou: () => void }) {
  const { data, loading, error, reload } =
    useQuery(() => fetchSemanasDoCliente(clienteId), [clienteId])
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  async function marcar(w: SemanaDoCliente, status: 'skip' | 'cancelamento' | null) {
    setOcupado(w.starts_on)
    setErro(null)
    const { error: err } = await definirStatusSemana(clienteId, w.starts_on, status)
    setOcupado(null)
    // a mensagem do servidor é escrita para a tela ("cancele o pedido
    // primeiro…"); engolir o erro viraria clique sem efeito
    if (err) { setErro(err.message); return }
    reload()
    onMudou()
  }

  return (
    <Bloco titulo="Status da semana" nota="Skip e Cancelamento">
      {loading ? <Loading shape="rows" label="Carregando as semanas…" />
        : error ? <ErrorState message={error} onRetry={reload} />
        : (
          <ul className="flex flex-col gap-3">
            {(data ?? []).map((w, i) => {
              const marcado = w.order_status === 'skip' || w.order_status === 'cancelamento'
              return (
                <li key={w.starts_on} className={i > 0 ? 'border-t border-line-soft pt-3' : ''}>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13px] font-bold text-ink">
                      {w.iso_code.replace(/^\d+-/, '')}
                    </span>
                    <span className="text-[11.5px] text-ink-muted">
                      {i === 0 ? 'esta semana' : 'próxima'} · entrega{' '}
                      {new Date(`${w.ends_on}T12:00`).toLocaleDateString('pt-BR')}
                    </span>
                    <span className="flex-1" />
                    {w.order_status
                      ? <SeloSemana status={w.order_status} />
                      : <span className="text-[11px] text-ink-muted">sem status</span>}
                  </div>

                  {w.pedidos_ativos > 0 ? (
                    <p className="text-[11.5px] text-ink-3 mt-1.5 leading-relaxed">
                      Tem pedido nesta semana. Para Skip ou Cancelamento, cancele o
                      pedido antes: Semana › abrir o pedido › Cancelar pedido.
                    </p>
                  ) : (
                    <div className="flex gap-1.5 mt-2 flex-wrap">
                      {(['skip', 'cancelamento'] as const).map((st) => (
                        <button key={st} disabled={ocupado !== null}
                          aria-pressed={w.order_status === st}
                          aria-label={`Marcar ${st === 'skip' ? 'Skip' : 'Cancelamento'} na ${w.iso_code.replace(/^\d+-/, '')}`}
                          onClick={() => marcar(w, st)}
                          className={`rounded-md px-3 py-1.5 text-[12px] font-semibold border disabled:opacity-60 ${
                            w.order_status === st
                              ? (st === 'skip' ? 'bg-warn-bg border-warn-line text-warn' : 'bg-danger-bg border-danger-line text-danger')
                              : 'bg-surface border-line-strong text-ink-2 hover:border-brand'}`}>
                          {st === 'skip' ? '🕒 Skip' : '❌ Cancelamento'}
                        </button>
                      ))}
                      {marcado && w.pedidos_cancelados === 0 && (
                        <button disabled={ocupado !== null} onClick={() => marcar(w, null)}
                          className="text-[12px] text-brand-mid hover:underline acao-toque px-1">
                          Desfazer
                        </button>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      {erro && <p role="alert" className="text-[12px] text-danger mt-2">{erro}</p>}
      <p className="text-[11px] text-ink-muted mt-2.5 leading-relaxed">
        Skip: pausou e volta depois, e o pedido da volta conta como Renovação.
        Cancelamento: encerrou, e se voltar conta como Novo Pedido. Os dois
        ficam fora do Total Pedidos.
      </p>
    </Bloco>
  )
}

const iniciais = (c: Cliente) =>
  `${c.first_name[0] ?? ''}${c.last_name?.[0] ?? ''}`.toUpperCase()

function Bloco({
  titulo, nota, children,
}: { titulo: string; nota?: string; children: React.ReactNode }) {
  return (
    <section className="bg-surface border border-line rounded-xl px-4 py-3.5">
      <div className="flex items-baseline gap-2 flex-wrap mb-2.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{titulo}</h3>
        {nota && <span className="text-[11px] text-ink-muted">· {nota}</span>}
      </div>
      {children}
    </section>
  )
}

function Campo({
  rotulo, valor, dica, tnum,
}: { rotulo: string; valor?: string | null; dica?: string; tnum?: boolean }) {
  return (
    <div>
      <dt className="text-[10.5px] font-semibold text-ink-muted">{rotulo}</dt>
      <dd className={`text-[13px] text-ink ${tnum ? 'tnum' : ''}`}>
        {valor || <span className="text-ink-muted">—</span>}
        {dica && <span className="text-[11px] text-ink-muted"> · {dica}</span>}
      </dd>
    </div>
  )
}

const SEMANA: Record<string, { rotulo: string; cls: string }> = {
  novo_pedido: { rotulo: '✅ Novo Pedido', cls: 'bg-ok-bg text-ok' },
  renovacao: { rotulo: '🔁 Renovação', cls: 'bg-info-bg text-info' },
  follow_up: { rotulo: '🟠 Follow-up', cls: 'bg-late-bg text-late-text' },
  skip: { rotulo: '🕒 Skip', cls: 'bg-warn-bg text-warn' },
  cancelamento: { rotulo: '❌ Cancelamento', cls: 'bg-danger-bg text-danger' },
  parceria: { rotulo: '🎁 Parceria', cls: 'bg-accent-bg text-accent' },
  aguardando_selecao: { rotulo: '✋ Aguardando seleção', cls: 'bg-muted-bg text-ink-3' },
}

function SeloSemana({ status }: { status: string }) {
  const s = SEMANA[status] ?? { rotulo: status, cls: 'bg-muted-bg text-ink-3' }
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${s.cls}`}>
      {s.rotulo}
    </span>
  )
}

const rotuloPagamento = (s: string) =>
  ({
    aguardando_pagamento: 'Aguardando',
    comprovante_recebido: 'Comprovante recebido',
    confirmado: 'Confirmado',
    parcial: 'Parcial',
    recusado: 'Recusado',
  })[s] ?? '—'

/** Nota do cadastro editável na própria ficha (relato da cliente, 11/12/2026:
 *  "não encontramos como pôr delivery notes depois que o cliente já tem
 *  cadastro"). Existia só dentro de Editar, e a ficha nem mostrava o bloco
 *  quando a nota estava vazia — não havia onde clicar. */
function NotaCliente({ cliente, campo, titulo, dica, tituloCls, textoCls, onMudou }: {
  cliente: Cliente; campo: CampoNota; titulo: string; dica: string
  tituloCls: string; textoCls: string; onMudou: () => void
}) {
  const atual = cliente[campo] ?? ''
  const [editando, setEditando] = useState(false)
  const [texto, setTexto] = useState(atual)
  const [gravando, setGravando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  async function salvar() {
    setGravando(true)
    setErro(null)
    const r = await salvarNotaCliente(cliente.id, campo, texto)
    setGravando(false)
    if (r.error) { setErro(r.error); return }
    setEditando(false)
    onMudou()
  }

  return (
    <div>
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className={tituloCls}>{titulo}</span>
        <span className="text-[10.5px] text-ink-muted font-normal normal-case tracking-normal">· {dica}</span>
        <span className="flex-1" />
        {!editando && (
          <button type="button" onClick={() => { setTexto(atual); setEditando(true) }}
            aria-label={`${atual ? 'Editar' : 'Adicionar'} ${titulo.replace(/^\W+\s*/, '')}`}
            className="text-[11.5px] text-brand-mid hover:underline acao-toque">
            {atual ? 'Editar' : '＋ Adicionar'}
          </button>
        )}
      </div>
      {editando ? (
        <div className="mt-1.5 flex flex-col gap-1.5">
          <textarea value={texto} autoFocus rows={3} onChange={(e) => setTexto(e.target.value)}
            aria-label={titulo.replace(/^\W+\s*/, '')}
            className="w-full border border-line-strong rounded-lg px-3 py-2 text-[13px] bg-surface outline-none focus:border-brand" />
          {erro && <p role="alert" className="text-[12px] text-danger">{erro}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={gravando} onClick={salvar}
              className="bg-brand hover:bg-brand-hover disabled:opacity-60 text-cream rounded-md px-3 py-1.5 text-[12px] font-semibold">
              {gravando ? 'Salvando…' : 'Salvar'}
            </button>
            <button type="button" onClick={() => setEditando(false)} className="text-[12px] text-ink-3">Cancelar</button>
          </div>
        </div>
      ) : atual ? (
        <p className={`${textoCls} mt-1 whitespace-pre-line`}>{atual}</p>
      ) : (
        <p className="text-[12px] text-ink-muted mt-1">Nenhuma.</p>
      )}
    </div>
  )
}
