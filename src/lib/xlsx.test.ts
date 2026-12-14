import { describe, expect, it } from 'vitest'
import { crc32, montarXlsx } from './xlsx'

const texto = (b: Uint8Array) => new TextDecoder().decode(b)

describe('xlsx sem biblioteca', () => {
  it('CRC-32 do valor de referência', () => {
    // o "check value" do CRC-32: errar aqui e todo leitor de zip recusa o arquivo
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('é um zip com as partes que o Excel exige', () => {
    const b = montarXlsx([['COZINHA', 'TELEFONE']], 'Boston')
    expect([...b.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04])
    const t = texto(b)
    for (const parte of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml']) {
      expect(t).toContain(parte)
    }
    expect(t).toContain('name="Boston"')
  })

  it('escapa o que quebraria o XML, e não escreve célula vazia', () => {
    const t = texto(montarXlsx([['A & B <apt 3>', '', 'Sá "x"']]))
    expect(t).toContain('A &amp; B &lt;apt 3&gt;')
    expect(t).toContain('Sá &quot;x&quot;')
    expect(t).not.toContain('r="B1"')
    expect(t).toContain('r="C1"')
  })

  it('estilo da célula, cor dentro da célula, número e mescla', () => {
    const t = texto(montarXlsx([
      [{ texto: 'BOSTON', estilo: { negrito: true } }],
      [{ texto: 'Nº', estilo: { negrito: true, cor: 'FFFFFF', fundo: '000000' } }, 3,
       { trechos: [{ texto: '5 MEALS LARGE', cor: 'FF6D01', negrito: true }, { texto: '\n1  Salmão' }],
         estilo: { quebra: true } }],
    ], 'Boston', { larguras: [5], mesclar: ['A1:F1'] }))
    expect(t).toContain('xl/styles.xml')
    expect(t).toContain('<fgColor rgb="FF000000"/>')
    expect(t).toContain('<color rgb="FFFF6D01"/>')
    expect(t).toContain('<c r="B2"><v>3</v></c>')
    expect(t).toContain('<mergeCell ref="A1:F1"/>')
    expect(t).toContain('wrapText="1"')
  })

  it('o mesmo estilo não se repete na tabela de estilos', () => {
    const t = texto(montarXlsx([[{ texto: 'a', estilo: { negrito: true } }, { texto: 'b', estilo: { negrito: true } }]]))
    expect(t).toContain('<cellXfs count="2">')
  })
})
