import { expect, test } from '@playwright/test'
import './env'

/** Relato da cliente, 09/12/2026: "estou editando, troco de tela, e quando
 *  volto sumiu tudo, sem salvar".
 *
 *  Ao voltar para a aba, o Supabase renova a sessão e avisa com um objeto de
 *  sessão NOVO. O AuthProvider recarregava o perfil a cada aviso, `loading`
 *  voltava a true e o guarda de rota trocava a tela inteira por "Carregando…"
 *  — desmontando o formulário com tudo que estava digitado.
 *
 *  O teste simula a aba saindo e voltando, que é o que acontece quando a
 *  pessoa vai ao WhatsApp e retorna, e confere que o que foi digitado ficou. */

const email = process.env.E2E_EMAIL
const senha = process.env.E2E_SENHA

test.skip(!email || !senha, 'defina E2E_EMAIL e E2E_SENHA para rodar')

test('voltar para a aba não apaga o formulário em edição', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-mail').fill(email!)
  await page.getByLabel('Senha').fill(senha!)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL(/overview|semana/, { timeout: 20_000 })

  await page.goto('/clientes')
  await page.getByRole('button', { name: /Novo cliente/ }).click()
  const nome = page.getByLabel('Nome *')
  await nome.fill('Rascunho que não pode sumir')

  // O supabase-js só renova o token quando ele está perto de vencer (em
  // produção, a cada hora). Para não esperar uma hora, o teste marca o token
  // guardado como "vence em 10 s" — é a situação de quem deixou a aba parada.
  await page.evaluate(() => {
    const chave = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k))
    if (!chave) throw new Error('sessão do Supabase não encontrada no localStorage')
    const s = JSON.parse(localStorage.getItem(chave)!)
    s.expires_at = Math.floor(Date.now() / 1000) + 10
    localStorage.setItem(chave, JSON.stringify(s))
  })
  const renovou = page.waitForResponse((r) => r.url().includes('/auth/v1/token'), { timeout: 15_000 })

  // a aba sai de vista e volta: é aqui que o supabase-js confere a sessão
  for (const estado of ['hidden', 'visible']) {
    await page.evaluate((v) => {
      Object.defineProperty(document, 'visibilityState', { value: v, configurable: true })
      Object.defineProperty(document, 'hidden', { value: v === 'hidden', configurable: true })
      // bubbles: o supabase-js escuta na `window`, não no `document`
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    }, estado)
  }
  // a renovação tem de ter acontecido, senão o teste não provou nada
  await renovou
  // e dá tempo de o perfil recarregar e, se fosse o caso, de a tela piscar
  await page.waitForTimeout(2000)

  await expect(nome).toHaveValue('Rascunho que não pode sumir')
})
