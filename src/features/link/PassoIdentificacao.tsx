import { useEffect, useRef, useState } from 'react'
import { money } from '../../lib/supabase'
import { formatarTelefone, normalizarTelefone } from '../../lib/telefone'
import { apenasDigitos } from '../../lib/numero'
import { normalizarZip } from '../../lib/zip'
import {
  consultarZipAtendido, enderecoCozinha, identificar, type CatalogoLink, type Identificacao,
} from './api'
import { type Idioma, type Textos } from './i18n'
import { Aviso, BotaoPrincipal, Campo, Grupo, inputCls } from './ui'

/* Passo 1 · telas 6e (número conhecido), 6g (primeira vez), 6f (validação de
 * área) e 6m (já tem pedido na semana).
 *
 * O WhatsApp vem primeiro de propósito (§9.7): é ele que cruza a pessoa com o
 * cadastro e com a conversa. Normalizado em E.164 aqui e conferido de novo no
 * servidor — errar o telefone não dá erro visível, cria cliente duplicado e faz
 * a automação não achar o pedido de quem mandou o comprovante.
 *
 * Quem responde "entregamos aí?" é `zip_codes`, por fn_link_zip (§6.1). A
 * consulta ao api.zippopotam.us do resto do sistema NÃO entra aqui: ela serve
 * para a equipe preencher cadastro, e numa página pública seria uma dependência
 * externa no caminho de fechar pedido. A cidade vem da nossa tabela. */

export type DadosCliente = {
  telefone: string           // E.164, já normalizado
  /** §6.6 · reunião de 22/09/2026: quem retira não paga delivery, e não
   *  precisa estar em ZIP atendido — o endereço deixa de ser obrigatório. */
  fulfillment: 'delivery' | 'pickup'
  first_name: string
  last_name: string
  street_address: string
  zip_code: string
  city: string
  delivery_notes: string
  payment_method_id: string
  conhecido: boolean
}

export const CLIENTE_VAZIO: DadosCliente = {
  telefone: '', fulfillment: 'delivery', first_name: '', last_name: '', street_address: '',
  zip_code: '', city: '', delivery_notes: '', payment_method_id: '',
  conhecido: false,
}

type EstadoZip =
  | { estado: 'vazio' }
  | { estado: 'conferindo' }
  | { estado: 'atende'; city: string; rota: string; minimo?: number | null }
  | { estado: 'fora' }

export function PassoIdentificacao({
  t, catalogo, dados, setDados, onAvancar, onPedidoExistente, jaTemPedido,
}: {
  t: Textos
  lang: Idioma
  catalogo: CatalogoLink
  dados: DadosCliente
  /** aceita atualizador: a conferência do ZIP grava DEPOIS de uma ida ao
   *  servidor, e `{...dados}` capturado no render de antes desfaria o que a
   *  pessoa digitou enquanto a resposta vinha */
  setDados: (d: DadosCliente | ((p: DadosCliente) => DadosCliente)) => void
  jaTemPedido: boolean
  onAvancar: () => void
  onPedidoExistente: (p: NonNullable<Identificacao['pedidos']>) => void
}) {
  const [bruto, setBruto] = useState(dados.telefone ? formatarTelefone(dados.telefone) : '')
  const [buscando, setBuscando] = useState(false)
  const [erroTel, setErroTel] = useState<string | null>(null)
  const [zip, setZip] = useState<EstadoZip>(
    dados.zip_code && dados.city
      ? { estado: 'atende', city: dados.city, rota: '' }
      : { estado: 'vazio' },
  )
  const [editandoEndereco, setEditandoEndereco] = useState(!dados.conhecido)
  const ultimoTel = useRef<string>(dados.telefone)
  const zipConferido = useRef<string>('')

  /** Identifica assim que o número fica válido — a pessoa não deve ter de
   *  apertar nada para o "Olá, {nome}" aparecer (tela 6e). */
  useEffect(() => {
    const e164 = normalizarTelefone(bruto)
    if (!e164) {
      if (bruto.replace(/\D/g, '').length >= 10) setErroTel(t.erroTelefone)
      else setErroTel(null)
      return
    }
    setErroTel(null)
    if (e164 === ultimoTel.current) return
    ultimoTel.current = e164

    let cancelado = false
    setBuscando(true)
    void identificar(e164).then(({ data, error }) => {
      if (cancelado) return
      setBuscando(false)
      if (error || !data) {
        setErroTel(error?.code === 'LB429' ? t.erroLimite : t.erroGenerico)
        return
      }
      // ter pedido na semana não interrompe mais o fluxo: a tela mostra o que
      // já existe e a pessoa decide fazer outro (reunião de 22/09/2026)
      onPedidoExistente(data.pedidos ?? [])

      if (data.conhecido) {
        // mesmo motivo do ZIP: a identificação também volta do servidor, e a
        // pessoa pode ter escolhido a forma de pagamento enquanto ela vinha
        setDados((p) => ({
          ...p, telefone: e164, conhecido: true,
          first_name: data.first_name ?? '',
          last_name: data.last_name ?? '',
          street_address: data.street_address ?? '',
          zip_code: data.zip_code ?? '',
          city: data.city ?? '',
          delivery_notes: data.delivery_notes ?? '',
        }))
        // Cadastro sem rua ou sem ZIP abre os campos. O resumo "Entregar em…",
        // que é onde mora o "Alterar endereço", só aparece com rua: fechado,
        // a tela pedia endereço e ZIP sem ter onde digitar (áudio da cliente,
        // 30/12/2026).
        setEditandoEndereco(!(data.street_address?.trim() && normalizarZip(data.zip_code ?? '')))
        if (data.zip_code) void conferirZip(data.zip_code, false)
      } else {
        setDados((p) => ({
          ...CLIENTE_VAZIO, telefone: e164, fulfillment: p.fulfillment,
          payment_method_id: p.payment_method_id,
        }))
        setEditandoEndereco(true)
        setZip({ estado: 'vazio' })
      }
    })
    return () => { cancelado = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bruto])

  async function conferirZip(valor: string, gravarCidade = true) {
    const z = normalizarZip(valor)
    if (!z) { setZip({ estado: 'vazio' }); return }
    setZip({ estado: 'conferindo' })
    const { data } = await consultarZipAtendido(z)
    // ZIP do cadastro que deixou de ser atendido: abre os campos para a
    // pessoa trocar, senão a pendência "fora da área" ficava sem saída
    if (!data?.atende) { setZip({ estado: 'fora' }); setEditandoEndereco(true); return }
    setZip({
      estado: 'atende', city: data.city ?? '', rota: data.rota ?? '',
      minimo: data.min_order_cents ?? null,
    })
    // ATUALIZADOR, não `{...dados}`: entre digitar o ZIP e a resposta chegar
    // passam algumas centenas de milissegundos, e nesse tempo a pessoa está
    // digitando o endereço. Com o objeto capturado no render de antes, a
    // resposta do ZIP devolvia o endereço ao que era — a pessoa via o que
    // acabou de escrever desaparecer. Antes isso quase não acontecia porque a
    // conferência só rodava ao sair do campo; agora roda durante a digitação.
    if (gravarCidade) {
      setDados((p) => ({ ...p, zip_code: z, city: data.city ?? '' }))
    }
  }

  /* Confere o ZIP ASSIM QUE ELE TEM 5 DÍGITOS, não só quando o campo perde o
   * foco. Medido no navegador em 09/11/2026, com o relato da cliente:
   *
   *   a pessoa digita 01702, toca no botão "Escolher plano" — que está
   *   apagado — e NADA acontece. Clicar num botão desabilitado não tira o
   *   foco do campo, então o `onBlur` nunca dispara, a conferência nunca
   *   roda, a cidade fica vazia e não há mensagem nenhuma na tela.
   *
   * Era um beco sem saída: a cliente só conseguiu seguir trocando para
   * retirada. O `onBlur` fica, para quem sai do campo com menos de 5 dígitos.
   *
   * O debounce de 500ms é para não consultar a cada tecla — o `fn_link_zip`
   * tem limite por IP, e em rede de celular o IP é compartilhado. */
  useEffect(() => {
    if (retira || !editandoEndereco) return
    const z = normalizarZip(dados.zip_code)
    if (!z) return
    if (zip.estado === 'atende' && dados.zip_code === zipConferido.current) return
    const timer = setTimeout(() => {
      zipConferido.current = z
      void conferirZip(z)
    }, 500)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dados.zip_code, dados.fulfillment, editandoEndereco])

  const retira = dados.fulfillment === 'pickup'
  const enderecoRetirada = enderecoCozinha(catalogo.kitchen_address)
  // a cidade é da tabela quando o ZIP atendido trouxe uma; só aí o campo é
  // somente-leitura
  const cidadeDaTabela = zip.estado === 'atende' && zip.city !== ''
  // quem retira não precisa de endereço: o pedido não vai para rota nenhuma
  const enderecoOk = retira
    || (zip.estado === 'atende' && dados.street_address.trim() !== '')
  const podeAvancar =
    Boolean(normalizarTelefone(dados.telefone)) &&
    dados.first_name.trim() !== '' &&
    enderecoOk &&
    !buscando

  /** O QUE FALTA para continuar.
   *
   *  Sem isto o botão fica apagado e a tela não diz nada — foi assim que a
   *  cliente travou com o ZIP 01702: endereço preenchido, cidade vazia, botão
   *  morto e nenhuma mensagem. Ela só saiu trocando para retirada.
   *
   *  A lista é só do que a PESSOA pode resolver. "Conferindo" entra porque
   *  esperar com explicação é diferente de esperar sem. */
  const pendencias: string[] = []
  if (!normalizarTelefone(dados.telefone)) pendencias.push(t.faltaTelefone)
  if (dados.first_name.trim() === '') pendencias.push(t.faltaNome)
  if (!retira) {
    if (dados.street_address.trim() === '') pendencias.push(t.faltaEndereco)
    if (zip.estado === 'vazio') pendencias.push(t.faltaZip)
    else if (zip.estado === 'conferindo') pendencias.push(t.faltaZipConferir)
    else if (zip.estado === 'fora') pendencias.push(t.faltaZipFora)
  }
  const listaPendencias = pendencias.length > 1
    ? `${pendencias.slice(0, -1).join(', ')} ${t.eConj} ${pendencias[pendencias.length - 1]}`
    : pendencias[0]

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-[19px] font-bold text-brand">{t.p1Titulo}</h1>

      <Campo label={t.whatsapp} ajuda={t.whatsappAjuda} obrigatorio>
        <input value={bruto} onChange={(e) => setBruto(e.target.value)}
          inputMode="tel" autoComplete="tel" placeholder="(617) 555-0142"
          className={inputCls} />
      </Campo>
      {erroTel && <Aviso tom="danger">{erroTel}</Aviso>}
      {buscando && <div className="text-[12px] text-ink-muted">{t.verificando}</div>}

      {dados.conhecido && (
        <Aviso tom="ok">
          <strong>{t.ola}, {dados.first_name}! 👋</strong> {t.encontramos}
          {!retira && !editandoEndereco && dados.street_address && (
            <div className="mt-1.5">
              {t.entregaEm} {dados.street_address}
              {dados.city && `, ${dados.city}`} {dados.zip_code}
              <button onClick={() => setEditandoEndereco(true)}
                className="ml-2 underline font-semibold">
                {t.alterarEndereco}
              </button>
            </div>
          )}
        </Aviso>
      )}

      {/* em retirada não se pede endereço, então prometer que ele será usado
          para conferir a área seria pedir dado sem motivo */}
      {normalizarTelefone(dados.telefone) && !dados.conhecido && !buscando && !retira && (
        <Aviso tom="info">
          <strong>{t.primeiraVez} 👋</strong> {t.primeiraVezAjuda}
        </Aviso>
      )}

      {normalizarTelefone(dados.telefone) && !buscando && (
        <>
          <div className="grid sm:grid-cols-2 gap-3">
            <Campo label={t.nome} obrigatorio>
              <input value={dados.first_name} autoComplete="given-name"
                onChange={(e) => setDados({ ...dados, first_name: e.target.value })}
                className={inputCls} />
            </Campo>
            <Campo label={t.sobrenome}>
              <input value={dados.last_name} autoComplete="family-name"
                onChange={(e) => setDados({ ...dados, last_name: e.target.value })}
                className={inputCls} />
            </Campo>
          </div>

          <Grupo label={t.comoReceber}>
            {(['delivery', 'pickup'] as const).map((f) => (
              <button key={f} onClick={() => setDados({ ...dados, fulfillment: f })}
                aria-pressed={dados.fulfillment === f}
                aria-label={f === 'delivery' ? t.entrega : t.retirada}
                className={`flex-1 min-w-36 rounded-lg px-4 py-2.5 text-[13px] border text-left ${
                  dados.fulfillment === f
                    ? 'bg-leaf-bg border-brand text-ink font-semibold'
                    : 'bg-surface border-line-strong text-ink-2 hover:border-brand'}`}>
                <span className="block">{f === 'delivery' ? t.entrega : t.retirada}</span>
                <span className="block text-[11px] font-normal text-ink-3">
                  {f === 'delivery' ? t.entregaAjuda : t.retiradaAjuda}
                </span>
              </button>
            ))}
          </Grupo>

          {/* §6.6 quem retira não precisa de endereço nem de ZIP atendido */}
          {retira && (catalogo.pickup_window || enderecoRetirada) && (
            <Aviso tom="info">
              {/* o endereço da cozinha é cadastro (pedido da cliente, 16/12/2026) */}
              {enderecoRetirada && (
                <div>
                  📍 <strong>{t.enderecoRetirada}:</strong> {enderecoRetirada}{' '}
                  ({t.cozinhaCentral})
                </div>
              )}
              {catalogo.pickup_window && (
                <div>
                  🏠 <strong>{t.janelaRetirada}:</strong>{' '}
                  {catalogo.pickup_window.start}–{catalogo.pickup_window.end}
                </div>
              )}
            </Aviso>
          )}

          {!retira && editandoEndereco && (
            <>
              <Campo label={t.endereco} obrigatorio>
                <input value={dados.street_address} autoComplete="street-address"
                  onChange={(e) => setDados({ ...dados, street_address: e.target.value })}
                  placeholder="66 Shirley Ave" className={inputCls} />
              </Campo>
              <div className="grid grid-cols-2 gap-3">
                <Campo label={t.zip} obrigatorio>
                  <input value={dados.zip_code} inputMode="numeric" autoComplete="postal-code"
                    maxLength={5}
                    onChange={(e) => setDados({
                      ...dados, zip_code: apenasDigitos(e.target.value),
                    })}
                    onBlur={(e) => void conferirZip(e.target.value)}
                    placeholder="02151" className={inputCls} />
                </Campo>
                {/* A cidade vem de `zip_codes` quando a tabela a tem. Quando
                    NÃO tem, o campo fica editável em vez de travado: um ZIP
                    cadastrado sem cidade deixava um campo vazio que não
                    aceitava digitação, e a pessoa não tinha como seguir nem
                    como saber por quê. */}
                <Campo label={t.cidade}>
                  <input value={dados.city}
                    readOnly={cidadeDaTabela}
                    autoComplete="address-level2"
                    onChange={(e) => setDados({ ...dados, city: e.target.value })}
                    className={`${inputCls} ${
                      cidadeDaTabela ? 'bg-muted-bg text-ink-3' : ''}`} />
                </Campo>
              </div>
            </>
          )}

          {/* ZIP atendido mas sem cidade na tabela: diz para escrever, em vez
              de deixar um campo vazio sem explicação */}
          {!retira && editandoEndereco && zip.estado === 'atende' && zip.city === '' && (
            <Aviso tom="info">{t.cidadeManual}</Aviso>
          )}

          {!retira && zip.estado === 'conferindo' && (
            <div className="text-[12px] text-ink-muted">{t.verificando}</div>
          )}
          {!retira && zip.estado === 'atende' && (
            <Aviso tom="ok">
              ✅ <strong>{t.entregamos}</strong>
              {zip.rota && <> · {zip.rota}</>}
              {/* O mínimo aparece AQUI, antes de escolher prato. Descobrir no
                  botão final que faltam $20 depois de montar o pedido inteiro
                  é o jeito mais rápido de perder o pedido. */}
              {zip.minimo != null && (
                <div className="mt-1 font-semibold">
                  {t.pedidoMinimo.replace('{valor}', money(zip.minimo))}
                </div>
              )}
            </Aviso>
          )}
          {!retira && zip.estado === 'fora' && (
            <Aviso tom="danger">
              ❌ <strong>{t.naoEntregamos}</strong>
              <div className="mt-1">{t.naoEntregamosAjuda}</div>
              <div className="mt-1.5 font-semibold">💚 {t.pedidoBloqueado}</div>
            </Aviso>
          )}

          {!retira && <Campo label={`${t.notas} (${t.opcional})`}>
            <input value={dados.delivery_notes}
              onChange={(e) => setDados({ ...dados, delivery_notes: e.target.value })}
              className={inputCls} />
          </Campo>}

        </>
      )}

      {normalizarTelefone(dados.telefone) && !podeAvancar && !buscando
        && listaPendencias && (
        <p className="text-[12px] text-late-text font-semibold">
          {t.faltaPreencher} {listaPendencias}.
        </p>
      )}

      <BotaoPrincipal onClick={onAvancar} disabled={!podeAvancar}>
        {jaTemPedido ? t.outroPedido : t.escolherPlano}
      </BotaoPrincipal>
    </div>
  )
}
