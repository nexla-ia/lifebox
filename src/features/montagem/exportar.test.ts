import { describe, expect, it } from 'vitest'
import type { ParadaMontagem } from './api'
import { planilhaMontagem, planilhaRota } from './exportar'

const parada = (o: Partial<ParadaMontagem>): ParadaMontagem => ({
  order_id: 'o', customer_id: 'c', code: 'W50-0001', cliente: 'Ana Teste',
  telefone: '+15085550100', endereco: '1 Main St', cidade: 'Malden', zip: '02148',
  rota: 'Boston', rota_id: 'r', fulfillment: 'delivery', plano: 'Plano 10', size: 'S',
  pratos: [{ nome: 'Salmão', qty: 2, size: 'S', tamanho: 'Small', sizePos: 1, categoria: 'classico' }],
  adicionais: '', adicionaisEtiqueta: [], bag_qty: 1, montado: false,
  gelo: false, post_cutoff: false, delivery_notes: null, office_notes: null,
  observacao: null, entregar_com: null, delivery_seq: null, ...o,
})

const linhas = (csv: string) => csv.split('\n').map((l) => l.slice(1, -1).split('","'))

describe('planilha da Montagem', () => {
  const paradas = [
    parada({ cliente: 'B1', rota: 'Boston' }),
    parada({ cliente: 'M1', rota: 'Marlborough', delivery_notes: 'tocar a campainha' }),
    parada({ cliente: 'B2', rota: 'Boston', montado: true }),
    parada({ cliente: 'P1', fulfillment: 'pickup', rota: 'Boston' }),
  ]
  const abas = ['Boston', 'Marlborough', 'Pick-up']

  it('todas as rotas, na ordem das abas, numerando dentro de cada rota', () => {
    const l = linhas(planilhaMontagem(paradas, abas, 'driver', () => 0))
    expect(l.slice(1).map((x) => `${x[0]}/${x[1]}/${x[2]}`))
      .toEqual(['Boston/1/B1', 'Boston/2/B2', 'Marlborough/1/M1', 'Pick-up/1/P1'])
  })

  it('driver: endereço, ZIP e bag, sem o pedido', () => {
    const csv = planilhaMontagem(paradas, abas, 'driver', (p) => (p.cliente === 'B1' ? 2 : 0))
    const [cab, b1, b2, m1, p1] = linhas(csv)
    expect(cab).toContain('ZIP')
    expect(csv).not.toContain('Salmão')
    expect(b1[cab.indexOf('Telefone')]).toBe('(508) 555-0100')
    expect(b1[cab.indexOf('Coletar')]).toBe('2')
    expect(b2[cab.indexOf('Montado')]).toBe('Sim')
    expect(m1[cab.indexOf('Notas de entrega')]).toBe('tocar a campainha')
    // pick-up não tem endereço nem bag
    expect(p1[cab.indexOf('Endereço')]).toBe('Retira na cozinha')
    expect(p1[cab.indexOf('Bags')]).toBe('')
  })

  it('cozinha: o pedido, sem endereço nem telefone', () => {
    const csv = planilhaMontagem(paradas, abas, 'cozinha', () => 0)
    expect(csv).toContain('2 MEALS SMALL: 2 Salmão')
    expect(csv).not.toContain('1 Main St')
    expect(csv).not.toContain('555')
  })
})

describe('planilha do programa de rota', () => {
  const cozinha = { street: '1 Kitchen St', city: 'Framingham' }

  it('cozinha na primeira linha, depois as paradas, só quatro colunas', () => {
    const l = planilhaRota([
      parada({ cliente: 'B1', endereco: '1 Main St', cidade: 'Malden', delivery_notes: 'tocar' }),
      parada({ cliente: 'B2', endereco: '2 Elm St', cidade: 'Revere' }),
    ], cozinha)
    expect(l).toEqual([
      ['COZINHA', 'TELEFONE', '1 Kitchen St', 'Framingham'],
      ['B1', '(508) 555-0100', '1 Main St', 'Malden', 'tocar', '1'],
      ['B2', '(508) 555-0100', '2 Elm St', 'Revere', '', '1'],
    ])
  })

  it('notas de entrega e bags depois das quatro colunas do programa', () => {
    const [, l] = planilhaRota([parada({ delivery_notes: 'portão azul', bag_qty: 2 })], cozinha)
    expect(l.slice(4)).toEqual(['portão azul', '2'])
  })

  it('sem cabeçalho: a primeira linha nunca é "Cliente, Telefone…"', () => {
    expect(planilhaRota([parada({})], cozinha)[0][0]).toBe('COZINHA')
  })

  it('sem endereço da cozinha cadastrado, a linha dela sai', () => {
    expect(planilhaRota([parada({ cliente: 'B1' })], null).map((x) => x[0])).toEqual(['B1'])
  })

  it('retirada não é parada', () => {
    expect(planilhaRota([parada({ fulfillment: 'pickup' })], cozinha)).toHaveLength(1)
  })
})
