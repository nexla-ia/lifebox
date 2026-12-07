import { expect, test } from '@playwright/test'
import './env'

/** Cardápio aberto · /cardapio. Pedido da cliente, 07/12/2026: tem quem só
 *  quer olhar os pratos, e o link de pedido começa pelo telefone.
 *
 *  Sem login e sem fixture: a página só LÊ, e o que se compara é com o que o
 *  servidor devolve ao anon naquele momento — o menu é da cliente e muda toda
 *  semana, então contar um número fixo quebraria na segunda seguinte. */

const URL = process.env.VITE_SUPABASE_URL
const ANON = process.env.VITE_SUPABASE_ANON_KEY

async function rpcAnon<T>(fn: string): Promise<T> {
  const r = await fetch(`${URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: ANON!, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) throw new Error(`${fn} devolveu ${r.status}: ${await r.text()}`)
  return r.json() as Promise<T>
}

type Catalogo = { dishes: { name_en: string; name_pt: string }[] }

test.describe('cardápio aberto', () => {
  test.skip(!URL || !ANON, 'defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY')

  test('abre sem login e sem pedir nada, com os pratos que o link oferece', async ({ page }) => {
    const cat = await rpcAnon<Catalogo>('fn_link_catalogo')

    await page.goto('/cardapio')
    await expect(page.getByRole('heading', { name: 'This week’s menu' }))
      .toBeVisible({ timeout: 20_000 })

    // o ponto da página: nenhum campo para preencher
    await expect(page.getByRole('textbox')).toHaveCount(0)
    // os MESMOS pratos do link, contados no servidor agora
    await expect(page.locator('article')).toHaveCount(cat.dishes.length)
    if (cat.dishes.length > 0) {
      await expect(page.getByRole('heading', { name: cat.dishes[0].name_en, exact: true }).first())
        .toBeVisible()
    }
    // página pública: nada do menu da equipe
    await expect(page.getByRole('link', { name: 'Semana' })).toHaveCount(0)
  })

  test('em português, e "Quero fazer meu pedido" leva ao link no mesmo idioma', async ({ page }) => {
    const semana = await rpcAnon<{ aberto: boolean }>('fn_link_semana')

    await page.goto('/cardapio?lang=pt')
    await expect(page.getByRole('heading', { name: 'Cardápio da semana' }))
      .toBeVisible({ timeout: 20_000 })

    const pedir = page.getByRole('link', { name: /Quero fazer meu pedido/ })
    if (!semana.aberto) {
      // depois do cutoff o cardápio fica, mas não convida a pedir semana fechada
      await expect(pedir).toHaveCount(0)
      await expect(page.getByText(/já fecharam/)).toBeVisible()
      return
    }
    await pedir.click()
    await expect(page).toHaveURL(/\/pedido\?lang=pt/)
    await expect(page.getByRole('heading', { name: 'Vamos começar pelos seus dados' }))
      .toBeVisible({ timeout: 20_000 })
  })
})
