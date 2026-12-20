import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import logo from '../../assets/etiquetas/logo-bag.png'
import { fetchMontagem } from '../montagem/api'
import { abasDaMontagem, paradasNumeradas } from '../montagem/exportar'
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
 * Uma rota por vez, se a pessoa quiser (`?rota=`, reunião de 14/12/2026), e o
 * número da parada ao lado do nome — o mesmo "#" da folha do driver, que
 * recomeça em cada rota — para a sacola casar com a linha da folha.
 *
 * Medidas do modelo dela (PNG de 789×300, 300 dpi): logo à esquerda com 0,5"
 * de largura; à direita o nome, um traço, e as linhas do que vai dentro.
 *
 * Tudo subiu 0,06" em 20/12/2026 (vídeo da cliente): impresso, o topo da
 * etiqueta ficava em branco e o logo encostava no recorte de baixo. A grade
 * da folha não mudou — é o desenho dentro de cada etiqueta que sobe, e a
 * sobra passa para o pé. */

function Bag({ e }: { e: EtiquetaBag }) {
  // a etiqueta tem 1" de altura: com muitos adicionais a letra diminui em vez
  // de a última linha sumir por baixo do recorte
  const n = e.linhas.length
  const fonte = n <= 3 ? 7.5 : n === 4 ? 6.5 : 5.5
  // Nome e parada maiores para o driver ler (pedido da cliente, 20/12/2026:
  // "uns 2 números"). Nome comprido desce um ponto por vez em vez de virar
  // "…" — o que já cabia em 9pt continua inteiro.
  const fonteNome = e.cliente.length <= 17 ? 11 : e.cliente.length <= 20 ? 10 : 9

  return (
    <div data-testid="etiqueta-bag" style={{
      position: 'absolute', inset: 0, fontFamily: FONTE, color: TINTA, background: '#fff',
    }}>
      <img src={logo} alt="LifeBox" style={{
        position: 'absolute', left: '0.147in', top: '0.147in', width: '0.5in',
      }} />
      <div style={{
        position: 'absolute', left: '0.807in', right: '0.1in', top: '0.06in', height: '0.28in',
        display: 'flex', alignItems: 'flex-end', gap: '0.06in',
      }}>
        {e.seq != null && (
          <span data-campo="parada" style={{
            flexShrink: 0, fontSize: '11pt', fontWeight: 700, lineHeight: 1.1,
          }}>{e.seq}.</span>
        )}
        <span data-campo="cliente" style={{
          flex: 1, minWidth: 0,
          fontSize: `${fonteNome}pt`, fontWeight: 700, lineHeight: 1.1,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>{e.cliente}</span>
        {/* nome comprido corta com "…", a numeração nunca: é ela que diz
            que existe outra sacola */}
        {e.bag && (
          <span data-campo="numero-bag" style={{
            flexShrink: 0, fontSize: '9pt', fontWeight: 700, lineHeight: 1.1,
          }}>{e.bag.n}/{e.bag.de}</span>
        )}
      </div>
      <div style={{
        position: 'absolute', left: '0.807in', right: '0.1in', top: '0.373in',
        borderTop: '1px solid #CFDCD3',
      }} />
      <div style={{
        position: 'absolute', left: '0.807in', right: '0.1in', top: '0.42in', bottom: '0.12in',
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
  const [params, setParams] = useSearchParams()
  const semanaId = params.get('semana')
  const rota = params.get('rota')
  const semana = useQuery(() => fetchSemana(semanaId), [semanaId])
  const weekId = semana.data?.id
  const paradas = useQuery(
    () => weekId ? fetchMontagem(weekId) : Promise.resolve({ data: [], error: null }),
    [weekId])
  const tamanhos = useQuery(fetchOrdemTamanhos, [])

  const abas = useMemo(() => abasDaMontagem(paradas.data ?? []), [paradas.data])
  const etiquetas = useMemo(() => {
    // as abas da Montagem (rotas em ordem alfabética, pick-up no fim) e,
    // dentro da rota, a ordem do trajeto que já veio da consulta
    return paradasNumeradas(paradas.data ?? [], abas)
      .filter((x) => !rota || x.aba === rota)
      .flatMap(({ p, n }) => etiquetasPorBag(
        p.cliente,
        linhasDaBag(p.pratos, p.adicionaisEtiqueta, tamanhos.data ?? []),
        p.bag_qty,
        n,
      ))
  }, [paradas.data, tamanhos.data, abas, rota])

  const trocarRota = (r: string | null) => setParams((q) => {
    if (r) q.set('rota', r); else q.delete('rota')
    q.delete('inicio')
    return q
  }, { replace: true })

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
      vazio={rota ? `Nenhum pedido na rota ${rota} nesta semana.` : 'Nenhum pedido nesta semana ainda.'}
      aviso={abas.length > 0 && (
        <div className="flex gap-2 flex-wrap items-center text-[12.5px]">
          <span className="text-ink-2">Rota:</span>
          {[null, ...abas].map((r) => (
            <button key={r ?? 'todas'} onClick={() => trocarRota(r)}
              aria-pressed={(rota ?? null) === r}
              className={`rounded-lg px-3 py-1 border ${
                (rota ?? null) === r ? 'bg-brand border-brand text-cream font-semibold'
                  : 'bg-surface border-line text-ink-2 hover:border-brand'}`}>
              {r ?? 'Todas'}
            </button>
          ))}
        </div>
      )}
    />
  )
}
