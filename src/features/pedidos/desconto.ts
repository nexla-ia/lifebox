import { money } from '../../lib/supabase'
import { parseMoney } from '../../lib/precos'

/** Desconto dado à mão na ficha do pedido (pedido da cliente, 11/12/2026:
 *  "um lugar para pôr desconto em %, a gente só precisa saber do que se trata").
 *
 *  O servidor só conhece o TOTAL novo (`fn_definir_valor_pedido`): o desconto é
 *  uma forma de chegar nele. Sai sempre do valor CALCULADO, nunca de um total já
 *  alterado — 10% duas vezes não pode virar 19%. E o que foi dado vai escrito no
 *  começo do motivo, que é o que a ficha e o quadro mostram. */
export type ModoValor = 'pct' | 'fixo' | 'total'

export function totalComDesconto(calculado: number, modo: ModoValor, entrada: string): number | null {
  if (modo === 'total') return parseMoney(entrada)
  if (modo === 'fixo') {
    const d = parseMoney(entrada)
    return d === null || d <= 0 || d > calculado ? null : calculado - d
  }
  const pct = Number(entrada)
  if (!entrada || !Number.isFinite(pct) || pct <= 0 || pct > 100) return null
  // centavo meio sobe, como o tax (§ convenções): round() sobre centavos
  return calculado - Math.round((calculado * pct) / 100)
}

/** "10% de desconto ($14.76)" — a primeira coisa que se lê no motivo. */
export function rotuloDesconto(calculado: number, modo: ModoValor, entrada: string): string | null {
  const novo = totalComDesconto(calculado, modo, entrada)
  if (novo === null || modo === 'total') return null
  const off = money(calculado - novo)
  return modo === 'pct' ? `${Number(entrada)}% de desconto (${off})` : `${off} de desconto`
}

const PREFIXO = /^(\d+(?:\.\d+)?% de desconto \([^)]*\)|\$[\d,.]+ de desconto)( · )?/

/** Abre o formulário de novo sem o prefixo que ele mesmo escreveu. */
export function separarMotivo(reason: string | null): string {
  return (reason ?? '').replace(PREFIXO, '')
}

export function motivoFinal(rotulo: string | null, motivo: string): string {
  const m = motivo.trim()
  return rotulo ? (m ? `${rotulo} · ${m}` : rotulo) : m
}
