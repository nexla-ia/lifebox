import { expect, test, type Page } from '@playwright/test'
import './env'
import {
  criarFixturePedido, criarPedidoDireto, lerCliente, limparFixturePedido, limparPorMarca,
} from './supabaseTest'

/** Rota e notas do cliente sem abrir o cadastro inteiro (relato da cliente,
 *  11/12/2026: "não achamos um jeito fácil de trocar cliente de rota" e "nem
 *  de pôr delivery notes depois que o cliente já tem cadastro").
 *
 *  Confere o EFEITO: o banco mudou e a tela sobrevive ao F5. A rota escolhida
 *  é uma das que a LifeBox cadastrou, mas só o cliente DE TESTE muda — e ele
 *  sai do banco no afterAll. */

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

async function abrirFicha(page: Page) {
  await page.getByLabel('Buscar cliente').fill(cliente)
  await page.getByRole('row').filter({ hasText: cliente })
    .getByRole('button', { name: 'Abrir ficha' }).click()
  await expect(page.getByText('Status da semana')).toBeVisible({ timeout: 20_000 })
}

test.describe('rota e notas na própria tela', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')

  test.beforeAll(async () => {
    fx = await criarFixturePedido(marca)
    await criarPedidoDireto(fx!, 10, 5)
  })
  test.afterAll(async () => {
    if (fx) await limparFixturePedido(marca, fx.telefone)
    else await limparPorMarca(marca)
  })

  test('troca a rota na lista de Clientes, e a Montagem do driver também oferece', async ({ page }) => {
    await entrar(page, '/clientes')
    await page.getByLabel('Buscar cliente').fill(cliente)
    const menu = page.getByLabel(`Rota de ${cliente}`, { exact: true })
    await expect(menu).toBeVisible({ timeout: 20_000 })
    // a primeira rota de verdade da lista (a opção 0 é "Sem rota")
    const rota = await menu.locator('option').nth(1)
    const [valor, nome] = [await rota.getAttribute('value'), (await rota.textContent())!.trim()]
    await menu.selectOption(valor!)

    await expect.poll(async () => (await lerCliente(fx!.clienteId))?.route_id, { timeout: 20_000 })
      .toBe(valor)
    await page.reload()
    await page.getByLabel('Buscar cliente').fill(cliente)
    await expect(page.getByLabel(`Rota de ${cliente}`, { exact: true })).toHaveValue(valor!, { timeout: 20_000 })

    // na folha do driver, o mesmo menu na linha da parada, na aba da rota nova
    await page.goto(`/montagem?visao=driver&rota=${encodeURIComponent(nome)}`)
    await expect(page.getByLabel(`Rota de ${cliente}`, { exact: true })).toHaveValue(valor!, { timeout: 20_000 })
  })

  test('adiciona delivery notes e kitchen notes pela ficha, e ficam salvas', async ({ page }) => {
    await entrar(page, '/clientes')
    await abrirFicha(page)

    const entrega = `portão azul zzt-${marca}`
    await page.getByRole('button', { name: 'Adicionar Instruções de entrega' }).click()
    const campoEntrega = page.getByLabel('Instruções de entrega', { exact: true })
    await campoEntrega.fill(entrega)
    await page.getByRole('button', { name: 'Salvar', exact: true }).click()
    // o campo fecha só depois de gravar. getByText sozinho não serve: o React
    // escreve o texto DENTRO do <textarea> aberto, e o teste passaria antes
    await expect(campoEntrega).toHaveCount(0, { timeout: 20_000 })
    await expect(page.getByText(entrega)).toBeVisible()

    const cozinha = `sem lactose zzt-${marca}`
    await page.getByRole('button', { name: 'Adicionar Kitchen Notes' }).click()
    const campoCozinha = page.getByLabel('Kitchen Notes', { exact: true })
    await campoCozinha.fill(cozinha)
    await page.getByRole('button', { name: 'Salvar', exact: true }).click()
    await expect(campoCozinha).toHaveCount(0, { timeout: 20_000 })
    await expect(page.getByText(cozinha)).toBeVisible()

    await expect.poll(async () => (await lerCliente(fx!.clienteId))?.kitchen_notes, { timeout: 10_000 })
      .toBe(cozinha)
    expect((await lerCliente(fx!.clienteId))?.delivery_notes).toBe(entrega)

    await page.goto('/clientes')
    await abrirFicha(page)
    await expect(page.getByText(entrega)).toBeVisible()
    await expect(page.getByText(cozinha)).toBeVisible()
    // com nota, o botão vira Editar
    await expect(page.getByRole('button', { name: 'Editar Instruções de entrega' })).toBeVisible()
  })
})
