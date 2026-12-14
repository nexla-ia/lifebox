import { blocosDePratos, type BlocoPratos } from '../pedidos/resumo'

/** Ordem dos pratos DENTRO de um pedido, na folha de Montagem.
 *
 *  A cozinha monta a sacola seguindo a sequência do menu da semana — é a mesma
 *  ordem da folha de Produção e da planilha da cliente (pedido de 11/12/2026,
 *  "se não, domingo fica um caos"). Antes a folha usava `order_items.position`,
 *  que é a ordem em que os itens ENTRARAM no pedido: pelo link coincidia com o
 *  menu, mas pedido lançado pela equipe, editado ou Personalizado saía
 *  embaralhado.
 *
 *  Blocos como na planilha dela: refeições, depois Brasileiro, depois
 *  breakfast; dentro do bloco, o tamanho na ordem do catálogo (Small antes de
 *  Large) e então a posição do prato no menu. Prato que não está no menu da
 *  semana (pedido editado com prato antigo) vai para o fim do bloco. */

const ORDEM_CATEGORIA: Record<string, number> = { classico: 0, brasileiro: 1, breakfast: 2 }
const FORA = Number.MAX_SAFE_INTEGER

export type ItemOrdenavel = {
  dish_id: string | null
  categoria: string | null
  /** `sizes.position`; nulo vai depois dos tamanhos conhecidos */
  sizePos: number | null
  /** ordem de entrada no pedido, só para desempate */
  position: number | null
  nome: string
}

export function ordenarPratos<T extends ItemOrdenavel>(itens: T[], menuPos: Map<string, number>): T[] {
  const pos = (i: T) => (i.dish_id != null ? menuPos.get(i.dish_id) : undefined) ?? FORA
  return itens.slice().sort((a, b) =>
    (ORDEM_CATEGORIA[a.categoria ?? ''] ?? 9) - (ORDEM_CATEGORIA[b.categoria ?? ''] ?? 9)
    || (a.sizePos ?? FORA) - (b.sizePos ?? FORA)
    || pos(a) - pos(b)
    || (pos(a) === FORA ? a.nome.localeCompare(b.nome, 'pt-BR') : 0)
    || (a.position ?? 0) - (b.position ?? 0))
}

/** Os pratos da sacola em blocos por categoria e tamanho, um prato por linha
 *  com a quantidade na frente — o formato da planilha da cliente (reunião de
 *  14/12/2026): "5 MEALS SMALL" e embaixo "3  Carne de boi…". O tamanho fica
 *  no título do bloco, não repetido em cada prato.
 *
 *  Recebe os pratos JÁ na ordem do menu (`ordenarPratos`) e a preserva dentro
 *  de cada bloco: a posição que vai para `blocosDePratos` é o índice. */
export function blocosDaSacola(pratos: {
  nome: string; qty: number; categoria: string | null
  size: string | null; tamanho: string | null; sizePos: number | null
}[]): BlocoPratos[] {
  return blocosDePratos(pratos.map((d, k) => ({
    qty: d.qty,
    name_snapshot: d.nome,
    category_snapshot: d.categoria,
    position: k,
    tamanho: d.tamanho ?? d.size,
    tamanho_codigo: d.size,
    tamanho_posicao: d.sizePos,
  })))
}
