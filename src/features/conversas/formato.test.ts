import { describe, expect, it } from 'vitest'
import {
  caminhoDoAnexo, casaBusca, diaDe, nomeDaConversa, quandoNaLista, rotuloDoDia, tipoDoAnexo,
} from './formato'

// 30/12/2026, 10h em Boston (15h UTC)
const AGORA = new Date('2026-12-30T15:00:00Z')

describe('quandoNaLista', () => {
  it('hoje mostra a hora de Boston', () => {
    expect(quandoNaLista('2026-12-30T14:05:00Z', AGORA)).toBe('09:05')
  })
  it('o dia é o de Boston, não o UTC', () => {
    // 01:30 UTC do dia 30 ainda é a noite do dia 29 em Boston
    expect(quandoNaLista('2026-12-30T01:30:00Z', AGORA)).toBe('ontem')
  })
  it('na semana, o dia; antes, a data', () => {
    expect(quandoNaLista('2026-12-27T15:00:00Z', AGORA)).toBe('dom')
    expect(quandoNaLista('2026-12-20T15:00:00Z', AGORA)).toBe('20/12')
  })
  it('sem mensagem, nada', () => {
    expect(quandoNaLista(null, AGORA)).toBe('')
  })
})

describe('rotuloDoDia', () => {
  it('hoje, ontem e o resto com o dia da semana', () => {
    expect(rotuloDoDia('2026-12-30', AGORA)).toBe('Hoje')
    expect(rotuloDoDia('2026-12-29', AGORA)).toBe('Ontem')
    expect(rotuloDoDia('2026-12-26', AGORA)).toBe('sáb, 26/12')
  })
  it('outro ano leva o ano', () => {
    expect(rotuloDoDia('2025-12-26', AGORA)).toBe('sex, 26/12/2025')
  })
  it('diaDe agrupa pelo fuso da operação', () => {
    expect(diaDe('2026-12-30T01:30:00Z')).toBe('2026-12-29')
  })
})

describe('nome e busca', () => {
  const lead = { phone_e164: '+15085550164', contact_name: 'Ana Souza', customers: null }
  const cliente = {
    phone_e164: '+15085550164', contact_name: '🌸',
    customers: { first_name: 'Ana', last_name: 'Souza' },
  }
  it('o cadastro vence o nome do perfil', () => {
    expect(nomeDaConversa(cliente)).toBe('Ana Souza')
    expect(nomeDaConversa(lead)).toBe('Ana Souza')
  })
  it('sem nome nenhum, o número formatado', () => {
    expect(nomeDaConversa({ ...lead, contact_name: ' ' })).toBe('(508) 555-0164')
  })
  it('busca sem acento, por palavras e por dígitos', () => {
    expect(casaBusca({ ...lead, contact_name: 'Letícia Ramos' }, 'leticia')).toBe(true)
    expect(casaBusca(lead, 'souza ana')).toBe(true)
    expect(casaBusca(lead, '508 555')).toBe(true)
    expect(casaBusca(lead, 'maria')).toBe(false)
    expect(casaBusca(cliente, 'ana')).toBe(true)
  })
})

describe('anexo', () => {
  it('só foto e PDF', () => {
    expect(tipoDoAnexo('image/jpeg')).toBe('image')
    expect(tipoDoAnexo('application/pdf')).toBe('document')
    expect(tipoDoAnexo('image/gif')).toBeNull()
    expect(tipoDoAnexo('application/zip')).toBeNull()
  })
  it('o caminho fica na pasta da conversa e sem acento', () => {
    expect(caminhoDoAnexo('c1', 'Cardápio Semana 1.pdf', 5)).toBe('c1/5-cardapio-semana-1.pdf')
    expect(caminhoDoAnexo('c1', '***', 5)).toBe('c1/5-arquivo')
  })
})
