import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../lib/auth'
import { hojeIso } from '../../lib/datas'
import { apenasDigitos } from '../../lib/numero'
import { useQuery } from '../../lib/useQuery'
import { ErrorState, Loading } from '../../ui/states'
import { noFuso, rotuloDoDia } from '../crm/formato'
import {
  fetchEnvios, pararRodada, salvarRitmo, salvarRotina, type Rodada, type Rotina,
} from './api'
import {
  DIAS, quandoRoda, relogioParado, resumoDaRodada, ROTINAS, STATUS_ITEM, tituloDa,
  variaveisDa, variaveisDesconhecidas, type Ritmo,
} from './formato'
import { QuemRecebePainel } from './QuemRecebe'

/* Envios automáticos pelo WhatsApp (CRM, etapa 3; documento "CRM da LifeBox",
 * bloco 3). Ref: docs/PLANO-CRM-ETAPA3.md.
 *
 * Três coisas numa tela: as rotinas (texto, dia, hora, ligada ou não), o
 * ritmo do envio e as rodadas, com o que aconteceu com cada pessoa.
 *
 * Tudo nasce desligado. O Administrador edita; a Operação vê, confere quem
 * recebe e pode parar uma rodada no meio. Quem manda é o servidor, pelo
 * relógio do n8n: a tela nunca envia nada sozinha. */

const ATUALIZAR_A_CADA_MS = 30_000

export function EnviosPage() {
  const { profile } = useAuth()
  const admin = profile?.role === 'admin'
  const { data, loading, error, reload } = useQuery(fetchEnvios, [])

  // com rodada andando, a tela acompanha sozinha
  const recarregar = useRef(reload)
  recarregar.current = reload
  const andando = data?.rodadas.some((r) => r.status === 'enviando') ?? false
  useEffect(() => {
    if (!andando) return
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') recarregar.current()
    }, ATUALIZAR_A_CADA_MS)
    return () => window.clearInterval(id)
  }, [andando])

  if (loading) return <div className="p-5"><Loading shape="rows" label="Carregando envios…" /></div>
  if (error) return <div className="p-5"><ErrorState message={error} onRetry={reload} /></div>
  if (!data) return null

  const haFila = data.rodadas.some((r) => r.status === 'enviando' && r.itens.some((i) => i.status === 'na_fila'))
  const parado = relogioParado(data.relogio, new Date(), haFila)

  return (
    <div className="p-5 flex flex-col gap-5 max-w-4xl">
      <header className="flex flex-col gap-1">
        <h1 className="text-base font-bold text-brand">📣 Envios automáticos</h1>
        <p className="text-[12.5px] text-ink-3 leading-relaxed">
          Mensagens que o sistema manda sozinho pelo WhatsApp da LifeBox. Cada pessoa recebe a
          mesma ideia escrita de um jeito diferente, uma de cada vez, e antes de cada envio o
          sistema confere se ela ainda deve receber.
        </p>
      </header>

      {parado && (
        <p role="alert" className="rounded-lg border border-danger-line bg-danger-bg px-4 py-2.5 text-[12.5px] text-danger">
          Há mensagens na fila, mas o relógio dos envios {data.relogio
            ? `não bate desde ${rotuloDoDia(noFuso(data.relogio).dia, hojeIso())} às ${noFuso(data.relogio).hora}`
            : 'ainda não foi ligado'}. Nada sai até ele voltar: avise a Nexla.
        </p>
      )}

      <section aria-label="Rotinas" className="flex flex-col gap-3">
        <h2 className="text-[13.5px] font-bold text-brand">Rotinas</h2>
        {ROTINAS.map((def) => {
          const r = data.rotinas.find((x) => x.key === def.key)
          return r ? (
            <CartaoRotina key={def.key} rotina={r} ritmo={data.ritmo} site={data.site}
              admin={admin} onMudou={reload} />
          ) : null
        })}
      </section>

      <FormRitmo ritmo={data.ritmo} site={data.site} admin={admin} onMudou={reload} />

      <section aria-label="Rodadas" className="flex flex-col gap-3">
        <h2 className="text-[13.5px] font-bold text-brand">Rodadas</h2>
        {data.rodadas.length === 0 ? (
          <p className="text-[12.5px] text-ink-3">Nenhum envio ainda. Quando uma rotina rodar, ou a equipe mandar uma cobrança, ela aparece aqui.</p>
        ) : data.rodadas.map((r) => <CartaoRodada key={r.id} rodada={r} onMudou={reload} />)}
      </section>
    </div>
  )
}

// ----------------------------------------------------------------- rotina
function CartaoRotina({ rotina, ritmo, site, admin, onMudou }: {
  rotina: Rotina; ritmo: Ritmo; site: string | null; admin: boolean; onMudou: () => void
}) {
  const def = ROTINAS.find((d) => d.key === rotina.key)!
  const [editando, setEditando] = useState(false)
  const [vendo, setVendo] = useState(false)
  const manual = rotina.key === 'cobranca'

  return (
    <article aria-label={def.titulo} className="bg-surface border border-line rounded-xl px-4 py-3 flex flex-col gap-2">
      <div className="flex items-start gap-2 flex-wrap">
        <h3 className="text-[13.5px] font-bold text-ink flex-1 min-w-0">
          <span aria-hidden>{def.icone}</span> {def.titulo}
        </h3>
        <span className={`text-[11.5px] rounded-full px-2.5 py-0.5 border ${
          manual ? 'bg-muted-bg border-line text-ink-3'
            : rotina.ativa ? 'bg-ok-bg border-ok-line text-ok' : 'bg-muted-bg border-line text-ink-3'}`}>
          {manual ? 'Manual' : rotina.ativa ? 'Ligada' : 'Desligada'}
        </span>
      </div>
      <p className="text-[12px] text-ink-3">{def.descricao}</p>
      <p className="text-[12px] text-ink-2 font-semibold">{quandoRoda(rotina.key, rotina.dias, rotina.hora)}</p>

      {editando ? (
        <FormRotina rotina={rotina} site={site} ritmo={ritmo}
          onCancelar={() => setEditando(false)}
          onSalvo={() => { setEditando(false); onMudou() }} />
      ) : (
        <p className="whitespace-pre-wrap text-[12.5px] text-ink bg-cream/60 border border-line rounded-lg px-3 py-2">
          {rotina.texto}
        </p>
      )}

      {!editando && (
        <div className="flex gap-3 flex-wrap">
          <button type="button" onClick={() => setVendo((v) => !v)} aria-expanded={vendo}
            className="text-[12px] text-brand hover:underline acao-toque">
            {vendo ? 'Esconder quem recebe' : 'Ver quem recebe agora'}
          </button>
          {admin && (
            <button type="button" onClick={() => setEditando(true)}
              className="text-[12px] text-brand hover:underline acao-toque">Editar</button>
          )}
        </div>
      )}
      {vendo && !editando && (
        <QuemRecebePainel rotina={rotina.key} ritmo={ritmo}
          comeco={rotina.key === 'cobranca' ? undefined : rotina.hora.slice(0, 5)} />
      )}
    </article>
  )
}

function FormRotina({ rotina, site, ritmo, onCancelar, onSalvo }: {
  rotina: Rotina; site: string | null; ritmo: Ritmo; onCancelar: () => void; onSalvo: () => void
}) {
  const def = ROTINAS.find((d) => d.key === rotina.key)!
  const manual = rotina.key === 'cobranca'
  const [ativa, setAtiva] = useState(rotina.ativa)
  const [dias, setDias] = useState<number[]>(rotina.dias)
  const [hora, setHora] = useState(rotina.hora.slice(0, 5))
  const [texto, setTexto] = useState(rotina.texto)
  const [erro, setErro] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const caixa = useRef<HTMLTextAreaElement>(null)

  const desconhecidas = variaveisDesconhecidas(rotina.key, texto)
  const semSite = !site && /\{link_(pedido|cardapio)\}/.test(texto)

  const inserir = (chave: string) => {
    const el = caixa.current
    const pos = el?.selectionStart ?? texto.length
    const fim = el?.selectionEnd ?? pos
    const novo = `${texto.slice(0, pos)}{${chave}}${texto.slice(fim)}`
    setTexto(novo)
    requestAnimationFrame(() => {
      el?.focus()
      const p = pos + chave.length + 2
      el?.setSelectionRange(p, p)
    })
  }

  async function salvar() {
    if (ativa && !rotina.ativa && !manual) {
      const ok = window.confirm(
        `Ligar "${def.titulo}"?\n\n${quandoRoda(rotina.key, dias, hora)}, o sistema manda sozinho `
        + 'para quem estiver na lista naquele momento: uma mensagem por vez, cada uma escrita de '
        + 'um jeito, no ritmo de envio cadastrado.')
      if (!ok) return
    }
    setOcupado(true)
    setErro(null)
    const e = await salvarRotina({ key: rotina.key, ativa: manual ? false : ativa, dias, hora, texto })
    setOcupado(false)
    if (e) setErro(e)
    else onSalvo()
  }

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      {!manual && (
        <label className="flex items-center gap-2 text-[12.5px] text-ink">
          <input type="checkbox" checked={ativa} onChange={(e) => setAtiva(e.target.checked)} />
          Ligada: o sistema manda sozinho
        </label>
      )}
      {(rotina.key === 'menu' || rotina.key === 'lembrete') && (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-[11.5px] font-semibold text-ink-2 mb-1">Dias</legend>
          <div className="flex gap-1.5 flex-wrap">
            {DIAS.map((d) => {
              const on = dias.includes(d.n)
              return (
                <button key={d.n} type="button" aria-pressed={on}
                  onClick={() => setDias(on ? dias.filter((x) => x !== d.n) : [...dias, d.n].sort())}
                  className={`rounded-lg px-2.5 py-1.5 text-[12px] border ${
                    on ? 'bg-brand border-brand text-cream font-semibold' : 'bg-surface border-line-strong text-ink-2 hover:border-brand'}`}>
                  {d.curto}
                </button>
              )
            })}
          </div>
        </fieldset>
      )}
      {!manual && (
        <div className="flex flex-col gap-1">
          <label className="flex flex-col gap-1 w-40">
            <span className="text-[11.5px] font-semibold text-ink-2">A partir das</span>
            <input type="time" value={hora} onChange={(e) => setHora(e.target.value)}
              className="border border-line-strong rounded-lg px-3 py-2 text-[13px] bg-surface-alt outline-none focus:border-brand" />
          </label>
          {hora >= ritmo.fim ? (
            <p className="text-[12px] text-danger">Os envios do dia param às {ritmo.fim}: neste horário a rotina nunca sairia.</p>
          ) : hora < ritmo.inicio ? (
            <p className="text-[12px] text-ink-3">Os envios começam às {ritmo.inicio}: a rotina sai a partir daí.</p>
          ) : null}
        </div>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-[11.5px] font-semibold text-ink-2">Mensagem</span>
        <textarea ref={caixa} value={texto} onChange={(e) => setTexto(e.target.value)} rows={6} maxLength={1000}
          aria-label={`Mensagem: ${def.titulo}`}
          className="border border-line-strong rounded-lg px-3 py-2 text-[13px] bg-surface-alt outline-none focus:border-brand leading-relaxed" />
      </label>
      <div className="flex flex-col gap-1">
        <span className="text-[11.5px] text-ink-3">Toque para pôr no texto (o sistema troca pelo dado de cada pessoa):</span>
        <div className="flex gap-1.5 flex-wrap">
          {variaveisDa(rotina.key).map((v) => (
            <button key={v.chave} type="button" onClick={() => inserir(v.chave)}
              className="rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] text-ink-2 hover:border-brand">
              {v.rotulo}
            </button>
          ))}
        </div>
      </div>
      {desconhecidas.length > 0 && (
        <p className="text-[12px] text-danger">
          Esta mensagem não conhece {desconhecidas.map((d) => `{${d}}`).join(', ')}: sairia escrito assim para o cliente.
        </p>
      )}
      {semSite && ativa && (
        <p className="text-[12px] text-danger">Preencha o endereço do site no ritmo do envio, senão o link sai vazio.</p>
      )}
      {erro && <p role="alert" className="text-[12px] text-danger">{erro}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => void salvar()}
          disabled={ocupado || desconhecidas.length > 0 || (ativa && !manual && hora >= ritmo.fim)}
          className="bg-brand hover:bg-brand-hover disabled:bg-line-strong text-cream rounded-lg px-4 py-2 text-[12.5px] font-semibold">
          {ocupado ? 'Salvando…' : 'Salvar'}
        </button>
        <button type="button" onClick={onCancelar}
          className="rounded-lg px-4 py-2 text-[12.5px] border border-line-strong text-ink-2 hover:border-brand">Cancelar</button>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------- ritmo
function FormRitmo({ ritmo, site, admin, onMudou }: {
  ritmo: Ritmo; site: string | null; admin: boolean; onMudou: () => void
}) {
  const [min, setMin] = useState(String(Math.round(ritmo.atraso_min_seg / 60)))
  const [max, setMax] = useState(String(Math.round(ritmo.atraso_max_seg / 60)))
  const [lote, setLote] = useState(String(ritmo.lote))
  const [pausa, setPausa] = useState(String(ritmo.pausa_min))
  const [inicio, setInicio] = useState(ritmo.inicio)
  const [fim, setFim] = useState(ritmo.fim)
  const [endereco, setEndereco] = useState(site ?? '')
  const [erro, setErro] = useState<string | null>(null)
  const [salvo, setSalvo] = useState(false)
  const [ocupado, setOcupado] = useState(false)

  async function salvar() {
    setOcupado(true)
    setErro(null)
    setSalvo(false)
    const e = await salvarRitmo({
      atraso_min_seg: Number(min) * 60, atraso_max_seg: Number(max) * 60,
      lote: Number(lote), pausa_min: Number(pausa), inicio, fim,
    }, endereco.trim())
    setOcupado(false)
    if (e) { setErro(e); return }
    setSalvo(true)
    onMudou()
  }

  const campo = 'border border-line-strong rounded-lg px-3 py-2 text-[13px] bg-surface-alt outline-none focus:border-brand'
  const numero = (valor: string, set: (v: string) => void, rotulo: string) => (
    <input value={valor} inputMode="numeric" aria-label={rotulo} disabled={!admin}
      onChange={(e) => { set(apenasDigitos(e.target.value)); setSalvo(false) }}
      className={`${campo} w-20 tnum disabled:opacity-70`} />
  )

  return (
    <section aria-label="Ritmo do envio" className="bg-surface border border-line rounded-xl px-4 py-3 flex flex-col gap-3">
      <h2 className="text-[13.5px] font-bold text-brand">Ritmo do envio</h2>
      <p className="text-[12px] text-ink-3 leading-relaxed">
        O WhatsApp desconfia de número que manda muitas mensagens iguais de uma vez. Por isso
        os envios saem um de cada vez, com um intervalo que muda a cada mensagem, em lotes
        com pausa entre eles, e só dentro do horário abaixo. Vale para todas as rotinas e
        para a cobrança.
      </p>
      <div className="flex flex-col gap-2 text-[12.5px] text-ink">
        <div className="flex items-center gap-2 flex-wrap">
          Entre uma mensagem e outra, de {numero(min, setMin, 'Intervalo mínimo em minutos')} a {numero(max, setMax, 'Intervalo máximo em minutos')} minutos, sorteado a cada envio.
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          Lotes de {numero(lote, setLote, 'Mensagens por lote')} mensagens, com pausa de {numero(pausa, setPausa, 'Pausa entre lotes em minutos')} minutos entre eles.
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          Só manda das
          <input type="time" value={inicio} disabled={!admin} aria-label="Começa às"
            onChange={(e) => { setInicio(e.target.value); setSalvo(false) }} className={`${campo} disabled:opacity-70`} />
          às
          <input type="time" value={fim} disabled={!admin} aria-label="Para às"
            onChange={(e) => { setFim(e.target.value); setSalvo(false) }} className={`${campo} disabled:opacity-70`} />
          (horário de Boston). O que não sair até lá, não sai mais naquele dia.
        </div>
        <label className="flex flex-col gap-1 max-w-md">
          <span className="text-[11.5px] font-semibold text-ink-2">Endereço do site (para os links das mensagens)</span>
          <div className="flex gap-2">
            <input value={endereco} disabled={!admin} aria-label="Endereço do site"
              placeholder="https://…" onChange={(e) => { setEndereco(e.target.value); setSalvo(false) }}
              className={`${campo} flex-1 min-w-0 disabled:opacity-70`} />
            {admin && endereco !== window.location.origin && (
              <button type="button" onClick={() => { setEndereco(window.location.origin); setSalvo(false) }}
                className="text-[12px] text-brand hover:underline acao-toque shrink-0">Usar este</button>
            )}
          </div>
        </label>
      </div>
      {admin && (
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => void salvar()} disabled={ocupado}
            className="bg-brand hover:bg-brand-hover disabled:bg-line-strong text-cream rounded-lg px-4 py-2 text-[12.5px] font-semibold">
            {ocupado ? 'Salvando…' : 'Salvar ritmo'}
          </button>
          {salvo && <span className="text-[12px] text-ok">✓ Salvo</span>}
          {erro && <span role="alert" className="text-[12px] text-danger">{erro}</span>}
        </div>
      )}
    </section>
  )
}

// ------------------------------------------------------------------ rodada
function CartaoRodada({ rodada: r, onMudou }: { rodada: Rodada; onMudou: () => void }) {
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const def = ROTINAS.find((d) => d.key === r.rotina)
  const resumo = resumoDaRodada(r.itens)
  const proxima = r.itens.find((i) => i.status === 'na_fila')
  const esperandoIa = !!proxima && !proxima.variacao && !proxima.variacao_falhou
  const hoje = hojeIso()

  async function parar() {
    if (!window.confirm(`Parar "${tituloDa(r.rotina)}"? Quem ainda está na fila (${resumo.fila}) não recebe. O que já saiu, saiu.`)) return
    setOcupado(true)
    setErro(null)
    const e = await pararRodada(r.id)
    setOcupado(false)
    if (e) setErro(e)
    else onMudou()
  }

  const estado = r.status === 'enviando' ? 'Enviando' : r.status === 'cancelado' ? 'Parada' : 'Concluída'

  return (
    <article aria-label={`Rodada ${tituloDa(r.rotina)} de ${r.dia}`}
      className="bg-surface border border-line rounded-xl px-4 py-3 flex flex-col gap-2">
      <div className="flex items-start gap-2 flex-wrap">
        <h3 className="text-[13px] font-bold text-ink flex-1 min-w-0">
          <span aria-hidden>{def?.icone}</span> {tituloDa(r.rotina)} · {rotuloDoDia(r.dia, hoje)}
          {r.criado_por === null ? '' : ' · mandada pela equipe'}
        </h3>
        <span className={`text-[11.5px] rounded-full px-2.5 py-0.5 border ${
          r.status === 'enviando' ? 'bg-warn-bg border-warn-line text-warn' : 'bg-muted-bg border-line text-ink-3'}`}>
          {estado}
        </span>
      </div>
      <p className="text-[12.5px] text-ink tnum">
        {resumo.total === 0 ? 'Ninguém para receber.' : <>
          {resumo.enviadas} {resumo.enviadas === 1 ? 'enviada' : 'enviadas'}
          {resumo.fila > 0 && <> · {resumo.fila} na fila</>}
          {resumo.falhas > 0 && <span className="text-danger"> · {resumo.falhas} {resumo.falhas === 1 ? 'falhou' : 'falharam'}</span>}
          {resumo.fora > 0 && <> · {resumo.fora} de fora</>}
          {resumo.naoSairam > 0 && <> · {resumo.naoSairam} não {resumo.naoSairam === 1 ? 'saiu' : 'saíram'}</>}
        </>}
      </p>
      {r.status === 'enviando' && resumo.fila > 0 && (
        <p className="text-[12px] text-ink-3">
          {esperandoIa ? 'Esperando a IA reescrever a próxima mensagem.'
            : r.proximo_em ? `Próxima a partir das ${noFuso(r.proximo_em).hora}.` : null}
        </p>
      )}
      {r.status === 'enviando' && (
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => void parar()} disabled={ocupado}
            className="text-[12px] text-danger hover:underline acao-toque">Parar envio</button>
          {erro && <span role="alert" className="text-[12px] text-danger">{erro}</span>}
        </div>
      )}
      {r.itens.length > 0 && (
        <details className="text-[12px]">
          <summary className="cursor-pointer text-brand">Ver cada pessoa</summary>
          <ul className="mt-2 flex flex-col divide-y divide-line">
            {r.itens.map((i) => {
              const nome = [i.customers?.first_name, i.customers?.last_name].filter(Boolean).join(' ')
              const falhou = i.status === 'falhou' || i.mensagem?.status === 'falhou'
              return (
                <li key={i.id} className="py-1.5 flex flex-col gap-0.5">
                  <div className="flex gap-2 flex-wrap">
                    <span className="font-semibold text-ink">{nome || 'Cliente'}</span>
                    <span className={falhou ? 'text-danger' : 'text-ink-3'}>
                      {falhou ? 'Falhou' : STATUS_ITEM[i.status]}
                      {i.enviado_em && ` · ${noFuso(i.enviado_em).hora}`}
                      {i.motivo && ` · ${i.motivo}`}
                      {falhou && i.mensagem?.error && ` · ${i.mensagem.error}`}
                      {i.status === 'enviado' && i.variacao_falhou && ' · com o texto original'}
                    </span>
                  </div>
                  {i.texto_enviado && (
                    <details>
                      <summary className="cursor-pointer text-ink-3">mensagem</summary>
                      <p className="whitespace-pre-wrap text-ink-2 bg-cream/60 rounded px-2 py-1 mt-1">{i.texto_enviado}</p>
                    </details>
                  )}
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </article>
  )
}
