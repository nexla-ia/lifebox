import { describe, expect, it } from 'vitest'
import { blocosDePratos, type ItemResumo } from './resumo'

const S = { tamanho: 'Small', tamanho_codigo: 'S', tamanho_posicao: 1 }
const L = { tamanho: 'Large', tamanho_codigo: 'L', tamanho_posicao: 2 }

function item(nome: string, qty: number, cat: string, tam: typeof S, position: number): ItemResumo {
  return { name_snapshot: nome, qty, category_snapshot: cat, position, ...tam }
}

describe('blocosDePratos', () => {
  it('separa o Personalizado por tamanho, Small antes de Large', () => {
    // Large lançado primeiro: a ordem dos blocos vem do tamanho, não do clique
    const b = blocosDePratos([
      item('Prato A', 2, 'classico', L, 1),
      item('Prato B', 1, 'classico', S, 2),
      item('Prato C', 1, 'classico', S, 3),
    ])
    expect(b.map((x) => x.titulo)).toEqual(['2 MEALS SMALL', '2 MEALS LARGE'])
    expect(b[0].linhas).toEqual([{ qty: 1, nome: 'Prato B' }, { qty: 1, nome: 'Prato C' }])
  })

  it('brasileiro e breakfast em blocos próprios, na ordem da cozinha', () => {
    const b = blocosDePratos([
      item('Café', 5, 'breakfast', S, 1),
      item('Feijão', 3, 'brasileiro', S, 2),
      item('Salmão', 7, 'classico', S, 3),
    ])
    expect(b.map((x) => x.titulo)).toEqual([
      '7 MEALS SMALL', '3 MEALS SMALL (BRASILEIRO)', '5 BREAKFAST SMALL',
    ])
  })

  it('o número do cabeçalho é a soma do bloco', () => {
    const b = blocosDePratos([
      item('A', 2, 'classico', S, 1),
      item('B', 3, 'classico', S, 2),
    ])
    expect(b).toHaveLength(1)
    expect(b[0].total).toBe(5)
  })
})
