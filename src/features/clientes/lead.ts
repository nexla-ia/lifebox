import type { LeadType } from './api'

/* O selo de Lead na tela (pedido da cliente, 11/12/2026: "todo mundo que
 * entrou esta semana aparece como Old Lead").
 *
 * O §6.2 diz que Old Lead é "a pessoa já existe na base", e o banco vira
 * `lead_type = old` no PRIMEIRO pedido. Para a equipe, porém, quem fez o
 * primeiro pedido nesta semana é cliente NOVO — e só na semana seguinte,
 * quando pede de novo, é Renovação. Selo de Old na semana da estreia se lia
 * como erro.
 *
 * Por isso o selo é derivado dos pedidos, não da coluna:
 *   · pedido em semana ANTERIOR à corrente  → Old Lead
 *   · só pedido nesta semana ou adiante     → New Lead (a semana da estreia)
 *   · nenhum pedido                         → o que o cadastro diz (a base da
 *     planilha entrou como Old; o lead do WhatsApp nasce New)
 *
 * Passa sozinho: na segunda seguinte a semana corrente vira outra e o mesmo
 * cliente sai como Old, sem ninguém mexer. A coluna `lead_type` não muda —
 * continua sendo o "já comprou alguma vez" que o §6.2 descreve.
 * Desvio consciente, DECISOES-ABERTAS item 31. */

/** `semanasDoCliente`: início (AAAA-MM-DD) de cada semana com pedido ativo. */
export function leadDaSemana(
  cadastro: LeadType, semanasDoCliente: string[], inicioSemanaCorrente: string | null,
): LeadType {
  if (semanasDoCliente.length === 0 || !inicioSemanaCorrente) return cadastro
  return semanasDoCliente.some((s) => s < inicioSemanaCorrente) ? 'old' : 'new'
}
