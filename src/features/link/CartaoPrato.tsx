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
    <article className="bg-surface border border-line rounded-xl p-3 flex flex-col gap-2">
      <Foto src={d.photo} alt={nome(d, lang)} />
      <div>
        <h2 className="text-[13.5px] font-bold text-ink leading-tight">{nome(d, lang)}</h2>
        {descr(d, lang) && (
          <p className="text-[11.5px] text-ink-3 leading-snug mt-0.5">{descr(d, lang)}</p>
        )}
      </div>

      {d.tags.length > 0 && (
        <div className="flex gap-1 flex-wrap">
          {d.tags.map((tg) => <Chip key={tg.code}>{tg.icon} {rotulo(tg, lang)}</Chip>)}
        </div>
      )}

      {tamanhos.map((s) => {
        // `?? []` porque o front e o banco não sobem no mesmo segundo: com a
        // migration ainda não aplicada o servidor não manda `nutrition`, e
        // `undefined.find` derrubaria o cartão NA TELA DO CLIENTE. Sem
        // nutrição a linha some, que é o que ele já via antes.
        const n = (d.nutrition ?? []).find((x) => x.size_id === s.id)
        if (!n || n.calories === null) return null
        return (
          <div key={s.id} className="flex gap-2.5 text-[10.5px] text-ink-3 tnum">
            {rotularTamanho && <span className="text-ink-muted font-semibold">{s.name}</span>}
            <span>Cal <strong>{n.calories}</strong></span>
            {n.protein_g !== null && <span>Prot <strong>{n.protein_g}g</strong></span>}
            {n.carbs_g !== null && <span>Carbs <strong>{n.carbs_g}g</strong></span>}
            {n.fat_g !== null && <span>Fat <strong>{n.fat_g}g</strong></span>}
          </div>
        )
      })}

      {d.allergens.length > 0 && (
        <div className="text-[10.5px] text-ink-muted">
          {t.contains} {d.allergens.map((a) => `${a.icon ?? ''} ${rotulo(a, lang)}`).join(', ')}
        </div>
      )}

      {children}
    </article>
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
  const grade = 'grid sm:grid-cols-2 lg:grid-cols-3 gap-3'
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
