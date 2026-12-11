import { expect, test, type Page } from '@playwright/test'
import './env'
import {
  criarFixturePedido, criarPedidoDireto, limparFixturePedido, limparPorMarca,
  marcarSkipSemanaPassada, pedidosDoCliente,
} from './supabaseTest'

/** Pedidos da cliente em 09/12/2026: quem não pediu muda de status pelo
 *  cartão do quadro, observação do pedido (kit de suco) que chega à Montagem,
 *  parceria pela ficha do pedido e apagar pedido de vez.
 *
 *  Confere o EFEITO, não o clique: o status sobrevive ao recarregar, a
 *  observação aparece na folha de montagem e o pedido apagado sai do banco. */

const email = process.env.E2E_EMAIL
const senha = process.env.E2E_SENHA
const marca = Date.now().toString().slice(-6)
const cliente = `Cliente ${marca}`

let fx: Awaited<ReturnType<typeof criarFixturePedido>> = null

async function entrar(page: Page, destino: string) {
  await page.goto('/')
  await page.getByLabel('E-mail').fill(email!)
  await page.getByLabel('Senha').fill(senha!)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/overview|semana/, { timeout: 20_000 })
  await page.goto(destino)
}

const coluna = (page: Page, titulo: RegExp) =>
  page.locator('section').filter({ hasText: 'Quadro por pagamento' })
    .locator('div.rounded-xl').filter({ hasText: titulo })

test.describe('status pelo quadro, observação, parceria e apagar', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')

  test.beforeAll(async () => {
    fx = await criarFixturePedido(marca)
    // Skip na semana passada põe a pessoa em Aguardando seleção nesta
    await marcarSkipSemanaPassada(fx!.clienteId, fx!.weekId)
  })
  test.afterAll(async () => {
    if (fx) await limparFixturePedido(marca, fx.telefone)
    else await limparPorMarca(marca)
  })

  test('quem não pediu muda de status pelo cartão, e sobrevive ao recarregar', async ({ page }) => {
    await entrar(page, '/semana')
    const aguardando = coluna(page, /Aguardando seleção/)
    const cartao = aguardando.getByRole('button', { name: `Mudar status de ${cliente}`, exact: true })
    await expect(cartao).toBeVisible({ timeout: 20_000 })

    await cartao.click()
    await page.getByRole('button', { name: `Marcar Skip para ${cliente}`, exact: true }).click()
    const chip = page.getByRole('button', { name: `🕒 Skip ${cliente}`, exact: true })
    await expect(chip).toBeVisible({ timeout: 20_000 })
    await expect(cartao).toHaveCount(0)

    await page.reload()
    await expect(chip).toBeVisible({ timeout: 20_000 })

    // Desfazer devolve a pessoa a Aguardando (a tela a repõe ao recarregar)
    await chip.click()
    await page.getByRole('button', { name: 'Desfazer', exact: true }).click()
    await expect(cartao).toBeVisible({ timeout: 20_000 })

    // Lançar pedido pelo cartão já abre a ficha com a pessoa escolhida
    await cartao.click()
    await page.getByRole('button', { name: '＋ Lançar pedido' }).click()
    await expect(page.getByRole('heading', { name: 'Ficha do pedido' })).toBeVisible()
    await expect(page.getByText(cliente).first()).toBeVisible()
  })

  test('Apagar em Aguardando tira da semana, e abrir de novo não traz de volta', async ({ page }) => {
    // 11/12/2026: no Confirmado tinha Apagar, em Aguardando não. A linha é
    // recriada a cada abertura da Semana — o que se confere é que NÃO volta.
    page.on('dialog', (d) => d.accept())
    await entrar(page, '/semana')
    const aguardando = coluna(page, /Aguardando seleção/)
    const cartao = aguardando.getByRole('button', { name: `Mudar status de ${cliente}`, exact: true })
    await expect(cartao).toBeVisible({ timeout: 20_000 })

    await aguardando.getByRole('button', { name: `Apagar ${cliente} de Aguardando seleção`, exact: true }).click()
    await expect(cartao).toHaveCount(0, { timeout: 20_000 })

    await page.reload()
    await expect(page.getByRole('heading', { name: /Quadro por pagamento/ })).toBeVisible({ timeout: 20_000 })
    await expect(coluna(page, /Aguardando seleção/)
      .getByRole('button', { name: `Mudar status de ${cliente}`, exact: true })).toHaveCount(0)
  })

  test('observação do pedido grava e aparece na Montagem', async ({ page }) => {
    await criarPedidoDireto(fx!, 10, 5)
    const [pedido] = await pedidosDoCliente(fx!.clienteId)
    expect(pedido, 'o pedido de teste não foi criado').toBeTruthy()

    const obs = `kit de suco zzt-${marca}: 2 verdes`
    await entrar(page, `/semana?pedido=${pedido.id}`)
    const campo = page.getByLabel(/Observação do pedido/)
    await campo.fill(obs)
    await page.getByRole('button', { name: 'Salvar observação' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'salvo' })).toBeVisible({ timeout: 20_000 })

    await page.reload()
    await expect(page.getByLabel(/Observação do pedido/)).toHaveValue(obs, { timeout: 20_000 })

    // a folha mostra uma rota por vez, e o cliente de teste não tem rota
    await page.goto(`/montagem?rota=${encodeURIComponent('Sem rota')}`)
    await expect(page.getByText(`📝 ${obs}`)).toBeVisible({ timeout: 20_000 })
  })

  test('parceria liga e desliga pela ficha do pedido', async ({ page }) => {
    const [pedido] = await pedidosDoCliente(fx!.clienteId)
    page.on('dialog', (d) => d.accept())
    await entrar(page, `/semana?pedido=${pedido.id}`)
    const total = page.locator('dd').filter({ hasText: /^\$/ }).last()
    const antes = await total.textContent()

    await page.getByRole('button', { name: 'Marcar como parceria' }).click()
    await expect(page.getByText(/agora é Parceria/)).toBeVisible({ timeout: 20_000 })
    await expect(total).toHaveText('$0.00')

    await page.getByRole('button', { name: 'Tirar parceria' }).click()
    await expect(page.getByText(/voltou a ser cobrado/)).toBeVisible({ timeout: 20_000 })
    await expect(total).toHaveText(antes!)
  })

  test('apagar pedido some do quadro e do banco', async ({ page }) => {
    const [pedido] = await pedidosDoCliente(fx!.clienteId)
    page.on('dialog', (d) => d.accept())
    await entrar(page, `/semana?pedido=${pedido.id}`)
    await page.getByRole('button', { name: 'Apagar pedido', exact: true }).click()

    await expect(page.getByText('Quadro por pagamento')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: `Abrir pedido de ${cliente}`, exact: true }))
      .toHaveCount(0)
    expect(await pedidosDoCliente(fx!.clienteId)).toHaveLength(0)
  })

  // Relato de 10/12/2026: ela não achava onde apagar. O botão ficava no fim
  // da ficha, e o pedido CANCELADO nem aparece no quadro para abrir a ficha.
  test('apagar direto pelo cartão do quadro', async ({ page }) => {
    await criarPedidoDireto(fx!, 10, 5)
    page.on('dialog', (d) => d.accept())
    await entrar(page, '/semana')
    const apagar = page.getByRole('button', { name: `Apagar pedido de ${cliente}`, exact: true })
    await expect(apagar).toBeVisible({ timeout: 20_000 })
    await apagar.click()

    await expect(page.getByRole('button', { name: `Abrir pedido de ${cliente}`, exact: true }))
      .toHaveCount(0, { timeout: 20_000 })
    expect(await pedidosDoCliente(fx!.clienteId)).toHaveLength(0)
  })

  test('pedido cancelado aparece no quadro e se apaga pela ficha', async ({ page }) => {
    await criarPedidoDireto(fx!, 10, 5)
    const [pedido] = await pedidosDoCliente(fx!.clienteId)
    page.on('dialog', (d) => d.accept())
    await entrar(page, `/semana?pedido=${pedido.id}`)
    await page.getByRole('button', { name: 'Cancelar pedido', exact: true }).click()
    await expect(page.getByText('Pedido cancelado')).toBeVisible({ timeout: 20_000 })

    await page.goto('/semana')
    const chip = page.getByRole('button',
      { name: `Abrir pedido cancelado ${pedido.code} de ${cliente}`, exact: true })
    await expect(chip).toBeVisible({ timeout: 20_000 })
    await chip.click()
    await page.getByRole('button', { name: 'Apagar pedido', exact: true }).click()

    await expect(page.getByText('Quadro por pagamento')).toBeVisible({ timeout: 20_000 })
    await expect(chip).toHaveCount(0)
    expect(await pedidosDoCliente(fx!.clienteId)).toHaveLength(0)
  })
})
