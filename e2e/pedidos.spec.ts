import { expect, test } from '@playwright/test'
import './env'
import { criarFixturePedido, lerOverviewSemana, limparFixturePedido } from './supabaseTest'

/** Pedido ponta a ponta: monta na tela e confere o total.
 *
 *  É o teste mais importante do projeto — prova a corrente inteira: menu da
 *  semana → seleção → trava de quantidade → cálculo NO SERVIDOR → gravação com
 *  snapshot. O total esperado vem do §5.6, não de somar no teste. */

const email = process.env.E2E_EMAIL
const senha = process.env.E2E_SENHA
const marca = Date.now().toString().slice(-6)

let fx: Awaited<ReturnType<typeof criarFixturePedido>> = null
// a semana é da cliente e já tem pedido dela: mede-se a diferença
let antes = { total_cents: 0, a_receber_cents: 0, pedidos: 0 }

test.describe('pedidos', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')

  test.beforeAll(async () => {
    antes = await lerOverviewSemana()
    fx = await criarFixturePedido(marca)
  })
  test.afterAll(async () => {
    if (fx) await limparFixturePedido(marca, fx.telefone)
  })

  async function abrirFicha(page: import('@playwright/test').Page) {
    await page.goto('/')
    await page.getByLabel('E-mail').fill(email!)
    await page.getByLabel('Senha').fill(senha!)
    await page.getByRole('button', { name: 'Entrar' }).click()
    await page.waitForURL(/overview|semana/, { timeout: 20_000 })
    await page.goto('/semana')
    await page.getByRole('button', { name: '＋ Novo pedido' }).click()
    await expect(page.getByRole('heading', { name: 'Ficha do pedido' })).toBeVisible()
  }

  /** O valor aparece no resumo E no botão de salvar, então o seletor precisa
   *  ser escopado — senão o strict mode acusa dois elementos. */
  const totalNoResumo = (page: import('@playwright/test').Page) =>
    page.locator('section').filter({ hasText: 'Resumo' }).getByText(/^\$/).last()

  async function montarPlano(page: import('@playwright/test').Page, refeicoes: number) {
    await page.getByLabel('Buscar cliente').fill(`Cliente ${marca}`)
    await page.getByRole('button', { name: new RegExp(`Cliente ${marca}`) }).click()
    await page.getByRole('button', { name: new RegExp(`^Plano ${marca}`) }).click()
    for (let i = 0; i < refeicoes; i++) {
      await page.getByRole('button', { name: `Somar um Prato ${marca}` }).click()
    }
    for (let i = 0; i < 5; i++) {
      await page.getByRole('button', { name: `Somar um Bkf ${marca}` }).click()
    }
  }

  test('plano exato: total = base + tax + delivery, calculado no servidor', async ({ page }) => {
    await abrirFicha(page)
    await montarPlano(page, 10)

    // §5.1/§5.6 — 12860 + 7% (900) + 1000 = 14760
    await expect(totalNoResumo(page)).toHaveText('$147.60', { timeout: 20_000 })
    await expect(page.getByText('10 de 10 refeições')).toBeVisible()
    // sem extra, nenhum aviso
    await expect(page.getByText('Passou do plano.')).toHaveCount(0)
  })

  test('passar do limite avisa e cobra o extra da faixa', async ({ page }) => {
    await abrirFicha(page)
    await montarPlano(page, 11)

    // §9.2: a trava não aceita em silêncio
    await expect(page.getByText('Passou do plano.')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('11 de 10 refeições · 1 extra')).toBeVisible()
    // 12860 + 1075 = 13935 tributável → tax 975 → +1000 = 15910
    await expect(totalNoResumo(page)).toHaveText('$159.10')
  })

  test('grava o pedido com o total do servidor e classifica como Novo Pedido',
    async ({ page }) => {
      await abrirFicha(page)
      await montarPlano(page, 11)
      await expect(totalNoResumo(page)).toHaveText('$159.10', { timeout: 20_000 })

      await page.getByRole('button', { name: /Salvar pedido · \$159\.10/ }).click()

      // volta para a Semana com o código do pedido. Não checamos "-0001": a
      // numeração é por semana e depende de quantos pedidos já existem, o que
      // faria o teste depender de estado global.
      await expect(page.getByText(/Pedido \w+-\d{4} criado/)).toBeVisible({ timeout: 20_000 })

      // o pedido aparece no quadro por pagamento, classificado (§6.3)
      const cartao = page.locator('section').filter({ hasText: 'Quadro por pagamento' })
        .getByRole('listitem').filter({ hasText: `Cliente ${marca}` })
      await expect(cartao).toContainText('Novo Pedido', { timeout: 20_000 })
      await expect(cartao).toContainText('$159.10')

      // §6.4: Skip, Cancelamento e Parceria ficam fora; este conta
      await expect(page.getByText('Total Pedidos', { exact: true })).toBeVisible()
    })

  // Protótipo 9b: o cartão do quadro abre a ficha. O que se prova aqui é que a
  // ficha mostra o pedido COMO FOI FECHADO — nome e preço vêm do snapshot de
  // order_items — e que o pedido aberto fica na URL, para recarregar no meio
  // da conferência não jogar de volta no quadro.
  // §5.3: "3 Small + 3 Large" é o caso citado no documento, e é comum na
  // operação real. O servidor sempre soube fazer — faltava a tela, que só
  // tinha o botão "Personalizado" sem nada atrás.
  test('Personalizado cobra por unidade e aceita tamanhos misturados',
    async ({ page }) => {
      await abrirFicha(page)
      await page.getByLabel('Buscar cliente').fill(`Cliente ${marca}`)
      await page.getByRole('button', { name: new RegExp(`Cliente ${marca}`) }).click()
      await page.getByRole('button', { name: '✎ Personalizado' }).click()

      // o unitário é cadastro, e a tela mostra qual é antes de somar nada.
      // Não dá para escopar por "Personalizado": o cartão de Tipo de pedido
      // também tem essa palavra, no botão.
      await expect(page.getByText('/unidade').first())
        .toBeVisible({ timeout: 20_000 })

      // `exact` porque "Somar um Prato X Small" contém "Somar um Prato X":
      // sem isso o seletor casa os dois tamanhos e o strict mode reclama
      const somar = (nome: string) =>
        page.getByRole('button', { name: `Somar um ${nome}`, exact: true })
      await somar(`Prato ${marca} Small`).click()
      await somar(`Prato ${marca} Small`).click()
      await somar(`Prato ${marca} Large`).click()

      // o resumo separa as duas linhas com o tamanho: sem isso apareceriam
      // dois "Prato X" com preços diferentes e ninguém entenderia
      const resumo = page.locator('section').filter({ hasText: 'Resumo' })
      await expect(resumo).toContainText('(S)', { timeout: 20_000 })
      await expect(resumo).toContainText('(L)')

      // total do SERVIDOR, não somado aqui. O botão tem de repetir exatamente
      // o que o resumo mostra: divergir entre os dois é a forma silenciosa de
      // a pessoa confirmar um valor e o pedido sair com outro.
      const total = (await totalNoResumo(page).innerText()).trim()
      const salvar = page.getByRole('button', { name: /Salvar pedido/ })
      await expect(salvar).toContainText(total)

      await page.getByRole('button', { name: /Salvar pedido/ }).click()
      await expect(page.getByText(/Pedido \w+-\d{4} criado/)).toBeVisible({ timeout: 20_000 })
    })

  test('clicar no cartão abre a ficha do pedido, e ela sobrevive ao F5', async ({ page }) => {
    await abrirFicha(page)
    await montarPlano(page, 11)
    await page.getByRole('button', { name: /Salvar pedido/ }).click()
    await expect(page.getByText(/Pedido \w+-\d{4} criado/)).toBeVisible({ timeout: 20_000 })

    // o cliente já tem pedidos dos testes de cima, e desde 08/12/2026 o
    // quadro mostra TODOS (antes, só o primeiro): o cartão é o do valor que
    // este teste lançou, o mais novo
    await page.getByRole('button', { name: new RegExp(`Abrir pedido de Cliente ${marca}`) })
      .filter({ hasText: '$159.10' }).last().click()

    await expect(page.getByRole('heading', { name: new RegExp(`Cliente ${marca}`) }))
      .toBeVisible({ timeout: 20_000 })
    // o prato pelo nome congelado, e a conta com o extra da faixa (§5.6)
    await expect(page.getByText(`Prato ${marca}`)).toBeVisible()
    await expect(page.getByText('$159.10')).toBeVisible()
    await expect(page.getByText('Tax')).toBeVisible()

    // recarregar continua no mesmo pedido
    await expect(page).toHaveURL(/[?&]pedido=/)
    await page.reload()
    await expect(page.getByRole('heading', { name: new RegExp(`Cliente ${marca}`) }))
      .toBeVisible({ timeout: 20_000 })

    // e a volta desfaz o parâmetro, senão o botão "voltar" do navegador
    // devolveria para a ficha de novo
    await page.getByRole('button', { name: '‹ Semana' }).click()
    await expect(page).not.toHaveURL(/[?&]pedido=/)
  })

  // Reunião de 22/09/2026: o mesmo cliente pode ter mais de um pedido na
  // semana — pedir para si e depois para alguém da casa é o caso real. O que
  // importa provar é que o segundo NÃO some do dinheiro: a versão anterior do
  // resumo somava atravessando customer_weeks.order_id, que aponta para um só.
  test('segundo pedido do mesmo cliente entra, e o dinheiro dos dois aparece', async ({ page }) => {
    // Linha de base lida AGORA, não no beforeAll. Este spec roda serial e
    // compartilha o banco: qualquer teste acima que lance um pedido move o
    // número, e a falha aparece aqui, num teste que não tem nada a ver.
    const base = await lerOverviewSemana()
    await abrirFicha(page)
    await montarPlano(page, 10)
    await expect(totalNoResumo(page)).toHaveText('$147.60', { timeout: 20_000 })
    await page.getByRole('button', { name: /Salvar pedido/ }).click()
    await expect(page.getByText(/Pedido \w+-\d{4} criado/)).toBeVisible({ timeout: 20_000 })

    // o card conta PEDIDOS; o rodapé diz de quantos CLIENTES, para o número
    // não parecer erro de conta. Este pedido é do MESMO cliente de um pedido
    // que já existe: +1 pedido e NENHUM cliente novo — é essa divergência que
    // o rodapé explica.
    const total = page.locator('div').filter({ hasText: /^Total Pedidos/ }).first()
    await expect(total).toContainText(String(base.pedidos + 1), { timeout: 20_000 })
    await expect(total).toContainText('clientes — alguém pediu mais de uma vez')

    // nenhum dos dois foi pago, então os dois estão em "A receber": é aí que
    // o segundo sumiria se o resumo continuasse somando por customer_weeks
    const money = (c: number) =>
      (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    await expect(page.getByLabel('A receber'))
      .toHaveText(money(base.a_receber_cents + 14760))

    // e o QUADRO mostra mais de um cartão dela: lido pelo atalho
    // `customer_weeks.order_id`, só o primeiro pedido da pessoa aparecia
    const cartoes = page.getByRole('button', { name: new RegExp(`Abrir pedido de Cliente ${marca}`) })
    await expect(cartoes.first()).toBeVisible({ timeout: 20_000 })
    expect(await cartoes.count()).toBeGreaterThanOrEqual(2)
  })
})
