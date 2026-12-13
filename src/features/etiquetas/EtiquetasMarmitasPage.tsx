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

/* O desenho CORRE de cima para baixo, sem altura fixa (relato da cliente,
 * 13/12/2026). A primeira versão punha a faixa e o "Heating instructions" em
 * posições fixas tiradas dos modelos — o aquecer ficava a 0,08" da borda de
 * baixo. Qualquer folga da impressora o cortava, e na etiqueta sem nutrição
 * ele ficava sozinho lá embaixo, longe do nome. Hoje cada bloco vem logo
 * depois do anterior e a sobra fica no pé da etiqueta, longe do corte.
 *
 * O nome encolhe conforme o tamanho: o nome em inglês chega a 80 letras, e
 * três linhas de 12pt mais a faixa e o aquecer não cabem em 2". */
const tamanhoDoNome = (n: number) => (n > 64 ? '10pt' : n > 36 ? '11pt' : '12pt')

export function Marmita({ e }: { e: EtiquetaMarmita }) {
  return (
    <div data-testid="etiqueta-marmita" style={{
      position: 'absolute', inset: 0, fontFamily: FONTE, color: TINTA, background: '#fff',
      padding: '0.18in 0.2in 0.2in', display: 'flex', flexDirection: 'column',
    }}>
      {/* marca + categoria e selo do tamanho */}
      <div style={{ height: '0.25in', display: 'flex', alignItems: 'center', gap: '0.07in', flexShrink: 0 }}>
        <img src={folha} alt="" style={{ height: '0.217in' }} />
        <span style={{ fontSize: '15pt', fontWeight: 700, letterSpacing: '-0.01em', lineHeight: 1 }}>
          LifeBox
        </span>
        <div style={{ flex: 1 }} />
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

      <span data-campo="prato" style={{
        marginTop: '0.12in', flexShrink: 0,
        fontSize: tamanhoDoNome(e.prato.length), fontWeight: 700, lineHeight: 1.15,
        display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden',
      }}>{e.prato}</span>

      {e.campos.length > 0 && (
        <div data-campo="nutricao" style={{
          marginTop: '0.12in', height: '0.4in', flexShrink: 0,
          background: '#E4EFDA', borderRadius: '0.067in',
          display: 'flex', alignItems: 'stretch',
        }}>
          {e.campos.map((c, i) => (
            <div key={c.rotulo} style={{
              flex: 1, display: 'flex', flexDirection: 'column',
              alignItems: 'center', justifyContent: 'center', gap: '0.02in',
              // divisor fino, recuado em cima e embaixo, como no modelo
              borderLeft: i ? '1px solid #BACAAC' : undefined,
              margin: '0.07in 0',
            }}>
              <span style={{ fontSize: '11.5pt', fontWeight: 700, lineHeight: 1 }}>{c.valor}</span>
              <span style={{ fontSize: '8pt', color: TINTA_SUAVE, lineHeight: 1 }}>{c.rotulo}</span>
            </div>
          ))}
        </div>
      )}

      {e.aquecer && (
        <div data-campo="aquecer" style={{ marginTop: '0.08in', color: TINTA_SUAVE, flexShrink: 0 }}>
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
