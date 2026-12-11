import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import type { Proteina } from './menusApi'

/* Catálogo › Proteínas (pedido da cliente, 11/12/2026).
 *
 * A folha de Produção pinta a linha de cada prato pela proteína, como a
 * planilha da cozinha: frango amarelo, carne azul, peixe verde, peru rosa,
 * porco laranja. Nome e cor são cadastro — mudar aqui muda a próxima folha
 * impressa, sem mexer em prato nenhum. Qual proteína cada prato tem se
 * escolhe no formulário do prato. */

async function fetchProteinas() {
  const { data, error } = await supabase.from('proteins').select('*')
    .order('position').order('label_pt')
  if (error) return { data: null, error: { message: error.message } }
  return { data: (data ?? []) as Proteina[], error: null }
}

/** "Peixes e frutos do mar" → "peixes_e_frutos_do_mar". O código é a chave
 *  que o prato guarda; o nome na tela pode mudar depois sem quebrar nada. */
const codigoDe = (nome: string) => nome
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30)

type Rascunho = { code?: string; label_pt: string; color: string | null }

/** Cor clara para começar: o número da folha tem de ler por cima dela. */
const COR_INICIAL = '#EEEEEE'

export function Proteinas({ podeEditar }: { podeEditar: boolean }) {
  const { data, loading, error, reload } = useQuery(fetchProteinas, [])
  const [editando, setEditando] = useState<Rascunho | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)

  if (loading) return <Loading shape="rows" label="Carregando proteínas…" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  const lista = data ?? []

  async function salvar(r: Rascunho) {
    const label = r.label_pt.trim()
    if (!label) { setErro('Escreva o nome da proteína.'); return }
    setSalvando(true)
    setErro(null)
    const linha = { label_pt: label, color: r.color }
    const res = r.code
      ? await supabase.from('proteins').update(linha).eq('code', r.code).select('code')
      : await (async () => {
          const code = codigoDe(label)
          if (code.length < 2) return { data: null, error: { message: 'Nome curto demais.', code: '' } }
          return supabase.from('proteins')
            .insert({ ...linha, code, position: lista.length + 1 }).select('code')
        })()
    setSalvando(false)
    if (res.error) {
      setErro(res.error.code === '23505' ? `Já existe a proteína "${label}".` : res.error.message)
      return
    }
    // RLS barra UPDATE com zero linhas e sem erro: sem conferir, a tela
    // diria que salvou
    if (!res.data || res.data.length === 0) { setErro('Sem permissão para salvar.'); return }
    setEditando(null)
    reload()
  }

  async function alternar(p: Proteina) {
    setErro(null)
    const { data: d, error: e } = await supabase.from('proteins')
      .update({ active: !p.active }).eq('code', p.code).select('code')
    if (e) { setErro(e.message); return }
    if (!d || d.length === 0) { setErro('Sem permissão para salvar.'); return }
    reload()
  }

  return (
    <section className="bg-surface border border-line rounded-xl overflow-hidden">
      <header className="px-4 py-3 border-b border-line bg-surface-alt flex items-center gap-3 flex-wrap">
        <h2 className="text-[13.5px] font-bold text-brand">Proteínas · cor da folha da cozinha</h2>
        <span className="text-[11.5px] text-ink-muted">
          a linha do prato sai com esta cor na folha de Produção · a proteína de cada prato se escolhe no prato
        </span>
        <div className="flex-1" />
        {podeEditar && !editando && (
          <button onClick={() => { setErro(null); setEditando({ label_pt: '', color: COR_INICIAL }) }}
            className="border border-brand text-brand hover:bg-cream rounded-lg px-3 py-1.5 text-[12px] font-semibold">
            ＋ Nova proteína
          </button>
        )}
      </header>

      {erro && <p role="alert" className="px-4 pt-3 text-[12.5px] text-late-text">{erro}</p>}

      {editando && !editando.code && (
        <Formulario r={editando} setR={setEditando} salvando={salvando}
          onSalvar={() => salvar(editando)} onCancelar={() => setEditando(null)} />
      )}

      <ul className="divide-y divide-line-soft">
        {lista.map((p) => editando?.code === p.code ? (
          <li key={p.code}>
            <Formulario r={editando} setR={setEditando} salvando={salvando}
              onSalvar={() => salvar(editando)} onCancelar={() => setEditando(null)} />
          </li>
        ) : (
          <li key={p.code} className={`px-4 py-2 flex items-center gap-3 ${p.active ? '' : 'opacity-55'}`}>
            <span aria-hidden className="w-16 h-6 rounded border border-black/15 shrink-0"
              style={{ backgroundColor: p.color ?? '#FFFFFF' }} />
            <span className="text-[12.5px] text-ink flex-1">
              {p.label_pt}
              {!p.color && <span className="text-ink-muted"> · sem cor</span>}
              {!p.active && <span className="text-ink-muted"> · desativada</span>}
            </span>
            {podeEditar && (
              <>
                <button onClick={() => { setErro(null); setEditando({ code: p.code, label_pt: p.label_pt, color: p.color }) }}
                  aria-label={`Editar proteína ${p.label_pt}`}
                  className="text-[12px] text-brand-mid hover:underline acao-toque">Editar</button>
                <button onClick={() => alternar(p)}
                  aria-label={`${p.active ? 'Desativar' : 'Ativar'} proteína ${p.label_pt}`}
                  className="text-[12px] text-ink-3 hover:underline acao-toque">
                  {p.active ? 'Desativar' : 'Ativar'}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Formulario({
  r, setR, salvando, onSalvar, onCancelar,
}: {
  r: Rascunho; setR: (r: Rascunho) => void; salvando: boolean
  onSalvar: () => void; onCancelar: () => void
}) {
  return (
    <form className="px-4 py-3 flex items-center gap-3 flex-wrap bg-cream/40"
      onSubmit={(e) => { e.preventDefault(); onSalvar() }}>
      <input value={r.label_pt} aria-label="Nome da proteína" placeholder="Nome (ex.: Frango)"
        onChange={(e) => setR({ ...r, label_pt: e.target.value })} maxLength={40}
        className="border border-line rounded-lg px-3 py-1.5 text-[16px] md:text-[12.5px] min-w-0 flex-1" />
      <label className="flex items-center gap-2 text-[12px] text-ink-2">
        Cor
        <input type="color" aria-label="Cor da linha" disabled={r.color === null}
          value={r.color ?? '#FFFFFF'} onChange={(e) => setR({ ...r, color: e.target.value.toUpperCase() })}
          className="w-12 h-8 border border-line rounded cursor-pointer disabled:opacity-40" />
      </label>
      <label className="flex items-center gap-1.5 text-[12px] text-ink-2">
        <input type="checkbox" checked={r.color === null}
          onChange={(e) => setR({ ...r, color: e.target.checked ? null : COR_INICIAL })} />
        sem cor
      </label>
      <button type="submit" disabled={salvando}
        className="bg-brand hover:bg-brand-hover text-cream rounded-lg px-4 py-1.5 text-[12px] font-semibold disabled:opacity-50">
        {salvando ? 'Salvando…' : 'Salvar'}
      </button>
      <button type="button" onClick={onCancelar}
        className="text-[12px] text-ink-3 hover:underline acao-toque">Cancelar</button>
    </form>
  )
}
