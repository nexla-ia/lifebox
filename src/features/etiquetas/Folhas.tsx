import type { MouseEvent, ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { apenasDigitos } from '../../lib/numero'
import { paginar, porFolha, posicao, type Geometria } from './regras'

/* Folha Avery em tamanho REAL, para imprimir em 100%.
 *
 * Tudo em polegada e posição absoluta, nada de grid com `gap`: a folha de
 * etiqueta não perdoa arredondamento, e um vão que o navegador resolve em
 * pixel acumula linha após linha até a décima sair cortada. Com `@page` sem
 * margem, a polegada da tela vira a polegada do papel.
 *
 * O que estraga a impressão não está no código, está no diálogo: "Ajustar à
 * página" encolhe tudo uns 3% e a etiqueta escorrega para a de baixo. Por isso
 * a barra diz, com as palavras do diálogo, o que escolher. */

const CSS_IMPRESSAO = `
@media print {
  @page { size: letter; margin: 0; }
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  .etq-tela { padding: 0 !important; gap: 0 !important; background: #fff !important; }
  .etq-folha { box-shadow: none !important; margin: 0 !important; break-after: page; }
  .etq-folha:last-child { break-after: auto; }
  .etq-guia { outline: none !important; }
}
`

export function Folhas<T>({
  titulo, semana, voltar, geometria, itens, render, vazio, aviso,
}: {
  titulo: string
  /** ausente na etiqueta avulsa de um prato, que não é de semana nenhuma */
  semana?: string
  voltar: string
  geometria: Geometria
  itens: T[]
  render: (item: T) => ReactNode
  vazio: string
  aviso?: ReactNode
}) {
  // na URL, como a aba e a rota em toda tela: recarregar não perde, e a
  // pessoa que errou a posição corrige e imprime de novo
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const n = porFolha(geometria)

  // Abre na MESMA aba (relato da cliente, 08/12/2026): em aba nova, o
  // "Voltar" navegava dentro dela e cada impressão deixava uma aba a mais.
  // Voltar é desfazer a navegação — a Montagem volta com a rota e a visão
  // que estavam na URL. Quem chegou por link colado não tem para onde
  // voltar no histórico, e cai na tela de origem.
  const voltarAtras = (e: MouseEvent) => {
    if ((window.history.state?.idx ?? 0) > 0) {
      e.preventDefault()
      navigate(-1)
    }
  }
  const inicio = Math.min(Math.max(Number(params.get('inicio')) || 1, 1), n)
  const folhas = paginar(itens, geometria, inicio)

  const mudarInicio = (bruto: string) => setParams((q) => {
    const v = apenasDigitos(bruto)
    if (v) q.set('inicio', v); else q.delete('inicio')
    return q
  }, { replace: true })

  return (
    <div className="etq-tela min-h-screen bg-muted-bg flex flex-col items-center gap-5 p-5">
      <style>{CSS_IMPRESSAO}</style>

      <header className="print:hidden w-full max-w-[8.5in] bg-surface border border-line rounded-xl p-4 flex flex-col gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <Link to={voltar} onClick={voltarAtras} className="acao-toque text-[12.5px] text-brand-mid hover:underline">← Voltar</Link>
          <h1 className="text-base font-bold text-brand">{titulo}</h1>
          {semana && (
            <span className="bg-cream border border-line rounded-lg px-3 py-1 text-[12.5px] text-ink-2">
              <strong className="text-brand">{semana.replace(/^\d+-/, '')}</strong>
            </span>
          )}
          <div className="flex-1" />
          <button onClick={() => window.print()} disabled={!itens.length}
            className="bg-brand hover:bg-brand-hover disabled:opacity-40 text-cream rounded-lg px-4 py-2 text-[12.5px] font-semibold">
            Imprimir
          </button>
        </div>

        <div className="flex items-center gap-4 flex-wrap text-[12.5px] text-ink-2">
          <span aria-label="Quantidade de etiquetas">
            <strong className="text-ink">{itens.length}</strong> etiqueta{itens.length === 1 ? '' : 's'}
            {' · '}
            <strong className="text-ink">{folhas.length}</strong> folha{folhas.length === 1 ? '' : 's'}
            {' de '}{n}
          </span>
          <label className="flex items-center gap-2">
            Começar na etiqueta
            <input type="text" inputMode="numeric" value={params.get('inicio') ?? '1'}
              onChange={(e) => mudarInicio(e.target.value)}
              className="w-14 border border-line rounded-md px-2 py-1 text-[16px] md:text-[13px]" />
            <span className="text-ink-muted">de {n} — para aproveitar folha já usada</span>
          </label>
        </div>

        <p className="text-[12px] text-ink-muted leading-relaxed">
          No diálogo de impressão: papel <strong>Carta (Letter)</strong>, escala{' '}
          <strong>100%</strong> ou <strong>Tamanho real</strong>, margens{' '}
          <strong>Nenhuma</strong>. "Ajustar à página" encolhe a folha e a
          etiqueta sai fora do recorte.
        </p>
        {aviso}
      </header>

      {!itens.length && (
        <p className="print:hidden text-[13px] text-ink-2 bg-surface border border-line rounded-xl px-4 py-3">
          {vazio}
        </p>
      )}

      {/* a folha tem 8½" de largura; no celular ela rola dentro deste bloco,
          em vez de esticar a página inteira */}
      <div className="w-full overflow-x-auto print:overflow-visible flex flex-col items-center gap-5 print:gap-0">
        {folhas.map((folha, f) => (
          <section key={f} className="etq-folha bg-white shadow-md shrink-0"
            aria-label={`Folha ${f + 1}`}
            style={{ position: 'relative', width: '8.5in', height: '11in', overflow: 'hidden' }}>
            {folha.map((item, i) => {
              const { x, y } = posicao(geometria, i)
              return (
                <div key={i} className="etq-guia"
                  data-etiqueta={item === null ? 'pulada' : 'cheia'}
                  style={{
                    position: 'absolute', left: `${x}in`, top: `${y}in`,
                    width: `${geometria.largura}in`, height: `${geometria.altura}in`,
                    // só na tela: mostra o recorte da Avery. Na impressão some
                    outline: '1px dashed #d4d9d2', outlineOffset: '-1px',
                    overflow: 'hidden',
                  }}>
                  {item !== null && render(item)}
                </div>
              )
            })}
          </section>
        ))}
      </div>
    </div>
  )
}

/** Cores do selo de tamanho, tiradas dos modelos da cliente. O Medium, que
 *  voltou só no Personalizado da equipe (14/12/2026), é o azul da planilha
 *  dela; tamanho sem cor definida sai cinza em vez de herdar a de outro. */
export const COR_TAMANHO: Record<string, string> = { S: '#A8D877', M: '#8FB8F5', L: '#FFAC54' }
export const corDoTamanho = (s: string | null) => (s && COR_TAMANHO[s]) || '#D9DED8'

export const FONTE = 'Helvetica, Arial, sans-serif'
export const TINTA = '#18362A'
export const TINTA_SUAVE = '#4A5D50'
