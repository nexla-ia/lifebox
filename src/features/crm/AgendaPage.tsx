import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { hojeIso, somarDias } from '../../lib/datas'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import { fetchAgenda, type Lembrete } from './api'
import { ItemLembrete } from './Lembretes'
import { diasDaSemana, rotinasDasSemanas, rotuloDoDia, segundaDe, vencido, type Rotina } from './formato'

/* Agenda da equipe (CRM, etapa 2; documento "CRM da LifeBox", bloco 2).
 *
 * Uma semana por vez, de segunda a domingo, com os lembretes combinados nas
 * conversas e as rotinas que a plataforma já tem (cutoff, sexta, entrega).
 * O que venceu antes da semana aberta fica no topo, porque é o que mais
 * importa e sumiria se a agenda mostrasse só os sete dias.
 *
 * É uma LISTA por dia, não uma grade de sete colunas: num celular a grade
 * vira sete caixas de 50px, e mesmo no computador cada coluna teria ~150px
 * para um lembrete com nome, nota e quatro ações.
 *
 * A semana mora na URL (`?semana=2026-12-28`, a segunda-feira). */

const ISO = /^\d{4}-\d{2}-\d{2}$/

export function AgendaPage() {
  const hoje = hojeIso()
  const [params, setParams] = useSearchParams()
  const pedida = params.get('semana')
  const de = segundaDe(pedida && ISO.test(pedida) ? pedida : hoje)
  const ate = somarDias(de, 6)
  const { data, loading, error, reload, refreshing } = useQuery(() => fetchAgenda(de, ate), [de])

  const irPara = (segunda: string | null) => setParams((q) => {
    if (segunda && segunda !== segundaDe(hoje)) q.set('semana', segunda)
    else q.delete('semana')
    return q
  }, { replace: true })

  const { atrasados, porDia, rotinas } = useMemo(() => {
    const lembretes = data?.lembretes ?? []
    const porDia = new Map<string, Lembrete[]>()
    for (const l of lembretes) {
      if (l.due_on < de) continue
      porDia.set(l.due_on, [...(porDia.get(l.due_on) ?? []), l])
    }
    const rotinas = new Map<string, Rotina[]>()
    // dentro do dia, pela hora; sem hora vai para o fim
    const todas = rotinasDasSemanas(data?.semanas ?? [], data?.envios ?? [])
      .sort((a, b) => (a.hora ?? '99').localeCompare(b.hora ?? '99'))
    for (const r of todas) {
      if (r.dia < de || r.dia > ate) continue
      rotinas.set(r.dia, [...(rotinas.get(r.dia) ?? []), r])
    }
    return {
      atrasados: lembretes.filter((l) => l.due_on < de && vencido(l.due_on, hoje, l.done_at != null)),
      porDia,
      rotinas,
    }
  }, [data, de, ate, hoje])

  const esta = de === segundaDe(hoje)
  const abertosHoje = (porDia.get(hoje) ?? []).filter((l) => !l.done_at).length
  const vencidosNaSemana = [...porDia.values()].flat().filter((l) => vencido(l.due_on, hoje, l.done_at != null)).length
  const totalVencidos = atrasados.length + vencidosNaSemana

  return (
    <div className="p-5 flex flex-col gap-4">
      <header className="flex items-center gap-3 flex-wrap">
        <h1 className="text-base font-bold text-brand">🗓️ Agenda</h1>
        <nav aria-label="Trocar de semana" className="flex items-center gap-1.5">
          <button type="button" onClick={() => irPara(somarDias(de, -7))} aria-label="Semana anterior"
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] hover:border-brand">◀</button>
          <span className="text-[12.5px] font-semibold text-ink-2 tnum min-w-[8.5rem] text-center">
            {rotuloCurto(de)} a {rotuloCurto(ate)}
          </span>
          <button type="button" onClick={() => irPara(somarDias(de, 7))} aria-label="Próxima semana"
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] hover:border-brand">▶</button>
          {!esta && (
            <button type="button" onClick={() => irPara(null)}
              className="text-[12px] text-brand-mid hover:underline acao-toque ml-1">Voltar para esta semana</button>
          )}
        </nav>
        <div className="flex-1" />
        {data && (
          <span className="text-[12px] text-ink-3" aria-live="polite">
            {abertosHoje} para hoje
            {totalVencidos > 0 && <> · <strong className="text-danger">{totalVencidos} vencido{totalVencidos === 1 ? '' : 's'}</strong></>}
          </span>
        )}
      </header>

      <p className="text-[12px] text-ink-3 -mt-2">
        Os lembretes nascem na conversa, na ficha do cliente ou no funil da Semana. As rotinas do sistema
        aparecem em cinza. Os envios automáticos de menu e de lembrete entram aqui quando estiverem ligados.
      </p>

      {loading ? <Loading shape="rows" label="Carregando a agenda…" />
        : error ? <ErrorState message={error} onRetry={reload} />
        : (
          <div className="flex flex-col gap-3" aria-busy={refreshing || undefined}>
            {atrasados.length > 0 && (
              <section aria-label="Vencidos antes desta semana"
                className="bg-danger-bg border border-danger-line rounded-xl p-3 flex flex-col gap-2">
                <h2 className="text-[13px] font-bold text-danger">
                  ⚠ Vencidos antes desta semana ({atrasados.length})
                </h2>
                {atrasados.map((l) => <ItemLembrete key={l.id} l={l} onMudou={reload} comPessoa />)}
              </section>
            )}

            <div className="bg-surface border border-line rounded-xl divide-y divide-line-soft">
              {diasDaSemana(de).map((dia) => {
                const ls = porDia.get(dia) ?? []
                const rs = rotinas.get(dia) ?? []
                const ehHoje = dia === hoje
                return (
                  <section key={dia} aria-label={`Dia ${rotuloDoDia(dia, hoje)}`}
                    className={`flex flex-col sm:flex-row gap-2 sm:gap-4 px-4 py-3 ${ehHoje ? 'bg-cream/60' : ''}`}>
                    <h2 className={`sm:w-28 shrink-0 text-[12.5px] font-bold tnum ${ehHoje ? 'text-brand' : 'text-ink-2'}`}>
                      {rotuloCompleto(dia, hoje)}
                    </h2>
                    <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                      {rs.map((r) => (
                        <p key={r.rotulo} className="text-[12px] text-ink-3">
                          <span aria-hidden>{r.icone}</span> {r.hora && <span className="tnum">{r.hora} · </span>}{r.rotulo}
                        </p>
                      ))}
                      {ls.map((l) => <ItemLembrete key={l.id} l={l} onMudou={reload} comPessoa />)}
                      {rs.length === 0 && ls.length === 0 && (
                        <p className="text-[12px] text-ink-muted">Nada marcado.</p>
                      )}
                    </div>
                  </section>
                )
              })}
            </div>
          </div>
        )}
    </div>
  )
}

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

/** '29/12' */
function rotuloCurto(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}

/** 'Hoje · seg 29/12', ou 'qua 31/12'. */
function rotuloCompleto(iso: string, hoje: string): string {
  const [a, m, d] = iso.split('-').map(Number)
  const semana = DIAS[new Date(a, m - 1, d).getDay()]
  const perto = rotuloDoDia(iso, hoje)
  const data = `${semana} ${rotuloCurto(iso)}`
  return perto === data ? data : `${perto} · ${data}`
}
