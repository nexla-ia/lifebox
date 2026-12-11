import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import './env'
import {
  criarFixturePedido, criarPedidoDireto, lerItensProducao, limparFixturePedido,
  nomesDeClientes,
} from './supabaseTest'

/** Produção da cozinha. Ref: protótipo 3a, 3b, 3c, 3d.
 *
 *  O teste mais importante aqui não é a contagem: é o que a Cozinha NÃO
 *  alcança. §3 diz que ela vê só a Produção, sem valores, contatos ou
 *  endereços — e quem garante isso é a RLS, não o menu. */

const email = process.env.E2E_EMAIL
const senha = process.env.E2E_SENHA
const emailCozinha = process.env.E2E_COZINHA_EMAIL
const senhaCozinha = process.env.E2E_COZINHA_SENHA
const marca = Date.now().toString().slice(-6)

let fx: Awaited<ReturnType<typeof criarFixturePedido>> = null
// a semana pode já ter pedido da LifeBox: a folha conta tudo, então o teste
// mede o que o próprio pedido acrescenta
let itensAntes = 0

async function login(page: import('@playwright/test').Page, e: string, s: string) {
  await page.goto('/')
  await page.getByLabel('E-mail').fill(e)
  await page.getByLabel('Senha').fill(s)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/overview|semana|producao/, { timeout: 20_000 })
}

test.describe('produção', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')

  test.beforeAll(async () => {
    itensAntes = await lerItensProducao()
    fx = await criarFixturePedido(marca)
    if (fx) {
      // 11 refeições + 5 breakfasts, com kitchen notes no cliente
      await criarPedidoDireto(fx, 11, 5, 'Sem cebola em nenhum prato')
    }
  })
  test.afterAll(async () => { if (fx) await limparFixturePedido(marca, fx.telefone) })

  test('agregada soma por prato e tamanho', async ({ page }) => {
    await login(page, email!, senha!)
    await page.goto('/producao')

    await expect(page.getByRole('heading', { name: 'Produção da cozinha' }))
      .toBeVisible({ timeout: 20_000 })
    // 11 + 5 = 16 itens a mais na bancada
    await expect(page.getByText(new RegExp(`${itensAntes + 16} itens`)))
      .toBeVisible({ timeout: 20_000 })

    // linha da tabela, não a div do bloco: papel semântico não muda com o layout
    const linha = page.getByRole('row').filter({ hasText: `Prato ${marca}` })
    await expect(linha).toContainText('11', { timeout: 20_000 })
    const bkf = page.getByRole('row').filter({ hasText: `Bkf ${marca}` })
    await expect(bkf).toContainText('5')
  })

  // As cores são as mesmas da folha de Montagem, de propósito: quem conta na
  // bancada é quem monta a sacola depois, e duas convenções na mesma cozinha
  // viram nenhuma. A legenda vai junto, inclusive no papel.
  test('a folha explica o código de cores, com as mesmas palavras da Montagem',
    async ({ page }) => {
      await login(page, email!, senha!)
      await page.goto('/producao')
      await expect(page.getByRole('heading', { name: 'Produção da cozinha' }))
        .toBeVisible({ timeout: 20_000 })

      // o parágrafo, não o `span`: getByText casa o nó mais interno, que traz
      // só "Large alaranjado" e faz as outras asserções falharem
      const legenda = page.locator('p').filter({ hasText: /Large.*alaranjado/ })
      await expect(legenda).toBeVisible()
      await expect(legenda).toContainText('Small')
      await expect(legenda).toContainText('Menu Brasileiro')
    })

  // Reunião de 22/09: a folha impressa resolve a bancada, o CSV resolve a
  // compra — quem vai ao mercado soma por prato numa planilha.
  test('a folha de produção exporta CSV, na mesma ordem da impressa',
    async ({ page }) => {
      await login(page, email!, senha!)
      await page.goto('/producao')
      await expect(page.getByRole('heading', { name: 'Produção da cozinha' }))
        .toBeVisible({ timeout: 20_000 })

      const baixa = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Exportar CSV' }).click()
      const arquivo = await baixa

      expect(arquivo.suggestedFilename()).toMatch(/^lifebox-producao-.*\.csv$/)

      // o conteúdo, não só o clique: exportação que baixa arquivo vazio passa
      // num teste que só espera o download
      const caminho = await arquivo.path()
      const texto = caminho ? await readFile(caminho, 'utf8') : ''
      expect(texto).toContain('Menu')
      expect(texto).toContain('Prato')
      expect(texto).toContain('Total')
      // BOM, senão o Excel no Windows abre a acentuação torta
      expect(texto.charCodeAt(0)).toBe(0xfeff)
    })

  // notas do escritório (11/12/2026): na tela de quem monta o pedido, mas
  // fora do papel — a folha da bancada não precisa delas
  test('kitchen notes ficam na tela do escritório e fora da impressão', async ({ page }) => {
    await login(page, email!, senha!)
    await page.goto('/producao')
    await expect(page.getByText('KITCHEN NOTES')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('Sem cebola em nenhum prato')).toBeVisible()
    await page.emulateMedia({ media: 'print' })
    await expect(page.getByText('KITCHEN NOTES')).toBeHidden()
  })

  test('adicionais não entram na folha — saem do estoque (§5.4)', async ({ page }) => {
    await login(page, email!, senha!)
    await page.goto('/producao')
    await expect(page.getByText(/não entram na folha/)).toBeVisible({ timeout: 20_000 })
  })

  test('matriz mostra prato × cliente para a Operação', async ({ page }) => {
    await login(page, email!, senha!)
    await page.goto('/producao')
    await page.getByRole('button', { name: 'matriz' }).click()

    await expect(page.getByRole('cell', { name: `Prato ${marca}` }))
      .toBeVisible({ timeout: 20_000 })
    await expect(page.getByText(/Cliente/).first()).toBeVisible()
  })

  test.describe('perfil Cozinha', () => {
    test.skip(!emailCozinha || !senhaCozinha,
      'defina E2E_COZINHA_EMAIL e E2E_COZINHA_SENHA para rodar')

    test('entra direto na Produção e o menu não tem mais nada', async ({ page }) => {
      await login(page, emailCozinha!, senhaCozinha!)
      await expect(page).toHaveURL(/producao/)

      // `#menu-lateral`, nao `nav`: o Overview e o Config tem <nav> proprios
      // para as abas, e `locator('nav')` casa com os dois — passa ou estoura
      // dependendo de qual montou primeiro.
      const menu = await page.locator('#menu-lateral').innerText()
      expect(menu).toContain('Produção')
      // §3: nada além da Produção
      for (const proibido of ['Overview', 'Semana', 'Clientes', 'Catálogo', 'Configurações']) {
        expect(menu, `Cozinha não pode ver ${proibido} no menu`).not.toContain(proibido)
      }
    })

    test('vê a contagem, sem valores e sem as notas do escritório', async ({ page }) => {
      await login(page, emailCozinha!, senhaCozinha!)
      // esperar a folha carregar antes de ler o texto, senão o assert pega
      // "Carregando a semana…" e falha sem haver bug
      await expect(page.getByRole('button', { name: 'Imprimir folha' })).toBeVisible({ timeout: 20_000 })
      await expect(page.locator('.skeleton')).toHaveCount(0, { timeout: 20_000 })
      await expect(page.getByText(`Prato ${marca}`).first()).toBeVisible({ timeout: 20_000 })
      const texto = await page.locator('main').innerText()

      expect(texto).toContain('PRODUÇÃO')
      // as restrições são do escritório (11/12/2026), não da bancada
      expect(texto).not.toContain('KITCHEN NOTES')
      // sem valor nenhum na tela
      expect(texto, 'a Cozinha não pode ver preço').not.toMatch(/\$\d/)
    })

    test('não tem a matriz, que mostraria nome de cliente', async ({ page }) => {
      await login(page, emailCozinha!, senhaCozinha!)
      await expect(page.getByRole('button', { name: 'matriz' })).toHaveCount(0)
    })

    /* A Cozinha NÃO ESCREVE em lugar nenhum — não há policy de escrita para ela
     * em nenhuma tabela. Então "testar o que ela faz" é curto: ela lê e
     * imprime. O que mudou desde que estes testes foram escritos é o botão de
     * exportar, e exportação é um caminho NOVO por onde dado sai do sistema.
     *
     * O §3 diz o que ela não pode ver: valor, contato e endereço. A folha na
     * tela já respeita isso; o arquivo precisa respeitar igual, senão a regra
     * vale para quem olha e não vale para quem baixa. */
    test('exporta a folha, e o arquivo não leva preço nem cliente',
      async ({ page }) => {
        await login(page, emailCozinha!, senhaCozinha!)
        await expect(page.getByText('PRODUÇÃO')).toBeVisible({ timeout: 20_000 })

        const baixa = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Exportar CSV' }).click()
        const caminho = await (await baixa).path()
        const texto = caminho ? await readFile(caminho, 'utf8') : ''

        // o conteúdo que ela PRECISA
        expect(texto).toContain('Prato')
        expect(texto).toContain('Total')

        // e o que ela não pode levar: nenhum valor em dinheiro e nenhum nome
        // de cliente. A matriz é que tem cliente, e a Cozinha nem a enxerga —
        // mas o arquivo sai da mesma tela, então vale confirmar no arquivo.
        expect(texto, 'a Cozinha não pode exportar preço').not.toMatch(/\$\d/)
        const clientes = await nomesDeClientes()
        for (const nome of clientes) {
          expect(texto, `o arquivo não pode levar o cliente ${nome}`)
            .not.toContain(nome)
        }
      })

    test('URL de outra tela devolve acesso negado, não os dados', async ({ page }) => {
      await login(page, emailCozinha!, senhaCozinha!)
      await page.goto('/semana')
      await expect(page.getByText('Esta tela não é do seu perfil'))
        .toBeVisible({ timeout: 20_000 })
      await expect(page.getByText(`Cliente ${marca}`)).toHaveCount(0)
    })
  })
})
