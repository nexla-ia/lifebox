import { describe, expect, it } from 'vitest'
import { motivoFinal, rotuloDesconto, separarMotivo, totalComDesconto } from './desconto'

describe('desconto à mão', () => {
  it('percentual sai do calculado, com o centavo meio subindo', () => {
    expect(totalComDesconto(14760, 'pct', '10')).toBe(13284)
    // 15% de 14761 = 2214,15 → 2214
    expect(totalComDesconto(14761, 'pct', '15')).toBe(12547)
    // 50% de 101 = 50,5 → 51 de desconto
    expect(totalComDesconto(101, 'pct', '50')).toBe(50)
  })

  it('recusa o que não é desconto', () => {
    expect(totalComDesconto(10000, 'pct', '0')).toBeNull()
    expect(totalComDesconto(10000, 'pct', '101')).toBeNull()
    expect(totalComDesconto(10000, 'pct', '')).toBeNull()
    expect(totalComDesconto(10000, 'fixo', '100.01')).toBeNull()
    expect(totalComDesconto(10000, 'fixo', '0')).toBeNull()
  })

  it('valor fixo e total novo', () => {
    expect(totalComDesconto(10000, 'fixo', '15')).toBe(8500)
    expect(totalComDesconto(10000, 'fixo', '100')).toBe(0)
    expect(totalComDesconto(10000, 'total', '80.50')).toBe(8050)
  })

  it('o motivo começa pelo que foi dado, e reabrir não duplica', () => {
    const r = rotuloDesconto(14760, 'pct', '10')
    expect(r).toBe('10% de desconto ($14.76)')
    const m = motivoFinal(r, ' indicação ')
    expect(m).toBe('10% de desconto ($14.76) · indicação')
    expect(separarMotivo(m)).toBe('indicação')
    expect(separarMotivo(motivoFinal(rotuloDesconto(10000, 'fixo', '15'), 'cliente antiga')))
      .toBe('cliente antiga')
    expect(rotuloDesconto(10000, 'total', '80')).toBeNull()
    expect(separarMotivo('acerto combinado')).toBe('acerto combinado')
  })
})
