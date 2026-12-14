import { describe, expect, it } from 'vitest'
import type { ParadaMontagem } from './api'
import { pedidoEmTrechos, planilhaFolha, planilhaRota } from './exportar'

const parada = (o: Partial<ParadaMontagem>): ParadaMontagem => ({
  order_id: 'o', customer_id: 'c', code: 'W50-0001', cliente: 'Ana Teste',
  telefone: '+15085550100', endereco: '1 Main St', cidade: 'Malden', zip: '02148',
  rota: 'Boston', rota_id: 'r', fulfillment: 'delivery', plano: 'Plano 10', size: 'S',
  pratos: [{ nome: 'Salmão', qty: 2, size: 'S', tamanho: 'Small', sizePos: 1, categoria: 'classico' }],
  adicionais: '', adicionaisLista: [], adicionaisEtiqueta: [], bag_qty: 1, montado: false,
  gelo: false, post_cutoff: false, delivery_notes: null, office_notes: null,
  observacao: null, entregar_com: null, delivery_seq: null, ...o,
})

type Obj = { texto?: string; numero?: number; trechos?: { texto: string; cor?: string }[]; estilo?: { fundo?: string } }
const txt = (c: unknown) => typeof c === 'object' && c
  ? ((c as Obj).texto ?? (c as Obj).numero ?? (c as Obj).trechos?.map((t) => t.texto).join(''))
  : c

describe('folha da Montagem no modelo da cliente (14/12/2026)', () => {
  const paradas = [
    parada({ cliente: 'B1', rota: 'Boston', bag_qty: 2, gelo: true }),
    parada({ cliente: 'M1', rota: 'Marlborough', delivery_notes: 'tocar a campainha' }),
    parada({ cliente: 'B2', rota: 'Boston', observacao: 'kit de sucos: laranja' }),
    parada({ cliente: 'P1', fulfillment: 'pickup', rota: 'Boston' }),
  ]

  it('só a rota pedida, numerada como na tela, com o título da rota', () => {
    const { linhas } = planilhaFolha(paradas, 'Boston')
    expect(txt(linhas[0][0])).toBe('BOSTON')
    expect(linhas.slice(2).map((l) => `${txt(l[0])}/${txt(l[1])}`)).toEqual(['1/B1', '2/B2'])
  })

  it('as colunas do modelo dela, sem ZIP e sem Montado', () => {
    const cab = planilhaFolha(paradas, 'Boston').linhas[1].map(txt)
    expect(cab).toEqual(['Nº', 'Customer', 'Phone', 'Address', 'City', 'ORDER',
      'DELIVERY & PICK UP NOTES', 'BAG', 'ICE'])
  })

  it('pedido em blocos, quantidade na frente; bag, gelo e nota com fundo', () => {
    const { linhas } = planilhaFolha(paradas, 'Boston')
    const [b1, b2] = linhas.slice(2)
    expect(txt(b1[5])).toBe('2 MEALS SMALL\n2      Salmão')
    expect(b1[7]).toBe(2)
    expect(b1[8]).toBe('x')
    expect(txt(b2[6])).toBe('kit de sucos: laranja')
    expect((b2[6] as Obj).estilo?.fundo).toBe('FF9900')
    expect(b2[8]).toBe('')
  })

  it('Large laranja, Medium azul, Brasileiro verde ganhando do tamanho, kit rosa', () => {
    const p = parada({
      pratos: [
        { nome: 'A', qty: 1, size: 'L', tamanho: 'Large', sizePos: 3, categoria: 'classico' },
        { nome: 'B', qty: 1, size: 'M', tamanho: 'Medium', sizePos: 2, categoria: 'classico' },
        { nome: 'C', qty: 1, size: 'L', tamanho: 'Large', sizePos: 3, categoria: 'brasileiro' },
      ],
      adicionaisLista: [{ qty: 1, nome: 'Kit Health Booster' }],
    })
    const cores = pedidoEmTrechos(p).filter((t) => t.texto.trim()).map((t) => `${t.texto.trim().split(' ').pop()}:${t.cor ?? '-'}`)
    expect(cores).toEqual(['MEDIUM:4285F4', 'B:4285F4', 'LARGE:FF6D01', 'A:FF6D01',
      '(BRASILEIRO):34A853', 'C:34A853', 'BOOSTER:D30D67'])
  })

  it('retirada não leva bag', () => {
    const [p1] = planilhaFolha(paradas, 'Pick-up').linhas.slice(2)
    expect(p1[7]).toBe('')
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
