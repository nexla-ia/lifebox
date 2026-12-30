import { expect, test, type Page } from '@playwright/test'
import './env'

/** Caixa de conversas (CRM, etapa 1). Só LÊ: não grava nada no banco da
 *  cliente.
 *
 *  Assumir, devolver, finalizar e responder não estão aqui de propósito. A
 *  conversa só nasce pelo n8n (fn_wa_receber é da service_role), então o e2e
 *  não tem como montar uma de teste — e mexer numa conversa de verdade seria
 *  tirar um cliente da Dani ou responder a ele. Essas regras estão provadas em
 *  supabase/tests/conversas_test.sql, com a Operação chamando cada função.
 *
 *  O botão de ligar e desligar a Dani também não é clicado: ligaria a IA para
 *  os clientes de verdade. O teste confere que ele está lá, para os dois
 *  perfis, dizendo o contrário do estado. */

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
  test.describe(`Conversas · ${p.nome}`, () => {
    test.skip(!p.email || !p.senha, `defina as credenciais de ${p.nome} para rodar`)

    test('abre a caixa com as três abas e o estado da Dani', async ({ page }) => {
      const quebras: string[] = []
      page.on('pageerror', (e) => quebras.push(e.message))
      await entrar(page, p.email!, p.senha!)

      await expect(page.locator('#menu-lateral')).toContainText('Conversas')
      await page.locator('#menu-lateral').getByRole('link', { name: /Conversas/ }).click()
      await expect(page.getByRole('heading', { name: 'Conversas' })).toBeVisible()
      const selo = page.getByText(/^🤖 Dani (ligada|desligada)$/)
      await expect(selo).toBeVisible()
      // exact: "Desligar a Dani" contém "ligar a Dani", e o nome casa por substring
      const acao = (await selo.textContent())?.includes('desligada') ? 'Ligar a Dani' : 'Desligar a Dani'
      await expect(page.getByRole('button', { name: acao, exact: true })).toBeVisible()

      const abas = page.getByRole('navigation', { name: 'Abas da caixa' })
      for (const aba of ['Recepção', 'Em atendimento', 'Finalizadas']) {
        await expect(abas.getByRole('button', { name: new RegExp(`^${aba}`) })).toBeVisible()
      }

      // a aba mora na URL: recarregar volta para ela
      await abas.getByRole('button', { name: /^Finalizadas/ }).click()
      await expect(page).toHaveURL(/aba=finalizada/)
      await page.reload()
      await expect(abas.getByRole('button', { name: /^Finalizadas/ })).toHaveAttribute('aria-current', 'page')

      expect(quebras, 'a tela quebrou o render').toEqual([])
    })

    test('"Abrir conversa" de quem não tem conversa explica em vez de ficar em branco',
      async ({ page }) => {
        await entrar(page, p.email!, p.senha!)
        // id que não existe: o caminho de "sem conversa" sem tocar em cliente real
        await page.goto('/conversas?cliente=00000000-0000-0000-0000-000000000000')
        await expect(page.getByText('Ainda não há conversa com este cliente')).toBeVisible()
      })
  })
}

test.describe('Conversas · Cozinha', () => {
  test.skip(!cozinha.email || !cozinha.senha, 'defina E2E_COZINHA_EMAIL e E2E_COZINHA_SENHA para rodar')

  test('não está no menu e a URL devolve acesso negado', async ({ page }) => {
    await entrar(page, cozinha.email!, cozinha.senha!)
    await expect(page.locator('#menu-lateral')).not.toContainText('Conversas')
    await page.goto('/conversas')
    await expect(page.getByText('Esta tela não é do seu perfil')).toBeVisible()
  })
})
