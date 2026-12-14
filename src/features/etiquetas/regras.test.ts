import { describe, expect, it } from 'vitest'
import {
  AVERY_BAG, AVERY_MARMITA, camposNutricao, etiquetasMarmitas, etiquetasPorBag, linhasDaBag, textoAdicional,
  paginar, porFolha, posicao, type LinhaEtiqueta,
} from './regras'

const linha = (p: Partial<LinhaEtiqueta>): LinhaEtiqueta => ({
  dish_name: 'Prato', category: 'classico', size_code: 'L', size_position: 2,
  menu_position: 1, qty: 1,
  calories: null, protein_g: null, carbs_g: null, fat_g: null,
  ...p,
})

describe('geometria Avery', () => {
  // a conta tem de fechar no papel: um décimo de polegada a mais em cada
  // coluna e a última etiqueta da linha sai cortada
  it.each([['marmita', AVERY_MARMITA], ['bag', AVERY_BAG]] as const)(
    '%s fecha exatamente em US Letter', (_, g) => {
      const larg = 2 * g.margemLado + g.colunas * g.largura + (g.colunas - 1) * g.vaoColuna
      const alt = 2 * g.margemTopo + g.linhas * g.altura + (g.linhas - 1) * g.vaoLinha
      expect(larg).toBeCloseTo(8.5, 6)
      expect(alt).toBeCloseTo(11, 6)
    })

  it('10 marmitas e 30 bags por folha', () => {
    expect(porFolha(AVERY_MARMITA)).toBe(10)
    expect(porFolha(AVERY_BAG)).toBe(30)
  })

  it('a última etiqueta da bag cai no canto de baixo à direita', () => {
    expect(posicao(AVERY_BAG, 29)).toEqual({ x: 0.1875 + 2 * (2.625 + 0.125), y: 0.5 + 9 })
  })
})

describe('paginar', () => {
  it('quebra em folhas do tamanho do papel', () => {
    const f = paginar(Array.from({ length: 23 }, (_, i) => i), AVERY_MARMITA)
    expect(f.map((x) => x.length)).toEqual([10, 10, 3])
  })

  it('começar na etiqueta 4 deixa as três primeiras em branco', () => {
    const f = paginar(['a', 'b'], AVERY_MARMITA, 4)
    expect(f).toEqual([[null, null, null, 'a', 'b']])
  })

  it('início fora da folha é corrigido, não quebra', () => {
    expect(paginar(['a'], AVERY_MARMITA, 0)).toEqual([['a']])
    expect(paginar(['a'], AVERY_MARMITA, 99)[0].length).toBe(10)
  })

  it('sem etiqueta não há folha — nem uma em branco', () => {
    expect(paginar([], AVERY_MARMITA, 5)).toEqual([])
  })
})

describe('faixa de nutrição', () => {
  it('o exemplo da cliente: Moqueca Large sem Fat vira o modelo de 3 campos', () => {
    expect(camposNutricao({ calories: '503.0', protein_g: 45, carbs_g: '38.09', fat_g: null }))
      .toEqual([
        { valor: '503', rotulo: 'Calories' },
        { valor: '45 g', rotulo: 'Protein' },
        { valor: '38.09 g', rotulo: 'Carbs' },
      ])
  })

  it('campo vazio no meio sai, e a ordem dos outros se mantém', () => {
    expect(camposNutricao({ calories: 400, protein_g: null, carbs_g: 30, fat_g: 12 })
      .map((c) => c.rotulo)).toEqual(['Calories', 'Carbs', 'Fat'])
  })

  it('zero CADASTRADO aparece; nulo não vira zero', () => {
    expect(camposNutricao({ calories: 90, protein_g: 0, carbs_g: null, fat_g: null }))
      .toEqual([{ valor: '90', rotulo: 'Calories' }, { valor: '0 g', rotulo: 'Protein' }])
  })

  it('sem nenhum dado, sem faixa', () => {
    expect(camposNutricao({ calories: null, protein_g: null, carbs_g: null, fat_g: null }))
      .toEqual([])
  })

  it('decimal da planilha não é arredondado', () => {
    expect(camposNutricao({ calories: null, protein_g: '4.5', carbs_g: null, fat_g: null })[0].valor)
      .toBe('4.5 g')
  })
})

describe('etiquetas das marmitas', () => {
  it('uma etiqueta por marmita', () => {
    expect(etiquetasMarmitas([linha({ qty: 3 })])).toHaveLength(3)
  })

  it('breakfast sem nutrição cadastrada não leva etiqueta; refeição leva', () => {
    const sem = { calories: null, protein_g: null, carbs_g: null, fat_g: null }
    const e = etiquetasMarmitas([
      linha({ category: 'breakfast', dish_name: 'Bolo', qty: 2, ...sem }),
      linha({ category: 'breakfast', dish_name: 'Omelete', qty: 1, calories: 300 }),
      linha({ category: 'brasileiro', dish_name: 'Feijão', qty: 1, ...sem }),
    ])
    expect(e.map((x) => x.prato)).toEqual(['Feijão', 'Omelete'])
  })

  it('breakfast não leva instrução de aquecer; clássico e brasileiro levam', () => {
    const e = etiquetasMarmitas([
      linha({ category: 'breakfast', dish_name: 'B', calories: 250 }),
      linha({ category: 'brasileiro', dish_name: 'R' }),
      linha({ category: 'classico', dish_name: 'C' }),
    ])
    expect(e.map((x) => [x.categoria, x.aquecer])).toEqual([
      ['Classic', true], ['Brazilian', true], ['Breakfast', false],
    ])
  })

  it('ordem da bancada: menu, depois posição no menu, depois tamanho do catálogo', () => {
    const e = etiquetasMarmitas([
      linha({ dish_name: 'Segundo', menu_position: 2, size_code: 'S', size_position: 1 }),
      linha({ dish_name: 'Primeiro', menu_position: 1, size_code: 'L', size_position: 2 }),
      linha({ dish_name: 'Primeiro', menu_position: 1, size_code: 'S', size_position: 1 }),
    ])
    expect(e.map((x) => `${x.prato}/${x.size}`)).toEqual(['Primeiro/S', 'Primeiro/L', 'Segundo/S'])
  })
})

describe('linhas da bag', () => {
  const ordem = ['S', 'L']

  it('o modelo da cliente: refeições, breakfast e adicional', () => {
    expect(linhasDaBag(
      [
        { qty: 3, size: 'L', categoria: 'classico' },
        { qty: 2, size: 'L', categoria: 'brasileiro' },
        { qty: 2, size: 'S', categoria: 'breakfast' },
      ],
      [{ qty: 3, nome: 'Detox Juices' }],
      ordem,
    )).toEqual([
      { texto: '5 MEALS', size: 'L' },
      { texto: '2 BREAKFAST', size: 'S' },
      { texto: '3 DETOX JUICES', size: null },
    ])
  })

  it('Personalizado com dois tamanhos sai em duas linhas, Small antes de Large', () => {
    expect(linhasDaBag(
      [{ qty: 3, size: 'L', categoria: 'classico' }, { qty: 3, size: 'S', categoria: 'classico' }],
      [], ordem,
    )).toEqual([{ texto: '3 MEALS', size: 'S' }, { texto: '3 MEALS', size: 'L' }])
  })

  it('uma refeição é MEAL, no singular', () => {
    expect(linhasDaBag([{ qty: 1, size: 'S', categoria: 'classico' }], [], ordem)[0].texto)
      .toBe('1 MEAL')
  })
})

describe('uma etiqueta por bag', () => {
  const linhas = [{ texto: '5 MEALS', size: 'L' }]

  it('pedido em duas bags sai em duas etiquetas, numeradas, com o pedido inteiro', () => {
    expect(etiquetasPorBag('Maria', linhas, 2)).toEqual([
      { cliente: 'Maria', linhas, bag: { n: 1, de: 2 }, seq: null },
      { cliente: 'Maria', linhas, bag: { n: 2, de: 2 }, seq: null },
    ])
  })

  it('uma bag não leva numeração — "1/1" seria ruído', () => {
    expect(etiquetasPorBag('Maria', linhas, 1)).toEqual([{ cliente: 'Maria', linhas, bag: null, seq: null }])
  })

  it('zero bags (pick-up, sem bag térmica) ainda leva uma etiqueta com o nome', () => {
    expect(etiquetasPorBag('Maria', linhas, 0)).toHaveLength(1)
  })

  it('o número da parada vai em todas as bags do pedido', () => {
    expect(etiquetasPorBag('Maria', linhas, 2, 7).map((e) => e.seq)).toEqual([7, 7])
  })
})

describe('adicional na etiqueta da bag', () => {
  it('nome comum leva a quantidade na frente', () => {
    expect(textoAdicional(3, 'Detox Juices')).toBe('3 DETOX JUICES')
  })
  it('pacote cujo nome já tem número não vira "1 5 JUICES"', () => {
    expect(textoAdicional(1, '5 Juices')).toBe('5 JUICES')
    expect(textoAdicional(2, '5 Juices')).toBe('2 × 5 JUICES')
  })
})

describe('nome do prato na etiqueta', () => {
  it('sai em inglês quando há tradução, e em português quando não há', () => {
    const [com, sem] = etiquetasMarmitas([
      linha({ dish_name: 'Frango desfiado', dish_name_en: 'Shredded chicken', qty: 1, menu_position: 1 }),
      linha({ dish_name: 'Moqueca', dish_name_en: null, qty: 1, menu_position: 2 }),
    ])
    expect(com.prato).toBe('Shredded chicken')
    expect(sem.prato).toBe('Moqueca')
  })
})
