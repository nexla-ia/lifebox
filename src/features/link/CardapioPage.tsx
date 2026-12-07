import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import { fetchCatalogoLink, fetchSemanaLink } from './api'
import { CartaoPrato } from './CartaoPrato'
import { dataCurta, quandoCutoff, T, type Idioma } from './i18n'
import { Aviso, Moldura } from './ui'

/* Cardápio aberto · /cardapio. Pedido da cliente, 07/12/2026: tem quem chega
 * só para ver o cardápio, e o link de pedido começa pedindo telefone e
 * endereço. Aqui não se pede nada — e quem quiser pedir vai para /pedido com
 * um clique, no mesmo idioma.
 *
 * Não existe consulta nova: são as duas que o link já faz ao abrir, ANTES da
 * identificação (`fn_link_semana` e `fn_link_catalogo`). O que esta página
 * mostra o anon já alcançava; ela só deixa de exigir o telefone para isso.
 *
 * Sem preço, de propósito: no link o preço do plano aparece depois do tamanho
 * (reunião de 22/09/2026), e o final muda com entrega ou retirada. Pôr preço
 * aqui é decisão da LifeBox — ver DECISOES-ABERTAS.
 *
 * Macros de TODOS os tamanhos, cada linha com o nome da porção: quem está só
 * olhando ainda não escolheu tamanho, e número sem porção não serve para
 * conferir dieta. */
export function CardapioPage() {
  const [params, setParams] = useSearchParams()
  const lang: Idioma = params.get('lang') === 'pt' ? 'pt' : 'en'
  const t = T[lang]

  const semana = useQuery(fetchSemanaLink, [])
  const catalogo = useQuery(fetchCatalogoLink, [])

  const trocarIdioma = () => {
    params.set('lang', lang === 'pt' ? 'en' : 'pt')
    setParams(params, { replace: true })
  }

  if (semana.loading || catalogo.loading) {
    return <Moldura lang={lang} onTrocarIdioma={trocarIdioma}>
      <Loading shape="cards" label="…" />
    </Moldura>
  }
  if (semana.error || !semana.data) {
    return <Moldura lang={lang} onTrocarIdioma={trocarIdioma}>
      <ErrorState message={semana.error ?? t.erroGenerico} onRetry={semana.reload} />
    </Moldura>
  }
  if (catalogo.error || !catalogo.data) {
    return <Moldura lang={lang} onTrocarIdioma={trocarIdioma}>
      <ErrorState message={catalogo.error ?? t.erroGenerico} onRetry={catalogo.reload} />
    </Moldura>
  }

  const s = semana.data
  const cat = catalogo.data
  const refeicoes = cat.dishes.filter((d) => d.category !== 'breakfast')
  const breakfasts = cat.dishes.filter((d) => d.category === 'breakfast')

  const secoes = [
    { titulo: t.tituloRefeicoes, pratos: refeicoes },
    { titulo: t.tituloBreakfasts, pratos: breakfasts },
  ].filter((x) => x.pratos.length > 0)

  return (
    <Moldura lang={lang} onTrocarIdioma={trocarIdioma}
      faixa={
        <>
          <strong>{t.semana} {s.iso_code.replace(/^\d+-/, '')}</strong>
          {s.aberto && <>{' · ⏰ '}{t.ateQuinta} {quandoCutoff(s.cutoff_at, lang)}</>}
          {' · 🚚 '}{t.entregaDomingo} {dataCurta(s.entrega, lang)}
        </>
      }>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h1 className="text-[20px] font-bold text-brand">{t.cardapioTitulo}</h1>
          <p className="text-[13px] text-ink-2">{t.cardapioChamada}</p>
        </div>

        {/* Depois do cutoff o cardápio continua visível — é o que está sendo
            entregue — mas não convida a pedir para uma semana fechada. */}
        {!s.aberto && (
          <Aviso tom="warn">
            {t.cardapioFechado} <strong>{dataCurta(s.proxima_abertura, lang)}</strong>
            {' '}({t.semana} {s.proxima_iso.replace(/^\d+-/, '')}).
          </Aviso>
        )}

        {/* sem prato nenhum: página branca pareceria link quebrado (§8) */}
        {secoes.length === 0 && <Aviso tom="info">{t.semItens}</Aviso>}

        {secoes.map((sec) => (
          <section key={sec.titulo} className="flex flex-col gap-3">
            <h2 className="text-[15px] font-bold text-ink">{sec.titulo}</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {sec.pratos.map((d) => (
                <CartaoPrato key={d.id} d={d} lang={lang} t={t}
                  tamanhos={cat.sizes} rotularTamanho />
              ))}
            </div>
          </section>
        ))}

        {secoes.length > 0 && (
          <p className="text-[11px] text-ink-muted">{t.macrosPorTamanho}</p>
        )}

        {s.aberto && (
          <div className="sticky bottom-0 bg-cream/95 backdrop-blur pt-3 pb-4">
            <Link to={`/pedido?lang=${lang}`}
              className="block text-center w-full bg-brand hover:bg-brand-hover text-cream rounded-xl py-3 text-[14px] font-bold">
              {t.queroPedir} →
            </Link>
          </div>
        )}
      </div>
    </Moldura>
  )
}
