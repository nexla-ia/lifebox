import { useMemo } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { apenasDigitos } from '../../lib/numero'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import { fetchPratoParaEtiqueta } from './api'
import { Marmita } from './EtiquetasMarmitasPage'
import { Folhas } from './Folhas'
import { AVERY_MARMITA, etiquetasMarmitas } from './regras'

/* Etiqueta avulsa de UM prato (pedido da cliente, 13/12/2026: "entrar no
 * prato e imprimir a etiqueta dele lá"). Para a marmita que se refaz no meio
 * da semana, a de vitrine, a que estragou na impressão — sem gerar a semana
 * inteira para aproveitar uma.
 *
 * O desenho é o MESMO componente da folha da semana (`Marmita`), e a regra
 * também (`etiquetasMarmitas`): duas etiquetas do mesmo prato não podem sair
 * diferentes conforme o botão por onde se chegou. Tamanho, quantidade e a
 * posição na folha moram na URL, como na folha da semana. */

const MAXIMO = 100

export function EtiquetaPratoPage() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const { data, loading, error, reload } = useQuery(() => fetchPratoParaEtiqueta(id), [id])

  const tamanhos = data?.tamanhos ?? []
  const tamanho = tamanhos.find((t) => t.code === params.get('tamanho')) ?? tamanhos[0]
  const qtd = Math.min(Math.max(Number(params.get('qtd')) || 1, 1), MAXIMO)

  const etiquetas = useMemo(() => {
    if (!data?.prato || !tamanho) return []
    const n = data.nutricao.find((x) => x.size_id === tamanho.id)
    return etiquetasMarmitas([{
      dish_name: data.prato.name_pt, dish_name_en: data.prato.name_en,
      category: data.prato.category, size_code: tamanho.code, size_position: tamanho.position,
      menu_position: 0, qty: qtd,
      calories: n?.calories ?? null, protein_g: n?.protein_g ?? null,
      carbs_g: n?.carbs_g ?? null, fat_g: n?.fat_g ?? null,
    }])
  }, [data, tamanho, qtd])

  if (loading) return <div className="p-5"><Loading shape="blocks" label="Montando a etiqueta…" /></div>
  if (error) return <div className="p-5"><ErrorState message={error} onRetry={reload} /></div>
  if (!data?.prato) return <div className="p-5"><ErrorState message="Prato não encontrado." /></div>

  const mudar = (chave: string, valor: string) => setParams((q) => {
    if (valor) q.set(chave, valor); else q.delete(chave)
    return q
  }, { replace: true })

  return (
    <Folhas
      titulo={`Etiqueta · ${data.prato.name_en || data.prato.name_pt}`}
      voltar="/catalogo?aba=menus"
      geometria={AVERY_MARMITA}
      itens={etiquetas}
      render={(e) => <Marmita e={e} />}
      vazio="Breakfast sem informação nutricional não tem etiqueta: o modelo dele é a faixa de nutrição. O cadastro fica em Editar, no prato."
      aviso={
        <div className="flex items-center gap-4 flex-wrap text-[12.5px] text-ink-2">
          <label className="flex items-center gap-2">
            Tamanho
            <select value={tamanho?.code ?? ''} aria-label="Tamanho da etiqueta"
              onChange={(e) => mudar('tamanho', e.target.value)}
              className="border border-line rounded-md px-2 py-1 text-[16px] md:text-[13px] bg-surface">
              {tamanhos.map((t) => <option key={t.id} value={t.code}>{t.name}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">
            Quantas etiquetas
            <input type="text" inputMode="numeric" aria-label="Quantidade de etiquetas do prato"
              value={params.get('qtd') ?? '1'}
              onChange={(e) => mudar('qtd', apenasDigitos(e.target.value))}
              className="w-14 border border-line rounded-md px-2 py-1 text-[16px] md:text-[13px]" />
            <span className="text-ink-muted">até {MAXIMO}</span>
          </label>
        </div>
      }
    />
  )
}
