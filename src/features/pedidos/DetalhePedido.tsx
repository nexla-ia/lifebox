import { useState } from 'react'
import { useAuth } from '../../lib/auth'
import { apenasDecimal } from '../../lib/numero'
import { moneyInput } from '../../lib/precos'
import { money } from '../../lib/supabase'
import { formatarTelefone, linkWhatsApp } from '../../lib/telefone'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import { blocosDePratos } from './resumo'
import { motivoFinal, rotuloDesconto, separarMotivo, totalComDesconto, type ModoValor } from './desconto'
import {
  apagarPedido, cancelarSemPagamento, definirParceria, definirValorPedido, fetchDetalhePedido,
  mudarPagamento, salvarObservacao, type ComprovanteFicha, type DetalhePedido as Ficha,
} from './semanaApi'

/* Ficha do pedido. Ref: protótipo 9b (§9.2).
 *
 * Abre pelo cartão do quadro. O que ela mostra é o pedido COMO FOI FECHADO:
 * os itens vêm do snapshot de `order_items`, não do catálogo de hoje — mexer
 * no cardápio não pode reescrever pedido antigo.
 *
 * Os adicionais ficam SEPARADOS dos pratos na conta, e não é enfeite: suco e
 * detox não entram no cálculo de tax nem de delivery (§5.4). Misturá-los na
 * mesma lista faria a conta parecer errada para quem confere. */

const PAGAMENTOS: Record<string, string> = {
  aguardando_pagamento: 'Aguardando', comprovante_recebido: 'Comprovante recebido',
  confirmado: 'Confirmado', parcial: 'Parcial', recusado: 'Recusado',
}
const PROXIMO: Record<string, string> = {
  aguardando_pagamento: 'comprovante_recebido',
  comprovante_recebido: 'confirmado',
  // pago em parte (o pedido subiu depois de pago): o próximo passo é receber o resto
  parcial: 'confirmado',
}
const ETAPAS = ['aguardando_pagamento', 'comprovante_recebido', 'confirmado']

/** O motivo escrito para quem está conferindo, não o código do banco. */
const MOTIVOS: Record<string, string> = {
  ok: 'Valor e destinatário conferem',
  valor_divergente: 'O valor não bate com o que está em aberto',
  destinatario_nao_reconhecido: 'Destinatário não está em Formas de pagamento',
  duplicado: 'Este comprovante já tinha sido recebido',
  baixa_confianca: 'A leitura do comprovante ficou incerta',
  sem_pedido: 'Chegou sem dar para escolher o pedido',
}

export function DetalhePedido({ orderId, onVoltar, onEditar, avisoInicial }: {
  orderId: string
  /** recado de quem abriu a ficha (ex.: "pedido atualizado") */
  avisoInicial?: string | null
  onVoltar: () => void
  /** abre a ficha de lançar preenchida com este pedido */
  onEditar?: (p: Ficha) => void
}) {
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(avisoInicial ?? null)
  const { profile } = useAuth()
  const { data: p, loading, error, reload } =
    useQuery(() => fetchDetalhePedido(orderId), [orderId])

  if (loading) return <Loading shape="cards" label="Abrindo o pedido…" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!p) return null

  const pratos = p.itens.filter((i) => i.item_type === 'dish')
  const extras = p.itens.filter((i) => i.item_type === 'extra')
  const adicionais = p.itens.filter((i) => i.item_type === 'addon')
  const proximo = PROXIMO[p.payment_status]
  const etapa = ETAPAS.indexOf(p.payment_status)

  async function avancar(para: string) {
    setOcupado(true)
    setErro(null)
    const { error: err } = await mudarPagamento(p!.id, para)
    setOcupado(false)
    // RLS barra UPDATE devolvendo zero linhas, sem erro. Ação de tela que
    // engole o erro da RPC vira clique sem efeito e sem explicação.
    if (err) { setErro(err.message); return }
    reload()
  }

  /** Cancelar pela ficha (relato da cliente, 08/12/2026: ela não achava onde
   *  "excluir" pedido). Não se apaga pedido: o cancelado sai da produção, da
   *  montagem e do faturamento, e continua no histórico dizendo que existiu.
   *  É a mesma função da rotina de sexta, só com outro motivo. */
  async function cancelar() {
    if (!window.confirm(
      `Cancelar o pedido ${p!.code} de ${p!.cliente}?

`
      + 'Ele sai da produção, da montagem e do faturamento da semana. '
      + 'Não tem como desfazer: se a pessoa mudar de ideia, lance um pedido novo.')) return
    setOcupado(true)
    setErro(null)
    const { data: r, error: err } =
      await cancelarSemPagamento(p!.id, 'cancelado pela equipe na ficha do pedido')
    setOcupado(false)
    if (err) { setErro(err.message); return }
    const info = r as {
      cliente_cancelado?: boolean; follow_up_em?: string | null
      ja_montado?: boolean; bags_com_o_cliente?: number
    } | null
    setAviso(`${p!.code} cancelado.`
      + (info?.cliente_cancelado
        ? ` ${p!.cliente} fica como Cancelamento nesta semana e entra em Follow-up na ${
            info.follow_up_em?.replace(/^\d+-/, '') ?? 'semana seguinte'}.`
          + ' Se foi só uma pausa, troque para Skip na ficha do cliente.'
        : ` ${p!.cliente} ainda tem outro pedido ativo nesta semana.`)
      // a bag já saiu: cancelar não a traz de volta (ver rotina de sexta)
      + (info?.ja_montado
        ? ` ⚠️ A sacola já tinha sido montada — ${info.bags_com_o_cliente} bag(s)`
          + ' continuam com o cliente e precisam ser coletadas.'
        : ''))
    reload()
  }

  /** Parceria liga e desliga aqui também (§6.3): pedido lançado sem marcar,
   *  ou cliente que virou parceiro depois. O servidor recusa pedido já pago. */
  async function trocarParceria() {
    const ligar = !p!.is_partnership
    if (!window.confirm(ligar
      ? `Marcar ${p!.code} como Parceria?\n\nO valor a pagar vira $0 e o pedido sai do faturamento; o valor comercial aparece à parte no Overview.`
      : `Tirar a Parceria de ${p!.code}?\n\nO pedido volta a cobrar o preço normal e fica aguardando pagamento.`)) return
    setOcupado(true)
    setErro(null)
    const { error: err } = await definirParceria(p!.id, ligar)
    setOcupado(false)
    if (err) { setErro(err.message); return }
    setAviso(ligar ? `${p!.code} agora é Parceria.` : `${p!.code} voltou a ser cobrado.`)
    reload()
  }

  /** Apagar de vez (pedido da cliente, 09/12/2026): o lançado por engano
   *  não deve contar em nada nem ficar no histórico. Só o Administrador. */
  async function apagar() {
    const pago = p!.payment_status === 'confirmado' && p!.total_cents > 0
    if (!window.confirm(
      `APAGAR o pedido ${p!.code} de ${p!.cliente}?\n\n`
      + 'Ele some de tudo — quadro, produção, montagem, Overview e histórico do cliente — '
      + 'como se nunca tivesse existido. Não tem como desfazer.'
      + (pago ? `\n\n⚠️ Este pedido está PAGO: ${money(p!.total_cents)} sai do faturamento.` : '')
      + '\n\nSe a pessoa só desistiu, prefira Cancelar: fica registrado que existiu.')) return
    setOcupado(true)
    setErro(null)
    const { data: r, error: err } = await apagarPedido(p!.id)
    setOcupado(false)
    if (err) { setErro(err.message); return }
    const bags = (r as { bags_registradas?: number } | null)?.bags_registradas ?? 0
    if (bags > 0) {
      window.alert(`${p!.code} apagado. A bag que saiu com ele continua registrada com o cliente — se ela não foi entregue, ajuste em Bags.`)
    }
    onVoltar()
  }

  return (
    <div className="flex flex-col gap-4 max-w-3xl">
      <header className="flex items-center gap-3 flex-wrap">
        <button onClick={onVoltar} className="text-[12.5px] text-brand-mid hover:underline acao-toque">
          ‹ Semana
        </button>
        <div>
          <h2 className="text-[18px] font-bold text-ink leading-tight">
            {p.cliente} · {p.semana.replace(/^\d+-/, '')}
          </h2>
          <p className="text-[12px] text-ink-3">
            Pedido {p.code} · {new Date(p.created_at).toLocaleString('pt-BR')}
          </p>
        </div>
        {p.post_cutoff && (
          <span className="bg-late text-white rounded-full px-2.5 py-0.5 text-[10px] font-bold">
            PÓS-CUTOFF
          </span>
        )}
        {p.is_partnership && (
          <span className="bg-muted-bg text-ink-3 rounded-full px-2.5 py-0.5 text-[10px] font-semibold">
            🎁 Parceria
          </span>
        )}
        {p.canceled_at && (
          <span className="bg-danger-bg text-danger border border-danger-line rounded-full px-2.5 py-0.5 text-[10px] font-bold">
            CANCELADO
          </span>
        )}
        {p.telefone && (
          <a href={linkWhatsApp(p.telefone)} target="_blank" rel="noreferrer"
             className="ml-auto text-[12.5px] text-brand-mid hover:underline acao-toque">
            {formatarTelefone(p.telefone)} ↗
          </a>
        )}
        {/* No topo, não no fim da ficha: lá embaixo, depois de pagamento e
            comprovantes, a cliente não achava (relato de 10/12/2026). Apagar é
            para o pedido de teste ou lançado por engano; quem desistiu se
            cancela, e fica registrado que existiu. */}
        {profile?.role === 'admin' && (
          <button disabled={ocupado} onClick={apagar}
            title="Para pedido de teste ou lançado por engano: some de tudo, como se nunca tivesse existido"
            className={`${p.telefone ? '' : 'ml-auto '}border border-danger-line text-danger hover:bg-danger-bg disabled:opacity-60 rounded-md px-3 py-1 text-[12px] font-semibold`}>
            {ocupado ? '…' : 'Apagar pedido'}
          </button>
        )}
      </header>

      {aviso && (
        <div role="status" className="bg-ok-bg border border-ok-line text-ok rounded-lg px-3 py-2 text-[12.5px]">
          ✅ {aviso}
        </div>
      )}

      {p.canceled_at && (
        <div className="bg-danger-bg border border-danger-line rounded-xl px-4 py-3 text-[12.5px] text-danger">
          <strong>Pedido cancelado</strong> em {new Date(p.canceled_at).toLocaleString('pt-BR')}
          {p.cancel_reason && <> · {p.cancel_reason}</>}.
          <span className="text-ink-3"> Não entra na produção, na montagem nem no faturamento.</span>
        </div>
      )}

      <section className="bg-surface border border-line rounded-xl p-4">
        <div className="flex items-baseline gap-3 flex-wrap">
          <h3 className="text-[13px] font-bold text-ink">
            Pratos
            {p.plano && (
              <span className="font-normal text-ink-3"> · {p.plano} {p.tamanho ?? ''}</span>
            )}
          </h3>
          {p.edited_at && (
            <span className="text-[11px] text-ink-muted">
              editado em {new Date(p.edited_at).toLocaleString('pt-BR')}
            </span>
          )}
          {/* pedido da cliente, 10/12/2026: acrescentar coisa depois de
              fechado, sem cancelar e lançar de novo com outro código */}
          {onEditar && !p.canceled_at && (
            <button onClick={() => onEditar(p)}
              className="ml-auto border border-line-strong text-brand-mid hover:border-brand rounded-md px-3 py-1 text-[12px] font-semibold">
              ✎ Editar itens
            </button>
          )}
        </div>
        {pratos.length === 0 ? (
          <p className="text-[12.5px] text-ink-3 mt-1">Sem pratos escolhidos ainda.</p>
        ) : (
          // um bloco por categoria e tamanho, um prato por linha — o formato da
          // planilha e o da mensagem do WhatsApp. Cores da cozinha: Large
          // alaranjado, brasileiro verde.
          <div className="mt-2 flex flex-col gap-3">
            {blocosDePratos(pratos).map((b) => (
              <div key={b.titulo}>
                <div className={`text-[11.5px] font-bold tracking-wide ${
                  b.categoria === 'brasileiro' ? 'text-leaf'
                    : b.tamanho_codigo === 'L' ? 'text-late-text' : 'text-ink'}`}>
                  {b.titulo}
                </div>
                <ul className="text-[12.5px] text-ink-2 mt-0.5">
                  {b.linhas.map((l, n) => (
                    <li key={n} className="flex gap-3">
                      <strong className="tnum w-5 text-right shrink-0">{l.qty}</strong>
                      <span>{l.nome}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {adicionais.length > 0 && (
        <section className="bg-surface border border-line rounded-xl p-4">
          <h3 className="text-[13px] font-bold text-ink">
            Adicionais <span className="font-normal text-ink-3">· separados dos pratos</span>
          </h3>
          <ul className="mt-1.5 flex flex-col gap-1">
            {adicionais.map((i, n) => (
              <li key={n} className="flex justify-between text-[12.5px] text-ink-2">
                <span>{i.name_snapshot} ×{i.qty}</span>
                <span className="tnum">{money(i.unit_price_cents * i.qty)}</span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-ink-muted mt-2">
            Sucos e Detox não entram no cálculo de tax nem de delivery.
          </p>
        </section>
      )}

      <Observacao key={p.id} orderId={p.id} inicial={p.notes ?? ''} onSalvo={reload} />

      <section className="bg-surface border border-line rounded-xl p-4">
        <h3 className="text-[13px] font-bold text-ink mb-2">
          Conta <span className="font-normal text-ink-3">· calculada no servidor</span>
        </h3>
        <dl className="flex flex-col gap-1 text-[12.5px]">
          {extras.map((i, n) => (
            <Linha key={n} rotulo={`${i.name_snapshot} ×${i.qty}`}
                   valor={i.unit_price_cents * i.qty} />
          ))}
          {p.discount_cents > 0 && (
            <Linha rotulo={`Cupom ${p.coupon_code ?? ''}`} valor={-p.discount_cents} />
          )}
          <Linha rotulo="Tributável" valor={p.taxable_cents} forte />
          <Linha rotulo="Tax" valor={p.tax_cents} />
          {p.delivery_cents > 0 && <Linha rotulo="Delivery" valor={p.delivery_cents} />}
          {p.fulfillment === 'pickup' && (
            <Linha rotulo="Retirada na cozinha" nota="sem delivery" />
          )}
          {p.non_taxable_cents > 0 && (
            <Linha rotulo="Adicionais" valor={p.non_taxable_cents} nota="sem tax/delivery" />
          )}
          {p.total_override_at && (
            <Linha rotulo="Calculado pelo sistema" valor={p.commercial_value_cents} />
          )}
          <div className="border-t border-line mt-1 pt-1.5 flex justify-between">
            <dt className="text-[13.5px] font-bold text-ink">
              Total{p.total_override_at && <span className="text-warn"> · alterado</span>}
            </dt>
            <dd className="text-[15px] font-bold text-brand tnum">{money(p.total_cents)}</dd>
          </div>
          {p.paid_amount_cents > 0 && p.paid_amount_cents < p.total_cents && (
            <>
              <Linha rotulo="Pago" valor={p.paid_amount_cents} />
              <Linha rotulo="Falta receber" valor={p.total_cents - p.paid_amount_cents} />
            </>
          )}
        </dl>

        {/* Valor alterado à mão fica À VISTA, com quem, quando e por quê
            (pedido da cliente, 10/12/2026): sem isso, um total que não bate
            com o catálogo parece erro do sistema. */}
        {p.total_override_at && (
          <div role="note" className="mt-3 bg-warn-bg border border-warn-line text-warn rounded-lg px-3 py-2 text-[12px] leading-relaxed">
            ⚠️ <strong>Valor alterado à mão</strong> em {new Date(p.total_override_at).toLocaleString('pt-BR')}:
            {' '}{money(p.commercial_value_cents)} → {money(p.total_cents)}
            {p.commercial_value_cents > p.total_cents
              && <> (desconto de {money(p.commercial_value_cents - p.total_cents)})</>}
            {p.total_override_reason && <> · {p.total_override_reason}</>}
          </div>
        )}

        {profile?.role === 'admin' && !p.canceled_at && !p.is_partnership && (
          <AlterarValor key={`${p.id}:${p.total_cents}`} p={p} onSalvo={(m) => { setAviso(m); reload() }} />
        )}
      </section>

      <section className="bg-surface border border-line rounded-xl p-4">
        <h3 className="text-[13px] font-bold text-ink">
          Pagamento {p.forma && <span className="font-normal text-ink-3">· {p.forma}</span>}
        </h3>

        <ol className="flex items-center gap-1.5 mt-2 flex-wrap">
          {ETAPAS.map((e, n) => (
            <li key={e} className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border ${
              n < etapa ? 'bg-ok-bg border-ok-line text-ok'
                : n === etapa ? 'bg-brand text-cream border-brand'
                : 'bg-muted-bg border-line text-ink-muted'}`}>
              {PAGAMENTOS[e]}
            </li>
          ))}
        </ol>

        {p.confirmed_at && (
          <p className="text-[11.5px] text-ok mt-2">
            ✓ Confirmado {p.confirmed_by_kind === 'auto' ? 'automaticamente' : 'pela equipe'}
            {' · '}{new Date(p.confirmed_at).toLocaleString('pt-BR')}
          </p>
        )}

        {erro && (
          <p role="alert" className="text-[12px] text-danger mt-2">{erro}</p>
        )}

        {!p.canceled_at && <div className="flex gap-2 mt-3 flex-wrap">
          {proximo && (
            <button disabled={ocupado} onClick={() => avancar(proximo)}
              className="bg-brand hover:bg-brand-hover disabled:opacity-60 text-cream rounded-md px-3 py-1.5 text-[12px] font-semibold">
              {ocupado ? '…' : `→ ${PAGAMENTOS[proximo]}`}
            </button>
          )}
          {/* Reverter existe porque a confirmação pode errar (§9.3.8): sem o
              caminho de volta, corrigir exigiria mexer no banco. */}
          {p.payment_status !== 'aguardando_pagamento' && (
            <button disabled={ocupado} onClick={() => avancar('aguardando_pagamento')}
              className="border border-line text-ink-2 hover:bg-muted-bg disabled:opacity-60 rounded-md px-3 py-1.5 text-[12px] font-semibold">
              Reverter
            </button>
          )}
        </div>}
      </section>

      {!p.canceled_at && (
        <section className="bg-surface border border-line rounded-xl p-4">
          <h3 className="text-[13px] font-bold text-ink">Cancelar pedido</h3>
          {p.payment_status === 'confirmado' ? (
            <p className="text-[12px] text-ink-3 mt-1 leading-relaxed">
              Pedido pago não se cancela por aqui: devolver o dinheiro é estorno,
              combinado com o cliente. Se o pagamento foi marcado por engano, use
              Reverter acima e depois cancele.
            </p>
          ) : (
            <>
              <p className="text-[12px] text-ink-3 mt-1 leading-relaxed">
                Pedido não se apaga: cancelado, ele sai da produção, da montagem e do
                faturamento, e fica no histórico do cliente.
              </p>
              <button disabled={ocupado} onClick={cancelar}
                className="mt-2.5 border border-danger-line text-danger hover:bg-danger-bg disabled:opacity-60 rounded-md px-3 py-1.5 text-[12px] font-semibold">
                {ocupado ? '…' : 'Cancelar pedido'}
              </button>
            </>
          )}
        </section>
      )}

      {!p.canceled_at && (
        <section className="bg-surface border border-line rounded-xl p-4">
          <h3 className="text-[13px] font-bold text-ink">🎁 Parceria</h3>
          <p className="text-[12px] text-ink-3 mt-1 leading-relaxed">
            {p.is_partnership
              ? 'Pedido de parceria: não paga, e o valor comercial aparece à parte no Overview, fora do faturamento.'
              : 'Parceiro ou influenciador não paga: o valor comercial vai para o bloco de Parcerias do Overview, fora do faturamento.'}
          </p>
          <button disabled={ocupado} onClick={trocarParceria}
            className="mt-2.5 border border-line text-ink-2 hover:bg-muted-bg disabled:opacity-60 rounded-md px-3 py-1.5 text-[12px] font-semibold">
            {ocupado ? '…' : p.is_partnership ? 'Tirar parceria' : 'Marcar como parceria'}
          </button>
        </section>
      )}

      {p.comprovantes.length > 0 && (
        <section className="bg-surface border border-line rounded-xl p-4">
          <h3 className="text-[13px] font-bold text-ink mb-2">
            Comprovantes <span className="font-normal text-ink-3">· {p.comprovantes.length}</span>
          </h3>
          <ul className="flex flex-col gap-2">
            {p.comprovantes.map((c) => <Comprovante key={c.id} c={c} />)}
          </ul>
        </section>
      )}
    </div>
  )
}

/** O estado do campo nasce do PEDIDO aberto (key={p.id}), não do valor
 *  gravado: depender do valor faria o efeito zerar o próprio "salvo". */
function Observacao({ orderId, inicial, onSalvo }: {
  orderId: string; inicial: string; onSalvo: () => void
}) {
  const [texto, setTexto] = useState(inicial)
  const [estado, setEstado] = useState<'ocioso' | 'salvando' | 'salvo'>('ocioso')
  const [erro, setErro] = useState<string | null>(null)
  const mudou = texto.trim() !== inicial.trim()

  async function salvar() {
    setEstado('salvando')
    setErro(null)
    const { error } = await salvarObservacao(orderId, texto)
    if (error) { setErro(error.message); setEstado('ocioso'); return }
    setEstado('salvo')
    onSalvo()
  }

  return (
    <section className="bg-surface border border-line rounded-xl p-4">
      <label className="block">
        <span className="text-[13px] font-bold text-ink">
          📝 Observação do pedido <span className="font-normal text-ink-3">· aparece na Montagem</span>
        </span>
        <textarea value={texto} rows={2}
          onChange={(e) => { setTexto(e.target.value); setEstado('ocioso') }}
          placeholder="Ex.: kit de suco — 2 verdes e 3 de laranja"
          className="w-full mt-1.5 border border-line-strong rounded-lg px-3 py-2 text-[13px] bg-surface-alt outline-none focus:border-brand" />
      </label>
      <div className="flex items-center gap-2 mt-2">
        <button disabled={!mudou || estado === 'salvando'} onClick={salvar}
          className="bg-brand hover:bg-brand-hover disabled:opacity-50 text-cream rounded-md px-3 py-1.5 text-[12px] font-semibold">
          {estado === 'salvando' ? 'Salvando…' : 'Salvar observação'}
        </button>
        {estado === 'salvo' && !mudou && <span role="status" className="text-[12px] text-ok">✓ salvo</span>}
        {erro && <span role="alert" className="text-[12px] text-danger">{erro}</span>}
      </div>
    </section>
  )
}

function Linha({ rotulo, valor, nota, forte }: {
  rotulo: string; valor?: number; nota?: string; forte?: boolean
}) {
  return (
    <div className="flex justify-between">
      <dt className={forte ? 'font-semibold text-ink' : 'text-ink-2'}>
        {rotulo}
        {nota && <span className="text-ink-muted text-[11px]"> · {nota}</span>}
      </dt>
      {valor !== undefined && (
        <dd className={`tnum ${forte ? 'font-semibold text-ink' : 'text-ink-2'}`}>
          {money(valor)}
        </dd>
      )}
    </div>
  )
}

function Comprovante({ c }: { c: ComprovanteFicha }) {
  const ex = (c.extracted ?? {}) as Record<string, unknown>
  const campos: [string, string][] = [
    ['Valor', ex.valor != null ? String(ex.valor) : ''],
    ['Data', ex.data != null ? String(ex.data) : ''],
    ['Destinatário', ex.destinatario != null ? String(ex.destinatario) : ''],
    ['Pagador', ex.pagador != null ? String(ex.pagador) : ''],
  ]
  const ok = c.check_result === 'ok'
  return (
    <li className="border border-line rounded-lg p-3">
      <div className="flex justify-between items-baseline gap-2 flex-wrap">
        <span className="text-[12px] text-ink-2">
          🧾 {new Date(c.received_at).toLocaleString('pt-BR')}
          {c.transaction_id && <span className="text-ink-muted"> · {c.transaction_id}</span>}
        </span>
        <span className={`text-[11px] font-semibold ${ok ? 'text-ok' : 'text-warn'}`}>
          {ok ? '✅' : '⚠️'} {MOTIVOS[c.check_result] ?? c.check_result}
        </span>
      </div>
      {c.check_detail && (
        <p className="text-[11.5px] text-ink-3 mt-1">{c.check_detail}</p>
      )}
      {campos.some(([, v]) => v) && (
        <dl className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1.5 text-[11.5px]">
          {campos.filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="flex gap-1">
              <dt className="text-ink-muted">{k}</dt>
              <dd className="text-ink-2">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  )
}

/** Alterar o total à mão — desconto que o catálogo não sabe dar. Só o
 *  Administrador (§3: é quem edita preço); o servidor confere de novo.
 *  Três jeitos de chegar no total (desconto.ts), e o motivo é obrigatório:
 *  um total diferente sem explicação é o que a equipe não sabe ler depois. */
function AlterarValor({ p, onSalvo }: { p: Ficha; onSalvo: (mensagem: string) => void }) {
  const [aberto, setAberto] = useState(false)
  const [modo, setModo] = useState<ModoValor>('pct')
  const [entrada, setEntrada] = useState('')
  const [motivo, setMotivo] = useState(separarMotivo(p.total_override_reason))
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const calc = p.commercial_value_cents

  async function gravar(cents: number | null, reason: string) {
    setOcupado(true)
    setErro(null)
    const { error } = await definirValorPedido(p.id, cents, reason)
    setOcupado(false)
    if (error) { setErro(error.message); return }
    setAberto(false)
    onSalvo(cents === null || cents === calc
      ? `${p.code} voltou ao valor calculado, ${money(calc)}.`
      : `${p.code} agora cobra ${money(cents)}. A ficha e o quadro mostram que o valor foi alterado.`)
  }

  if (!aberto) {
    return (
      <div className="mt-3 flex gap-3 flex-wrap">
        <button onClick={() => setAberto(true)}
          className="text-[12px] text-brand-mid hover:underline acao-toque">
          Dar desconto / alterar valor
        </button>
        {p.total_override_at && (
          <button disabled={ocupado} onClick={() => gravar(null, '')}
            className="text-[12px] text-ink-3 hover:underline acao-toque">
            Voltar ao calculado ({money(calc)})
          </button>
        )}
      </div>
    )
  }

  const cents = totalComDesconto(calc, modo, entrada)
  const rotulo = rotuloDesconto(calc, modo, entrada)
  const muda = cents !== null && cents !== calc
  const semMotivo = muda && !motivo.trim()
  const MODOS: { id: ModoValor; rotulo: string; campo: string }[] = [
    { id: 'pct', rotulo: 'Desconto %', campo: 'Desconto (%)' },
    { id: 'fixo', rotulo: 'Desconto $', campo: 'Desconto ($)' },
    { id: 'total', rotulo: 'Novo total', campo: 'Novo total ($)' },
  ]
  const atual = MODOS.find((m) => m.id === modo)!

  return (
    <div className="mt-3 border border-line rounded-lg p-3 flex flex-col gap-2">
      <div role="group" aria-label="Como alterar" className="flex gap-1.5 flex-wrap">
        {MODOS.map((m) => (
          <button key={m.id} aria-pressed={modo === m.id}
            onClick={() => { setModo(m.id); setEntrada(m.id === 'total' ? moneyInput(p.total_cents) : '') }}
            className={`rounded-full border px-3 py-1 text-[11.5px] font-semibold ${modo === m.id
              ? 'bg-brand text-cream border-brand' : 'bg-surface text-ink-2 border-line-strong hover:border-brand'}`}>
            {m.rotulo}
          </button>
        ))}
      </div>
      <div className="flex gap-2 flex-wrap items-end">
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] font-semibold text-ink-2">{atual.campo}</span>
          <input value={entrada} inputMode="decimal" autoFocus aria-label={atual.campo}
            onChange={(e) => setEntrada(apenasDecimal(e.target.value))}
            className="w-28 border border-line-strong rounded-lg px-3 py-1.5 text-[13px] tnum bg-surface-alt outline-none focus:border-brand" />
        </label>
        <label className="flex flex-col gap-1 flex-1 min-w-[180px]">
          <span className="text-[11.5px] font-semibold text-ink-2">Motivo (obrigatório)</span>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} aria-label="Motivo"
            placeholder="Ex.: indicação, cliente antiga, prato que faltou"
            className="border border-line-strong rounded-lg px-3 py-1.5 text-[13px] bg-surface-alt outline-none focus:border-brand" />
        </label>
      </div>
      <p className="text-[11.5px] text-ink-2 tnum">
        Calculado pelo sistema: {money(calc)}
        {cents !== null && modo !== 'total' && <> · {rotulo} · <b>novo total {money(cents)}</b></>}
      </p>
      <p className="text-[11px] text-ink-muted">
        O desconto sai sempre do valor calculado. O pedido fica marcado como alterado,
        com o motivo, para todo mundo saber do que se trata.
      </p>
      {erro && <p role="alert" className="text-[12px] text-danger">{erro}</p>}
      {semMotivo && <p className="text-[11.5px] text-warn">Escreva o motivo para salvar.</p>}
      <div className="flex gap-2">
        <button disabled={ocupado || cents === null || semMotivo}
          onClick={() => gravar(cents, motivoFinal(rotulo, motivo))}
          className="bg-brand hover:bg-brand-hover disabled:opacity-50 text-cream rounded-md px-3 py-1.5 text-[12px] font-semibold">
          {ocupado ? 'Salvando…' : cents === null ? 'Salvar valor' : `Salvar ${money(cents)}`}
        </button>
        <button onClick={() => setAberto(false)} className="text-[12px] text-ink-3">Cancelar</button>
      </div>
    </div>
  )
}
