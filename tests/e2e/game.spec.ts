// End-to-end gates for M1. The game is driven through window.__pv.advance(sec) and the autopilot, never wall-clock
// waits or held keys (KB recipe 11). Rule ids: 22 (save/Continue), 24 (no long-press selection), 21 (own look).
import { test, expect, chromium, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const errorsOf = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  return errors
}

async function startSortie(page: Page) {
  await page.goto('./?seed=7')
  await page.waitForFunction(() => !!window.__pv)
  await page.getByRole('button', { name: 'NEW SORTIE' }).click()
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
}

test('smoke: title, a sortie starts, HUD has no undefined/NaN/null', async ({ page }) => {
  const errors = errorsOf(page)
  await startSortie(page)
  await page.evaluate(() => { window.__pv.autopilot(true); window.__pv.advance(6) })
  const text = await page.locator('#ui').innerText()
  expect(text).not.toMatch(/undefined|NaN|null/)
  expect(text).toContain('ARMOUR')
  expect(text).toContain('REACTOR')
  await page.screenshot({ path: 'test-results/smoke-play.png' })
  expect(errors).toEqual([])
})

test('autopilot clears the mission and the end screen clears the save', async ({ page }) => {
  const errors = errorsOf(page)
  await startSortie(page)
  await page.evaluate(() => window.__pv.autopilot(true))
  let status = 'playing'
  for (let i = 0; i < 40 && status === 'playing'; i++) status = await page.evaluate(() => window.__pv.advance(5).status)
  expect(status).toBe('won')
  await page.evaluate(() => window.__pv.advance(3)) // the end screen follows the callout
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('end')
  await expect(page.locator('#end')).toContainText('SYNC HELD')
  expect(await page.evaluate(() => localStorage.getItem('pv-save'))).toBeNull()
  await page.screenshot({ path: 'test-results/end-won.png' })
  expect(errors).toEqual([])
})

test('rule 22: play, close, reopen, Continue reopens the same tick, paused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-profile-'))
  const base = test.info().project.use.baseURL!
  let ctx = await chromium.launchPersistentContext(dir, { viewport: { width: 1280, height: 720 } })
  let page = ctx.pages()[0] ?? (await ctx.newPage())
  await page.goto(base + '?seed=11')
  await page.waitForFunction(() => !!window.__pv)
  await page.getByRole('button', { name: 'NEW SORTIE' }).click()
  await page.evaluate(() => { window.__pv.autopilot(true); window.__pv.advance(12) })
  await page.keyboard.press('Escape') // pausing saves and stops the clock
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('pause')
  const before = await page.evaluate(() => JSON.stringify(window.__pv.state()))
  await ctx.close()

  ctx = await chromium.launchPersistentContext(dir, { viewport: { width: 1280, height: 720 } })
  page = ctx.pages()[0] ?? (await ctx.newPage())
  await page.goto(base)
  await page.waitForFunction(() => !!window.__pv)
  const cont = page.getByRole('button', { name: /CONTINUE SORTIE/ })
  await expect(cont).toBeVisible()
  await expect(cont).toContainText('Kessler Yard')
  await expect(cont).toContainText(/Surge \d of 3/)
  await expect(cont).toContainText(/kills/)
  await cont.click()
  expect(await page.evaluate(() => window.__pv.screen())).toBe('pause')
  const after = await page.evaluate(() => JSON.stringify(window.__pv.state()))
  expect(after).toBe(before)
  // and it plays on from there
  await page.getByRole('button', { name: 'RESUME' }).click()
  const t = await page.evaluate(() => window.__pv.advance(1).tick)
  expect(t).toBeGreaterThanOrEqual(JSON.parse(before).tick + 60) // the live loop also ticks after Resume
  await ctx.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('rule 22: a damaged save is refused with a reason and can be discarded (asks once more)', async ({ page }) => {
  await page.goto('./')
  await page.evaluate(() => localStorage.setItem('pv-save', '{not json'))
  await page.reload()
  await page.waitForFunction(() => !!window.__pv)
  await expect(page.locator('[data-save-note]')).toContainText('could not be read')
  await expect(page.getByRole('button', { name: /CONTINUE SORTIE/ })).toBeHidden()
  await page.getByRole('button', { name: 'DISCARD SAVE' }).click()
  await expect(page.locator('#confirm')).toBeVisible()
  await page.getByRole('button', { name: 'YES' }).click()
  expect(await page.evaluate(() => localStorage.getItem('pv-save'))).toBeNull()
  await expect(page.getByRole('button', { name: 'DISCARD SAVE' })).toBeHidden()
})

test('rule 22: an old-version save and a missing mission each say why', async ({ page }) => {
  await page.goto('./')
  await page.evaluate(() => localStorage.setItem('pv-save', JSON.stringify({ game: 'project-vanguard', version: 99 })))
  await page.reload()
  await expect(page.locator('[data-save-note]')).toContainText('another version')
  await page.evaluate(() => localStorage.setItem('pv-save', JSON.stringify({ game: 'project-vanguard', version: 1, snapshot: { v: 1, frame: {}, enemies: [], status: 'playing', setup: { missionId: 'gone' } } })))
  await page.reload()
  await expect(page.locator('[data-save-note]')).toContainText('no longer in the game')
})

test('rule 22: refused storage is never silent', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException('quota', 'QuotaExceededError') }
  })
  await startSortie(page)
  await expect(page.locator('.hud-callout')).toContainText('SAVING IS OFF')
  await page.evaluate(() => window.__pv.action('quit'))
  await expect(page.locator('[data-save-note]')).toContainText('Saving is off')
})

test('rule 24: no text selection or callout on long press (phone size)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const page = await ctx.newPage()
  await startSortie(page)
  expect(await page.evaluate(() => getComputedStyle(document.body).userSelect)).toBe('none')
  await page.locator('.hud-top').click({ clickCount: 3, force: true })
  expect(await page.evaluate(() => String(getSelection()))).toBe('')
  await ctx.close()
})

test('rule 21: the stylesheet carries none of Virtually Off\'s look', async ({ page }) => {
  await page.goto('./')
  const css = await page.evaluate(async () => {
    const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]'))
    const texts = await Promise.all(links.map((l) => fetch(l.href).then((r) => r.text())))
    return (texts.join('\n') + Array.from(document.querySelectorAll('style')).map((s) => s.textContent).join('\n')).toLowerCase()
  })
  expect(css.length).toBeGreaterThan(1000)
  for (const banned of ['chakra petch', 'share tech mono', '#5ff2ff', '#ffb547', '#e6f4ff', '#05070d']) expect(css).not.toContain(banned)
})

test('pause menu by keyboard: Escape pauses, Escape resumes', async ({ page }) => {
  await startSortie(page)
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('pause')
  await page.screenshot({ path: 'test-results/pause.png' })
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
})
