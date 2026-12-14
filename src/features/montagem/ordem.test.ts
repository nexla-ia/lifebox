import { describe, expect, it } from 'vitest'
import { blocosDaSacola, ordenarPratos, type ItemOrdenavel } from './ordem'

const it_ = (nome: string, dish_id: string | null, categoria: string, sizePos: number, position: number):
  ItemOrdenavel => ({ nome, dish_id, categoria, sizePos, position })

describe('ordem dos pratos na Montagem', () => {
  // menu da semana: Salmão 1, Sopa 2, Feijoada 3 · Panqueca 4 · Peito BR 5, Carne BR 6
  const menu = new Map([['salmao', 1], ['sopa', 2], ['feijoada', 3], ['panqueca', 4], ['peito', 5], ['carne', 6]])

  it('segue o menu, não a ordem em que os itens entraram no pedido', () => {
    const pedido = [
      it_('Feijoada', 'feijoada', 'classico', 0, 1),
      it_('Salmão', 'salmao', 'classico', 0, 2),
      it_('Sopa', 'sopa', 'classico', 0, 3),
    ]
    expect(ordenarPratos(pedido, menu).map((i) => i.nome)).toEqual(['Salmão', 'Sopa', 'Feijoada'])
  })

  it('blocos como na planilha: refeições, Brasileiro, breakfast', () => {
    const pedido = [
      it_('Panqueca', 'panqueca', 'breakfast', 0, 1),
      it_('Carne BR', 'carne', 'brasileiro', 0, 2),
      it_('Sopa', 'sopa', 'classico', 0, 3),
      it_('Peito BR', 'peito', 'brasileiro', 0, 4),
      it_('Salmão', 'salmao', 'classico', 0, 5),
    ]
    expect(ordenarPratos(pedido, menu).map((i) => i.nome))
      .toEqual(['Salmão', 'Sopa', 'Peito BR', 'Carne BR', 'Panqueca'])
  })

  it('no Personalizado, Small antes de Large dentro do bloco', () => {
    const pedido = [
      it_('Salmão L', 'salmao', 'classico', 1, 1),
      it_('Feijoada S', 'feijoada', 'classico', 0, 2),
      it_('Salmão S', 'salmao', 'classico', 0, 3),
    ]
    expect(ordenarPratos(pedido, menu).map((i) => i.nome)).toEqual(['Salmão S', 'Feijoada S', 'Salmão L'])
  })

  it('prato fora do menu da semana vai para o fim do bloco, não some', () => {
    const pedido = [
      it_('Antigo', 'velho', 'classico', 0, 1),
      it_('Feijoada', 'feijoada', 'classico', 0, 2),
      it_('Panqueca', 'panqueca', 'breakfast', 0, 3),
    ]
    expect(ordenarPratos(pedido, menu).map((i) => i.nome)).toEqual(['Feijoada', 'Antigo', 'Panqueca'])
  })
})

describe('blocos da sacola (folha da cozinha)', () => {
  const d = (nome: string, qty: number, categoria: string, size: string, tamanho: string, sizePos: number) =>
    ({ nome, qty, categoria, size, tamanho, sizePos })

  it('um bloco por categoria e tamanho, quantidade somada no título, ordem do menu mantida', () => {
    const b = blocosDaSacola([
      d('Zucchini', 2, 'classico', 'S', 'Small', 0),
      d('Abóbora', 1, 'classico', 'S', 'Small', 0),
      d('Feijoada', 3, 'brasileiro', 'L', 'Large', 1),
      d('Panqueca', 5, 'breakfast', 'S', 'Small', 0),
    ])
    expect(b.map((x) => x.titulo)).toEqual(['3 MEALS SMALL', '3 MEALS LARGE (BRASILEIRO)', '5 BREAKFAST SMALL'])
    // a ordem que veio (a do menu), não a alfabética
    expect(b[0].linhas.map((l) => l.nome)).toEqual(['Zucchini', 'Abóbora'])
    expect(b[0].linhas[0]).toEqual({ qty: 2, nome: 'Zucchini' })
  })

  it('Small antes de Large no Personalizado', () => {
    const b = blocosDaSacola([
      d('Salmão', 1, 'classico', 'S', 'Small', 0),
      d('Salmão', 1, 'classico', 'L', 'Large', 1),
    ])
    expect(b.map((x) => x.tamanho_codigo)).toEqual(['S', 'L'])
  })
})
