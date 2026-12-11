import { describe, expect, it } from 'vitest'
import { leadDaSemana } from './lead'

const W50 = '2026-12-07'

describe('selo de Lead', () => {
  it('primeiro pedido nesta semana: New Lead, mesmo com o cadastro em Old', () => {
    expect(leadDaSemana('old', [W50], W50)).toBe('new')
  })
  it('pediu numa semana anterior: Old Lead', () => {
    expect(leadDaSemana('old', ['2026-11-30', W50], W50)).toBe('old')
  })
  it('na semana seguinte o mesmo cliente passa a Old sozinho', () => {
    expect(leadDaSemana('old', [W50], '2026-12-14')).toBe('old')
  })
  it('primeiro pedido já lançado para a próxima semana: New', () => {
    expect(leadDaSemana('old', ['2026-12-14'], W50)).toBe('new')
  })
  it('sem pedido: vale o cadastro', () => {
    expect(leadDaSemana('old', [], W50)).toBe('old')
    expect(leadDaSemana('new', [], W50)).toBe('new')
  })
})
