import { expect, test, type Page } from '@playwright/test'
import './env'
import {
  criarFixturePedido, criarPedidoDireto, lerItensProducao, limparFixturePedido, limparPorMarca,
} from './supabaseTest'

/** Cancelar pedido pela ficha e Skip/Cancelamento pela ficha do cliente
 *  (relato da cliente, 08/12/2026: não achava onde "excluir" pedido nem onde
 *  dar Skip).
 *
 *  Confere o EFEITO, não o clique: o pedido cancelado sai do quadro e da
 *  produção, e o status sobrevive a recarregar a tela. Mede diferença na
 *  produção — a semana é da cliente e tem pedido dela. */

const email = process.env.E2E_EMAIL
const senha = process.env.E2E_SENHA
const marca = Date.now().toString().slice(-6)

let fx: Awaited<ReturnType<typeof criarFixturePedido>> = null
let producaoAntes = 0

async function entrar(page: Page, destino: string) {
  await page.goto('/')
  await page.getByLabel('E-mail').fill(email!)
  await page.getByLabel('Senha').fill(senha!)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/overview|semana/, { timeout: 20_000 })
  await page.goto(destino)
}

const cartoes = (page: Page) =>
  page.locator('section').filter({ hasText: 'Quadro por pagamento' })
    .getByRole('button', { name: `Abrir pedido de Cliente ${marca}` })

/** `logado`: reabrir a ficha com a sessão já aberta. Entrar de novo faz o
 *  app redirecionar no meio do clique, e o botão some antes de ser clicado. */
async function abrirFicha(page: Page, logado = false) {
  if (logado) await page.goto('/clientes')
  else await entrar(page, '/clientes')
  await page.getByLabel('Buscar cliente').fill(`Cliente ${marca}`)
  await page.getByRole('row').filter({ hasText: `Cliente ${marca}` })
    .getByRole('button', { name: 'Abrir ficha' }).click()
  await expect(page.getByText('Status da semana')).toBeVisible({ timeout: 20_000 })
}

test.describe('cancelar pedido e status da semana', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')

  test.beforeAll(async () => {
    producaoAntes = await lerItensProducao()
    fx = await criarFixturePedido(marca)
    // DOIS pedidos da mesma pessoa: o quadro lia só o primeiro, pelo atalho
    // `customer_weeks.order_id`, e o segundo sumia da tela
    await criarPedidoDireto(fx!, 10, 5)
    await criarPedidoDireto(fx!, 10, 5)
  })
  test.afterAll(async () => {
    if (fx) await limparFixturePedido(marca, fx.telefone)
    else await limparPorMarca(marca)
  })

  test('os dois pedidos da mesma pessoa aparecem no quadro', async ({ page }) => {
    await entrar(page, '/semana')
    await expect(cartoes(page)).toHaveCount(2, { timeout: 20_000 })
    expect(await lerItensProducao()).toBe(producaoAntes + 30)
  })

  test('cancelar pela ficha tira o pedido do quadro e da produção', async ({ page }) => {
    await entrar(page, '/semana')
    await expect(cartoes(page)).toHaveCount(2, { timeout: 20_000 })

    page.once('dialog', (d) => d.accept())
    await cartoes(page).first().click()
    await page.getByRole('button', { name: 'Cancelar pedido' }).click()
    await expect(page.getByText('CANCELADO', { exact: true })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText(/ainda tem outro pedido ativo/)).toBeVisible()
    // cancelado não oferece mais avanço de pagamento nem cancelar de novo
    await expect(page.getByRole('button', { name: 'Cancelar pedido' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /→/ })).toHaveCount(0)

    await page.getByRole('button', { name: '‹ Semana' }).click()
    await expect(cartoes(page)).toHaveCount(1, { timeout: 20_000 })
    expect(await lerItensProducao()).toBe(producaoAntes + 15)

    // o último: agora a pessoa vira Cancelamento e sai do quadro
    page.once('dialog', (d) => d.accept())
    await cartoes(page).first().click()
    await page.getByRole('button', { name: 'Cancelar pedido' }).click()
    await expect(page.getByText(/fica como Cancelamento/)).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: '‹ Semana' }).click()
    await expect(cartoes(page)).toHaveCount(0, { timeout: 20_000 })
    await expect(page.getByText(new RegExp(`Cancelamento Cliente ${marca}`))).toBeVisible()
    expect(await lerItensProducao()).toBe(producaoAntes)
  })

  test('Skip na ficha do cliente, e sobrevive ao recarregar', async ({ page }) => {
    await abrirFicha(page)
    const semanas = page.locator('section').filter({ hasText: 'Status da semana' })
      .getByRole('listitem')
    const atual = semanas.nth(0)
    const proxima = semanas.nth(1)

    // a corrente teve pedido cancelado: está em Cancelamento, e não "desfaz"
    await expect(atual.getByRole('button', { name: /Marcar Cancelamento/ }))
      .toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 })
    await expect(atual.getByRole('button', { name: 'Desfazer' })).toHaveCount(0)

    // o cancelamento abriu Follow-up na próxima (§6.4). Skip por cima, e o
    // Desfazer devolve o Follow-up em vez de apagar o lembrete de chamar
    await expect(proxima.getByText('🟠 Follow-up')).toBeVisible()
    await proxima.getByRole('button', { name: /Marcar Skip/ }).click()
    await expect(proxima.getByRole('button', { name: /Marcar Skip/ }))
      .toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 })
    await proxima.getByRole('button', { name: 'Desfazer' }).click()
    await expect(proxima.getByText('🟠 Follow-up')).toBeVisible({ timeout: 20_000 })

    // foi só uma pausa: a corrente vira Skip, e isso sobrevive a reabrir
    await atual.getByRole('button', { name: /Marcar Skip/ }).click()
    await expect(atual.getByRole('button', { name: /Marcar Skip/ }))
      .toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 })
    await abrirFicha(page, true)
    await expect(atual.getByRole('button', { name: /Marcar Skip/ }))
      .toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 })
    await expect(page.getByText('🕒 Skip').first()).toBeVisible()
  })
})
