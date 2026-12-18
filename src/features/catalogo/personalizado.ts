import type { Plan, Size } from '../../lib/types'

/* O Personalizado é o pedido fora da estrutura dos planos (§5.3), e o preço
 * dele é unitário por tamanho. Nada impede cadastrar um unitário que faça o
 * Personalizado sair MAIS BARATO que o plano com a mesma quantidade — e foi o
 * que aconteceu: o valor provisório do protótipo ($9.30 o Small) ficou no
 * cadastro, e 11 refeições pelo Personalizado saíam por menos que o plano de
 * 10 (relato da cliente, 18/12/2026). Pelo link, o cliente escolhe o que
 * quiser, então a diferença vira desconto que ninguém deu.
 *
 * Isto não decide preço nenhum: só mostra a conta para quem cadastra. Compara
 * antes de tax e entrega, que entram iguais nos dois lados. Plano com
 * breakfast fica fora, porque o preço dele não é só de refeição. */

export type ComparacaoPersonalizado = {
  size: Size
  plano: Plan
  refeicoes: number
  personalizadoCents: number
  planoCents: number
}

export function personalizadoMaisBarato(
  sizes: Size[],
  planos: Plan[],
  precoPlano: (plan: string, size: string) => number | null,
  unitario: (size: string) => number | null,
): ComparacaoPersonalizado[] {
  const out: ComparacaoPersonalizado[] = []
  for (const size of sizes) {
    const unit = unitario(size.id)
    if (unit === null) continue
    for (const plano of planos) {
      if (!plano.active || plano.breakfasts_qty > 0 || plano.meals_qty <= 0) continue
      const base = precoPlano(plano.id, size.id)
      if (base === null) continue
      const personalizado = unit * plano.meals_qty
      if (personalizado < base) {
        out.push({
          size, plano, refeicoes: plano.meals_qty,
          personalizadoCents: personalizado, planoCents: base,
        })
      }
    }
  }
  return out
}

/* Unitário a partir do qual o Personalizado deixa de sair mais barato que
 * todos os planos de refeição daquele tamanho: a maior refeição por plano,
 * arredondada para cima ao centavo. É referência na tela, não regra. */
export function unitarioMinimo(
  size: Size,
  planos: Plan[],
  precoPlano: (plan: string, size: string) => number | null,
): number | null {
  let max: number | null = null
  for (const plano of planos) {
    if (!plano.active || plano.breakfasts_qty > 0 || plano.meals_qty <= 0) continue
    const base = precoPlano(plano.id, size.id)
    if (base === null) continue
    const porRefeicao = Math.ceil(base / plano.meals_qty)
    if (max === null || porRefeicao > max) max = porRefeicao
  }
  return max
}
