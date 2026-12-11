import { describe, expect, it } from 'vitest'
import { dataDoDia, semanaIso } from './datas'

describe('semanaIso', () => {
  it('casa com o iso_code das semanas', () => {
    expect(semanaIso(2026, 12, 11)).toBe('2026-W50')
    expect(semanaIso(2026, 12, 13)).toBe('2026-W50') // domingo ainda é da semana
    expect(semanaIso(2026, 12, 14)).toBe('2026-W51')
  })
  it('vira de ano pela quinta-feira', () => {
    expect(semanaIso(2026, 1, 1)).toBe('2026-W01')
    expect(semanaIso(2027, 1, 1)).toBe('2026-W53')
    expect(semanaIso(2021, 1, 3)).toBe('2020-W53')
  })
})

describe('dataDoDia', () => {
  // o bug: new Date('2026-12-13') em Boston caía no dia 12
  it('mostra o dia que está escrito, em qualquer fuso', () => {
    expect(dataDoDia('2026-12-13')).toBe('13/12/2026')
  })
})
