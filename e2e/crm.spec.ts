import { expect, test, type Page } from '@playwright/test'
import './env'

/** CRM, etapa 2: Agenda e o funil da Semana (leads sem compra e Reativação).
 *  Só LÊ: não grava nada no banco da cliente.
 *
 *  Criar, concluir e apagar lembrete, conferir origem e a conta da Reativação
 *  estão provados em supabase/tests/crm_test.sql, com a Operação e a Cozinha
 *  chamando cada função. Aqui não: o lembrete é preso a uma pessoa, e a única
 *  pessoa que o e2e alcança no banco dela é cliente de verdade, que veria o
 *  lembrete de teste aparecer na ficha e na Agenda da equipe. */

const PERFIS = [
  { nome: 'Administrador', email: process.env.E2E_EMAIL, senha: process.env.E2E_SENHA },
  { nome: 'Operação', email: process.env.E2E_OPERACAO_EMAIL, senha: process.env.E2E_OPERACAO_SENHA },
]
const cozinha = { email: process.env.E2E_COZINHA_EMAIL, senha: process.env.E2E_COZINHA_SENHA }

async function entrar(page: Page, email: string, senha: string) {
  await page.goto('/')
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Senha').fill(senha)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.locator('#menu-lateral').waitFor({ timeout: 20_000 })
}

for (const p of PERFIS) {
  test.describe(`CRM · ${p.nome}`, () => {
    test.skip(!p.email || !p.senha, `defina as credenciais de ${p.nome} para rodar`)

    test('a Agenda abre na semana de hoje, com os sete dias, e a semana mora na URL', async ({ page }) => {
      const quebras: string[] = []
      page.on('pageerror', (e) => quebras.push(e.message))
      await entrar(page, p.email!, p.senha!)

      await page.locator('#menu-lateral').getByRole('link', { name: /Agenda/ }).click()
      await expect(page.getByRole('heading', { name: 'Agenda', level: 1 })).toBeVisible()
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 })
      await expect(page.getByRole('region', { name: /^Dia / })).toHaveCount(7)
      await expect(page.getByRole('region', { name: 'Dia Hoje' })).toBeVisible()

      // voltar uma semana vai para a URL e sobrevive ao F5
      await page.getByRole('button', { name: 'Semana anterior' }).click()
      await expect(page).toHaveURL(/semana=\d{4}-\d{2}-\d{2}/)
      await page.reload()
      await expect(page.getByRole('region', { name: /^Dia / })).toHaveCount(7)
      await expect(page.getByRole('region', { name: 'Dia Hoje' })).toHaveCount(0)
      await page.getByRole('button', { name: 'Voltar para esta semana' }).click()
      await expect(page).not.toHaveURL(/semana=/)

      expect(quebras, 'a tela quebrou o render').toEqual([])
    })

    test('a Semana mostra quem ainda não pediu, e a aba do funil mora na URL', async ({ page }) => {
      const quebras: string[] = []
      page.on('pageerror', (e) => quebras.push(e.message))
      await entrar(page, p.email!, p.senha!)
      await page.goto('/semana')

      const funil = page.getByRole('region', { name: 'Leads e reativação' })
      await expect(funil).toBeVisible({ timeout: 20_000 })
      const abas = funil.getByRole('navigation', { name: 'Abas do funil' })
      await expect(abas.getByRole('button', { name: /Leads sem compra \(\d+\)/ })).toBeVisible()

      await abas.getByRole('button', { name: /Reativação \(\d+\)/ }).click()
      await expect(page).toHaveURL(/funil=reativacao/)
      await page.reload()
      await expect(page.getByRole('region', { name: 'Leads e reativação' })
        .getByRole('button', { name: /Reativação \(\d+\)/ })).toHaveAttribute('aria-current', 'page')

      expect(quebras, 'a tela quebrou o render').toEqual([])
    })
  })
}

test.describe('CRM · Cozinha', () => {
  test.skip(!cozinha.email || !cozinha.senha, 'defina E2E_COZINHA_EMAIL e E2E_COZINHA_SENHA para rodar')

  test('a Agenda não está no menu e a URL devolve acesso negado', async ({ page }) => {
    await entrar(page, cozinha.email!, cozinha.senha!)
    await expect(page.locator('#menu-lateral')).not.toContainText('Agenda')
    await page.goto('/agenda')
    await expect(page.getByText('Esta tela não é do seu perfil')).toBeVisible()
  })
})
