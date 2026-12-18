import { expect, test } from '@playwright/test'
import './env'
import { lerAdicional, limparFotosAdicional, limparMarca } from './supabaseTest'

/** Catálogo ponta a ponta contra o Supabase real.
 *
 *  Só roda com E2E_EMAIL / E2E_SENHA no ambiente. O teste cria dados de
 *  verdade e os apaga no fim — usa sufixo único para nunca colidir com o
 *  catálogo da LifeBox, e o cleanup roda mesmo se a asserção falhar.
 */

const email = process.env.E2E_EMAIL
const senha = process.env.E2E_SENHA
const sufixo = `zzt-${Date.now().toString(36)}`

test.describe('catálogo', () => {
  test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')

  // as fotos ANTES do adicional: sem a linha, não há como achar a pasta
  let addonComFoto: string | null = null
  test.afterAll(async () => {
    if (addonComFoto) await limparFotosAdicional(addonComFoto)
    await limparMarca(sufixo)
  })

  test.beforeEach(async ({ page }) => {
    await page.goto('/')
    await page.getByLabel('E-mail').fill(email!)
    await page.getByLabel('Senha').fill(senha!)
    await page.getByRole('button', { name: 'Entrar' }).click()
    await page.waitForURL(/overview/, { timeout: 20_000 })
  })

  test('cria plano, define preço e mostra o total que o cliente paga', async ({ page }) => {
    await page.goto('/catalogo')
    await expect(page.getByRole('heading', { name: 'Catálogo e menus' })).toBeVisible()

    {
      // --- criar o plano
      await page.getByRole('button', { name: '＋ Novo plano' }).click()
      await page.getByLabel('Nome (PT) *').fill(`Plano ${sufixo}`)
      await page.getByLabel('Nome (EN) *').fill(`Plan ${sufixo}`)
      await page.getByLabel('Refeições no plano *').fill('10')
      await page.getByLabel('Breakfasts no plano').fill('5')
      await page.getByRole('button', { name: 'Salvar plano' }).click()

      // o nome do plano aparece na tabela de planos E na de extras, então o
      // seletor precisa ser escopado à seção, senão casa com duas linhas
      const secaoPlanos = page.locator('section').filter({ hasText: 'Fresh Plans' })
      const linha = secaoPlanos.getByRole('row').filter({ hasText: `Plano ${sufixo}` })
      await expect(linha).toBeVisible({ timeout: 15_000 })
      await expect(linha).toContainText('10 refeições + 5 breakfasts')

      // --- definir o preço base
      await linha.getByRole('button', { name: 'Editar' }).click()
      await linha.getByLabel(`Plano ${sufixo} Small`).fill('128.60')
      await linha.getByRole('button', { name: 'Salvar' }).click()

      // §5.1: base 128.60 + 7% + $10 = $147.60. O valor final é DERIVADO;
      // se um dia a taxa mudar em settings, este número muda junto.
      await expect(linha).toContainText('$128.60', { timeout: 15_000 })
      await expect(linha).toContainText('cliente paga $147.60')

      // --- persistiu mesmo? recarrega do banco
      await page.reload()
      const depois = page.locator('section').filter({ hasText: 'Fresh Plans' })
        .getByRole('row').filter({ hasText: `Plano ${sufixo}` })
      await expect(depois).toContainText('cliente paga $147.60', { timeout: 15_000 })
    }
  })

  /* Relato da cliente, 03/12/2026: o plano criado por engano não tinha como
   * sair — a linha só tinha "Editar". Confere o EFEITO de cada clique, e que
   * ele sobrevive ao F5: a policy barra UPDATE com zero linhas e sem erro, e
   * uma tela que só olhasse a ausência de erro passaria aqui sem mudar nada.
   * O plano COM pedido (que sai da tela mas fica no banco) é coberto em
   * planos_test.sql: criar pedido aqui seria escrever no banco da cliente sem
   * necessidade. */
  test('plano criado por engano: desativa, reativa e apaga direto', async ({ page }) => {
    const nome = `Engano ${sufixo}`
    await page.goto('/catalogo')

    await page.getByRole('button', { name: '＋ Novo plano' }).click()
    await page.getByLabel('Nome (PT) *').fill(nome)
    await page.getByLabel('Nome (EN) *').fill(`Mistake ${sufixo}`)
    await page.getByLabel('Refeições no plano *').fill('10')
    await page.getByRole('button', { name: 'Salvar plano' }).click()

    const planos = () => page.locator('section').filter({ hasText: 'Fresh Plans' })
    const extras = () => page.locator('section').filter({ hasText: 'Refeição e breakfast extras' })
    const linha = () => planos().getByRole('row').filter({ hasText: nome })
    await expect(linha()).toBeVisible({ timeout: 15_000 })

    // --- desativar. `exact`: "Desativar X" e "Reativar X" não são prefixo um
    // do outro, mas a casa já pagou essa armadilha em toggle (montagem.spec).
    await linha().getByRole('button', { name: `Desativar ${nome}`, exact: true }).click()
    await expect(linha()).toContainText('inativo', { timeout: 15_000 })
    await expect(linha()).toContainText('Fora do link e da tela de pedido.')
    await expect(linha().getByRole('button', { name: 'Editar', exact: true })).toHaveCount(0)
    // extra é preço de pedido novo; plano inativo não recebe pedido novo
    await expect(extras().getByRole('row').filter({ hasText: nome })).toHaveCount(0)

    await page.reload()
    await expect(linha()).toContainText('inativo', { timeout: 15_000 })

    // --- reativar volta tudo
    await linha().getByRole('button', { name: `Reativar ${nome}`, exact: true }).click()
    await expect(linha()).not.toContainText('inativo', { timeout: 15_000 })
    await expect(linha().getByRole('button', { name: 'Editar', exact: true })).toBeVisible()
    await expect(extras().getByRole('row').filter({ hasText: nome })).toHaveCount(1)

    // --- apagar direto do plano ATIVO, como a equipe pediu. "Não" desiste
    // sem mexer em nada; só "Sim, apagar" apaga.
    const confirmacao = planos().getByRole('alertdialog', { name: `Apagar ${nome}?` })
    await linha().getByRole('button', { name: `Apagar ${nome}`, exact: true }).click()
    await expect(confirmacao).toContainText('não volta por aqui')
    await confirmacao.getByRole('button', { name: 'Não', exact: true }).click()
    await expect(confirmacao).toHaveCount(0)
    await expect(linha()).toBeVisible()

    await linha().getByRole('button', { name: `Apagar ${nome}`, exact: true }).click()
    await confirmacao.getByRole('button', { name: 'Sim, apagar', exact: true }).click()
    await expect(linha()).toHaveCount(0, { timeout: 15_000 })

    await page.reload()
    await expect(planos().getByRole('row').first()).toBeVisible({ timeout: 15_000 })
    await expect(linha()).toHaveCount(0)
  })

  test('cria adicional e respeita as chaves de tax, delivery e plano', async ({ page }) => {
    await page.goto('/catalogo')
    {
      await page.getByRole('button', { name: '＋ Adicionar' }).click()
      await page.getByLabel('Nome (PT) *').fill(`Sucos ${sufixo}`)
      await page.getByLabel('Nome (EN) *').fill(`Juices ${sufixo}`)
      await page.getByLabel('Preço *').fill('29.90')
      await page.getByLabel('Não vende sozinho: só junto com refeições (plano ou Personalizado)').check()
      await page.getByRole('button', { name: 'Salvar adicional' }).click()

      const item = page.getByRole('listitem').filter({ hasText: `Sucos ${sufixo}` })
      await expect(item).toBeVisible({ timeout: 15_000 })
      await expect(item).toContainText('$29.90')
      await expect(item).toContainText('sem tax · sem delivery')
      await expect(item).toContainText('só com refeições')
    }
  })

  // A foto aparecia no link, mas a tela não tinha onde trocá-la (relato da
  // cliente, 08/12/2026: "não consigo mudar as fotos dos detox").
  test('adicional ganha foto e troca a foto na edição', async ({ page }) => {
    // PNG 1×1 válido: o bucket só aceita imagem
    const png = (cor: number) => ({
      name: `teste-${cor}.png`, mimeType: 'image/png',
      buffer: Buffer.from(cor
        ? 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
        : 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'),
    })
    const nome = `Detox foto ${sufixo}`

    await page.goto('/catalogo')
    await page.getByRole('button', { name: '＋ Adicionar' }).click()
    await page.getByLabel('Nome (PT) *').fill(nome)
    await page.getByLabel('Nome (EN) *').fill(`Detox photo ${sufixo}`)
    await page.getByLabel('Preço *').fill('12.00')
    await page.getByLabel('Foto do adicional').setInputFiles(png(0))
    await page.getByRole('button', { name: 'Salvar adicional' }).click()

    const item = page.getByRole('listitem').filter({ hasText: nome })
    await expect(item.locator('img')).toBeVisible({ timeout: 15_000 })
    const primeira = await lerAdicional(nome)
    addonComFoto = primeira?.id ?? null
    expect(primeira?.photo).toContain(`/addons/${primeira?.id}/`)

    // trocar: o caso da cliente
    await item.getByRole('button', { name: 'Editar' }).click()
    await page.getByLabel('Foto do adicional').setInputFiles(png(1))
    await page.getByRole('button', { name: 'Salvar adicional' }).click()
    await expect.poll(async () => (await lerAdicional(nome))?.photo, { timeout: 15_000 })
      .not.toBe(primeira?.photo)

    // o link é sem sessão: a URL gravada tem de abrir sem login
    const nova = (await lerAdicional(nome))!.photo!
    const r = await fetch(nova)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toContain('image/png')
  })
})
