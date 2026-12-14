/* Planilha .xlsx de verdade, sem biblioteca.
 *
 * Existe por causa do programa de rota da LifeBox (13/12/2026): ele recebe a
 * lista de paradas num .xlsx, no modelo que a equipe já usa — e o CSV que o
 * sistema exportava tinha de ser limpo à mão antes de subir. As exportações
 * para a EQUIPE abrir continuam em CSV (`csv.ts`), que o Excel abre direto.
 *
 * Um .xlsx é um zip com meia dúzia de XML. Só texto, uma aba, célula de texto
 * embutida (`inlineStr`): é tudo que uma lista de paradas precisa, e cabe em
 * cem linhas — uma biblioteca de planilha inteira para isso pesaria mais que o
 * resto do sistema no celular de quem abre a Montagem.
 *
 * O zip vai SEM compressão (método 0, "store"): todo leitor de zip aceita, e o
 * arquivo de uma rota tem poucos KB.
 *
 * Célula com ESTILO (14/12/2026): a folha da Montagem sai no modelo da
 * planilha dela — cabeçalho preto, pedido colorido por tamanho, nota com
 * fundo laranja. Por isso a célula pode ser um objeto, com trechos de cor
 * diferente dentro dela (rich text) e estilo da célula inteira. Texto puro
 * continua sendo string, e o arquivo do programa de rota não mudou. */

/** Um pedaço de texto com cor própria dentro da mesma célula. */
export type Trecho = { texto: string; cor?: string; negrito?: boolean }

export type EstiloCelula = {
  negrito?: boolean
  /** cor da letra, RRGGBB */
  cor?: string
  /** cor de fundo, RRGGBB */
  fundo?: string
  tamanho?: number
  /** quebra de linha dentro da célula, alinhada em cima */
  quebra?: boolean
}

export type Celula =
  | string
  | number
  | { texto?: string; numero?: number; trechos?: Trecho[]; estilo?: EstiloCelula }

export type OpcoesXlsx = {
  larguras?: number[]
  /** células mescladas, "A1:F1" */
  mesclar?: string[]
  /** altura de cada linha, em pontos, pelo índice (0 = primeira). Linha com
   *  texto quebrado precisa: nem todo leitor recalcula a altura ao abrir, e
   *  o pedido de dez pratos apareceria cortado na primeira linha. */
  alturas?: (number | undefined)[]
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // caractere de controle invalida o XML e o Excel recusa o arquivo inteiro
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')

/** A1, B1 … Z1, AA1 */
function coluna(i: number): string {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

const argb = (rgb: string) => `FF${rgb.replace('#', '').toUpperCase()}`

/** Estilos usados, em ordem de aparição: o índice é o `s` da célula. O 0 é o
 *  padrão do Excel, que toda planilha tem de ter. */
class Estilos {
  private chaves: string[] = ['']
  private lista: EstiloCelula[] = [{}]

  indice(e?: EstiloCelula): number {
    if (!e) return 0
    const k = JSON.stringify([e.negrito, e.cor, e.fundo, e.tamanho, e.quebra])
    let i = this.chaves.indexOf(k)
    if (i < 0) { i = this.chaves.length; this.chaves.push(k); this.lista.push(e) }
    return i
  }

  xml(): string {
    const fonte = (e: EstiloCelula) =>
      `<font>${e.negrito ? '<b/>' : ''}<sz val="${e.tamanho ?? 11}"/>`
      + `${e.cor ? `<color rgb="${argb(e.cor)}"/>` : ''}<name val="Calibri"/></font>`
    // os dois primeiros preenchimentos são reservados pelo formato
    const fills = ['<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>',
      ...this.lista.map((e) => e.fundo
        ? `<fill><patternFill patternType="solid"><fgColor rgb="${argb(e.fundo)}"/><bgColor indexed="64"/></patternFill></fill>`
        : '<fill><patternFill patternType="none"/></fill>')]
    const xfs = this.lista.map((e, i) =>
      `<xf numFmtId="0" fontId="${i}" fillId="${i + 2}" borderId="0" xfId="0" applyFont="1"`
      + `${e.fundo ? ' applyFill="1"' : ''}${e.quebra ? ' applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>' : '/>'}`)
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + `<fonts count="${this.lista.length}">${this.lista.map(fonte).join('')}</fonts>`
      + `<fills count="${fills.length}">${fills.join('')}</fills>`
      + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      + `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`
      + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
      + '</styleSheet>'
  }
}

function celulaXml(v: Celula, ref: string, estilos: Estilos): string {
  if (v === '' || v === null || v === undefined) return ''
  if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`
  if (typeof v === 'string') return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`
  const s = estilos.indice(v.estilo)
  const attr = s ? ` s="${s}"` : ''
  if (v.numero !== undefined) return `<c r="${ref}"${attr}><v>${v.numero}</v></c>`
  if (v.trechos?.length) {
    const base = v.estilo ?? {}
    const runs = v.trechos.map((t) =>
      `<r><rPr>${(t.negrito ?? base.negrito) ? '<b/>' : ''}<sz val="${base.tamanho ?? 11}"/>`
      + `${(t.cor ?? base.cor) ? `<color rgb="${argb((t.cor ?? base.cor)!)}"/>` : ''}<rFont val="Calibri"/></rPr>`
      + `<t xml:space="preserve">${esc(t.texto)}</t></r>`).join('')
    return `<c r="${ref}"${attr} t="inlineStr"><is>${runs}</is></c>`
  }
  if (!v.texto) return s ? `<c r="${ref}"${attr}/>` : ''
  return `<c r="${ref}"${attr} t="inlineStr"><is><t xml:space="preserve">${esc(v.texto)}</t></is></c>`
}

function planilhaXml(linhas: Celula[][], opcoes: OpcoesXlsx, estilos: Estilos): string {
  const larguras = opcoes.larguras ?? []
  const cols = larguras.length
    ? `<cols>${larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : ''
  const corpo = linhas.map((l, r) =>
    `<row r="${r + 1}"${opcoes.alturas?.[r] ? ` ht="${opcoes.alturas[r]}" customHeight="1"` : ''}>`
    + `${l.map((v, c) => celulaXml(v, `${coluna(c)}${r + 1}`, estilos)).join('')}</row>`,
  ).join('')
  const mescla = opcoes.mesclar?.length
    ? `<mergeCells count="${opcoes.mesclar.length}">${opcoes.mesclar.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
    : ''
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `${cols}<sheetData>${corpo}</sheetData>${mescla}</worksheet>`
}

function arquivos(linhas: Celula[][], aba: string, opcoes: OpcoesXlsx): [string, string][] {
  // a planilha antes dos estilos: é ela que descobre quais estilos existem
  const estilos = new Estilos()
  const planilha = planilhaXml(linhas, opcoes, estilos)
  const ns = 'http://schemas.openxmlformats.org'
  return [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + `<Types xmlns="${ns}/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + '</Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + `<Relationships xmlns="${ns}/package/2006/relationships">`
      + `<Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`
      + '</Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + `<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships">`
      // nome de aba: até 31 caracteres e sem []:*?/\ — o Excel recusa o resto
      + `<sheets><sheet name="${esc(aba.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Planilha1')}" sheetId="1" r:id="rId1"/></sheets>`
      + '</workbook>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + `<Relationships xmlns="${ns}/package/2006/relationships">`
      + `<Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>`
      + `<Relationship Id="rId2" Type="${ns}/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
      + '</Relationships>'],
    ['xl/worksheets/sheet1.xml', planilha],
    ['xl/styles.xml', estilos.xml()],
  ]
}

// ------------------------------------------------------------------ zip
const TABELA_CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(b: Uint8Array): number {
  let c = 0xffffffff
  for (const x of b) c = TABELA_CRC[(c ^ x) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Zip sem compressão. Data fixa (1/1/2026): o conteúdo é o que importa. */
export function zipar(entradas: [string, Uint8Array][]): Uint8Array {
  const enc = new TextEncoder()
  const DATA = ((2026 - 1980) << 9) | (1 << 5) | 1
  const locais: Uint8Array[] = []
  const centrais: Uint8Array[] = []
  let deslocamento = 0

  for (const [nome, dados] of entradas) {
    const n = enc.encode(nome)
    const crc = crc32(dados)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)          // versão para extrair
    local.setUint16(6, 0x0800, true)      // nomes em UTF-8
    local.setUint16(8, 0, true)           // store
    local.setUint16(10, 0, true)
    local.setUint16(12, DATA, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, dados.length, true)
    local.setUint32(22, dados.length, true)
    local.setUint16(26, n.length, true)
    local.setUint16(28, 0, true)

    const central = new DataView(new ArrayBuffer(46))
    central.setUint32(0, 0x02014b50, true)
    central.setUint16(4, 20, true)
    central.setUint16(6, 20, true)
    central.setUint16(8, 0x0800, true)
    central.setUint16(10, 0, true)
    central.setUint16(12, 0, true)
    central.setUint16(14, DATA, true)
    central.setUint32(16, crc, true)
    central.setUint32(20, dados.length, true)
    central.setUint32(24, dados.length, true)
    central.setUint16(28, n.length, true)
    central.setUint32(42, deslocamento, true)

    locais.push(new Uint8Array(local.buffer), n, dados)
    centrais.push(new Uint8Array(central.buffer), n)
    deslocamento += 30 + n.length + dados.length
  }

  const tamCentral = centrais.reduce((s, b) => s + b.length, 0)
  const fim = new DataView(new ArrayBuffer(22))
  fim.setUint32(0, 0x06054b50, true)
  fim.setUint16(8, entradas.length, true)
  fim.setUint16(10, entradas.length, true)
  fim.setUint32(12, tamCentral, true)
  fim.setUint32(16, deslocamento, true)

  const partes = [...locais, ...centrais, new Uint8Array(fim.buffer)]
  const saida = new Uint8Array(partes.reduce((s, b) => s + b.length, 0))
  let p = 0
  for (const b of partes) { saida.set(b, p); p += b.length }
  return saida
}

/** Os bytes do .xlsx: uma aba. `larguras` como lista é o atalho de antes. */
export function montarXlsx(
  linhas: Celula[][], aba = 'Planilha1', opcoes: number[] | OpcoesXlsx = {},
): Uint8Array {
  const enc = new TextEncoder()
  const op = Array.isArray(opcoes) ? { larguras: opcoes } : opcoes
  return zipar(arquivos(linhas, aba, op).map(([n, x]) => [n, enc.encode(x)]))
}

/** Entrega o arquivo ao navegador. */
export function baixarXlsx(nomeArquivo: string, bytes: Uint8Array) {
  const blob = new Blob([bytes as BlobPart],
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = nomeArquivo.endsWith('.xlsx') ? nomeArquivo : `${nomeArquivo}.xlsx`
  a.click()
  URL.revokeObjectURL(a.href)
}
