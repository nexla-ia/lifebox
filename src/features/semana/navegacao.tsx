import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useQuery } from '../../lib/useQuery'
import { fetchSemanaCorrente } from '../producao/api'

/* Voltar no tempo nas telas da semana — Semana, Produção e Montagem (reunião
 * de 14/12/2026: "hoje é a W51, tem um botão para eu regredir para a W50 e
 * ver tudo que aconteceu").
 *
 * A semana mora na URL (`?semana=2026-W50`), como aba e filtro em toda tela:
 * dá para mandar o link da semana passada, e recarregar não volta para a
 * corrente. Sem o parâmetro, a do CALENDÁRIO, por `fn_semana_corrente` — a
 * mesma regra de antes, que a cria se faltar. */

export type SemanaNavegavel = { id: string; iso_code: string; starts_on: string; ends_on: string }

/** Todas as semanas, em ordem. Leitura de `weeks` é aberta a qualquer
 *  autenticado (migration 1100), inclusive a Cozinha. */
export async function fetchSemanas() {
  const { data, error } = await supabase
    .from('weeks').select('id, iso_code, starts_on, ends_on').order('starts_on')
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []) as SemanaNavegavel[], error: null }
}

export type Navegacao = {
  anterior: (() => void) | null
  proxima: (() => void) | null
  voltarAtual: (() => void) | null
}

export function useSemanaDaUrl() {
  const corrente = useQuery(fetchSemanaCorrente, [])
  const semanas = useQuery(fetchSemanas, [corrente.data?.id])
  const [params, setParams] = useSearchParams()
  const pedida = params.get('semana')

  const loading = corrente.loading || semanas.loading
  const error = corrente.error ?? semanas.error
  const retry = () => { corrente.reload(); semanas.reload() }

  const lista = semanas.data ?? []
  const atual = corrente.data
  // a corrente pode ter nascido agora e ainda não estar na lista
  const atualNaLista: SemanaNavegavel | undefined = atual
    ? lista.find((w) => w.id === atual.id) ?? { ...atual }
    : undefined
  const semana = lista.find((w) => w.iso_code === pedida) ?? atualNaLista ?? lista[lista.length - 1]
  const i = semana ? lista.findIndex((w) => w.id === semana.id) : -1

  /** Semana que já terminou: as telas abrem para CONSULTA. */
  const passada = !!semana && !!atual && semana.starts_on < atual.starts_on

  const irPara = (w: SemanaNavegavel | undefined) => w && setParams((q) => {
    if (atual && w.id === atual.id) q.delete('semana'); else q.set('semana', w.iso_code)
    // rota, pedido aberto e posição de impressão são da semana de antes
    q.delete('rota'); q.delete('pedido')
    return q
  })

  const navegacao: Navegacao = {
    anterior: i > 0 ? () => irPara(lista[i - 1]) : null,
    proxima: i >= 0 && i < lista.length - 1 ? () => irPara(lista[i + 1]) : null,
    voltarAtual: atualNaLista && semana && semana.id !== atualNaLista.id
      ? () => irPara(atualNaLista) : null,
  }

  return { loading, error, retry, semana, passada, navegacao }
}

/** ◀ [W50 · …] ▶ e "Voltar para a semana atual". O miolo é de cada tela. */
export function NavegadorSemana({ navegacao, children, escuro = false }: {
  navegacao: Navegacao
  children: ReactNode
  /** a folha da Cozinha, em preto e branco */
  escuro?: boolean
}) {
  const seta = `acao-toque border rounded-lg px-2 py-1 text-[12.5px] disabled:opacity-30 ${
    escuro ? 'border-black text-black' : 'border-line text-ink-2 hover:border-brand'}`
  return (
    <div className="flex items-center gap-1 print:hidden">
      <button onClick={navegacao.anterior ?? undefined} disabled={!navegacao.anterior}
        aria-label="Semana anterior" className={seta}>◀</button>
      {children}
      <button onClick={navegacao.proxima ?? undefined} disabled={!navegacao.proxima}
        aria-label="Próxima semana" className={seta}>▶</button>
      {navegacao.voltarAtual && (
        <button onClick={navegacao.voltarAtual}
          className={`acao-toque text-[12px] hover:underline ml-1 ${escuro ? 'text-black' : 'text-brand-mid'}`}>
          Voltar para a semana atual
        </button>
      )}
    </div>
  )
}

/** A faixa de semana encerrada, com o que a tela trava nela. */
export function AvisoSemanaPassada({ children }: { children: ReactNode }) {
  return (
    <div className="bg-warn-bg border border-warn-line text-warn rounded-lg px-4 py-2.5 text-[12.5px] print:hidden">
      {children}
    </div>
  )
}
