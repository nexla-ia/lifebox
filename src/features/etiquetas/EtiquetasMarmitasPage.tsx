import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import folha from '../../assets/etiquetas/folha.png'
import { fetchEtiquetasMarmitas, fetchSemana } from './api'
import { corDoTamanho, Folhas, FONTE, TINTA, TINTA_SUAVE } from './Folhas'
import { AVERY_MARMITA, etiquetasMarmitas, type EtiquetaMarmita } from './regras'

/* Etiqueta da marmita, Avery 4×2", 10 por folha (pedido da cliente,
 * 08/12/2026). Uma por marmita da semana, sem pedido cancelado.
 *
 * O desenho reproduz os 8 modelos que ela mandou (Classic/Breakfast ×
 * Small/Large × 3/4 campos). As medidas abaixo saem dos PNGs dela, que são
 * 1200×600 — 300 dpi exatos —, então pixel ÷ 300 é polegada no papel. As
 * fontes são as que ela especificou, em pt. */

const AQUECER = 'Microwave for 2–3 minutes or until heated through.'

/* Topo da faixa de nutrição. No Breakfast ela desce para o lugar da
 * instrução de aquecer, que ele não tem (modelos: y 325 e 412 de 600). */
const FAIXA_TOPO = { aquecer: 1.083, semAquecer: 1.373 }
const FAIXA_ALTURA = 0.443

function Marmita({ e }: { e: EtiquetaMarmita }) {
  const temFaixa = e.campos.length > 0
  const faixaTopo = e.aquecer ? FAIXA_TOPO.aquecer : FAIXA_TOPO.semAquecer
  // sem faixa, o nome ganha o espaço dela em vez de deixar um buraco
  const nomeFundo = temFaixa ? faixaTopo - 0.06 : e.aquecer ? 1.55 : 1.85

  return (
    <div data-testid="etiqueta-marmita" style={{
      position: 'absolute', inset: 0, fontFamily: FONTE, color: TINTA, background: '#fff',
    }}>
      {/* marca */}
      <img src={folha} alt="" style={{
        position: 'absolute', left: '0.197in', top: '0.17in', height: '0.217in',
      }} />
      <span style={{
        position: 'absolute', left: '0.467in', top: '0.165in', lineHeight: '0.23in',
        fontSize: '15pt', fontWeight: 700, letterSpacing: '-0.01em',
      }}>LifeBox</span>

      {/* categoria + selo do tamanho */}
      <div style={{
        position: 'absolute', right: '0.2in', top: '0.16in', height: '0.25in',
        display: 'flex', alignItems: 'center', gap: '0.07in',
      }}>
        <span data-campo="categoria" style={{ fontSize: '8.5pt', fontWeight: 700 }}>{e.categoria}</span>
        {e.size && (
          <span data-campo="tamanho" style={{
            width: '0.273in', height: '0.25in', borderRadius: '0.047in',
            background: corDoTamanho(e.size),
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '10pt', fontWeight: 700,
          }}>{e.size}</span>
        )}
      </div>

      {/* nome do prato: quebra em linhas; nome muito longo encolhe em vez de
          invadir a faixa — e corta no fim, só se nem assim couber */}
      <div style={{
        position: 'absolute', left: '0.2in', right: '0.2in', top: '0.5in',
        height: `${nomeFundo - 0.5}in`, display: 'flex', alignItems: 'center',
      }}>
        <span data-campo="prato" style={{
          fontSize: e.prato.length > 70 ? '10pt' : '12pt', fontWeight: 700, lineHeight: 1.15,
          display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden',
        }}>{e.prato}</span>
      </div>

      {temFaixa && (
        <div data-campo="nutricao" style={{
          position: 'absolute', left: '0.2in', right: '0.2in',
          top: `${faixaTopo}in`, height: `${FAIXA_ALTURA}in`,
          background: '#E4EFDA', borderRadius: '0.067in',
          display: 'flex', alignItems: 'stretch',
        }}>
          {e.campos.map((c, i) => (
            <div key={c.rotulo} style={{
              flex: 1, display: 'flex', flexDirection: 'column',
              alignItems: 'center', justifyContent: 'center', gap: '0.02in',
              // divisor fino, recuado em cima e embaixo, como no modelo
              borderLeft: i ? '1px solid #BACAAC' : undefined,
              margin: '0.083in 0',
            }}>
              <span style={{ fontSize: '11.5pt', fontWeight: 700, lineHeight: 1 }}>{c.valor}</span>
              <span style={{ fontSize: '8pt', color: TINTA_SUAVE, lineHeight: 1 }}>{c.rotulo}</span>
            </div>
          ))}
        </div>
      )}

      {e.aquecer && (
        <div style={{
          position: 'absolute', left: '0.2in', right: '0.2in', top: '1.6in', color: TINTA_SUAVE,
        }}>
          <div style={{ fontSize: '7pt', fontWeight: 700, lineHeight: 1.3 }}>Heating instructions</div>
          <div style={{ fontSize: '8pt', lineHeight: 1.3 }}>{AQUECER}</div>
        </div>
      )}
    </div>
  )
}

export function EtiquetasMarmitasPage() {
  const [params] = useSearchParams()
  const semanaId = params.get('semana')
  const semana = useQuery(() => fetchSemana(semanaId), [semanaId])
  const weekId = semana.data?.id
  const linhas = useQuery(
    () => weekId ? fetchEtiquetasMarmitas(weekId) : Promise.resolve({ data: [], error: null }),
    [weekId])

  const etiquetas = useMemo(() => etiquetasMarmitas(linhas.data ?? []), [linhas.data])
  const semMacro = useMemo(
    () => [...new Set(etiquetas.filter((e) => !e.campos.length).map((e) => e.prato))],
    [etiquetas])

  if (semana.loading || linhas.loading) return <div className="p-5"><Loading shape="blocks" label="Montando as etiquetas…" /></div>
  if (semana.error) return <div className="p-5"><ErrorState message={semana.error} onRetry={semana.reload} /></div>
  if (linhas.error) return <div className="p-5"><ErrorState message={linhas.error} onRetry={linhas.reload} /></div>
  if (!semana.data) return <div className="p-5"><ErrorState message="Semana não encontrada." /></div>

  return (
    <Folhas
      titulo="Etiquetas das marmitas"
      semana={semana.data.iso_code}
      voltar="/producao"
      geometria={AVERY_MARMITA}
      itens={etiquetas}
      render={(e) => <Marmita e={e} />}
      vazio="Nenhuma marmita nesta semana ainda. As etiquetas aparecem conforme os pedidos entram."
      aviso={semMacro.length > 0 && (
        // não impede imprimir: a etiqueta sai sem a faixa, que é o que a
        // cliente pediu. Mas quem imprime precisa saber, senão parece defeito
        <p className="text-[12px] text-late-text bg-late-bg rounded-lg px-3 py-2">
          Sem informação nutricional cadastrada, a etiqueta sai sem a faixa:{' '}
          {semMacro.join(' · ')}. O cadastro fica em Catálogo › Pratos.
        </p>
      )}
    />
  )
}
