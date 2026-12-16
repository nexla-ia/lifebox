import { expect, test } from '@playwright/test'
import './env'
import {
  criarFixturePedido, lerOverviewSemana, limparFixturePedido, devolverMeta, lerMeta,
} from './supabaseTest'

/** Painel da Semana. Ref: protótipo 10a e 9a.
 *
 *  Cria um pedido real, confere os cards, avança o pagamento pelo quadro e
 *  checa o modo planilha. Limpa tudo no afterAll. */

const email = process.env.E2E_EMAIL
const senha = process.env.E2E_SENHA
const marca = Date.now().toString().slice(-6)

let fx: Awaited<ReturnType<typeof criarFixturePedido>> = null
// a meta da semana é da cliente: guarda e devolve, nunca apaga
let metaAntes: number | null | undefined = undefined
// a semana é da cliente e pode já ter pedido dela: o teste mede o que o
// próprio lançamento acrescenta, não o total da semana
let antes = { total_cents: 0, pedidos: 0 }

test.describe('painel da semana', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')

  test.beforeAll(async () => {
    antes = await lerOverviewSemana()
    fx = await criarFixturePedido(marca)
    if (fx) metaAntes = await lerMeta(fx.isoCode)
  })
  test.afterAll(async () => {
    if (fx) {
      await limparFixturePedido(marca, fx.telefone)
      await devolverMeta(fx.isoCode, metaAntes)
    }
  })

  async function entrar(page: import('@playwright/test').Page) {
    await page.goto('/')
    await page.getByLabel('E-mail').fill(email!)
    await page.getByLabel('Senha').fill(senha!)
    await page.getByRole('button', { name: 'Entrar' }).click()
    await page.waitForURL(/overview|semana/, { timeout: 20_000 })
    await page.goto('/semana')
  }

  /** O nome do cliente aparece em dois lugares: na lista "Precisa de ação" e
   *  no quadro. Sem escopar, o strict mode acusa dois elementos. */
  const cartaoNoQuadro = (page: import('@playwright/test').Page) =>
    page.locator('section').filter({ hasText: 'Quadro por pagamento' })
      .getByRole('listitem').filter({ hasText: `Cliente ${marca}` })

  async function lancarPedido(page: import('@playwright/test').Page) {
    await page.getByRole('button', { name: '＋ Novo pedido' }).click()
    await page.getByLabel('Buscar cliente').fill(`Cliente ${marca}`)
    await page.getByRole('button', { name: new RegExp(`Cliente ${marca}`) }).click()
    await page.getByRole('button', { name: new RegExp(`^Plano ${marca}`) }).click()
    for (let i = 0; i < 10; i++) {
      await page.getByRole('button', { name: `Somar um Prato ${marca}` }).click()
    }
    for (let i = 0; i < 5; i++) {
      await page.getByRole('button', { name: `Somar um Bkf ${marca}` }).click()
    }
    await expect(page.getByRole('button', { name: /Salvar pedido · \$147\.60/ }))
      .toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: /Salvar pedido/ }).click()
    await expect(page.getByText(/criado/)).toBeVisible({ timeout: 20_000 })
  }

  test('"Precisa de ação agora" é o primeiro bloco da semana', async ({ page }) => {
    await entrar(page)
    await expect(page.getByRole('heading', { name: 'Precisa de ação agora' }))
      .toBeVisible({ timeout: 20_000 })

    // "Tudo em dia" só aparece quando NÃO há pendência, e a semana é da
    // cliente: ela pode ter lançado pedido aguardando pagamento. O teste
    // confere o estado que existe em vez de exigir a semana vazia.
    //
    // Escopado NA SEÇÃO. Solto na página, o locator pegava também os cartões
    // do quadro por pagamento, que são `li`: com a semana sem pendência mas
    // com um pedido já confirmado, "Tudo em dia" aparecia e a contagem vinha 1.
    const bloco = page.locator('section').filter({ hasText: 'Precisa de ação agora' })
    const lista = bloco.getByRole('listitem')
    if (await page.getByText('Tudo em dia').isVisible()) {
      await expect(lista).toHaveCount(0)
    } else {
      await expect(lista.first()).toBeVisible()
    }
  })

  test('define a meta e o card mostra o percentual', async ({ page }) => {
    await entrar(page)
    await page.getByRole('button', { name: /definir meta|editar meta/ }).click()
    await page.getByLabel('Meta da semana').fill('1200.00')
    await page.getByRole('button', { name: 'Salvar' }).click()
    await expect(page.getByText(/% da meta de \$1,200\.00/)).toBeVisible({ timeout: 20_000 })
  })

  test('pedido lançado aparece nos cards e no quadro', async ({ page }) => {
    await entrar(page)
    await lancarPedido(page)

    // §6.4: Total Pedidos conta Novo + Renovação
    const total = page.locator('div').filter({ hasText: /^Total Pedidos/ }).first()
    await expect(total).toContainText(String(antes.pedidos + 1), { timeout: 20_000 })
    await expect(total).toContainText('Novo')

    // Pedido novo nasce aguardando pagamento. Checamos pelo BOTÃO que o cartão
    // oferece — comportamento — em vez de pela estrutura da coluna, que é
    // detalhe de layout e muda sem o sistema mudar.
    const cartao = cartaoNoQuadro(page)
    await expect(cartao).toContainText('$147.60', { timeout: 20_000 })
    await expect(cartao.getByRole('button', { name: /→ Comprovante recebido/ })).toBeVisible()
  })

  // A LifeBox decidiu não guardar a imagem do comprovante (28/09/2026): quem
  // confere abre a conversa no WhatsApp. Então o número precisa estar no
  // cartão, e precisa ser o DO PEDIDO — a conversa em que o comprovante caiu.
  test('o cartão traz o telefone do pedido, com link do WhatsApp e copiar',
    async ({ page }) => {
      await entrar(page)
      const cartao = cartaoNoQuadro(page)
      await expect(cartao).toBeVisible({ timeout: 20_000 })

      const digitos = fx!.telefone.replace(/\D/g, '')
      await expect(cartao.getByRole('link'))
        .toHaveAttribute('href', `https://wa.me/${digitos}`)

      // o link abre em aba nova: a equipe não perde a semana de vista
      await expect(cartao.getByRole('link')).toHaveAttribute('target', '_blank')

      // e o botão de copiar tem nome acessível próprio — "copiar" sozinho não
      // diz copiar o quê quando há vários cartões na tela
      await expect(cartao.getByRole('button', { name: /Copiar telefone/ }))
        .toBeVisible()
    })

  test('avança o pagamento pelo quadro até confirmado', async ({ page }) => {
    await entrar(page)

    await expect(cartaoNoQuadro(page)).toBeVisible({ timeout: 20_000 })

    // Relato da cliente, 07/12/2026: confirmou pelo quadro e a faixa "Sem
    // pagamento" continuou oferecendo Cancelar para o pedido pago, até o F5.
    // A faixa tinha consulta própria e o quadro não a recarregava. Por isso
    // as duas conferências abaixo são SEM reload.
    const naFaixa = page.locator('section').filter({ hasText: 'Sem pagamento' })
      .filter({ hasText: `Cliente ${marca}` })
    await expect(naFaixa).toHaveCount(1, { timeout: 20_000 })

    await cartaoNoQuadro(page).getByRole('button', { name: /Comprovante recebido/ }).click()
    await expect(cartaoNoQuadro(page).getByRole('button', { name: /Confirmado/ }))
      .toBeVisible({ timeout: 20_000 })
    // comprovante recebido já não é "sem pagamento": sai da faixa na hora
    await expect(naFaixa).toHaveCount(0, { timeout: 20_000 })

    await cartaoNoQuadro(page).getByRole('button', { name: /Confirmado/ }).click()

    // §6.4: faturado conta só pagamento confirmado — o valor MIGRA de um card
    // para o outro. O que se testa é a migração dos $147.60 do pedido do
    // teste; o resto da semana é da cliente e continua onde estava.
    const money = (c: number) =>
      (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    // DIFERENÇA, não total: a semana é da cliente e pode já ter pagamento
    // confirmado. Exigir "faturado = 147.60" só passava com a semana sem nada
    // pago, e quebrava no dia em que alguém confirmasse um pedido pela tela.
    await expect(page.getByLabel('Faturado'))
      .toHaveText(money(antes.faturado_cents + 14760), { timeout: 20_000 })
    await expect(page.getByLabel('A receber')).toHaveText(money(antes.a_receber_cents))
    // e o cartão não oferece mais avanço: confirmado é o fim da fila
    await expect(cartaoNoQuadro(page).getByRole('button', { name: /→/ })).toHaveCount(0)
  })

  test('modo planilha lista o mesmo conteúdo e oferece exportação', async ({ page }) => {
    await entrar(page)
    await page.getByRole('button', { name: 'Planilha' }).click()

    const linha = page.getByRole('row').filter({ hasText: `Cliente ${marca}` })
    await expect(linha).toBeVisible({ timeout: 20_000 })
    await expect(linha).toContainText('$147.60')
    await expect(linha).toContainText('Confirmado')

    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Exportar CSV' }).click()
    const arquivo = await download
    expect(arquivo.suggestedFilename()).toMatch(/lifebox-.*\.csv/)
  })

  test('busca filtra a semana', async ({ page }) => {
    await entrar(page)
    await page.getByRole('button', { name: 'Planilha' }).click()
    await expect(page.getByRole('row').filter({ hasText: `Cliente ${marca}` }))
      .toBeVisible({ timeout: 20_000 })

    await page.getByLabel('Buscar na semana').fill('zzz-ninguem')
    await expect(page.getByText('Nenhuma linha nesta semana')).toBeVisible()
  })
})
