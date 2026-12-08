import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import logo from '../../assets/etiquetas/logo-bag.png'
import { fetchMontagem } from '../montagem/api'
import { fetchOrdemTamanhos, fetchSemana } from './api'
import { corDoTamanho, Folhas, FONTE, TINTA } from './Folhas'
import { AVERY_BAG, etiquetasPorBag, linhasDaBag, type EtiquetaBag } from './regras'

/* Etiqueta da sacola térmica, Avery 2⅝×1", 30 por folha (pedido da cliente,
 * 08/12/2026). Uma por BAG de cada pedido da semana, sem cancelado — ver
 * `etiquetasPorBag`.
 *
 * Ordem da folha de Montagem: rota por rota, na sequência de entrega, e o
 * pick-up no fim. É a ordem em que as sacolas são fechadas no domingo.
 *
 * Medidas do modelo dela (PNG de 789×300, 300 dpi): logo à esquerda com 0,5"
 * de largura; à direita o nome, um traço, e as linhas do que vai dentro. */

function Bag({ e }: { e: EtiquetaBag }) {
  // a etiqueta tem 1" de altura: com muitos adicionais a letra diminui em vez
  // de a última linha sumir por baixo do recorte
  const n = e.linhas.length
  const fonte = n <= 3 ? 7.5 : n === 4 ? 6.5 : 5.5

  return (
    <div data-testid="etiqueta-bag" style={{
      position: 'absolute', inset: 0, fontFamily: FONTE, color: TINTA, background: '#fff',
    }}>
      <img src={logo} alt="LifeBox" style={{
        position: 'absolute', left: '0.147in', top: '0.207in', width: '0.5in',
      }} />
      <div style={{
        position: 'absolute', left: '0.807in', right: '0.1in', top: '0.12in', height: '0.28in',
        display: 'flex', alignItems: 'flex-end', gap: '0.06in',
      }}>
        <span data-campo="cliente" style={{
          flex: 1, minWidth: 0,
          fontSize: '9pt', fontWeight: 700, lineHeight: 1.1,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>{e.cliente}</span>
        {/* nome comprido corta com "…", a numeração nunca: é ela que diz
            que existe outra sacola */}
        {e.bag && (
          <span data-campo="numero-bag" style={{
            flexShrink: 0, fontSize: '7.5pt', fontWeight: 700, lineHeight: 1.1,
          }}>{e.bag.n}/{e.bag.de}</span>
        )}
      </div>
      <div style={{
        position: 'absolute', left: '0.807in', right: '0.1in', top: '0.433in',
        borderTop: '1px solid #CFDCD3',
      }} />
      <div style={{
        position: 'absolute', left: '0.807in', right: '0.1in', top: '0.48in', bottom: '0.06in',
        display: 'flex', flexDirection: 'column', gap: '0.025in',
      }}>
        {e.linhas.map((l, i) => (
          <div key={i} data-campo="linha" style={{
            display: 'flex', alignItems: 'center', gap: '0.05in',
            fontSize: `${fonte}pt`, fontWeight: 700, lineHeight: 1, whiteSpace: 'nowrap',
          }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.texto}</span>
            {l.size && (
              <span style={{
                background: corDoTamanho(l.size), borderRadius: '0.025in',
                padding: '0.012in 0.035in', fontSize: `${fonte - 1}pt`,
              }}>{l.size}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export function EtiquetasBagsPage() {
  const [params] = useSearchParams()
  const semanaId = params.get('semana')
  const semana = useQuery(() => fetchSemana(semanaId), [semanaId])
  const weekId = semana.data?.id
  const paradas = useQuery(
    () => weekId ? fetchMontagem(weekId) : Promise.resolve({ data: [], error: null }),
    [weekId])
  const tamanhos = useQuery(fetchOrdemTamanhos, [])

  const etiquetas = useMemo(() => {
    const lista = paradas.data ?? []
    // as rotas em ordem alfabética e o pick-up no fim, como as abas da
    // Montagem; dentro da rota, a ordem do trajeto que já veio da consulta
    const chave = (p: (typeof lista)[number]) =>
      p.fulfillment === 'pickup' ? '￿' : (p.rota ?? 'Sem rota')
    return lista
      .map((p, i) => ({ p, i }))
      .sort((a, b) => chave(a.p).localeCompare(chave(b.p)) || a.i - b.i)
      .flatMap(({ p }) => etiquetasPorBag(
        p.cliente,
        linhasDaBag(p.pratos, p.adicionaisEtiqueta, tamanhos.data ?? []),
        p.bag_qty,
      ))
  }, [paradas.data, tamanhos.data])

  if (semana.loading || paradas.loading || tamanhos.loading) {
    return <div className="p-5"><Loading shape="blocks" label="Montando as etiquetas…" /></div>
  }
  if (semana.error) return <div className="p-5"><ErrorState message={semana.error} onRetry={semana.reload} /></div>
  if (paradas.error) return <div className="p-5"><ErrorState message={paradas.error} onRetry={paradas.reload} /></div>
  if (!semana.data) return <div className="p-5"><ErrorState message="Semana não encontrada." /></div>

  return (
    <Folhas
      titulo="Etiquetas das bags"
      semana={semana.data.iso_code}
      voltar="/montagem"
      geometria={AVERY_BAG}
      itens={etiquetas}
      render={(e) => <Bag e={e} />}
      vazio="Nenhum pedido nesta semana ainda."
    />
  )
}
