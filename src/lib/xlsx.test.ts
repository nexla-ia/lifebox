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
})
