import { useEffect, useState } from 'react'
import { apenasDigitos } from '../../lib/numero'
import { useQuery } from '../../lib/useQuery'
import { definirBagsEmCasa, fetchBagsDoCliente } from './api'

/** Quantas bags térmicas a pessoa tem em casa, editável (reunião de
 *  14/12/2026). Mora no cartão de "Aguardando seleção" — quem não pediu esta
 *  semana é de quem a bag mais precisa voltar — e na ficha do cliente.
 *
 *  O número digitado vira o SALDO: o servidor grava um ajuste com a
 *  diferença, e a lista de coleta em Bags passa a contar com ele. */
export function BagsDoCliente({ customerId, nome, compacto = false, onMudou }: {
  customerId: string
  nome: string
  compacto?: boolean
  onMudou?: () => void
}) {
  const { data, loading, error, reload } = useQuery(() => fetchBagsDoCliente(customerId), [customerId])
  const [valor, setValor] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [ok, setOk] = useState(false)

  // o campo segue o REGISTRO aberto, não o valor gravado: depois de salvar,
  // o "salvo" não pode sumir porque o saldo recarregou
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (data !== null) setValor(String(data)) }, [customerId, data === null])

  async function salvar() {
    const n = Number(valor)
    if (valor === '' || n === data) return
    setSalvando(true); setErro(null); setOk(false)
    const { error } = await definirBagsEmCasa(customerId, n)
    setSalvando(false)
    if (error) { setErro(error.message); return }
    setOk(true)
    reload()
    onMudou?.()
  }

  if (error) return <p className="text-[11.5px] text-danger">Não deu para ler as bags: {error}</p>

  return (
    <div className={compacto ? 'text-[11.5px]' : 'text-[12.5px]'}>
      <label className="flex items-center gap-2 flex-wrap">
        <span className="text-ink-2 font-semibold">🎒 Bags em casa</span>
        <input
          aria-label={`Bags em casa de ${nome}`}
          value={loading && data === null ? '' : valor}
          disabled={loading && data === null}
          inputMode="numeric"
          onChange={(e) => { setValor(apenasDigitos(e.target.value).slice(0, 2)); setOk(false) }}
          onKeyDown={(e) => { if (e.key === 'Enter') void salvar() }}
          className="w-12 text-center border border-line-strong rounded-md py-0.5 tnum font-bold bg-surface-alt outline-none focus:border-brand text-[16px] md:text-[12.5px]"
        />
        <button type="button" onClick={salvar}
          disabled={salvando || valor === '' || Number(valor) === data}
          className="rounded-md border border-line-strong px-2.5 py-0.5 font-semibold text-ink-2 hover:border-brand disabled:opacity-40">
          {salvando ? 'Salvando…' : 'Salvar'}
        </button>
        {ok && <span className="text-ok font-semibold">✓ salvo</span>}
      </label>
      {erro && <p role="alert" className="text-danger mt-1">{erro}</p>}
    </div>
  )
}
