import { useEffect, useState } from 'react'
import { money } from '../../lib/supabase'
import { linkWhatsApp } from '../../lib/telefone'
import { ERRO, enderecoCozinha, precificarLink, type CatalogoLink, type ItemPedido, type Preco } from './api'
import type { DadosCliente } from './PassoIdentificacao'
import type { Escolha } from './PassoEscolha'
import { dataCurta, nome, type Idioma, type Textos } from './i18n'
import { Aviso, BotaoPrincipal, Grupo, Voltar } from './ui'

/* Passo 5 · tela 6i.
 *
 * Todo número desta tela veio do servidor. O front manda os itens e recebe
 * linhas e totais (§2) — se ele somasse, o valor da revisão poderia diferir do
 * que o pedido grava, e a diferença só apareceria depois de confirmado. */

export function PassoRevisao({
  t, lang, catalogo, dados, escolha, itens, semanaIso, entrega,
  onEditar, onConfirmar, confirmando, erro, onVoltar, temEtapaBreakfast,
  cupom, setCupom, setPagamento,
}: {
  t: Textos; lang: Idioma; catalogo: CatalogoLink
  dados: DadosCliente; escolha: Escolha; itens: ItemPedido[]
  semanaIso: string; entrega: string
  onEditar: (passo: 'plano' | 'pratos' | 'breakfasts' | 'adicionais') => void
  onConfirmar: () => void
  confirmando: boolean
  erro: string | null
  onVoltar: () => void
  /** o "Editar" dos breakfasts só existe quando existe a etapa */
  temEtapaBreakfast: boolean
  /** cupom APLICADO — mora no LinkPage porque vai junto no fechamento */
  cupom: string
  setCupom: (c: string) => void
  /** a forma de pagamento é escolhida AQUI, no fim (pedido da cliente,
   *  16/12/2026) — no passo 1 ela vinha antes de a pessoa saber o total */
  setPagamento: (id: string) => void
}) {
  const enderecoRetirada = enderecoCozinha(catalogo.kitchen_address)
  const faltaPagamento = catalogo.payment_methods.length > 0
    && !catalogo.payment_methods.some((f) => f.id === dados.payment_method_id)
  const [preco, setPreco] = useState<Preco | null>(null)
  const [erroPreco, setErroPreco] = useState<string | null>(null)
  const [cupomDigitado, setCupomDigitado] = useState('')
  const [erroCupom, setErroCupom] = useState<string | null>(null)
  const [aplicando, setAplicando] = useState(false)

  const pedidoParaPreco = {
    kind: escolha.kind, plan_id: escolha.plan_id, size_id: escolha.size_id,
    fulfillment: dados.fulfillment, items: itens,
  }

  useEffect(() => {
    let cancelado = false
    setErroPreco(null)
    void precificarLink({ ...pedidoParaPreco, coupon_code: cupom || undefined })
    .then(({ data, error }) => {
      if (cancelado) return
      // O cupom pode ter sido desligado entre aplicar e voltar à revisão:
      // tira ele e recalcula sem, em vez de travar o pedido inteiro.
      if (error?.code === ERRO.cupomInvalido) {
        setCupom('')
        setErroCupom(t.cupomInvalido)
        return
      }
      if (error || !data) {
        // A mensagem do banco explica o caso real ("só pode ser vendido com um
        // plano"), e genérico aqui seria pior. A exceção é LB424: ali a
        // mensagem é para quem MANTÉM o sistema — "sem preco de refeicao
        // extra para plano 65f551b5-…/tamanho 1cc41897-…" — e o cliente via
        // isso na tela (medido no link público, 09/11/2026).
        setErroPreco(
          error?.code === ERRO.catalogoIncompleto
            ? t.erroPlanoSemExtra
            : error?.message ?? t.erroGenerico)
        return
      }
      setPreco(data)
    })
    return () => { cancelado = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(itens), escolha.kind, escolha.plan_id, escolha.size_id,
      dados.fulfillment, cupom])

  /** Confere o código no servidor ANTES de aceitá-lo: código errado vira
   *  aviso ao lado do campo, e o preço na tela continua o de antes. */
  async function aplicarCupom() {
    const codigo = cupomDigitado.trim().toUpperCase()
    if (!codigo) return
    setAplicando(true)
    setErroCupom(null)
    const { data, error } = await precificarLink({ ...pedidoParaPreco, coupon_code: codigo })
    setAplicando(false)
    if (error || !data) {
      setErroCupom(error?.code === ERRO.cupomInvalido
        ? t.cupomInvalido : error?.message ?? t.erroGenerico)
      return
    }
    setPreco(data)
    setCupom(codigo)
    setCupomDigitado('')
  }

  // Pedido mínimo em produtos (áudio da cliente, 30/12/2026). Os dois números
  // vêm da prévia do servidor; aqui só se mostra a diferença entre eles.
  const minimo = preco?.min_order_cents ?? null
  const faltaMinimo = preco && minimo != null ? Math.max(0, minimo - (preco.produtos_cents ?? 0)) : 0

  const plano = catalogo.plans.find((p) => p.id === escolha.plan_id)
  const tamanho = catalogo.sizes.find((s) => s.id === escolha.size_id)
  const linhaPlano = preco?.lines.find((l) => l.item_type === 'plan_base') ?? null

  /** Unitário da faixa, do mesmo lugar de onde o servidor tirou o preço
   *  (extra_prices, via catálogo). Não é conta feita aqui. */
  const unitExtra = (kind: 'meal' | 'breakfast') =>
    plano?.extras.find((e) => e.size_id === escolha.size_id && e.item_kind === kind)
      ?.unit_price_cents ?? 0

  const linhasAddon = (preco?.lines ?? []).filter(
    (l) => l.item_type === 'addon' && l.unit_price_cents > 0)
  const nomeAddon = (l: Preco['lines'][number]) => {
    const a = catalogo.addons.find((x) => x.id === l.addon_id)
    return `${a ? nome(a, lang) : l.name_snapshot}${l.qty > 1 ? ` ×${l.qty}` : ''}`
  }

  /** Refeição e breakfast em LINHAS SEPARADAS (relato da cliente,
   *  09/11/2026). Juntas, um pedido sem breakfast nenhum parecia completo:
   *  a lista mostrava as refeições e não havia como notar que os cinco
   *  breakfasts do plano não tinham sido escolhidos. */
  const listaDe = (bkf: boolean) => itens
    .filter((i): i is Extract<ItemPedido, { type: 'dish' }> => i.type === 'dish')
    .filter((i) => {
      const d = catalogo.dishes.find((x) => x.id === i.dish_id)
      return d ? (d.category === 'breakfast') === bkf : false
    })
    .map((i) => {
      const d = catalogo.dishes.find((x) => x.id === i.dish_id)
      const s = catalogo.sizes.find((x) => x.id === i.size_id)
      return d ? `${nome(d, lang)} ×${i.qty}${escolha.kind === 'custom' && s ? ` (${s.code})` : ''}` : null
    })
    .filter(Boolean)
    .join(' · ')

  const listaPratos = listaDe(false)
  const listaBreakfasts = listaDe(true)

  /** Conta o que foi escolhido, para dizer "5 de 5" ao lado do título.
   *
   *  Conta os ITENS, não `preco.meals_qty`: o preço chega depois, e enquanto
   *  não chega o número do servidor é 0 — a revisão diria "0 de 5" logo acima
   *  de uma lista com cinco pratos, e pior, acusaria "ainda falta escolher 5"
   *  num pedido completo. Contar item é contagem, não preço: o total continua
   *  vindo do servidor (§2). */
  const cota = (bkf: boolean) => (bkf ? plano?.breakfasts_qty : plano?.meals_qty) ?? 0
  const escolhidos = (bkf: boolean) => itens.reduce((n, i) => {
    if (i.type !== 'dish') return n
    const d = catalogo.dishes.find((x) => x.id === i.dish_id)
    return d && (d.category === 'breakfast') === bkf ? n + i.qty : n
  }, 0)

  const listaAddons = itens
    .filter((i): i is Extract<ItemPedido, { type: 'addon' }> => i.type === 'addon')
    .map((i) => {
      const a = catalogo.addons.find((x) => x.id === i.addon_id)
      return a ? `${nome(a, lang)} ×${i.qty}` : null
    })
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="flex flex-col gap-4">
      <Voltar onClick={onVoltar}>{t.voltar}</Voltar>
      <h1 className="text-[19px] font-bold text-brand">
        {t.revisarTitulo} · {semanaIso.replace(/^\d+-/, '')}
      </h1>

      <Bloco titulo={t.plano} onEditar={() => onEditar('plano')} rotuloEditar={t.editar}>
        {plano ? `${nome(plano, lang)}${tamanho ? ` · ${tamanho.name}` : ''}`
          : `${t.personalizado}${tamanho ? ` · ${tamanho.name}` : ''}`}
        {preco && preco.meals_extra + preco.breakfasts_extra > 0 && (
          <span className="text-late-text font-semibold">
            {' '}· +{preco.meals_extra + preco.breakfasts_extra} {t.extras}
          </span>
        )}
      </Bloco>

      {listaPratos && (
        <Bloco titulo={t.pratos} onEditar={() => onEditar('pratos')} rotuloEditar={t.editar}
          contagem={plano && cota(false) > 0
            ? `${escolhidos(false)} ${t.de} ${cota(false)}` : undefined}>
          {listaPratos}
        </Bloco>
      )}

      {/* O bloco de breakfast aparece mesmo VAZIO quando o plano tem cota:
          é a única forma de a pessoa ver que faltam os cinco que ela pagou.
          Antes a seção simplesmente não existia, e o pedido saía incompleto
          sem nada na tela dizendo isso. */}
      {temEtapaBreakfast && plano && cota(true) > 0 && (
        <Bloco titulo={t.breakfastsTitulo} onEditar={() => onEditar('breakfasts')}
          rotuloEditar={t.editar}
          contagem={`${escolhidos(true)} ${t.de} ${cota(true)}`}>
          {listaBreakfasts || (
            <span className="text-late-text font-semibold">
              {t.faltam} {cota(true)} {t.breakfasts}
            </span>
          )}
        </Bloco>
      )}
      {/* sem cota (Personalizado, ou plano sem breakfast que levou avulso):
          o bloco só aparece quando há o que listar — não falta nada ali */}
      {(escolha.kind === 'custom' || cota(true) === 0) && listaBreakfasts && (
        <Bloco titulo={t.breakfastsTitulo} onEditar={() => onEditar('breakfasts')}
          rotuloEditar={t.editar}>
          {listaBreakfasts}
        </Bloco>
      )}

      <Bloco titulo={t.entregaE} onEditar={() => onEditar('adicionais')} rotuloEditar={t.editar}>
        {listaAddons && <>{listaAddons} · </>}
        {dados.first_name} {dados.last_name} ·{' '}
        {dados.fulfillment === 'pickup'
          ? `${t.retirada}${enderecoRetirada ? ` · ${enderecoRetirada} (${t.cozinhaCentral})` : ''}`
          : `${dados.street_address}, ${dados.city}`}
      </Bloco>

      {/* Cupom (pedido da cliente, 10/12/2026): o desconto é do servidor,
          como todo o resto do preço (§2). A tela só manda o código. */}
      <section className="bg-surface border border-line rounded-xl px-4 py-3 flex flex-col gap-2">
        <h2 className="text-[11px] uppercase tracking-wide text-ink-muted font-semibold">
          {t.cupomTitulo}
        </h2>
        {cupom ? (
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span className="text-ok font-semibold">✓ {cupom} {t.cupomAplicado}</span>
            <button onClick={() => { setCupom(''); setErroCupom(null) }}
              className="text-[11.5px] text-brand-mid hover:underline acao-toque">
              {t.cupomTirar}
            </button>
          </div>
        ) : (
          <form className="flex gap-2"
            onSubmit={(e) => { e.preventDefault(); void aplicarCupom() }}>
            <input value={cupomDigitado} aria-label={t.cupomCampo} placeholder={t.cupomCampo}
              autoCapitalize="characters" autoComplete="off" maxLength={30}
              onChange={(e) => {
                setCupomDigitado(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                setErroCupom(null)
              }}
              className="flex-1 min-w-0 border border-line rounded-lg px-3 py-2
                         text-[16px] md:text-[13px] uppercase" />
            <button type="submit" disabled={!cupomDigitado.trim() || aplicando}
              className="border border-brand text-brand rounded-lg px-4 py-2 text-[13px]
                         font-semibold disabled:opacity-40">
              {t.cupomAplicar}
            </button>
          </form>
        )}
        {erroCupom && <p role="alert" className="text-[12px] text-late-text">{erroCupom}</p>}
      </section>

      {erroPreco && <Aviso tom="danger">{erroPreco}</Aviso>}

      {preco && (
        <section className="bg-surface border border-line rounded-xl px-4 py-3 flex flex-col gap-1.5">
          {/* O RÓTULO vem do catálogo no idioma da tela; o VALOR vem do
              servidor. `name_snapshot` é sempre português, porque é o que a
              cozinha lê (§5.5) — usá-lo aqui colocaria "Plano 10+5" no meio
              de uma tela em inglês. */}
          {linhaPlano && plano && (
            <Linha rotulo={`${nome(plano, lang)}${tamanho ? ` · ${tamanho.name}` : ''}`}
              valor={money(linhaPlano.unit_price_cents * linhaPlano.qty)} />
          )}

          {preco.meals_extra > 0 && (
            <Linha rotulo={`${t.refeicaoExtra} ×${preco.meals_extra}`}
              valor={money(unitExtra('meal') * preco.meals_extra)} />
          )}
          {preco.breakfasts_extra > 0 && (
            <Linha rotulo={`${t.breakfastExtra} ×${preco.breakfasts_extra}`}
              valor={money(unitExtra('breakfast') * preco.breakfasts_extra)} />
          )}

          {/* Adicional tributável entra no subtotal; o que não é tributável
              fica DEPOIS do delivery, como na tela 6i — misturar os dois faria
              o subtotal não bater com o tax ao lado. */}
          {linhasAddon.filter((l) => l.taxable).map((l, i) => (
            <Linha key={`t${i}`} rotulo={nomeAddon(l)} valor={money(l.unit_price_cents * l.qty)} />
          ))}

          {(preco.discount_cents ?? 0) > 0 && (
            <Linha rotulo={`${t.cupomLinha} ${preco.coupon_code ?? cupom}`} nota={t.cupomNota}
              valor={`−${money(preco.discount_cents ?? 0)}`} />
          )}

          <div className="border-t border-line-soft my-1" />
          <Linha rotulo={t.subtotal} valor={money(preco.taxable_cents)} />
          <Linha rotulo={`${t.tax} ${Math.round(catalogo.tax_rate * 100)}%`}
            valor={money(preco.tax_cents)} />
          {preco.delivery_cents > 0 && (
            <Linha rotulo={t.delivery} valor={money(preco.delivery_cents)} />
          )}

          {linhasAddon.filter((l) => !l.taxable).map((l, i) => (
            <Linha key={`n${i}`} rotulo={nomeAddon(l)} nota={t.semTaxDelivery}
              valor={money(l.unit_price_cents * l.qty)} />
          ))}

          <div className="border-t border-line-strong mt-1 pt-2 flex justify-between items-baseline">
            <span className="text-[14px] font-bold text-ink">{t.total}</span>
            <span aria-label={t.total} className="text-[20px] font-bold text-brand tnum">
              {money(preco.total_cents)}
            </span>
          </div>
        </section>
      )}

      {/* abaixo do mínimo o servidor recusa (LB427); a revisão diz quanto
          falta e leva de volta aos pratos, em vez de deixar o botão morto */}
      {faltaMinimo > 0 && minimo != null && (
        <Aviso tom="warn">
          {t.minimoFalta.replace('{valor}', money(minimo)).replace('{falta}', money(faltaMinimo))}
          <button onClick={() => onEditar('pratos')} className="block mt-1.5 underline font-semibold">
            {t.minimoAdicionar}
          </button>
        </Aviso>
      )}

      {catalogo.payment_methods.length > 0 && (
        <section className="bg-surface border border-line rounded-xl px-4 py-3">
          <Grupo label={t.formaPagamento}>
            {catalogo.payment_methods.map((f) => (
              <button key={f.id}
                onClick={() => setPagamento(f.id)}
                aria-pressed={dados.payment_method_id === f.id}
                className={`rounded-lg px-4 py-2 text-[13px] border ${
                  dados.payment_method_id === f.id
                    ? 'bg-brand border-brand text-cream font-semibold'
                    : 'bg-surface border-line-strong text-ink-2 hover:border-brand'}`}>
                {nome(f, lang)}
              </button>
            ))}
          </Grupo>
        </section>
      )}

      {erro && <Aviso tom="danger">{erro}</Aviso>}

      {/* sem forma escolhida, a confirmação no WhatsApp saía com "Como pagar"
          vazio (28/12/2026). O servidor recusa também (LB426); aqui o botão
          diz o que falta em vez de ficar apagado sem explicação */}
      {faltaPagamento && (
        <p className="text-[11.5px] text-ink-muted text-center">
          {t.faltam} {t.formaPagamentoFalta}
        </p>
      )}

      <BotaoPrincipal onClick={onConfirmar}
        disabled={!preco || confirmando || faltaPagamento || faltaMinimo > 0}>
        {confirmando ? t.enviando : t.confirmar}
      </BotaoPrincipal>

      <p className="text-[11px] text-ink-muted text-center">
        🚚 {t.entregaDom} {dataCurta(entrega, lang)}
      </p>
    </div>
  )
}

function Bloco({
  titulo, onEditar, rotuloEditar, children, contagem,
}: {
  titulo: string; onEditar: () => void; rotuloEditar: string
  children: React.ReactNode
  /** "4 de 5" ao lado do título: a conta que diz se o pedido está completo */
  contagem?: string
}) {
  return (
    <section className="bg-surface border border-line rounded-xl px-4 py-3">
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-[11px] uppercase tracking-wide text-ink-muted font-semibold">
          {titulo}
          {contagem && (
            <span className="ml-2 text-ink-3 tnum normal-case tracking-normal">
              {contagem}
            </span>
          )}
        </h2>
        <button onClick={onEditar} className="text-[11.5px] text-brand-mid hover:underline acao-toque">
          {rotuloEditar}
        </button>
      </header>
      <div className="text-[12.5px] text-ink-2 leading-snug mt-1">{children}</div>
    </section>
  )
}

function Linha({ rotulo, valor, nota }: { rotulo: string; valor: string; nota?: string }) {
  return (
    <div className="flex justify-between gap-3 text-[12.5px]">
      <span className="text-ink-2">
        {rotulo}
        {nota && <span className="text-ink-muted"> · {nota}</span>}
      </span>
      <span className="text-ink font-semibold tnum">{valor}</span>
    </div>
  )
}

// ------------------------------------------------------------- passo 6 · 6j
export function PassoConfirmado({
  t, lang, pedido, telefone,
}: {
  t: Textos; lang: Idioma
  pedido: {
    code: string; total_cents: number; entrega: string; first_name: string
    is_partnership?: boolean
  }
  telefone: string
}) {
  // parceiro vê o preço normal até aqui; no fim, nada a pagar e nada de
  // comprovante (§6.3: pago 0, valor comercial à parte)
  const parceria = pedido.is_partnership === true
  return (
    <div className="flex flex-col gap-4 items-center text-center py-6">
      <div className="w-14 h-14 rounded-full bg-ok-bg border-2 border-ok grid place-items-center
                      text-[26px] text-ok">
        ✓
      </div>
      <h1 className="text-[21px] font-bold text-brand">{t.confirmado}</h1>
      <p className="text-[13px] text-ink-2">
        {t.pedidoNum} <strong>#{pedido.code}</strong> ·{' '}
        <strong className={`tnum ${parceria ? 'line-through text-ink-muted' : ''}`}>
          {money(pedido.total_cents)}
        </strong> ·{' '}
        {t.entregaDom} {dataCurta(pedido.entrega, lang)}
      </p>

      <div className="bg-surface border border-line rounded-xl px-4 py-3 text-left flex flex-col gap-2">
        {parceria ? (
          <>
            <p className="text-[12.5px] text-ink-2 font-semibold">{t.parceriaSemPagar}</p>
            <p className="text-[12.5px] text-ink-2">💬 {t.parceriaWhats}</p>
          </>
        ) : (
          <>
            <p className="text-[12.5px] text-ink-2">💬 {t.receberaWhats}</p>
            <p className="text-[12.5px] text-ink-2">📸 {t.envieComprovante}</p>
          </>
        )}
      </div>

      <a href={linkWhatsApp(telefone)} target="_blank" rel="noreferrer"
        className="bg-brand hover:bg-brand-hover text-cream rounded-xl px-6 py-3
                   text-[14px] font-semibold">
        {t.abrirWhats}
      </a>
    </div>
  )
}
