import { useState } from 'react'
import { definirRota } from './api'

/** Menu de rota na própria linha, como na planilha da cliente (pedido de
 *  11/12/2026: "trocar cliente de rota acontece direto"). Aparece na lista de
 *  Clientes, na ficha e na folha do driver. Some no papel. */
export function SeletorRota({
  customerId, routeId, rotas, nome, onMudou, onErro, className = '',
}: {
  customerId: string
  routeId: string | null
  rotas: { id: string; name: string; active?: boolean }[]
  nome: string
  onMudou: () => void
  onErro: (m: string) => void
  className?: string
}) {
  const [gravando, setGravando] = useState(false)
  return (
    <select
      value={routeId ?? ''}
      disabled={gravando}
      aria-label={`Rota de ${nome}`}
      onChange={async (e) => {
        setGravando(true)
        const { error } = await definirRota(customerId, e.target.value || null)
        setGravando(false)
        if (error) { onErro(error.message); return }
        onMudou()
      }}
      className={`border border-line-strong rounded-md px-1.5 py-1 text-[12px] bg-surface outline-none focus:border-brand disabled:opacity-60 print:hidden ${className}`}
    >
      <option value="">Sem rota</option>
      {/* rota desativada não se escolhe (o servidor recusa), mas a atual aparece */}
      {rotas.filter((r) => r.active !== false || r.id === routeId)
        .map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
    </select>
  )
}
