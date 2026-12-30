import { describe, expect, it } from 'vitest'
import {
  cabeNaJanela, chavesDoTexto, duracaoEstimadaMin, quandoRoda, relogioParado, resumoDaRodada,
  rotuloDosDias, rotuloDuracao, variaveisDesconhecidas, type Ritmo,
} from './formato'

const ritmo: Ritmo = { atraso_min_seg: 60, atraso_max_seg: 300, lote: 30, pausa_min: 30, inicio: '09:00', fim: '20:00' }

describe('envios: duração da rodada', () => {
  it('um só sai na hora', () => {
    expect(duracaoEstimadaMin(1, ritmo)).toBe(0)
  })
  it('30 pessoas cabem num lote: 29 intervalos de 3 min, sem pausa', () => {
    expect(duracaoEstimadaMin(30, ritmo)).toBe(87)
  })
  it('70 pessoas: três lotes, duas pausas de meia hora', () => {
    expect(duracaoEstimadaMin(70, ritmo)).toBe(69 * 3 + 60)
  })
  it('rótulo em horas', () => {
    expect(rotuloDuracao(45)).toBe('45 min')
    expect(rotuloDuracao(267)).toBe('4h27')
  })
  it('avisa quando a rodada passa do fim da janela', () => {
    expect(cabeNaJanela('10:00', 70, ritmo)).toBe(true)
    expect(cabeNaJanela('17:00', 70, ritmo)).toBe(false)
  })
})

describe('envios: variáveis', () => {
  it('lê as variáveis sem repetir', () => {
    expect(chavesDoTexto('Oi {nome}, {link_pedido} e {nome}')).toEqual(['link_pedido', 'nome'])
  })
  it('acusa variável que a rotina não conhece', () => {
    expect(variaveisDesconhecidas('menu', 'Oi {nome}, pedido {numero_pedido}')).toEqual(['numero_pedido'])
    expect(variaveisDesconhecidas('cobranca', 'Oi {nome}, pedido {numero_pedido}')).toEqual([])
    expect(variaveisDesconhecidas('menu', 'Oi {Nome}')).toEqual([])
  })
})

describe('envios: quando roda', () => {
  it('dias em português', () => {
    expect(rotuloDosDias([2, 3, 4])).toBe('ter, qua e qui')
    expect(rotuloDosDias([1])).toBe('seg')
  })
  it('frase de cada rotina', () => {
    expect(quandoRoda('menu', [1], '10:00:00')).toBe('seg, a partir das 10:00')
    expect(quandoRoda('ultimo_dia', [], '09:30')).toBe('No dia do fechamento, a partir das 09:30')
    expect(quandoRoda('lembrete', [], '11:00')).toBe('Nenhum dia escolhido')
  })
})

describe('envios: resumo da rodada', () => {
  it('a falha vem da mensagem, não do item', () => {
    expect(resumoDaRodada([
      { status: 'enviado', mensagem: { status: 'enviada' } },
      { status: 'enviado', mensagem: { status: 'falhou' } },
      { status: 'na_fila' }, { status: 'pulado' }, { status: 'cancelado' },
    ])).toEqual({ total: 5, fila: 1, enviadas: 1, falhas: 1, fora: 1, naoSairam: 1 })
  })
  it('relógio parado só importa com gente na fila', () => {
    const agora = new Date('2026-12-31T15:00:00Z')
    expect(relogioParado('2026-12-31T14:50:00Z', agora, false)).toBe(false)
    expect(relogioParado('2026-12-31T14:50:00Z', agora, true)).toBe(true)
    expect(relogioParado('2026-12-31T14:58:00Z', agora, true)).toBe(false)
    expect(relogioParado(null, agora, true)).toBe(true)
  })
})
