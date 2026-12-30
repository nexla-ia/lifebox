import { LembretesDaPessoa } from './Lembretes'
import { OrigemDaPessoa } from './Origem'

/* A faixa do CRM dentro da conversa aberta (etapa 2): de onde a pessoa veio e
 * o que ficou combinado com ela. Fica entre o cabeçalho e as mensagens, com
 * altura limitada, para não empurrar a conversa para fora da tela quando há
 * vários lembretes abertos. */
export function FaixaDaConversa({ conversa, cliente, lead }: {
  conversa: string
  cliente: string | null
  lead: string | null
}) {
  return (
    <section aria-label="Origem e lembretes"
      className="px-4 py-2 border-b border-line-soft bg-surface-alt flex flex-col gap-2 max-h-56 overflow-y-auto">
      <OrigemDaPessoa cliente={cliente} lead={lead} />
      <LembretesDaPessoa pessoa={{ conversa, cliente, lead }} vazio={false} />
    </section>
  )
}
