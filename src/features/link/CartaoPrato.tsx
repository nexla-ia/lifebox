import type { ReactNode } from 'react'
import type { PratoLink, Tamanho } from './api'
import { descr, nome, rotulo, type Idioma, type Textos } from './i18n'
import { Chip, Foto } from './ui'

/** O cartão do prato, igual no pedido e no cardápio aberto.
 *
 *  Um componente só de propósito: o cardápio é a vitrine do que o pedido
 *  oferece, e dois cartões escritos à parte iam divergir na primeira vez que
 *  alguém mexesse num deles — foto num, alérgeno no outro.
 *
 *  `tamanhos` diz de quais porções mostrar as macros, e `rotularTamanho` se
 *  cada linha leva o nome do tamanho. No plano o tamanho é um só para o pedido
 *  inteiro (§5.1), então sai uma linha sem rótulo; no Personalizado e no
 *  cardápio aparecem várias, e cada uma TEM de dizer de qual porção é — número
 *  de macro sem tamanho seria pior que não mostrar, porque o cliente confere a
 *  dieta por ele. */
export function CartaoPrato({
  d, lang, t, tamanhos, rotularTamanho, children,
}: {
  d: PratoLink
  lang: Idioma
  t: Textos
  tamanhos: Tamanho[]
  rotularTamanho: boolean
  children?: ReactNode
}) {
  return (
    <article className="bg-surface border border-line rounded-xl p-2 sm:p-3 flex flex-col gap-2 min-w-0">
      <Foto src={d.photo} alt={nome(d, lang)} />
      <div>
        <h2 className="text-[13px] sm:text-[13.5px] font-bold text-ink leading-tight">{nome(d, lang)}</h2>
        {descr(d, lang) && (
          <p className="text-[11px] sm:text-[11.5px] text-ink-3 leading-snug mt-0.5 line-clamp-3 sm:line-clamp-none">
            {descr(d, lang)}
          </p>
        )}
      </div>

      {d.tags.length > 0 && (
        <div className="flex gap-1 flex-wrap">
          {d.tags.map((tg) => <Chip key={tg.code}>{tg.icon} {rotulo(tg, lang)}</Chip>)}
        </div>
      )}

      <Macros d={d} tamanhos={tamanhos} rotularTamanho={rotularTamanho} />

      {d.allergens.length > 0 && (
        <div className="text-[10.5px] text-ink-muted">
          {t.contains} {d.allergens.map((a) => `${a.icon ?? ''} ${rotulo(a, lang)}`).join(', ')}
        </div>
      )}

      {children}
    </article>
  )
}

/** As macros em tabela: rótulos numa linha, números embaixo, uma linha por
 *  tamanho. É o formato do site da LifeBox, e é o que coube na grade de duas
 *  colunas do celular (pedido da cliente, 08/12/2026) — "Small Cal 380 Prot
 *  31g Carbs 25g Fat 8g" corrido não cabe em 140px e quebrava no meio do par
 *  rótulo/número.
 *
 *  Coluna vazia em TODOS os tamanhos sai; vazia num tamanho só vira "—". Zero
 *  cadastrado aparece: "0g" e "sem dado" não são a mesma coisa. */
function Macros({
  d, tamanhos, rotularTamanho,
}: { d: PratoLink; tamanhos: Tamanho[]; rotularTamanho: boolean }) {
  // `?? []` porque o front e o banco não sobem no mesmo segundo: com a
  // migration ainda não aplicada o servidor não manda `nutrition`, e
  // `undefined.find` derrubaria o cartão NA TELA DO CLIENTE. Sem nutrição a
  // tabela some, que é o que ele já via antes.
  const linhas = tamanhos.flatMap((s) => {
    const n = (d.nutrition ?? []).find((x) => x.size_id === s.id)
    return n && n.calories !== null ? [{ s, n }] : []
  })
  if (linhas.length === 0) return null

  const colunas = ([
    ['Cal', 'calories', ''], ['Prot', 'protein_g', 'g'],
    ['Carbs', 'carbs_g', 'g'], ['Fat', 'fat_g', 'g'],
  ] as const).filter(([, k]) => linhas.some(({ n }) => n[k] !== null))

  return (
    <table className="w-full text-[10px] sm:text-[10.5px] tnum border-collapse">
      <thead>
        <tr className="text-ink-muted">
          {rotularTamanho && <th className="w-0 pr-1.5" aria-label="Tamanho" />}
          {colunas.map(([r]) => (
            <th key={r} scope="col" className="text-left font-normal pr-1">{r}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {linhas.map(({ s, n }) => (
          <tr key={s.id} className="text-ink-2">
            {rotularTamanho && (
              <th scope="row" className="text-left text-ink-muted font-semibold pr-1.5 whitespace-nowrap">
                {s.name}
              </th>
            )}
            {colunas.map(([r, k, u]) => (
              <td key={r} className="font-bold pr-1 whitespace-nowrap">
                {n[k] === null ? '—' : `${n[k]}${u}`}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** A grade de pratos, com o Menu Brasileiro separado por uma linha (pedido da
 *  cliente, 07/12/2026). Misturados, os dez brasileiros pareciam continuação
 *  do menu clássico, e quem procura um dos dois não sabia onde começava.
 *
 *  Verde porque é a cor do brasileiro na cozinha (Produção e Montagem): a
 *  mesma convenção na tela do cliente e na folha da bancada.
 *
 *  Separa DEPOIS do filtro de tag: o grupo que o filtro esvaziou some junto
 *  com a linha, em vez de deixar um título sem prato embaixo. */
export function GradePratos({
  pratos, t, render,
}: {
  pratos: PratoLink[]
  t: Textos
  render: (d: PratoLink) => ReactNode
}) {
  const brasileiros = pratos.filter((d) => d.category === 'brasileiro')
  const resto = pratos.filter((d) => d.category !== 'brasileiro')
  // duas colunas já no celular, como o site da LifeBox (pedido da cliente,
  // 08/12/2026): um prato por tela obrigava a rolar vinte telas para ver o
  // menu. `min-w-0` no cartão é o que impede um nome comprido de esticar a
  // coluna e estourar a página (ver "Celular" no CLAUDE.md).
  const grade = 'grid grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3'
  return (
    <>
      {resto.length > 0 && <div className={grade}>{resto.map(render)}</div>}
      {brasileiros.length > 0 && (
        <>
          <div className="flex items-center gap-3 pt-2">
            <span aria-hidden className="h-0.5 flex-1 rounded-full bg-leaf-line" />
            <h3 className="text-[13px] font-bold uppercase tracking-wide text-leaf">
              {t.menuBrasileiro}
            </h3>
            <span aria-hidden className="h-0.5 flex-1 rounded-full bg-leaf-line" />
          </div>
          <div className={grade}>{brasileiros.map(render)}</div>
        </>
      )}
    </>
  )
}
