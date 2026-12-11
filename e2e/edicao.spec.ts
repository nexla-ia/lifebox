import { expect, test, type Page } from '@playwright/test'
import './env'
import {
  criarFixturePedido, criarPedidoDireto, lerPedido, limparFixturePedido, limparPorMarca,
  marcarPago, pedidosDoCliente,
} from './supabaseTest'

/** Pedidos da cliente em 10/12/2026: acrescentar coisa num pedido já fechado
 *  e alterar o valor à mão (desconto), com aviso de que foi alterado.
 *
 *  Confere o EFEITO no banco — mesmo código, total do servidor, parcial com
 *  a diferença a receber, valor alterado marcado — e não só a mensagem. */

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

async function acrescentarPratos(page: Page, n: number) {
  await page.getByRole('button', { name: '✎ Editar itens' }).click()
  await expect(page.getByRole('heading', { name: /^Editar pedido W\d+-\d+$/ }))
    .toBeVisible({ timeout: 20_000 })
  const somar = page.getByRole('button', { name: `Somar um Prato ${marca}`, exact: true })
  for (let i = 0; i < n; i++) await somar.click()
  // o total da prévia vem do servidor: espera o botão com o valor novo
  const salvar = page.getByRole('button', { name: /^Salvar alterações · \$/ })
  await expect(salvar).toBeEnabled({ timeout: 20_000 })
  await page.waitForTimeout(800)   // debounce de 300ms da prévia + ida ao servidor
  await salvar.click()
}

test.describe('editar pedido lançado e alterar o valor', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')

  test.beforeAll(async () => { fx = await criarFixturePedido(marca) })
  test.afterAll(async () => {
    if (fx) await limparFixturePedido(marca, fx.telefone)
    else await limparPorMarca(marca)
  })

  test('acrescentar prato mantém o código e reprecifica no servidor', async ({ page }) => {
    await criarPedidoDireto(fx!, 10, 5)
    const [pedido] = await pedidosDoCliente(fx!.clienteId)
    const antes = await lerPedido(pedido.id)

    await entrar(page, `/semana?pedido=${pedido.id}`)
    await acrescentarPratos(page, 2)

    await expect(page.getByRole('status').filter({ hasText: `${antes!.code} atualizado` }))
      .toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('12 MEALS SMALL')).toBeVisible()

    const depois = await lerPedido(pedido.id)
    expect(depois!.code).toBe(antes!.code)
    expect(depois!.total_cents).toBeGreaterThan(antes!.total_cents)
    expect(depois!.edited_at).not.toBeNull()
    expect(await pedidosDoCliente(fx!.clienteId)).toHaveLength(1)
  })

  test('pedido pago que sobe de valor fica com a diferença a receber', async ({ page }) => {
    const [pedido] = await pedidosDoCliente(fx!.clienteId)
    await marcarPago(pedido.id)
    const pago = await lerPedido(pedido.id)

    await entrar(page, `/semana?pedido=${pedido.id}`)
    await acrescentarPratos(page, 1)
    await expect(page.getByRole('status').filter({ hasText: 'fica a receber' }))
      .toBeVisible({ timeout: 20_000 })

    const depois = await lerPedido(pedido.id)
    expect(depois!.payment_status).toBe('parcial')
    expect(depois!.paid_amount_cents).toBe(pago!.total_cents)

    // no quadro, o parcial fica na coluna de quem ainda deve, dizendo quanto
    await page.getByRole('button', { name: '‹ Semana' }).click()
    await expect(page.getByText(/^parcial · falta \$/).first()).toBeVisible({ timeout: 20_000 })
  })

  test('alterar valor marca o pedido, e voltar ao calculado tira a marca', async ({ page }) => {
    await criarPedidoDireto(fx!, 10, 5)
    const pedidos = await pedidosDoCliente(fx!.clienteId)
    const pedido = pedidos[pedidos.length - 1]
    const antes = await lerPedido(pedido.id)

    await entrar(page, `/semana?pedido=${pedido.id}`)
    await page.getByRole('button', { name: 'Alterar valor à mão', exact: true }).click()
    await page.getByLabel('Novo total ($)').fill('100.00')
    const salvar = page.getByRole('button', { name: 'Salvar $100.00' })
    // sem motivo não salva: valor diferente sem explicação ninguém lê depois
    await expect(salvar).toBeDisabled()
    await page.getByLabel('Motivo', { exact: true }).fill(`acerto zzt-${marca}`)
    await salvar.click()

    const nota = page.getByRole('note').filter({ hasText: 'Valor alterado à mão' })
    await expect(nota).toBeVisible({ timeout: 20_000 })
    await expect(nota).toContainText(`acerto zzt-${marca}`)

    let o = await lerPedido(pedido.id)
    expect(o!.total_cents).toBe(10000)
    expect(o!.commercial_value_cents).toBe(antes!.total_cents)
    expect(o!.total_override_at).not.toBeNull()

    // sobrevive ao F5, e o cartão do quadro avisa
    await page.reload()
    await expect(nota).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: '‹ Semana' }).click()
    await expect(page.getByText('valor alterado', { exact: true }).first()).toBeVisible({ timeout: 20_000 })

    await page.goto(`/semana?pedido=${pedido.id}`)
    await page.getByRole('button', { name: /^Voltar ao calculado/ }).click()
    await expect(nota).toHaveCount(0, { timeout: 20_000 })
    o = await lerPedido(pedido.id)
    expect(o!.total_cents).toBe(antes!.total_cents)
    expect(o!.total_override_at).toBeNull()
  })
})

/** Desconto cadastrado, escolhido da lista, com o porquê (pedido da cliente,
 *  11/12/2026: "em vez de alterar o valor"). Cria pela tela de Catálogo — é
 *  o caminho dela — com nome de teste, que o afterAll apaga pelo código. */
test.describe('desconto da lista, com motivo', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')
  const marcaD = (Number(marca) + 2).toString().padStart(6, '0').slice(-6)
  const nome = `Zzt ${marcaD}`
  let fxD: Awaited<ReturnType<typeof criarFixturePedido>> = null

  test.beforeAll(async () => {
    fxD = await criarFixturePedido(marcaD)
    await criarPedidoDireto(fxD!, 10, 5)
  })
  test.afterAll(async () => {
    // pedidos antes do desconto: orders.coupon_id prende o cadastro pela FK
    if (fxD) await limparFixturePedido(marcaD, fxD.telefone)
    else await limparPorMarca(marcaD)
  })

  test('cadastra o desconto, aplica pela ficha e o motivo é obrigatório', async ({ page }) => {
    await entrar(page, '/catalogo')
    await page.getByRole('button', { name: '＋ Novo desconto' }).click()
    await page.getByLabel('Nome do desconto').fill(nome)
    await page.getByLabel('Percentual de desconto').fill('10')
    await page.getByRole('button', { name: 'Salvar desconto' }).click()
    const linha = page.locator('li').filter({ hasText: nome })
    await expect(linha).toContainText('só a equipe aplica', { timeout: 20_000 })

    const [pedido] = await pedidosDoCliente(fxD!.clienteId)
    await page.goto(`/semana?pedido=${pedido.id}`)
    await page.getByRole('button', { name: '🏷️ Dar desconto' }).click()
    await expect(page.getByRole('heading', { name: /^Editar pedido W\d+-\d+$/ })).toBeVisible({ timeout: 20_000 })
    await page.getByLabel('Desconto', { exact: true }).selectOption(`ZZT${marcaD}`)
    const salvar = page.getByRole('button', { name: /^Salvar alterações · \$/ })
    await expect(salvar).toBeEnabled({ timeout: 20_000 })
    await page.waitForTimeout(800)   // prévia com o desconto
    await salvar.click()
    await expect(page.getByText('Escreva o motivo do desconto.')).toBeVisible()

    await page.getByLabel('Motivo do desconto').fill(`indicou a vizinha zzt-${marcaD}`)
    await salvar.click()
    const nota = page.getByRole('note').filter({ hasText: nome })
    await expect(nota).toBeVisible({ timeout: 20_000 })
    await expect(nota).toContainText(`indicou a vizinha zzt-${marcaD}`)

    const o = await lerPedido(pedido.id)
    expect(o!.coupon_code).toBe(`ZZT${marcaD}`)
    expect(o!.discount_cents).toBeGreaterThan(0)
    expect(o!.discount_reason).toBe(`indicou a vizinha zzt-${marcaD}`)
    expect(o!.total_override_at).toBeNull()
  })
})

/** A Operação edita itens, mas não mexe em valor: preço é do Administrador
 *  (§3), e o servidor recusa de novo — aqui se confere que a tela nem oferece. */
test.describe('Operação: edita itens, não altera valor', () => {
  const opEmail = process.env.E2E_OPERACAO_EMAIL
  const opSenha = process.env.E2E_OPERACAO_SENHA
  const marcaOp = (Number(marca) + 1).toString().padStart(6, '0')
  let fxOp: Awaited<ReturnType<typeof criarFixturePedido>> = null
  test.skip(!opEmail || !opSenha, 'defina E2E_OPERACAO_EMAIL e E2E_OPERACAO_SENHA para rodar')

  test.beforeAll(async () => {
    fxOp = await criarFixturePedido(marcaOp)
    await criarPedidoDireto(fxOp!, 10, 5)
  })
  test.afterAll(async () => {
    if (fxOp) await limparFixturePedido(marcaOp, fxOp.telefone)
    else await limparPorMarca(marcaOp)
  })

  test('a ficha mostra Editar itens e não mostra Alterar valor', async ({ page }) => {
    const [pedido] = await pedidosDoCliente(fxOp!.clienteId)
    await page.goto('/')
    await page.getByLabel('E-mail').fill(opEmail!)
    await page.getByLabel('Senha').fill(opSenha!)
    await page.getByRole('button', { name: 'Entrar' }).click()
    await page.waitForURL(/semana/, { timeout: 20_000 })
    await page.goto(`/semana?pedido=${pedido.id}`)
    await expect(page.getByRole('button', { name: '✎ Editar itens' })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Alterar valor à mão', exact: true })).toHaveCount(0)
  })
})
