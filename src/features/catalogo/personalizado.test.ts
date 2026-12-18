import { describe, expect, it } from 'vitest'
import type { Plan, Size } from '../../lib/types'
import { personalizadoMaisBarato, unitarioMinimo } from './personalizado'

const S: Size = { id: 's', code: 'S', name: 'Small', position: 1, active: true }
const L: Size = { id: 'l', code: 'L', name: 'Large', position: 2, active: true }

const plano = (id: string, meals: number, bkf = 0, active = true): Plan => ({
  id, name_pt: id, name_en: id, meals_qty: meals, breakfasts_qty: bkf,
  position: 0, active, deleted_at: null,
})

const p5 = plano('p5', 5)
const p10 = plano('p10', 10)
const p10b = plano('p10b', 10, 5)

// Valores do relato de 18/12/2026: o que se prende é a comparação, não o número.
const precos: Record<string, number> = {
  'p5:s': 5600, 'p10:s': 10745, 'p10b:s': 12860,
  'p5:l': 6505, 'p10:l': 12585,
}
const precoPlano = (p: string, s: string) => precos[`${p}:${s}`] ?? null

describe('personalizadoMaisBarato', () => {
  it('acusa quando N refeições no Personalizado custam menos que o plano de N', () => {
    const r = personalizadoMaisBarato([S], [p5, p10], precoPlano, () => 930)
    expect(r.map((c) => [c.plano.id, c.personalizadoCents, c.planoCents])).toEqual([
      ['p5', 4650, 5600],
      ['p10', 9300, 10745],
    ])
  })

  it('não acusa quando o unitário cobre o plano', () => {
    expect(personalizadoMaisBarato([S], [p5, p10], precoPlano, () => 1120)).toEqual([])
  })

  it('igual ao plano não é mais barato', () => {
    expect(personalizadoMaisBarato([S], [p10], precoPlano, () => 1075)).toEqual([])
    expect(personalizadoMaisBarato([S], [p10], precoPlano, () => 1074)).toHaveLength(1)
  })

  it('ignora plano com breakfast, plano inativo e tamanho sem unitário', () => {
    const inativo = plano('p10', 10, 0, false)
    expect(personalizadoMaisBarato([S], [p10b, inativo], precoPlano, () => 100)).toEqual([])
    expect(personalizadoMaisBarato([S, L], [p5], precoPlano,
      (s) => (s === 's' ? null : 100))).toHaveLength(1)
  })
})

describe('unitarioMinimo', () => {
  it('é a maior refeição por plano, arredondada para cima', () => {
    expect(unitarioMinimo(S, [p5, p10, p10b], precoPlano)).toBe(1120)
    expect(unitarioMinimo(L, [p5, p10], precoPlano)).toBe(1301)
  })

  it('sem plano de refeição com preço, não há referência', () => {
    expect(unitarioMinimo(S, [p10b], precoPlano)).toBeNull()
  })
})
