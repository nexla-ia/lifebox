import { expect, test, type Page } from '@playwright/test'
import './env'

/** A folha de Produção impressa cabe em UMA página (pedido da cliente,
 *  11/12/2026: "precisava que ficasse tudo numa folha só").
 *
 *  No papel a largura cai abaixo do `md` e os três blocos saíam empilhados,
 *  com as linhas altas da tela — duas páginas. O que se mede aqui é o PDF que
 *  o próprio Chromium gera em Letter, com as regras de impressão do CSS: é a
 *  mesma conta que o diálogo de imprimir faz.
 *
 *  Só LÊ: abre a folha da semana corrente com os pedidos que existirem. Roda
 *  com os dois perfis que imprimem, porque a Cozinha tem outro desenho (alto
 *  contraste, letra maior) e é ela quem mais estoura. */

const perfis = [
  { nome: 'Administrador', email: process.env.E2E_EMAIL, senha: process.env.E2E_SENHA },
  { nome: 'Cozinha', email: process.env.E2E_COZINHA_EMAIL, senha: process.env.E2E_COZINHA_SENHA },
]

async function login(page: Page, e: string, s: string) {
  await page.goto('/')
  await page.getByLabel('E-mail').fill(e)
  await page.getByLabel('Senha').fill(s)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/overview|semana|producao/, { timeout: 20_000 })
}

/** Páginas de um PDF: cada uma é um objeto `/Type /Page` (o `/Pages` é a
 *  árvore, por isso o `[^s]`). */
const paginas = (pdf: Buffer) =>
  (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length

for (const p of perfis) {
  test(`folha de produção cabe em uma página · ${p.nome}`, async ({ page }, info) => {
    test.skip(!p.email || !p.senha, `defina o login de ${p.nome} no .env.local`)
    await login(page, p.email!, p.senha!)
    await page.goto('/producao')
    // espera o CONTEÚDO, não o cabeçalho: o esqueleto nunca estoura
    await expect(page.getByRole('button', { name: 'Imprimir folha' })).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('.skeleton')).toHaveCount(0, { timeout: 20_000 })

    const pdf = await page.pdf({ format: 'Letter', printBackground: true, preferCSSPageSize: true })
    await info.attach(`folha-${p.nome}.pdf`, { body: pdf, contentType: 'application/pdf' })
    expect(paginas(pdf), 'a folha impressa passou de uma página').toBe(1)
  })
}
