import { expect, test, type Page } from '@playwright/test'
import './env'

/** Envios automáticos (CRM, etapa 3). Só LÊ: não liga rotina, não salva o
 *  ritmo e não manda cobrança. Qualquer um dos três mandaria WhatsApp para
 *  cliente de verdade, um de cada vez, pelas próximas horas. As regras de
 *  quem recebe, do ritmo e da cobrança estão provadas em
 *  supabase/tests/envios_test.sql, com o relógio rodando dentro da transação.
 *
 *  "Ver quem recebe agora" abre a primeira coluna da Semana se ela ainda não
 *  foi aberta, como a própria Semana faz ao abrir: é a mesma escrita, e
 *  idempotente. */

const PERFIS = [
  { nome: 'Administrador', admin: true, email: process.env.E2E_EMAIL, senha: process.env.E2E_SENHA },
  { nome: 'Operação', admin: false, email: process.env.E2E_OPERACAO_EMAIL, senha: process.env.E2E_OPERACAO_SENHA },
]
const cozinha = { email: process.env.E2E_COZINHA_EMAIL, senha: process.env.E2E_COZINHA_SENHA }

const ROTINAS = ['Menu da semana', 'Lembrete de escolher os pratos', 'Último dia', 'Cobrança']

async function entrar(page: Page, email: string, senha: string) {
  await page.goto('/')
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Senha').fill(senha)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.locator('#menu-lateral').waitFor({ timeout: 20_000 })
}

for (const p of PERFIS) {
  test.describe(`Envios · ${p.nome}`, () => {
    test.skip(!p.email || !p.senha, `defina as credenciais de ${p.nome} para rodar`)

    test('abre com as quatro rotinas, o ritmo e as rodadas', async ({ page }) => {
      const quebras: string[] = []
      page.on('pageerror', (e) => quebras.push(e.message))
      await entrar(page, p.email!, p.senha!)

      await page.locator('#menu-lateral').getByRole('link', { name: /Envios/ }).click()
      await expect(page.getByRole('heading', { name: /Envios automáticos/ })).toBeVisible()
      for (const r of ROTINAS) {
        const cartao = page.getByRole('article', { name: r, exact: true })
        await expect(cartao).toBeVisible()
        // todo cartão diz se está ligado; a cobrança é sempre manual
        await expect(cartao.getByText(/^(Ligada|Desligada|Manual)$/)).toBeVisible()
        // só o Administrador edita
        await expect(cartao.getByRole('button', { name: 'Editar', exact: true })).toHaveCount(p.admin ? 1 : 0)
      }

      const ritmo = page.getByRole('region', { name: 'Ritmo do envio' })
      await expect(ritmo).toBeVisible()
      await expect(ritmo.getByLabel('Intervalo mínimo em minutos')).toHaveJSProperty('disabled', !p.admin)
      await expect(ritmo.getByRole('button', { name: 'Salvar ritmo' })).toHaveCount(p.admin ? 1 : 0)
      await expect(page.getByRole('region', { name: 'Rodadas' })).toBeVisible()

      expect(quebras, 'a tela quebrou o render').toEqual([])
    })

    test('"Ver quem recebe agora" responde com a contagem, sem mandar nada', async ({ page }) => {
      await entrar(page, p.email!, p.senha!)
      await page.goto('/envios')
      const cartao = page.getByRole('article', { name: 'Menu da semana', exact: true })
      await cartao.getByRole('button', { name: 'Ver quem recebe agora' }).click()
      await expect(cartao.getByText(/\d+ (pessoa recebe|pessoas recebem)/)).toBeVisible({ timeout: 15_000 })
    })

    test('a cobrança da Semana abre a lista e fecha sem mandar', async ({ page }) => {
      await entrar(page, p.email!, p.senha!)
      await page.goto('/semana')
      await page.getByRole('heading', { name: 'Quadro por pagamento' }).waitFor({ timeout: 20_000 })
      const botao = page.getByRole('button', { name: '📲 Cobrar' })
      // o botão só existe com pedido aguardando pagamento; sem ele não há o
      // que conferir, e criar um pedido para isso seria mexer na semana dela
      test.skip(await botao.count() === 0, 'nenhum pedido aguardando pagamento nesta semana')
      await botao.click()
      const janela = page.getByRole('dialog', { name: 'Cobrar pelo WhatsApp' })
      await expect(janela.getByText(/\d+ (pessoa recebe|pessoas recebem)/)).toBeVisible({ timeout: 15_000 })
      await expect(janela.getByRole('button', { name: 'Mandar cobrança' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(janela).toHaveCount(0)
    })
  })
}

test.describe('Envios · Cozinha', () => {
  test.skip(!cozinha.email || !cozinha.senha, 'defina E2E_COZINHA_EMAIL e E2E_COZINHA_SENHA para rodar')

  test('não está no menu e a URL devolve acesso negado', async ({ page }) => {
    await entrar(page, cozinha.email!, cozinha.senha!)
    await expect(page.locator('#menu-lateral')).not.toContainText('Envios')
    await page.goto('/envios')
    await expect(page.getByText('Esta tela não é do seu perfil')).toBeVisible()
  })
})
