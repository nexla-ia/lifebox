import { useState } from 'react'
import { apenasDecimal } from '../../lib/numero'
import { moneyInput, parseMoney } from '../../lib/precos'
import { money } from '../../lib/supabase'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorState, Loading } from '../../ui/states'
import { fetchCupons, salvarCupom, type Cupom } from './api'

/* Catálogo · Descontos (cupons em 10/12/2026; descontos da equipe em
 * 11/12/2026: "em vez de alterar o valor, escolher um desconto cadastrado e
 * escrever o porquê").
 *
 * Cada desconto tem nome, % ou $, e vale de dois jeitos: só a EQUIPE aplica
 * (indicação, cliente antiga, prato que faltou — o padrão) ou também como
 * CUPOM que o cliente digita no link. Regras decididas com ela:
 *   · percentual OU valor fixo;
 *   · desconta das refeições, e o tax é calculado depois, sobre o valor com
 *     desconto. Delivery, sucos e detox ficam cheios;
 *   · o único controle é liga/desliga.
 *
 * Quem calcula é o servidor (`fn_aplicar_cupom`): o link e a ficha mandam só
 * o código. Pedido já fechado guarda o código e o desconto em snapshot —
 * desligar o cupom depois não muda o que foi vendido. */

type Rascunho = {
  id?: string
  code: string
  description: string
  tipo: 'percent' | 'fixed'
  valor: string
  active: boolean
  link_enabled: boolean
  /** a pessoa mexeu no código: daí em diante ele não segue mais o nome */
  codigoManual: boolean
}

// desconto novo nasce interno: divulgar por engano seria dinheiro saindo
const NOVO: Rascunho = {
  code: '', description: '', tipo: 'percent', valor: '', active: true,
  link_enabled: false, codigoManual: false,
}

/** "Indicação 10%" → "INDICACAO10": o código é identificador; quem usa o
 *  desconto interno escolhe pelo NOME, numa lista. */
export function codigoDoNome(nome: string) {
  return nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 30)
}

function descricaoDesconto(c: Cupom) {
  return c.percent_off !== null
    ? `${Number(c.percent_off).toLocaleString('pt-BR')}% off`
    : `${money(c.amount_off_cents ?? 0)} off`
}

export function Cupons({ podeEditar }: { podeEditar: boolean }) {
  const { data, loading, error, reload } = useQuery(fetchCupons, [])
  const [editando, setEditando] = useState<Rascunho | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  if (loading) return <Loading shape="rows" label="Carregando descontos…" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  const cupons = data ?? []

  async function alternar(c: Cupom) {
    setErro(null)
    const { error: e } = await salvarCupom({ ...c, active: !c.active })
    if (e) { setErro(e.message); return }
    reload()
  }

  return (
    <section className="bg-surface border border-line rounded-xl overflow-hidden">
      <header className="px-4 py-3 border-b border-line bg-surface-alt flex items-center gap-3 flex-wrap">
        <h2 className="text-[13.5px] font-bold text-brand">Descontos · {cupons.length}</h2>
        <span className="text-[11.5px] text-ink-muted">
          a equipe escolhe na ficha do pedido, com o motivo · descontam das refeições, antes do tax
        </span>
        <div className="flex-1" />
        {podeEditar && !editando && (
          <button onClick={() => setEditando(NOVO)}
            className="bg-brand hover:bg-brand-hover text-cream rounded-lg px-3.5 py-1.5 text-[12px] font-semibold">
            ＋ Novo desconto
          </button>
        )}
      </header>

      {erro && <p role="alert" className="px-4 py-2 text-[12px] text-danger">{erro}</p>}

      {editando && !editando.id && (
        <div className="px-4 py-3 border-b border-line bg-leaf-bg/40">
          <Formulario inicial={editando} onCancelar={() => setEditando(null)}
            onSalvo={() => { setEditando(null); reload() }} />
        </div>
      )}

      {cupons.length === 0 && !editando ? (
        <EmptyState icon="🏷️" title="Nenhum desconto"
          body="Crie os descontos que a equipe dá (indicação, cliente antiga…). Na ficha do pedido, é só escolher da lista e escrever o motivo." />
      ) : (
        <ul className="divide-y divide-line-soft">
          {cupons.map((c) => (
            <li key={c.id} className="px-4 py-3">
              {editando?.id === c.id ? (
                <Formulario inicial={editando} onCancelar={() => setEditando(null)}
                  onSalvo={() => { setEditando(null); reload() }} />
              ) : (
                <div className="flex gap-3 items-center flex-wrap">
                  <span className={`text-[13.5px] font-bold ${
                    c.active ? 'text-ink' : 'text-ink-muted line-through'}`}>
                    {c.description || c.code}
                  </span>
                  <span className="text-[12.5px] font-semibold text-accent">{descricaoDesconto(c)}</span>
                  {c.link_enabled ? (
                    <span className="bg-leaf-bg border border-leaf-line text-brand rounded-full px-2 py-0.5 text-[10.5px] font-semibold">
                      cupom no link: <code>{c.code}</code>
                    </span>
                  ) : (
                    <span className="bg-muted-bg border border-line text-ink-3 rounded-full px-2 py-0.5 text-[10.5px]">
                      só a equipe aplica
                    </span>
                  )}
                  {!c.active && (
                    <span className="bg-muted-bg border border-line rounded-full px-2 py-0.5 text-[10px] text-ink-3">
                      desligado — não aparece mais na lista
                    </span>
                  )}
                  <div className="flex-1" />
                  {podeEditar && (
                    <div className="flex gap-2">
                      <button onClick={() => setEditando({
                        id: c.id, code: c.code, description: c.description ?? '',
                        tipo: c.percent_off !== null ? 'percent' : 'fixed',
                        valor: c.percent_off !== null
                          ? String(Number(c.percent_off)) : moneyInput(c.amount_off_cents ?? 0),
                        active: c.active, link_enabled: c.link_enabled, codigoManual: true,
                      })} className="text-[11.5px] text-brand-mid hover:underline acao-toque">
                        Editar
                      </button>
                      <button onClick={() => alternar(c)}
                        aria-label={`${c.active ? 'Desligar' : 'Ligar'} desconto ${c.description || c.code}`}
                        className="text-[11.5px] text-ink-3 hover:text-brand acao-toque">
                        {c.active ? 'Desligar' : 'Ligar'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Formulario({ inicial, onSalvo, onCancelar }: {
  inicial: Rascunho; onSalvo: () => void; onCancelar: () => void
}) {
  const [r, setR] = useState(inicial)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const campo = 'border border-line-strong rounded-lg px-3 py-2 text-[13px] bg-surface outline-none focus:border-brand'

  async function salvar() {
    setErro(null)
    if (!r.description.trim()) { setErro('Dê um nome ao desconto — é por ele que a equipe escolhe.'); return }
    let code = r.code.trim().toUpperCase()
    // interno: o código é só identificador, ninguém digita — nome curto ("5")
    // ainda tem de caber no formato do banco
    if (!r.link_enabled && !/^[A-Z0-9_-]{2,30}$/.test(code)) {
      code = `DESC${codigoDoNome(r.description)}`.slice(0, 30)
    }
    if (!/^[A-Z0-9_-]{2,30}$/.test(code)) {
      setErro('O código usa só letras, números, - e _, de 2 a 30 caracteres, sem espaço.')
      return
    }
    let percent_off: number | null = null
    let amount_off_cents: number | null = null
    if (r.tipo === 'percent') {
      const n = Number(r.valor.replace(',', '.'))
      if (!(n > 0 && n <= 100)) { setErro('O percentual vai de 0 a 100.'); return }
      percent_off = n
    } else {
      const c = parseMoney(r.valor)
      if (!c || c <= 0) { setErro('Digite o valor do desconto, por exemplo 15.00.'); return }
      amount_off_cents = c
    }
    setSalvando(true)
    const { error } = await salvarCupom({
      id: r.id, code, description: r.description.trim() || null,
      percent_off, amount_off_cents, active: r.active, link_enabled: r.link_enabled,
    })
    setSalvando(false)
    if (error) { setErro(error.message); return }
    onSalvo()
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex gap-2.5 flex-wrap items-end">
        <label className="flex flex-col gap-1 flex-1 min-w-[180px]">
          <span className="text-[11.5px] font-semibold text-ink-2">Nome do desconto</span>
          <input value={r.description} aria-label="Nome do desconto"
            onChange={(e) => setR({
              ...r, description: e.target.value,
              code: r.codigoManual ? r.code : codigoDoNome(e.target.value),
            })}
            placeholder="Indicação, Cliente antiga, Black Friday…" className={campo} />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-[11.5px] font-semibold text-ink-2">Desconto</span>
          <div className="flex gap-1.5">
            {([['percent', '%'], ['fixed', '$']] as const).map(([v, rot]) => (
              <button key={v} type="button" onClick={() => setR({ ...r, tipo: v, valor: '' })}
                aria-pressed={r.tipo === v}
                className={`w-9 rounded-lg py-2 text-[12.5px] border ${
                  r.tipo === v ? 'bg-leaf-bg border-brand text-brand font-semibold'
                               : 'bg-surface border-line-strong text-ink-2'}`}>
                {rot}
              </button>
            ))}
            <input value={r.valor} inputMode="decimal"
              aria-label={r.tipo === 'percent' ? 'Percentual de desconto' : 'Valor do desconto em dólares'}
              onChange={(e) => setR({ ...r, valor: apenasDecimal(e.target.value) })}
              placeholder={r.tipo === 'percent' ? '10' : '15.00'} className={`${campo} w-24 tnum`} />
          </div>
        </div>
      </div>
      <label className="flex items-center gap-2 text-[12.5px] text-ink-2">
        <input type="checkbox" checked={r.link_enabled}
          onChange={(e) => setR({ ...r, link_enabled: e.target.checked })} />
        Também vale como <b>cupom no link</b> — o cliente digita o código e ganha o desconto
      </label>
      {r.link_enabled && (
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] font-semibold text-ink-2">
            Código que o cliente digita
          </span>
          <input value={r.code} aria-label="Código do cupom"
            onChange={(e) => setR({ ...r, codigoManual: true,
              code: e.target.value.toUpperCase().replace(/\s/g, '') })}
            placeholder="BLACKFRIDAY" className={`${campo} w-52 uppercase`} />
        </label>
      )}
      {erro && <div role="alert" className="text-[12px] text-danger">{erro}</div>}
      <div className="flex gap-2">
        <button onClick={salvar} disabled={salvando}
          className="bg-brand hover:bg-brand-hover disabled:bg-line-strong text-cream rounded-lg px-4 py-2 text-[12.5px] font-semibold">
          {salvando ? 'Salvando…' : 'Salvar desconto'}
        </button>
        <button onClick={onCancelar} className="text-[12.5px] text-ink-3 px-2">Cancelar</button>
      </div>
    </div>
  )
}
