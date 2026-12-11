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
