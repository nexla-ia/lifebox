import { supabase } from '../../lib/supabase'
import { fetchSemanaCorrente, type SemanaLeve } from '../producao/api'
import type { LinhaEtiqueta } from './regras'

/** A semana da URL (`?semana=<id>`, que é o que o botão manda) ou, sem ela, a
 *  do calendário. A URL é o que deixa reimprimir as etiquetas de uma semana
 *  mandando um link, como a folha do driver. */
export async function fetchSemana(id: string | null) {
  if (!id) return fetchSemanaCorrente()
  const { data, error } = await supabase
    .from('weeks')
    .select('id, iso_code, starts_on, ends_on, menu_id, cutoff_at')
    .eq('id', id)
    .maybeSingle()
  if (error) return { data: null, error: { message: error.message } }
  return { data: data as SemanaLeve | null, error: null }
}

/** Prato × tamanho com as macros DO TAMANHO. Função, e não leitura direta,
 *  porque quem imprime é a Cozinha e ela não lê `dish_nutrition` (§3) —
 *  ver migration 20261208100000. */
export async function fetchEtiquetasMarmitas(weekId: string) {
  const { data, error } = await supabase.rpc('fn_etiquetas_marmitas', { p_week: weekId })
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []) as LinhaEtiqueta[], error: null }
}

/** Ordem dos tamanhos do catálogo (S antes de L), para a etiqueta da bag. */
export async function fetchOrdemTamanhos() {
  const { data, error } = await supabase
    .from('sizes').select('code').order('position')
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []).map((s) => s.code as string), error: null }
}

/** Um prato, com a nutrição de cada tamanho, para a etiqueta avulsa que sai
 *  da ficha do prato no Catálogo (pedido da cliente, 13/12/2026). Lê as
 *  tabelas direto: quem abre o Catálogo é a equipe, que já as lê. */
export async function fetchPratoParaEtiqueta(dishId: string) {
  const [prato, nutricao, tamanhos] = await Promise.all([
    supabase.from('dishes').select('id, name_pt, name_en, category').eq('id', dishId).maybeSingle(),
    supabase.from('dish_nutrition')
      .select('size_id, calories, protein_g, carbs_g, fat_g').eq('dish_id', dishId),
    supabase.from('sizes').select('id, code, name, position').eq('active', true).order('position'),
  ])
  const falha = [prato, nutricao, tamanhos].find((r) => r.error)
  if (falha?.error) return { data: null, error: { message: falha.error.message } }
  return {
    error: null,
    data: {
      prato: prato.data as { id: string; name_pt: string; name_en: string; category: string } | null,
      nutricao: (nutricao.data ?? []) as {
        size_id: string; calories: number | null; protein_g: number | null
        carbs_g: number | null; fat_g: number | null
      }[],
      tamanhos: (tamanhos.data ?? []) as { id: string; code: string; name: string; position: number }[],
    },
  }
}
