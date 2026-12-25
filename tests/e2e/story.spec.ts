// D30 story mode in the browser (spec sections 24-25): a level's own scenery, the fly-in, the story HUD, gates,
// checkpoints and retry, the rank and the carrier's story list. Driven through window.__pv.advance (KB recipe 11).
import { test, expect, type Page } from '@playwright/test'

const errorsOf = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  return errors
}
const fresh = async (page: Page, q = '') => {
  await page.goto(`./?seed=1${q}`)
  await page.waitForFunction(() => !!window.__pv)
  await page.evaluate(() => { localStorage.removeItem('pv-save'); localStorage.removeItem('pv-campaign') })
  await page.reload()
  await page.waitForFunction(() => !!window.__pv)
}
/** Autopilot in 5 s steps until `done` holds or the level ends. */
const fly = (page: Page, until: string, steps = 60) => page.evaluate(({ until, steps }) => {
  const pv = window.__pv
  pv.autopilot(true)
  const done = new Function('s', `return ${until}`) as (s: unknown) => boolean
  for (let i = 0; i < steps && pv.state().status === 'playing' && !done(pv.state()); i++) pv.advance(5)
  return { status: pv.state().status, zone: pv.state().level?.zone ?? -1 }
}, { until, steps })

test('D30 + D31 (LVL-6..10, OBJ-13, CMP-8, STY-1, STY-4): STORY briefs level 1 at the ops table, flies it with its own scenery and HUD; the win pays a rank, the debrief plays over it, level 2 opens', async ({ page }) => {
  const errors = errorsOf(page)
  await fresh(page)
  await expect(page.getByRole('button', { name: /^STORY/ })).toContainText('Level 01 · Landfall')
  await page.getByRole('button', { name: /^STORY/ }).click()
  // [STY-1] the briefing: two portraits, the speaker lit, a subtitle, tap to advance, skippable
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('brief')
  await expect(page.locator('[data-brief-title]')).toHaveText('LANDFALL')
  let b = (await page.evaluate(() => window.__pv.story())).brief
  expect(b).toMatchObject({ active: true, index: 0, said: ['b01-1'], left: 'vale', right: 'ada', speaking: 'vale' })
  await expect(page.locator('#brief [data-line-who]')).toHaveText('CMDR ILSE VALE')
  await expect(page.locator('#brief [data-line-text]')).toContainText('Sorry about the wake-up')
  await page.getByRole('button', { name: /^NEXT/ }).click()
  await page.locator('#brief').click({ position: { x: 300, y: 220 } }) // a tap anywhere on the table moves on too
  b = (await page.evaluate(() => window.__pv.story())).brief
  expect(b.said).toEqual(['b01-1', 'b01-2', 'b01-3'])
  await page.screenshot({ path: 'test-results/d31-briefing.png' })
  expect(await page.evaluate(() => window.__pv.state().tick)).toBe(0) // nothing flies under the briefing
  await page.getByRole('button', { name: /^SKIP BRIEFING/ }).click()
  // [STY-10] the drop: letterboxed, voiced lines, the act card; Esc skips it into the fly-in
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('cut')
  expect((await page.evaluate(() => window.__pv.cut())).id).toBe('drop')
  await expect(page.locator('#cut [data-cut-card]')).toHaveText('ACT ONE · LANDFALL')
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  const lv = await page.evaluate(() => window.__pv.level())
  expect(lv.id).toBe('s01-landfall')
  expect(lv.card).toBe(true) // [LVL-10]
  expect(lv.intro).toBeGreaterThan(0)
  expect(lv.walls).toBeGreaterThan(40) // [LVL-7]
  expect(lv.gates).toEqual([true, true]) // both gated links shut [LVL-8]
  expect(lv.checkpoint).toBe(0)
  const tick0 = await page.evaluate(() => window.__pv.state().tick)
  await page.waitForTimeout(600)
  expect(await page.evaluate(() => window.__pv.state().tick)).toBe(tick0) // the sim waits for the fly-in
  const ri = await page.evaluate(() => window.__pv.renderInfo())
  expect(ri.theme).toBe('yard')
  expect(ri.contacts).toBeGreaterThan(100)
  await page.evaluate(() => window.__pv.advance(1))
  await expect(page.locator('[data-testid="story"]')).toBeVisible()
  await expect(page.locator('.hud-story-text')).toHaveText('Walk to the marker on the landing pad') // [OBJ-14]
  await expect(page.locator('.hud-top')).toContainText('ZONE 1 OF 3')
  await page.screenshot({ path: 'test-results/d30-level1.png' })
  // the first zone done: a checkpoint, and the gate out of it opens
  expect((await fly(page, 's.level.zone >= 1')).zone).toBe(1)
  const after = await page.evaluate(() => window.__pv.level())
  expect(after.checkpoint).toBe(1)
  await page.evaluate(() => window.__pv.advance(2)) // the membrane withers
  expect((await page.evaluate(() => window.__pv.level())).gates[0]).toBe(false)
  await expect(page.locator('.hud-marker')).toBeVisible()
  // the rest of the level
  expect((await fly(page, 'false')).status).toBe('won')
  await page.evaluate(() => window.__pv.advance(3)) // the end screen comes 2.2 s after the result (a level renders slowly headless)
  await expect.poll(() => page.evaluate(() => window.__pv.screen()), { timeout: 10000 }).toBe('end')
  await expect(page.locator('[data-rank]')).toBeVisible()
  await expect(page.locator('[data-stats]')).toContainText('Rank')
  await expect(page.locator('[data-paid]')).toContainText('opened 02 Evacuation Road')
  await page.screenshot({ path: 'test-results/d30-end.png' })
  // [STY-4] the debrief speaks over the rank once the radio's win line is done, and moves on by itself
  await expect(page.locator('[data-debrief]')).toBeVisible({ timeout: 20000 })
  const d = (await page.evaluate(() => window.__pv.story())).debrief
  expect(d.active).toBe(true)
  expect(d.said[0]).toBe('d01-1')
  await expect(page.locator('[data-debrief] [data-line-text]')).not.toHaveText('')
  expect(['d01-1', 'd01-3', 'd01-4'].slice(0, d.said.length)).toEqual(d.said) // the level 1 debrief, in order (no dockers saved on this run)
  await page.screenshot({ path: 'test-results/d31-debrief.png' })
  await page.locator('[data-action="debrief-skip"]').click({ timeout: 4000 }).catch(() => {}) // it may have finished by itself already
  await expect(page.locator('[data-debrief]')).toBeHidden()
  await page.getByRole('button', { name: 'RETURN TO CARRIER' }).click()
  await expect(page.locator('[data-action="sortie:s01-landfall"]')).toContainText('RANK')
  await expect(page.locator('[data-action="sortie:s02-evac-road"]')).toContainText('OPEN')
  await expect(page.locator('[data-action="sortie:s03-foundry-line"]')).toContainText('LOCKED')
  await page.locator('[data-action="sortie:s02-evac-road"]').click()
  await expect(page.locator('[data-brief-obj]')).toContainText('STORY · LEVEL 02')
  await expect(page.locator('.hub-side')).toHaveCount(3)
  expect(errors).toEqual([])
})

test('D30 (CHK-1, CHK-2, CMP-8): a lost level offers RETRY FROM CHECKPOINT and resumes at the last finished zone with full armour; it pays nothing', async ({ page }) => {
  const errors = errorsOf(page)
  await fresh(page, '&mission=s01-landfall&nointro')
  await page.evaluate(() => window.__pv.action('new'))
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  expect((await fly(page, 's.level.zone >= 1')).zone).toBe(1)
  const st = await page.evaluate(() => { const pv = window.__pv; pv.autopilot(false); pv.state().frame.hp = 0; pv.advance(0.1); return pv.state().status }) // the frame goes down (LVL-5)
  expect(st).toBe('lost')
  await page.evaluate(() => window.__pv.advance(3)) // the end screen comes 2.2 s after the result (a level renders slowly headless)
  await expect.poll(() => page.evaluate(() => window.__pv.screen()), { timeout: 10000 }).toBe('end')
  await expect(page.getByRole('button', { name: 'RETRY FROM CHECKPOINT' })).toBeVisible()
  await expect(page.locator('[data-rank]')).toBeHidden()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pv-campaign') ?? '{"salvage":0}').salvage ?? 0)).toBe(0)
  await page.getByRole('button', { name: 'RETRY FROM CHECKPOINT' }).click()
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  const s = await page.evaluate(() => { const st = window.__pv.state(); return { zone: st.level!.zone, retries: st.level!.retries, hp: st.frame.hp, status: st.status, gates: window.__pv.level().gates } })
  expect(s.zone).toBe(1)
  expect(s.retries).toBe(1)
  expect(s.hp).toBeGreaterThan(50)
  expect(s.status).toBe('playing')
  expect(s.gates[0]).toBe(false) // the finished zone's gate stands open
  expect(errors).toEqual([])
})

test('OBJ-14 (owner bug "killed in seconds"): a fresh STORY run on the real clock with no input is not attacked; walking wakes Spores, not Lancers', async ({ page }) => {
  const errors = errorsOf(page)
  await fresh(page)
  await page.getByRole('button', { name: /^STORY/ }).click()
  await page.getByRole('button', { name: /^SKIP BRIEFING/ }).click() // [STY-1]
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('cut')
  await page.keyboard.press('Escape') // [STY-10] the drop
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  // the fly-in, then 2.5 s of play on the page's own clock with nobody at the controls (a level renders slowly headless)
  await expect.poll(() => page.evaluate(() => window.__pv.state().tick), { timeout: 120000 }).toBeGreaterThanOrEqual(150)
  const idle = await page.evaluate(() => { const s = window.__pv.state(); return { hp: s.frame.hp, hpMax: window.__pv.hud().hpMax, enemies: s.enemies.length, t: s.tick / 60 } })
  expect(idle.t).toBeGreaterThan(2)
  expect(idle.hp).toBe(idle.hpMax)
  expect(idle.enemies).toBe(0)
  await page.evaluate(() => { window.__pv.drive({ moveY: 1 }); window.__pv.advance(4); window.__pv.drive(null) })
  const woke = await page.evaluate(() => window.__pv.state().enemies.map((e) => e.kind))
  expect(woke.length).toBeGreaterThan(0)
  expect(woke.filter((k) => k === 'lancer' || k === 'mortar' || k === 'skimmer')).toEqual([])
  expect(errors).toEqual([])
})

test('D32 (STY-6, STY-7): on Signal Hill Dax breaks in on the program band 20 s in, and the radio keeps 8 s between reactive lines', async ({ page }) => {
  const errors = errorsOf(page)
  await fresh(page, '&mission=s07-signal-hill&nointro&nobrief')
  await page.evaluate(() => window.__pv.action('new'))
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  await page.evaluate(() => { const pv = window.__pv; pv.autopilot(true); while (pv.state().status === 'playing' && (pv.state().level?.time ?? 0) < 22) pv.advance(2) })
  await expect.poll(() => page.evaluate(() => window.__pv.audio().said.includes('r-dx-07-1')), { timeout: 30000 }).toBe(true)
  await expect(page.locator('.comms-who')).toHaveText('PROGRAM BAND')
  const r = await page.evaluate(() => window.__pv.radio())
  expect(r.said[0]).toBe('r-dx-07-1')
  for (let i = 1; i < r.at.length; i++) expect(r.at[i] - r.at[i - 1]).toBeGreaterThanOrEqual(8000)
  expect(errors).toEqual([])
})

test('D33 (STY-10..12): a cutscene is letterboxed and voiced, a tap moves a line on, Esc skips; the tower scene shows HALBERD refinished black, and the act card closes it', async ({ page }) => {
  const errors = errorsOf(page)
  await fresh(page, '&mission=s04-lumen&nointro&nobrief')
  await page.evaluate(() => window.__pv.action('new'))
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  const tick0 = await page.evaluate(() => { window.__pv.playCut('tower'); return window.__pv.state().tick })
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('cut')
  await expect(page.locator('.hud')).toBeHidden()
  await expect(page.locator('#cut [data-cut-who]')).toHaveText('CMDR ILSE VALE')
  await expect(page.locator('#cut [data-cut-text]')).toContainText('last ship')
  await page.locator('#cut').click()
  await expect.poll(() => page.evaluate(() => window.__pv.cut().tinted), { timeout: 30000 }).toBe(true) // the rig loaded and went black
  const c = await page.evaluate(() => window.__pv.cut())
  expect(c).toMatchObject({ active: true, id: 'tower', halberd: true })
  expect(c.index).toBeGreaterThanOrEqual(1) // a line also moves on by itself once it has been read
  await expect(page.locator('.comms')).toBeHidden()
  await page.waitForTimeout(1800)
  await page.screenshot({ path: 'test-results/d33-tower.png' })
  // tap through the lines until the act card comes up (a line also moves on by itself, so tap by script, not by pointer)
  await expect.poll(() => page.evaluate(() => { const c = window.__pv.cut(); if (!c.card) (document.querySelector('#cut') as HTMLElement).click(); return window.__pv.cut().card }), { timeout: 20000, intervals: [250] }).toBe(true)
  await expect(page.locator('#cut [data-cut-card]')).toHaveText('ACT TWO · THE MOUND')
  expect((await page.evaluate(() => window.__pv.cut())).said).toEqual(['c-tower-01', 'c-tower-02', 'c-tower-03', 'c-tower-04', 'c-tower-05', 'c-tower-06', 'c-tower-07', 'c-tower-08'])
  expect(await page.evaluate(() => window.__pv.state().tick)).toBe(tick0) // nothing ticks under a cutscene
  await expect.poll(() => page.evaluate(() => window.__pv.screen()), { timeout: 10000 }).toBe('play')
  // the handshake: Sunny's voice is in the choir only when she was not saved
  expect(await page.evaluate(() => window.__pv.playCut('handshake'))).toBe(true)
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  expect(errors).toEqual([])
})
