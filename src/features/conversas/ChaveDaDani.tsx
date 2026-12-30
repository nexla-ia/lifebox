import { useState } from 'react'
import { useAuth } from '../../lib/auth'
import { definirDani } from './api'
import { QUANDO_A_DANI_RESPONDE } from './formato'

/* Liga e desliga a Dani, no cabeçalho da caixa (30/12/2026: "quando a Dani
 * quiser, a Dani liga ela"). O fluxo do n8n fica sempre conectado; quem decide
 * se ela responde é `settings.wa_bot_ativo`, lido pela entrada a cada
 * mensagem e de novo pelo bot antes de mandar. Desligar vale na hora, até
 * para a resposta que ela estiver escrevendo.
 *
 * Administrador e Operação, como a própria caixa: a Letícia é quem mais
 * atende (decisão de 29/12/2026, `fn_wa_definir_bot`). */

type Props = { ligada: boolean; onMudou: () => void }

export function ChaveDaDani({ ligada, onMudou }: Props) {
  const { profile } = useAuth()
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const pode = profile?.role === 'admin' || profile?.role === 'operacao'

  const trocar = async () => {
    const pergunta = ligada
      ? 'Desligar a Dani?\n\nEla para de responder agora, inclusive uma resposta que '
        + 'esteja escrevendo. As conversas da Recepção ficam esperando a equipe.'
      : `Ligar a Dani?\n\nEla passa a responder as conversas da Recepção ${QUANDO_A_DANI_RESPONDE}. `
        + 'Conversa em atendimento continua com quem assumiu, e quando alguém da equipe '
        + 'responde, ela sai da conversa.'
    if (!window.confirm(pergunta)) return
    setOcupado(true)
    setErro(null)
    const e = await definirDani(!ligada)
    setOcupado(false)
    if (e) setErro(e)
    else onMudou()
  }

  return (
    <span className="inline-flex items-center gap-2 flex-wrap">
      <span
        className={`text-[11.5px] rounded-full px-2.5 py-0.5 border ${
          ligada ? 'bg-ok-bg border-ok-line text-ok' : 'bg-muted-bg border-line text-ink-3'}`}
        title={ligada
          ? `A Dani responde quem está na Recepção ${QUANDO_A_DANI_RESPONDE}.`
          : 'A Dani não responde ninguém: toda conversa fica com a equipe.'}
      >
        🤖 Dani {ligada ? 'ligada' : 'desligada'}
      </span>
      {pode && (
        <button type="button" onClick={() => void trocar()} disabled={ocupado}
          className="text-[11.5px] text-brand hover:underline disabled:opacity-50 acao-toque">
          {ocupado ? 'Gravando…' : ligada ? 'Desligar a Dani' : 'Ligar a Dani'}
        </button>
      )}
      {erro && <span role="alert" className="text-[11.5px] text-danger">{erro}</span>}
    </span>
  )
}
