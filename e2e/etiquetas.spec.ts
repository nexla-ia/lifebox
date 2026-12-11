import { expect, test, type Page } from '@playwright/test'
import './env'
import {
  criarFixturePedido, criarPedidoDireto, criarNutricaoTeste, lerEtiquetasMarmitas, limparFixturePedido,
  setBagsDoCliente,
} from './supabaseTest'

/** Etiquetas Avery (pedido da cliente, 08/12/2026).
 *
 *  O que importa medir é o que só o navegador decide: que sai UMA etiqueta por
 *  marmita, que a Cozinha consegue imprimir (ela não lê `dish_nutrition`, por
 *  isso a função), e que a folha fica na posição da Avery quando vai para o
 *  papel. As regras da faixa de nutrição estão em `regras.test.ts`. */

const email = process.env.E2E_EMAIL
const senha = process.env.E2E_SENHA
const emailCozinha = process.env.E2E_COZINHA_EMAIL
const senhaCozinha = process.env.E2E_COZINHA_SENHA
const marca = Date.now().toString().slice(-6)

let fx: Awaited<ReturnType<typeof criarFixturePedido>> = null
// a semana já tem pedido da LifeBox: mede-se o que o fixture acrescenta
let itensAntes = 0

async function login(page: Page, e: string, s: string) {
  await page.goto('/')
  await page.getByLabel('E-mail').fill(e)
  await page.getByLabel('Senha').fill(s)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/overview|semana|producao/, { timeout: 20_000 })
}

/** Abre na MESMA aba (relato da cliente, 08/12/2026): em aba nova, cada
 *  impressão deixava uma aba a mais, e o Voltar navegava dentro dela. */
async function abrirEtiquetas(page: Page, nome: string) {
  await page.getByRole('link', { name: nome }).click()
  await page.waitForURL(/\/etiquetas\//, { timeout: 20_000 })
  return page
}

test.describe('etiquetas', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')

  test.beforeAll(async () => {
    itensAntes = await lerEtiquetasMarmitas()
    fx = await criarFixturePedido(marca)
    // 11 refeições + 5 breakfasts no Small. O breakfast ganha caloria: sem
    // nutrição ele não leva etiqueta (11/12/2026), e é o que prova o modelo
    // de breakfast. O caso sem nutrição está preso em regras.test.ts.
    if (fx) {
      await criarNutricaoTeste(fx.bkfId, fx.sizeId, 250)
      await criarPedidoDireto(fx, 11, 5)
    }
  })
  test.afterAll(async () => { if (fx) await limparFixturePedido(marca, fx.telefone) })

  test('a Cozinha imprime uma etiqueta por marmita, a partir da Produção', async ({ page }) => {
    test.skip(!emailCozinha || !senhaCozinha,
      'defina E2E_COZINHA_EMAIL e E2E_COZINHA_SENHA para rodar')
    await login(page, emailCozinha!, senhaCozinha!)
    await page.goto('/producao')
    const aba = await abrirEtiquetas(page, 'Etiquetas das marmitas')

    await expect(aba.getByRole('heading', { name: 'Etiquetas das marmitas' }))
      .toBeVisible({ timeout: 20_000 })
    const todas = aba.getByTestId('etiqueta-marmita')
    await expect(todas).toHaveCount(itensAntes + 16, { timeout: 20_000 })

    const pratos = todas.filter({ hasText: `Prato ${marca}` })
    await expect(pratos).toHaveCount(11)
    await expect(pratos.first()).toContainText('Classic')
    await expect(pratos.first()).toContainText('Heating instructions')

    // breakfast não leva instrução de aquecer — é o que separa os modelos
    const bkfs = todas.filter({ hasText: `Bkf ${marca}` })
    await expect(bkfs).toHaveCount(5)
    await expect(bkfs.first()).toContainText('Breakfast')
    await expect(bkfs.first()).not.toContainText('Heating instructions')

    // o prato do fixture não tem macro: a faixa some, e a tela diz por quê
    await expect(pratos.first().locator('[data-campo=nutricao]')).toHaveCount(0)
    await expect(aba.getByText(/Sem informação nutricional cadastrada/)).toContainText(`Prato ${marca}`)
  })

  test('no papel, a folha é Letter e a etiqueta cai no recorte da Avery', async ({ page }) => {
    await login(page, email!, senha!)
    await page.goto('/producao')
    const aba = await abrirEtiquetas(page, 'Etiquetas das marmitas')
    await expect(aba.getByTestId('etiqueta-marmita').first()).toBeVisible({ timeout: 20_000 })

    await aba.emulateMedia({ media: 'print' })
    const n = await aba.getByTestId('etiqueta-marmita').count()
    await expect(aba.locator('.etq-folha')).toHaveCount(Math.ceil(n / 10))

    // em polegadas, medido a partir do canto da folha: 5/32" de lado, ½" em
    // cima, e a segunda coluna depois de 4" + 3/16" de vão
    const pos = await aba.locator('.etq-folha').first().evaluate((f) => {
      const r0 = f.getBoundingClientRect()
      const g = [...f.querySelectorAll('.etq-guia')].map((e) => e.getBoundingClientRect())
      const pol = (v: number) => Math.round((v / 96) * 10000) / 10000
      return {
        folha: [pol(r0.width), pol(r0.height)],
        primeira: [pol(g[0].left - r0.left), pol(g[0].top - r0.top), pol(g[0].width), pol(g[0].height)],
        segunda: g[1] ? pol(g[1].left - r0.left) : null,
        barraVisivel: !!document.querySelector('header')?.checkVisibility(),
      }
    })
    expect(pos.folha).toEqual([8.5, 11])
    expect(pos.primeira).toEqual([0.1563, 0.5, 4, 2])
    if (pos.segunda !== null) expect(pos.segunda).toBeCloseTo(4.3438, 3)
    // a barra de controles não vai para o papel
    expect(pos.barraVisivel).toBe(false)
  })

  test('começar na etiqueta 4 aproveita a folha já usada', async ({ page }) => {
    await login(page, email!, senha!)
    await page.goto('/producao')
    const aba = await abrirEtiquetas(page, 'Etiquetas das marmitas')
    await expect(aba.getByTestId('etiqueta-marmita').first()).toBeVisible({ timeout: 20_000 })

    await aba.getByLabel('Começar na etiqueta').fill('4')
    const casas = aba.locator('.etq-folha').first().locator('.etq-guia')
    await expect(casas.nth(0)).toHaveAttribute('data-etiqueta', 'pulada')
    await expect(casas.nth(2)).toHaveAttribute('data-etiqueta', 'pulada')
    await expect(casas.nth(3)).toHaveAttribute('data-etiqueta', 'cheia')
    // sobrevive ao F5: mora na URL
    await aba.reload()
    await expect(aba.getByLabel('Começar na etiqueta')).toHaveValue('4', { timeout: 20_000 })
  })

  test('a bag diz de quem é e o que vai dentro, a partir da Montagem', async ({ page }) => {
    await login(page, email!, senha!)
    await page.goto('/montagem')
    const aba = await abrirEtiquetas(page, 'Etiquetas das bags')

    const bag = aba.getByTestId('etiqueta-bag').filter({ hasText: `Cliente ${marca}` })
    await expect(bag).toHaveCount(1, { timeout: 20_000 })
    await expect(bag).toContainText('11 MEALS')
    await expect(bag).toContainText('5 BREAKFAST')
    // uma bag só: sem numeração
    await expect(bag.locator('[data-campo=numero-bag]')).toHaveCount(0)
  })

  test('Voltar devolve a Montagem como estava, sem abrir aba nenhuma', async ({ page, context }) => {
    await login(page, email!, senha!)
    // a visão mora na URL: voltar tem de devolvê-la, não a tela do zero
    await page.goto('/montagem?visao=driver')
    await abrirEtiquetas(page, 'Etiquetas das bags')
    await expect(page.getByTestId('etiqueta-bag').first()).toBeVisible({ timeout: 20_000 })
    expect(context.pages()).toHaveLength(1)

    await page.getByRole('link', { name: '← Voltar' }).click()
    await page.waitForURL(/\/montagem\?.*visao=driver/, { timeout: 20_000 })
    expect(context.pages()).toHaveLength(1)
  })

  // Uma etiqueta POR BAG (cliente, 08/12/2026). O número vem da folha de
  // Montagem, então o teste muda ali e confere a página de etiquetas.
  test('pedido em duas bags sai em duas etiquetas, 1/2 e 2/2', async ({ page }) => {
    await login(page, email!, senha!)
    await page.goto('/montagem')
    await setBagsDoCliente(fx!.clienteId, 2)
    const aba = await abrirEtiquetas(page, 'Etiquetas das bags')

    const bags = aba.getByTestId('etiqueta-bag').filter({ hasText: `Cliente ${marca}` })
    await expect(bags).toHaveCount(2, { timeout: 20_000 })
    await expect(bags.nth(0).locator('[data-campo=numero-bag]')).toHaveText('1/2')
    await expect(bags.nth(1).locator('[data-campo=numero-bag]')).toHaveText('2/2')
    // cada uma com o pedido inteiro: quem recebe a segunda sabe o que veio
    await expect(bags.nth(1)).toContainText('11 MEALS')
  })
})
