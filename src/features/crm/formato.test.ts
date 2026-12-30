import { describe, expect, it } from 'vitest'
import {
  casaBusca, diasDaSemana, nomeDaPessoa, noFuso, passaNoFiltro, proximo, rotinasDasSemanas,
  rotuloDoDia, segundaDe, sugestoesDeData, vencido,
} from './formato'

// 2026-12-30 é uma quarta-feira
const HOJE = '2026-12-30'

describe('datas do lembrete', () => {
  it('chama de Hoje, Amanhã e Ontem perto de hoje, e pelo dia da semana no resto', () => {
    expect(rotuloDoDia('2026-12-30', HOJE)).toBe('Hoje')
    expect(rotuloDoDia('2026-12-31', HOJE)).toBe('Amanhã')
    expect(rotuloDoDia('2026-12-29', HOJE)).toBe('Ontem')
    expect(rotuloDoDia('2027-01-01', HOJE)).toBe('sex 01/01')
    expect(rotuloDoDia('2027-01-04', HOJE)).toBe('seg 04/01')
  })

  it('o próximo dia da semana é sempre DEPOIS de hoje', () => {
    expect(proximo(4, HOJE)).toBe('2026-12-31')      // quinta é amanhã
    expect(proximo(3, HOJE)).toBe('2027-01-06')      // quarta de hoje não conta
    expect(proximo(1, HOJE)).toBe('2027-01-04')
  })

  it('"até quinta eu decido" tem atalho, e os atalhos viram o ano sem tropeçar', () => {
    expect(sugestoesDeData(HOJE)).toEqual([
      { rotulo: 'Amanhã', data: '2026-12-31' },
      { rotulo: 'Quinta', data: '2026-12-31' },
      { rotulo: 'Segunda que vem', data: '2027-01-04' },
      { rotulo: 'Daqui a 2 semanas', data: '2027-01-13' },
    ])
  })

  it('a semana da agenda começa na segunda, inclusive no domingo', () => {
    expect(segundaDe(HOJE)).toBe('2026-12-28')
    expect(segundaDe('2027-01-03')).toBe('2026-12-28')   // domingo
    expect(segundaDe('2026-12-28')).toBe('2026-12-28')
    expect(diasDaSemana('2026-12-28')).toEqual([
      '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
    ])
  })

  it('vencido é dia anterior a hoje e ainda aberto', () => {
    expect(vencido('2026-12-29', HOJE)).toBe(true)
    expect(vencido('2026-12-30', HOJE)).toBe(false)
    expect(vencido('2026-12-29', HOJE, true)).toBe(false)
    expect(vencido(null, HOJE)).toBe(false)
  })
})

describe('quem é a pessoa', () => {
  it('cadastro primeiro, depois o lead, o perfil do WhatsApp e o número', () => {
    expect(nomeDaPessoa({ customers: { first_name: 'Ana', last_name: 'Silva' } })).toBe('Ana Silva')
    expect(nomeDaPessoa({ leads: { name: ' Bia ', phone_e164: '+15085550164' } })).toBe('Bia')
    expect(nomeDaPessoa({ leads: { name: null, phone_e164: '+15085550164' },
      wa_conversations: { contact_name: 'Bia WhatsApp', phone_e164: '+15085550164' } })).toBe('Bia WhatsApp')
    expect(nomeDaPessoa({ leads: { name: '', phone_e164: '+15085550164' } })).toBe('(508) 555-0164')
  })
})

describe('filtros do funil', () => {
  const base = { lembrete_id: null, lembrete_em: null, origem_conferida: true, anuncio: null }

  it('cada filtro olha uma coisa só', () => {
    expect(passaNoFiltro(base, 'sem_passo', HOJE)).toBe(true)
    expect(passaNoFiltro({ ...base, lembrete_id: 'x', lembrete_em: '2026-12-31' }, 'sem_passo', HOJE)).toBe(false)
    expect(passaNoFiltro({ ...base, lembrete_id: 'x', lembrete_em: '2026-12-29' }, 'vencido', HOJE)).toBe(true)
    expect(passaNoFiltro({ ...base, lembrete_id: 'x', lembrete_em: '2026-12-30' }, 'vencido', HOJE)).toBe(false)
    expect(passaNoFiltro({ ...base, origem_conferida: false }, 'a_conferir', HOJE)).toBe(true)
    expect(passaNoFiltro(base, 'a_conferir', HOJE)).toBe(false)
    expect(passaNoFiltro({ ...base, anuncio: { frase: 'x' } }, 'anuncio', HOJE)).toBe(true)
    expect(passaNoFiltro(base, 'anuncio', HOJE)).toBe(false)
    expect(passaNoFiltro(base, 'todos', HOJE)).toBe(true)
  })

  it('a busca ignora acento e caixa e aceita os dígitos do telefone', () => {
    expect(casaBusca('Letícia Souza', '+15085550164', 'leticia')).toBe(true)
    expect(casaBusca('Letícia Souza', '+15085550164', '0164')).toBe(true)
    expect(casaBusca('Letícia Souza', '+15085550164', 'ana')).toBe(false)
    // dois dígitos casariam com meio mundo
    expect(casaBusca('Ana', '+15085550164', '50')).toBe(false)
    expect(casaBusca(null, '+15085550164', '')).toBe(true)
  })
})

describe('rotinas da agenda', () => {
  it('o cutoff sai no fuso da operação, não no do navegador', () => {
    // 23:00 UTC de quinta é 18:00 em Boston no inverno
    expect(noFuso('2026-12-31T23:00:00+00:00')).toEqual({ dia: '2026-12-31', hora: '18:00' })
    // 02:00 UTC de sexta ainda é quinta em Boston
    expect(noFuso('2027-01-01T02:00:00+00:00')).toEqual({ dia: '2026-12-31', hora: '21:00' })
  })

  it('cada semana dá o cutoff cadastrado, a sexta dos pagamentos e o domingo da entrega', () => {
    const r = rotinasDasSemanas([{
      iso_code: '2026-W53', starts_on: '2026-12-28', ends_on: '2027-01-03',
      cutoff_at: '2027-01-01T23:00:00+00:00',
    }])
    expect(r.map((x) => [x.dia, x.hora])).toEqual([
      ['2027-01-01', '18:00'], ['2027-01-01', null], ['2027-01-03', null],
    ])
    expect(r[0].rotulo).toBe('Cutoff da W53: o link fecha')
  })

  it('os envios automáticos ligados entram na regra do relógio: só antes do fechamento', () => {
    const semana = [{
      iso_code: '2026-W53', starts_on: '2026-12-28', ends_on: '2027-01-03',
      cutoff_at: '2027-01-01T23:00:00+00:00', // sexta 18:00 em Boston
    }]
    const envios = [
      { key: 'menu', ativa: true, dias: [1], hora: '10:00:00' },
      // sábado já passou do fechamento; sexta às 19h também
      { key: 'lembrete', ativa: true, dias: [6, 3, 5], hora: '19:00:00' },
      { key: 'cobranca', ativa: true, dias: [], hora: '10:00:00' },
    ]
    const auto = (e: typeof envios) =>
      rotinasDasSemanas(semana, e).filter((x) => x.icone === '📣').map((x) => [x.dia, x.hora, x.rotulo])
    expect(auto(envios)).toEqual([
      ['2026-12-28', '10:00', 'Envio automático: menu da semana'],
      ['2026-12-30', '19:00', 'Envio automático: lembrete de escolher os pratos'],
    ])
    // ligado, o último dia toma o lugar do lembrete no dia do fechamento
    const comUltimo = [...envios.slice(0, 1),
      { key: 'lembrete', ativa: true, dias: [3, 5], hora: '11:00:00' },
      { key: 'ultimo_dia', ativa: true, dias: [], hora: '10:00:00' }]
    expect(auto(comUltimo).map((x) => [x[0], x[2]])).toEqual([
      ['2026-12-28', 'Envio automático: menu da semana'],
      ['2026-12-30', 'Envio automático: lembrete de escolher os pratos'],
      ['2027-01-01', 'Envio automático: último dia para pedir'],
    ])
    // desligada não aparece
    expect(auto([{ key: 'menu', ativa: false, dias: [1], hora: '10:00:00' }])).toEqual([])
  })
})
