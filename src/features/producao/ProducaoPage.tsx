import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { baixarCSV, montarCSV } from '../../lib/csv'
import { useQuery } from '../../lib/useQuery'
import { EmptyState, ErrorState, Loading } from '../../ui/states'
import {
  agrupar, fetchMatriz, fetchProducao,
  type CelulaMatriz, type Producao, type Proteina,
} from './api'
import { dataDoDia } from '../../lib/datas'
import { NavegadorSemana, useSemanaDaUrl } from '../semana/navegacao'

/* Tela 9.3 · Produção da cozinha. Ref: protótipo 3a, 3b, 3c, 3d.
 *
 * Duas visões: a agregada é o número que vai para a bancada; a matriz
 * reproduz a aba MENU ## da planilha, para conferência item a item.
 *
 * O perfil Cozinha só vê a agregada, em alto contraste e sem valores,
 * contatos ou endereços (§3). A matriz mostra nome de cliente, então nem
 * aparece para ela — e se tentasse, a RLS devolveria vazio.
 *
 * Adicionais não entram aqui: saem do estoque, não da produção (§5.4). A view
 * v_production já filtra item_type='dish'. */

const CATEGORIAS: Record<string, string> = {
  classico: 'Menu Clássico',
  brasileiro: 'Menu Brasileiro',
  breakfast: 'Breakfast',
}

/* As cores são as mesmas da folha de Montagem (reunião de 22/09/2026), e é de
 * propósito que sejam: quem conta na bancada é quem monta a sacola depois, e
 * duas convenções de cor na mesma cozinha viram nenhuma.
 *
 *   Large  alaranjado · Small  preto · Menu Brasileiro  verde
 *
 * Aqui o verde vale para o bloco inteiro, e não sob condição: na Montagem ele
 * marca a mistura dentro de UM pedido; aqui a folha já vem separada por menu,
 * e o bloco é a própria divisão. */
/** A folha da semana em CSV, na MESMA ordem da impressa.
 *
 *  Uma coluna por tamanho, mais o total: é o formato que a planilha de compra
 *  usa. Ordem diferente entre o papel e o arquivo faria a conferência virar
 *  caça ao prato, que é justamente o que a ordem do menu resolveu. */
function producaoCSV(
  grupos: ReturnType<typeof agrupar>, tamanhos: string[],
): string {
  const linhas: unknown[][] = []
  for (const g of grupos) {
    for (const i of g.itens) {
      linhas.push([
        CATEGORIAS[g.categoria] ?? g.categoria,
        i.prato,
        ...tamanhos.map((t) => i.porTamanho[t] ?? 0),
        i.total,
      ])
    }
    linhas.push([CATEGORIAS[g.categoria] ?? g.categoria, 'TOTAL',
                 ...tamanhos.map((t) => g.totais[t] ?? 0), g.total])
  }
  return montarCSV(['Menu', 'Prato', ...tamanhos, 'Total'], linhas)
}

// Medium azul, como na planilha da cliente (14/12/2026)
const corDoTamanho = (t: string) =>
  t === 'L' ? 'text-late-text' : t === 'M' ? 'text-info' : 'text-ink'
const ehBrasileiro = (categoria: string) => categoria === 'brasileiro'

/* Texto verde sozinho não se vê de longe, e a folha é lida de pé, a um braço
 * de distância, sob a luz da cozinha. A LINHA inteira recebe o fundo: é o que
 * dá para enxergar de relance, que é como a folha é usada. */
const LINHA_BR = 'bg-leaf-bg'

/* Fundo da linha pela PROTEÍNA (pedido da cliente, 11/12/2026), como na
 * planilha da cozinha: frango amarelo, carne azul, mar verde, peru rosa,
 * porco laranja. A cor é cadastro (Catálogo › Proteínas), não código.
 * O Menu Brasileiro fica com o verde dele — é a convenção da Montagem, e a
 * planilha dela também não pinta o brasileiro por proteína. */
const fundoProteina = (categoria: string, p: Proteina | null) =>
  !ehBrasileiro(categoria) && p ? { backgroundColor: p.cor } : undefined

export function ProducaoPage() {
  const { profile } = useAuth()
  const ehCozinha = profile?.role === 'cozinha'
  const [visao, setVisao] = useState<'agregada' | 'matriz'>('agregada')

  // a semana mora na URL e volta no tempo (14/12/2026) — semana/navegacao.tsx
  const semana = useSemanaDaUrl()
  const s = semana.semana
  const weekId = s?.id

  if (semana.loading) return <div className="p-5"><Loading shape="blocks" label="Carregando a semana…" /></div>
  if (semana.error) return <div className="p-5"><ErrorState message={semana.error} onRetry={semana.retry} /></div>

  if (!s || !weekId) {
    return (
      <div className="p-5">
        <EmptyState icon="📋" title="Nenhuma semana aberta ainda"
          body="A semana abre sozinha na segunda-feira. A contagem aparece aqui conforme os pedidos entrarem." />
      </div>
    )
  }

  return (
    <div className={`p-5 print:p-0 flex flex-col gap-4 print:gap-2 ${ehCozinha ? 'bg-white min-h-screen' : ''}`}>
      {/* O cabeçalho da tela não vai para o papel (botões), e com ele ia
          embora a semana: a folha saía sem dizer de que semana era. */}
      <h1 className="hidden print:block text-[13pt] font-extrabold text-black">
        PRODUÇÃO {s.iso_code.replace(/^\d+-/, '')}
        <span className="font-semibold text-[10pt]">
          {' · entrega domingo '}{dataDoDia(s.ends_on)}
        </span>
      </h1>
      <header className="flex items-center gap-3 flex-wrap print:hidden">
        <h1 className={ehCozinha
          ? 'text-[26px] font-extrabold text-black tracking-tight'
          : 'text-base font-bold text-brand'}>
          {ehCozinha ? `PRODUÇÃO — ${s.iso_code.replace(/^\d+-/, '')}` : 'Produção da cozinha'}
        </h1>
        <NavegadorSemana navegacao={semana.navegacao} escuro={ehCozinha}>
          {!ehCozinha && (
            <span className="bg-surface border border-line rounded-lg px-3 py-1 text-[12.5px] text-ink-2">
              <strong className="text-brand">{s.iso_code.replace(/^\d+-/, '')}</strong>
              {' · entrega dom '}
              {dataDoDia(s.ends_on)}
            </span>
          )}
          {ehCozinha && (
            <span className="text-[14px] text-black/70 px-1">
              entrega domingo {dataDoDia(s.ends_on)}
            </span>
          )}
        </NavegadorSemana>

        {!ehCozinha && (
          <div className="flex bg-surface border border-line rounded-lg p-0.5 gap-0.5">
            {(['agregada', 'matriz'] as const).map((v) => (
              <button key={v} onClick={() => setVisao(v)}
                className={`rounded-md px-3.5 py-1 text-[12px] capitalize ${
                  visao === v ? 'bg-brand text-cream font-semibold' : 'text-ink-2 hover:bg-cream'}`}>
                {v}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1" />
        {/* mesma aba, não `_blank`: cada impressão deixava uma aba aberta,
            e o Voltar da página de etiquetas desfaz a navegação */}
        <Link to={`/etiquetas/marmitas?semana=${weekId}`}
          className={ehCozinha
            ? 'border-2 border-black text-black rounded-lg px-4 py-2 text-[13px] font-bold'
            : 'border border-brand text-brand hover:bg-cream rounded-lg px-4 py-2 text-[12.5px] font-semibold'}>
          🏷️ Etiquetas das marmitas
        </Link>
        <button onClick={() => window.print()}
          className={ehCozinha
            ? 'bg-black text-white rounded-lg px-4 py-2 text-[13px] font-bold'
            : 'bg-brand hover:bg-brand-hover text-cream rounded-lg px-4 py-2 text-[12.5px] font-semibold'}>
          Imprimir folha
        </button>
      </header>

      {visao === 'agregada' || ehCozinha
        ? <Agregada weekId={weekId} ehCozinha={ehCozinha} iso={s.iso_code} />
        : <Matriz weekId={weekId} />}
    </div>
  )
}

function Agregada({ weekId, ehCozinha, iso }: {
  weekId: string; ehCozinha: boolean
  /** só para nomear o arquivo exportado */
  iso: string
}) {
  const { data, loading, error, reload } = useQuery(() => fetchProducao(weekId), [weekId])
  // só os tamanhos que aparecem nesta semana, na ordem do catálogo
  const tamanhos = useMemo(() => {
    const usados = new Set((data?.linhas ?? []).map((l) => l.size_code).filter(Boolean))
    return (data?.tamanhos ?? []).filter((t) => usados.has(t))
  }, [data])

  const grupos = useMemo(
    () => agrupar(data?.linhas ?? [], tamanhos), [data, tamanhos])

  if (loading) return <Loading shape="blocks" label="Somando as seleções da semana…" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const totalItens = grupos.reduce((s, g) => s + g.total, 0)
  const recontagem = (data.linhas ?? []).filter((l) => l.has_post_cutoff)

  if (totalItens === 0) {
    return (
      <section className={ehCozinha ? '' : 'bg-surface border border-line rounded-xl'}>
        <EmptyState
          icon="✓"
          title="Semana aberta, ainda sem pratos selecionados"
          body="A contagem aparece aqui sozinha conforme os pedidos entrarem na Semana. Tudo certo — só é cedo."
        />
      </section>
    )
  }

  return (
    <>
      <div className="flex gap-2 flex-wrap items-center print:hidden">
        <Chip ehCozinha={ehCozinha}>
          <strong>{totalItens} itens</strong> na semana
        </Chip>
        {grupos.map((g) => (
          <Chip key={g.categoria} ehCozinha={ehCozinha}>
            {CATEGORIAS[g.categoria] ?? g.categoria}: <strong>{g.total}</strong>
          </Chip>
        ))}
        <div className="flex-1" />
        {/* A folha impressa resolve a bancada; o CSV resolve a compra. Quem vai
            ao mercado precisa somar por prato numa planilha, e até aqui copiava
            da tela à mão. */}
        <button
          onClick={() => baixarCSV(`lifebox-producao-${iso}`,
                                   producaoCSV(grupos, tamanhos))}
          className={ehCozinha
            ? 'border-2 border-black text-black rounded-lg px-3 py-1.5 text-[12px] font-bold'
            : 'bg-surface border border-line-strong hover:border-brand text-ink-2 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold'}>
          Exportar CSV
        </button>
      </div>

      {/* §6.8 pedia as restrições no topo da folha. A cliente tirou
          (11/12/2026): são notas do ESCRITÓRIO — o que a pessoa não come, para
          a equipe escolher os pratos por ela —, e na folha da bancada só
          ocupavam espaço. Ficam na tela de quem monta o pedido; não vão para
          o papel nem para o perfil Cozinha. */}
      {data.notas.length > 0 && !ehCozinha && (
        <div className="print:hidden"><Notas notas={data.notas} ehCozinha={false} /></div>
      )}

      {/* §4: pedido lançado depois de quinta muda a contagem já impressa */}
      {recontagem.length > 0 && (
        <div className={`print:hidden ${ehCozinha
          ? 'bg-warn-bg border-2 border-warn-strong rounded-lg px-4 py-2.5 text-[14px] font-semibold text-warn'
          : 'bg-warn-bg border border-warn-line rounded-lg px-4 py-2.5 text-[12.5px] text-warn'}`}>
          {/* "já estão somados" (relato da cliente, 18/12/2026): a frase antiga não
              dizia se o +2 estava dentro do número da tabela ou se era para somar
              à mão. Está dentro — v_production soma todos os pedidos ativos. */}
          ⏰ <strong>Recontagem pós-cutoff.</strong> Entraram pedidos depois do fechamento:{' '}
          {recontagem.map((l) => `${l.dish_name_pt} (${l.size_code}) +${l.qty_post_cutoff}`)
            .join(' · ')}.{' '}
          <strong>Já estão somados nos números abaixo.</strong> Se a folha foi impressa antes
          deles, reimprima.
        </div>
      )}
      {/* A recontagem pós-cutoff NÃO vai para o papel, nem em uma linha
          (pedido da cliente, 11/12/2026: "atrapalha a cozinha"). Os números
          impressos já somam esses pedidos; comparar com folha antiga é
          trabalho do escritório, e se faz na tela. */}

      {/* UMA FOLHA (pedido da cliente, 11/12/2026). No papel a largura cai
          abaixo do `md`, e os três blocos saíam um embaixo do outro, com as
          linhas altas da tela: duas páginas. Impresso, o clássico ocupa a
          largura toda e breakfast e brasileiro vão lado a lado embaixo — a
          arrumação da planilha dela —, com linha compacta. */}
      <div className="grid md:grid-cols-3 print:grid-cols-2 gap-3 print:gap-2 items-start">
        {grupos.map((g) => (
          <div key={g.categoria}
            className={g.categoria === 'classico' ? 'print:col-span-2' : ''}>
            <Bloco titulo={CATEGORIAS[g.categoria] ?? g.categoria}
              grupo={g} tamanhos={tamanhos} ehCozinha={ehCozinha} />
          </div>
        ))}
      </div>

      {/* A legenda vai JUNTO, e também no papel: a folha impressa sai da mão de
          quem conhece a convenção e vai parar na bancada. Sem ela a cor vira
          enfeite — ou pior, cada um inventa um significado. */}
      <LegendaProteinas grupos={grupos} ehCozinha={ehCozinha} />
      <p className={`text-[11.5px] print:text-[8.5pt] flex gap-3 flex-wrap ${
        ehCozinha ? 'text-black/70' : 'text-ink-muted'}`}>
        <span><strong className="text-late-text">Large</strong> alaranjado</span>
        {tamanhos.includes('M') && <span><strong className="text-info">Medium</strong> azul</span>}
        <span><strong className={ehCozinha ? 'text-black' : 'text-ink'}>Small</strong> preto</span>
        <span><strong className="text-leaf">Menu Brasileiro</strong> verde</span>
        <span className="print:hidden">— as mesmas cores da folha de Montagem.</span>
      </p>

      <p className={`text-[11.5px] print:hidden ${ehCozinha ? 'text-black/60' : 'text-ink-muted'}`}>
        Detox e sucos não entram na folha — saem do estoque, não da produção.
      </p>
    </>
  )
}

function Bloco({
  titulo, grupo, tamanhos, ehCozinha,
}: {
  titulo: string
  grupo: ReturnType<typeof agrupar>[number]
  tamanhos: string[]
  ehCozinha: boolean
}) {
  if (ehCozinha) {
    return (
      <div className="border-2 border-black rounded-lg overflow-hidden break-inside-avoid">
        <div className={`flex justify-between items-center px-3.5 py-2.5 print:py-1 ${
          ehBrasileiro(grupo.categoria) ? 'bg-leaf' : 'bg-black'}`}>
          <span className="text-[14px] font-extrabold tracking-wide text-white uppercase">{titulo}</span>
          <span className="text-[12px] font-bold text-lime">{grupo.total}</span>
        </div>
        <table className="w-full">
          <thead>
            <tr>
              <th className="text-left text-[10px] font-extrabold text-black/70 px-3 py-1.5 border-b-2 border-black">PRATO</th>
              {tamanhos.map((t) => (
                <th key={t} className="w-12 text-center text-[10px] font-extrabold text-black/70 py-1.5 border-b-2 border-black">{t}</th>
              ))}
              <th className="w-14 text-center text-[10px] font-extrabold text-black/70 py-1.5 border-b-2 border-black">TOT</th>
            </tr>
          </thead>
          <tbody>
            {grupo.itens.map((i) => (
              <tr key={i.prato} className={ehBrasileiro(grupo.categoria) ? LINHA_BR : ''}
                style={fundoProteina(grupo.categoria, i.proteina)}>
                <td className={`px-3 py-2 print:py-0.5 border-b border-black/25 text-[14.5px] print:text-[9.5pt] font-semibold leading-tight ${
                  ehBrasileiro(grupo.categoria) ? 'text-leaf' : 'text-black'}`}>
                  {i.prato}
                </td>
                {tamanhos.map((t) => (
                  <td key={t} className={`text-center py-2 print:py-0.5 border-b border-black/25 text-[17px] print:text-[11pt] font-extrabold tnum ${
                    (i.porTamanho[t] ?? 0) === 0 ? 'text-black/30' : corDoTamanho(t)}`}>
                    {i.porTamanho[t] ?? 0}
                  </td>
                ))}
                <td className="text-center py-2 print:py-0.5 border-b border-black/25 text-[17px] print:text-[11pt] font-extrabold text-black bg-black/[0.06] tnum">
                  {i.total}
                </td>
              </tr>
            ))}
            <tr>
              <td className="px-3 py-2 print:py-0.5 text-[13px] print:text-[9pt] font-extrabold text-black bg-black/10">TOTAL</td>
              {tamanhos.map((t) => (
                <td key={t} className={`text-center py-2 print:py-0.5 text-[17px] print:text-[11pt] font-extrabold bg-black/10 tnum ${
                  corDoTamanho(t)}`}>
                  {grupo.totais[t] ?? 0}
                </td>
              ))}
              <td className="text-center py-2 print:py-0.5 text-[17px] print:text-[11pt] font-extrabold text-black bg-black/10 tnum">{grupo.total}</td>
            </tr>
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <div className="bg-surface border border-line rounded-xl overflow-hidden break-inside-avoid">
      <div className={`flex justify-between items-center px-3.5 py-2.5 print:py-1 border-b border-line ${
        ehBrasileiro(grupo.categoria) ? 'bg-leaf-bg border-leaf-line' : 'bg-surface-alt'}`}>
        <span className={`text-[13.5px] font-bold ${
          ehBrasileiro(grupo.categoria) ? 'text-leaf' : 'text-brand'}`}>{titulo}</span>
        <span className="bg-muted-bg text-ink-3 rounded-full px-2 py-0.5 text-[11px] font-semibold tnum">
          {tamanhos.map((t) => `${t} ${grupo.totais[t] ?? 0}`).join(' · ')}
        </span>
      </div>
      <table className="w-full text-[12.5px] print:text-[9.5pt]">
        <thead>
          <tr className="text-[10px] uppercase tracking-wide text-ink-muted">
            <th className="text-left font-semibold px-3 py-1.5 border-b border-line-soft">Prato</th>
            {tamanhos.map((t) => (
              <th key={t} className="w-11 text-center font-semibold py-1.5 border-b border-line-soft">{t}</th>
            ))}
            <th className="w-12 text-center font-semibold py-1.5 border-b border-line-soft">Total</th>
          </tr>
        </thead>
        <tbody>
          {grupo.itens.map((i) => (
            <tr key={i.prato} className={`hover:bg-cream/60 ${
              ehBrasileiro(grupo.categoria) ? LINHA_BR : ''}`}
              style={fundoProteina(grupo.categoria, i.proteina)}>
              <td className={`px-3 py-1.5 print:py-0.5 border-b border-line-soft ${
                ehBrasileiro(grupo.categoria) ? 'text-leaf font-semibold' : 'text-ink'}`}>
                {i.prato}
              </td>
              {tamanhos.map((t) => (
                <td key={t} className={`text-center py-1.5 print:py-0.5 border-b border-line-soft tnum font-semibold ${
                  (i.porTamanho[t] ?? 0) === 0 ? 'text-line-strong' : corDoTamanho(t)}`}>
                  {i.porTamanho[t] ?? 0}
                </td>
              ))}
              <td className="text-center py-1.5 print:py-0.5 border-b border-line-soft font-bold text-brand tnum">
                {i.total}
              </td>
            </tr>
          ))}
          <tr className="bg-surface-alt">
            <td className="px-3 py-1.5 print:py-0.5 font-bold text-brand">Total</td>
            {tamanhos.map((t) => (
              <td key={t} className="text-center py-1.5 font-bold text-brand tnum">{grupo.totais[t] ?? 0}</td>
            ))}
            <td className="text-center py-1.5 font-bold text-brand tnum">{grupo.total}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

/** Legenda das proteínas QUE ESTÃO na folha, na ordem do cadastro. Sem ela a
 *  cor vira enfeite — e a folha impressa vai parar na mão de quem não sabe a
 *  convenção. */
function LegendaProteinas({
  grupos, ehCozinha,
}: { grupos: ReturnType<typeof agrupar>; ehCozinha: boolean }) {
  const vistas = new Map<string, Proteina>()
  for (const g of grupos) {
    if (ehBrasileiro(g.categoria)) continue
    for (const i of g.itens) if (i.proteina) vistas.set(i.proteina.label, i.proteina)
  }
  const lista = [...vistas.values()].sort((a, b) => a.posicao - b.posicao)
  if (lista.length === 0) return null
  return (
    <p className={`text-[11.5px] print:text-[8.5pt] flex gap-2 flex-wrap items-center ${
      ehCozinha ? 'text-black' : 'text-ink-2'}`}>
      {lista.map((p) => (
        <span key={p.label} style={{ backgroundColor: p.cor }}
          className="border border-black/20 rounded px-2 py-0.5 print:py-0">
          {p.label}
        </span>
      ))}
    </p>
  )
}

function Notas({
  notas, ehCozinha,
}: { notas: Producao['notas']; ehCozinha: boolean }) {
  return (
    <div className={`print:py-1 print:gap-x-3 print:gap-y-0 print:text-[9pt] ${ehCozinha
      ? 'border-2 border-black rounded-lg px-4 py-3 flex gap-4 flex-wrap items-baseline'
      : 'bg-surface border-2 border-warn-strong rounded-xl px-4 py-3 flex gap-4 flex-wrap items-baseline'}`}>
      <span className={ehCozinha
        ? 'text-[12px] font-extrabold tracking-wide text-black'
        : 'text-[11px] font-bold uppercase tracking-wide text-warn'}>
        🔪 KITCHEN NOTES
      </span>
      {notas.map((n) => (
        <span key={n.order_id} className={`print:text-[9pt] ${ehCozinha ? 'text-[14.5px] text-black' : 'text-[13px] text-ink'}`}>
          <strong>{n.customer_label}</strong> — {n.kitchen_notes}
        </span>
      ))}
    </div>
  )
}

/** Matriz prato × cliente (tela 3b). Só Admin e Operação. */
function Matriz({ weekId }: { weekId: string }) {
  const { data, loading, error, reload } = useQuery(() => fetchMatriz(weekId), [weekId])

  const { clientes, pratos, celulas, categoriaDoPrato } = useMemo(() => {
    const cs = [...new Set((data ?? []).map((c) => c.cliente))].sort()
    const ps = [...new Set((data ?? []).map((c) => c.prato))].sort()
    const mapa = new Map<string, CelulaMatriz>()
    for (const c of data ?? []) {
      const k = `${c.prato}|${c.cliente}`
      const antes = mapa.get(k)
      // Somar S com L na mesma célula apaga o tamanho, e colorir pelo primeiro
      // que chegou mostraria uma cor que não corresponde ao número. Sem
      // tamanho definido, a célula fica na cor neutra.
      mapa.set(k, antes
        ? { ...antes, qty: antes.qty + c.qty,
            size_code: antes.size_code === c.size_code ? antes.size_code : null }
        : c)
    }
    const cats = new Map<string, string>()
    for (const c of data ?? []) if (c.category) cats.set(c.prato, c.category)
    return { clientes: cs, pratos: ps, celulas: mapa, categoriaDoPrato: cats }
  }, [data])

  if (loading) return <Loading shape="rows" label="Montando a matriz…" />
  if (error) return <ErrorState message={error} onRetry={reload} />

  if (clientes.length === 0) {
    return (
      <section className="bg-surface border border-line rounded-xl">
        <EmptyState icon="📋" title="Nenhum pedido com pratos nesta semana"
          body="A matriz reproduz a aba MENU ## da planilha, para conferir item a item." />
      </section>
    )
  }

  const totalCliente = (cli: string) =>
    pratos.reduce((s, p) => s + (celulas.get(`${p}|${cli}`)?.qty ?? 0), 0)
  const totalPrato = (p: string) =>
    clientes.reduce((s, c) => s + (celulas.get(`${p}|${c}`)?.qty ?? 0), 0)
  const posCutoff = (cli: string) =>
    (data ?? []).some((c) => c.cliente === cli && c.post_cutoff)

  return (
    <section className="bg-surface border border-line rounded-xl overflow-x-auto">
      <table className="text-[12px] w-max min-w-full">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 bg-surface-alt text-left text-[10px] uppercase tracking-wide text-ink-muted font-semibold px-3.5 py-2 border-b border-line border-r border-line min-w-56">
              Prato · PT
            </th>
            {clientes.map((c) => (
              <th key={c} className={`text-center px-2 py-1.5 border-b border-line min-w-20 ${
                posCutoff(c) ? 'bg-late-bg' : 'bg-surface-alt'}`}>
                <div className={`text-[11px] font-bold ${posCutoff(c) ? 'text-late-text' : 'text-ink'}`}>
                  {c}
                </div>
                {posCutoff(c) && <div className="text-[9px] font-bold text-late-text">pós-cutoff</div>}
              </th>
            ))}
            <th className="text-center text-[10px] uppercase text-ink-muted font-semibold px-3 py-2 border-b border-line border-l border-line-soft bg-surface-alt">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {pratos.map((p) => {
            const br = categoriaDoPrato.get(p) === 'brasileiro'
            return (
            <tr key={p} className={`hover:bg-cream/60 ${br ? LINHA_BR : ''}`}>
              {/* a primeira coluna é grudada e tem fundo próprio; sem repetir
                  o verde nela, a linha aparece cortada ao rolar de lado */}
              <td className={`sticky left-0 z-10 px-3.5 py-1.5 border-b border-line-soft border-r border-line-soft whitespace-nowrap ${
                br ? 'bg-leaf-bg text-leaf font-semibold' : 'bg-surface text-ink'}`}>
                {p}
              </td>
              {clientes.map((c) => {
                const cel = celulas.get(`${p}|${c}`)
                const q = cel?.qty ?? 0
                return (
                  <td key={c} className={`text-center py-1.5 border-b border-line-soft tnum ${
                    q ? `${corDoTamanho(cel?.size_code ?? '')} font-semibold` : 'text-line-strong'
                  } ${posCutoff(c) ? 'bg-late-bg/50' : ''}`}>
                    {q || '·'}
                  </td>
                )
              })}
              <td className="text-center py-1.5 border-b border-line-soft border-l border-line-soft font-bold text-brand tnum">
                {totalPrato(p)}
              </td>
            </tr>
            )
          })}
          <tr className="bg-surface-alt">
            <td className="sticky left-0 z-10 bg-surface-alt px-3.5 py-2 font-bold text-brand border-r border-line-soft whitespace-nowrap">
              Total do cliente
            </td>
            {clientes.map((c) => (
              <td key={c} className="text-center py-2 font-bold text-brand tnum">{totalCliente(c)}</td>
            ))}
            <td className="text-center py-2 font-bold text-brand border-l border-line-soft tnum">
              {pratos.reduce((s, p) => s + totalPrato(p), 0)}
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  )
}

const Chip = ({ ehCozinha, children }: { ehCozinha: boolean; children: React.ReactNode }) => (
  <span className={ehCozinha
    ? 'border-2 border-black rounded-lg px-3 py-1.5 text-[13px] text-black'
    : 'bg-surface border border-line rounded-lg px-3 py-1.5 text-[12.5px] text-ink-2'}>
    {children}
  </span>
)
