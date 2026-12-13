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
 * arquivo de uma rota tem poucos KB. */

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

function planilhaXml(linhas: string[][], larguras: number[]): string {
  const cols = larguras.length
    ? `<cols>${larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : ''
  const corpo = linhas.map((l, r) =>
    `<row r="${r + 1}">${l.map((v, c) => v === ''
      ? ''
      : `<c r="${coluna(c)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`).join('')}</row>`,
  ).join('')
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `${cols}<sheetData>${corpo}</sheetData></worksheet>`
}

function arquivos(linhas: string[][], aba: string, larguras: number[]): [string, string][] {
  const ns = 'http://schemas.openxmlformats.org'
  return [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + `<Types xmlns="${ns}/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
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
      + '</Relationships>'],
    ['xl/worksheets/sheet1.xml', planilhaXml(linhas, larguras)],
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

/** Os bytes do .xlsx: uma aba, só texto. */
export function montarXlsx(linhas: string[][], aba = 'Planilha1', larguras: number[] = []): Uint8Array {
  const enc = new TextEncoder()
  return zipar(arquivos(linhas, aba, larguras).map(([n, x]) => [n, enc.encode(x)]))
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
