// Touch controls at phone size (owner D9, spec TCH-1..6). Real multi-touch goes through the Chrome DevTools
// Protocol, because Playwright's touchscreen API has one finger only. The game advances through window.__pv.
import { test, expect, type Page, type CDPSession } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

class Fingers {
  private points = new Map<number, { x: number; y: number }>()
  constructor(private cdp: CDPSession) {}
  private send(type: 'touchStart' | 'touchMove' | 'touchEnd') {
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...this.points].map(([id, p]) => ({ id, x: p.x, y: p.y })) })
  }
  async down(id: number, x: number, y: number) { this.points.set(id, { x, y }); await this.send('touchStart') }
  async move(id: number, x: number, y: number) { this.points.set(id, { x, y }); await this.send('touchMove') }
  async up(id: number) { this.points.delete(id); await this.send('touchEnd') }
}

async function start(page: Page, mode: 'calm' | 'sturdy' | 'live' = 'calm'): Promise<Fingers> {
  // calm: no swarm (M2b enemies stagger an idle frame); sturdy: the swarm comes but cannot stagger or destroy the frame
  await page.goto(mode === 'live' ? './?seed=5' : `./?seed=5&${mode}`)
  await page.waitForFunction(() => !!window.__pv)
  await page.evaluate(() => localStorage.removeItem('pv-save'))
  await page.getByRole('button', { name: 'NEW SORTIE' }).tap()
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  await page.evaluate(() => window.__pv.advance(0.1))
  return new Fingers(await page.context().newCDPSession(page))
}

const centre = (page: Page, b: string) => page.evaluate((b) => window.__pv.touchCentre(b), b)
const adv = (page: Page, s: number) => page.evaluate((s) => window.__pv.advance(s), s)
const st = (page: Page) => page.evaluate(() => window.__pv.state())

test('TCH-5/6: the overlay shows on touch, keeps the HUD clear of thumbs, hides on a key press', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await start(page)
  await expect(page.locator('.tpad')).toBeVisible()
  // nothing of the HUD under the right-thumb cluster or the stick
  const overlap = await page.evaluate(() => {
    const hud = ['.hud-reactor', '.hud-armour', '.hud-callout', '.hud-top'].map((s) => document.querySelector(s)!.getBoundingClientRect())
    const btns = Array.from(document.querySelectorAll('.t-btn:not(.t-pause)')).map((e) => e.getBoundingClientRect())
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    return hud.some((h) => h.width > 0 && btns.some((b) => hit(h, b)))
  })
  expect(overlap).toBe(false)
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('#view')!).touchAction)).toBe('none')
  await page.screenshot({ path: 'test-results/touch-portrait.png' })
  await page.keyboard.press('KeyW')
  await adv(page, 0.05)
  await expect(page.locator('.tpad')).toBeHidden()
  expect(errors).toEqual([])
})

test('TCH-1: the stick moves the frame, and lifting the thumb stops it', async ({ page }) => {
  const f = await start(page)
  const p0 = (await st(page)).frame.pos
  await f.down(1, 90, 700)
  await f.move(1, 90, 660)
  await f.move(1, 90, 630) // full tilt up = forward
  await adv(page, 1)
  const p1 = (await st(page)).frame.pos
  expect(Math.hypot(p1.x - p0.x, p1.z - p0.z)).toBeGreaterThan(8)
  await f.up(1)
  await adv(page, 1)
  const v = (await st(page)).frame.vel
  expect(Math.hypot(v.x, v.z)).toBeLessThan(0.5)
})

test('TCH-2: a drag on the right half turns the camera', async ({ page }) => {
  const f = await start(page)
  const y0 = (await page.evaluate(() => window.__pv.camera())).yaw
  await f.down(2, 300, 420)
  for (let x = 290; x >= 200; x -= 15) await f.move(2, x, 420)
  await adv(page, 0.1)
  await f.up(2)
  const y1 = (await page.evaluate(() => window.__pv.camera())).yaw
  expect(Math.abs(y1 - y0)).toBeGreaterThan(0.3)
})

test('TCH-7 (owner): holding RIFLE and dragging the same thumb aims while it fires; it never slides onto another button', async ({ page }) => {
  const f = await start(page)
  const c = await centre(page, 'fire')
  const y0 = (await page.evaluate(() => window.__pv.camera())).yaw
  const shots0 = (await st(page)).stats.shots
  await f.down(4, c.x, c.y)
  for (let i = 1; i <= 8; i++) await f.move(4, c.x - i * 14, c.y - i * 6) // across the other buttons, up and left
  await adv(page, 0.3)
  const s1 = await st(page)
  expect(s1.frame.firing || s1.stats.shots > shots0).toBe(true)
  expect(s1.frame.melee).toBeNull() // it passed over BLADE without pressing it
  const y1 = (await page.evaluate(() => window.__pv.camera())).yaw
  expect(Math.abs(y1 - y0)).toBeGreaterThan(0.2)
  await f.up(4)
  await adv(page, 0.2)
  expect((await st(page)).frame.firing).toBe(false)
})

test('TCH-3: every button fires its action', async ({ page }) => {
  const f = await start(page, 'sturdy')
  await adv(page, 7) // the first surge is out of the vents and in lock range
  const tap = async (b: string) => { const c = await centre(page, b); await f.down(9, c.x, c.y); await adv(page, 0.05); await f.up(9); }
  const hold = async (b: string, s: number) => { const c = await centre(page, b); await f.down(9, c.x, c.y); await adv(page, s); const r = await st(page); await f.up(9); return r }

  await tap('lock')
  expect((await st(page)).frame.lockId).not.toBeNull()

  const s0 = await st(page)
  const afterFire = await hold('fire', 0.5)
  expect(afterFire.stats.shots).toBeGreaterThan(s0.stats.shots)
  await adv(page, 1)

  const d0 = (await st(page)).stats.dashes
  await tap('dash')
  expect((await st(page)).stats.dashes).toBe(d0 + 1)
  await adv(page, 0.6)

  const c = await centre(page, 'melee')
  const sw0 = (await st(page)).stats.swings
  await f.down(9, c.x, c.y)
  await adv(page, 0.05)
  expect((await st(page)).stats.swings).toBeGreaterThan(sw0) // a swing started (the live loop may have finished it already)
  await f.up(9)
  await adv(page, 1)

  const afterBoost = await hold('boost', 0.6)
  expect(afterBoost.frame.pos.y).toBeGreaterThan(1)
  await adv(page, 1)

  // M2: beam (hold, release), missiles (hold, release), Arc skills, Overdrive and its Break
  await adv(page, 2.6) // beam cooldown and heat settle
  const b0 = (await st(page)).stats.beams
  await hold('beam', 1.0)
  await adv(page, 0.1)
  expect((await st(page)).stats.beams).toBe(b0 + 1)
  await adv(page, 1)

  const m0 = (await st(page)).stats.missiles
  await hold('missiles', 0.8)
  await adv(page, 0.1)
  expect((await st(page)).stats.missiles).toBeGreaterThan(m0)
  await adv(page, 1)

  await page.evaluate(() => window.__pv.fill({ arc: 100 }))
  const sk0 = (await st(page)).stats.storms
  await tap('skill1')
  expect((await st(page)).stats.storms).toBe(sk0 + 1)
  await adv(page, 0.8)
  if ((await page.evaluate(() => window.__pv.hud().rushReady))) {
    const r0 = (await st(page)).stats.rushes
    await tap('skill2')
    expect((await st(page)).stats.rushes).toBe(r0 + 1)
    await adv(page, 0.8)
  }

  await page.evaluate(() => window.__pv.fill({ od: 100 }))
  await adv(page, 0.05)
  await expect(page.locator('.t-overdrive')).toHaveClass(/ready/)
  await tap('overdrive')
  expect((await st(page)).frame.odLeft).toBeGreaterThan(0)
  await adv(page, 1)
  const br0 = (await st(page)).stats.breaks
  await tap('overdrive') // again: the Break
  expect((await st(page)).stats.breaks).toBe(br0 + 1)
  expect((await st(page)).frame.odLeft).toBe(0)

  expect((await st(page)).status).toBe('playing') // every press above landed on a live frame
  await tap('pause')
  expect(await page.evaluate(() => window.__pv.screen())).toBe('pause')
})

test('TCH-4: two thumbs at once both register (stick and rifle together)', async ({ page }) => {
  const f = await start(page)
  await adv(page, 7)
  const p0 = (await st(page)).frame.pos
  const shots0 = (await st(page)).stats.shots
  const fire = await centre(page, 'fire')
  await f.down(1, 90, 700)
  await f.down(2, fire.x, fire.y)
  await f.move(1, 40, 700) // full tilt left, while the rifle is held
  await adv(page, 1)
  const s = await st(page)
  expect(Math.hypot(s.frame.pos.x - p0.x, s.frame.pos.z - p0.z)).toBeGreaterThan(6)
  expect(s.stats.shots).toBeGreaterThan(shots0 + 4)
  await f.up(1)
  await f.up(2)
  // a long press on a button selects nothing (rule 24)
  expect(await page.evaluate(() => String(getSelection()))).toBe('')
})

test('a whole mission plays to the end on touch input', async ({ page }) => {
  await start(page, 'live')
  await page.evaluate(() => window.__pv.touchPilot(true))
  let status = 'playing'
  for (let i = 0; i < 60 && status === 'playing'; i++) status = (await adv(page, 5)).status
  expect(['won', 'lost']).toContain(status) // M2b: the swarm can now beat the touch pilot (SIM-2); the input path is what this checks
  // touch input fired, hit and killed. The kill count is not asserted: since M2b the swarm can end a touch run early,
  // and the count shifts with the live ticks between test calls (it passed at 21+, failed at 2-20 on 2026-12-23)
  const stats = (await st(page)).stats
  expect(stats.shots).toBeGreaterThan(20)
  expect(stats.shotHits).toBeGreaterThan(5)
  expect(stats.kills).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.__pv.device())).toBe('touch')
})

test('landscape phone: overlay and HUD fit', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 })
  const f = await start(page)
  await adv(page, 6)
  await expect(page.locator('.tpad')).toBeVisible()
  expect(await hudClashes(page, f)).toEqual([])
  await page.screenshot({ path: 'test-results/touch-landscape.png' })
})

// The M2 HUD at phone size: no two HUD blocks overlap each other, and none sits under a button, with the longest
// callout showing (Overdrive). Found on the live site 2026-12-22: the arms panel sat on the armour readout.
async function hudClashes(page: Page, f: Fingers): Promise<string[]> {
  await page.evaluate(() => window.__pv.fill({ od: 100 }))
  await adv(page, 0.1)
  const c = await centre(page, 'overdrive')
  await f.down(41, c.x, c.y)
  await adv(page, 0.05)
  await f.up(41)
  await adv(page, 0.3)
  return page.evaluate(() => {
    // STORY-1: the radio box with the longest in-sortie line clears every HUD block, the crosshair and the buttons
    const comms = document.querySelector('.comms') as HTMLElement
    comms.querySelector('.comms-text')!.textContent = 'Foundry Line. Four nests rooted between the furnaces. Burn out the nests and the brood dies with them.'
    comms.style.transition = 'none'
    comms.classList.add('show')
    const names = ['.hud-reactor', '.hud-armour', '.hud-arms', '.hud-callout', '.comms', '.hud-crosshair']
    const rect = (s: string) => document.querySelector(s)!.getBoundingClientRect()
    const hit = (a: DOMRect, b: DOMRect) => a.width > 0 && b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    const out: string[] = []
    if (!document.querySelector('.hud-callout')!.textContent!.includes('OVERDRIVE')) out.push('callout did not show Overdrive')
    for (let i = 0; i < names.length; i++)
      for (let j = i + 1; j < names.length; j++) if (hit(rect(names[i]), rect(names[j]))) out.push(`${names[i]} x ${names[j]}`)
    if (hit(rect('.comms'), rect('.hud-top'))) out.push('.comms x .hud-top')
    for (const n of [...names, '.hud-top'])
      for (const b of Array.from(document.querySelectorAll('.t-btn:not(.t-pause)')))
        if (hit(rect(n), b.getBoundingClientRect())) out.push(`${n} x ${b.className}`)
    return out
  })
}

test('M2 HUD at phone size: no HUD block overlaps another or a button, in portrait', async ({ page }) => {
  const f = await start(page)
  await adv(page, 2)
  expect(await hudClashes(page, f)).toEqual([])
  await page.screenshot({ path: 'test-results/touch-portrait-m2.png' })
})

test('D28 (DASH-7, DASH-1): on touch, DASH during a lunge cancels it into a boost; the button turns red when the next boost would overheat', async ({ page }) => {
  const f = await start(page, 'sturdy')
  await adv(page, 7) // the first surge is out of the vents
  await page.evaluate(() => window.__pv.freeze(true))
  // a far target ahead: the first enemy of the surge, moved 24 m in front of the frame
  const placed = await page.evaluate(() => {
    const pv = window.__pv
    const s = pv.state()
    for (let i = 0; i < 600 && !s.enemies.some((x) => x.mode !== 'emerge'); i++) pv.advance(1 / 60)
    const e = s.enemies.find((x) => x.mode !== 'emerge')
    if (!e) return false
    s.frame.pos = { x: 0, y: 0, z: -40 }; s.frame.vel = { x: 0, y: 0, z: 0 }; s.frame.yaw = 0; s.frame.legYaw = 0; s.frame.heat = 0; s.frame.melee = null; s.frame.dash = null
    for (const o of s.enemies) if (o !== e) o.pos = { x: 60, y: o.pos.y, z: 40 }
    e.pos = { x: 0, y: e.pos.y, z: -16 }; e.hp = e.hpMax = 5000; e.mode = 'hold'; e.attackIn = 1e9
    pv.look(0, -0.05)
    return true
  })
  expect(placed).toBe(true)
  const tap = async (b: string) => { const c = await centre(page, b); await f.down(9, c.x, c.y); await adv(page, 1 / 60); await f.up(9) }
  await tap('melee')
  await adv(page, 0.12)
  expect((await st(page)).frame.melee?.lunging).toBe(true)
  const c0 = (await st(page)).stats.cancels
  await tap('dash')
  const s1 = await st(page)
  expect(s1.frame.melee).toBeNull()
  expect(s1.frame.dash).not.toBeNull()
  expect(s1.stats.cancels).toBe(c0 + 1)
  // near the redline the DASH button warns
  await page.evaluate(() => { window.__pv.state().frame.heat = 90; window.__pv.advance(1 / 60) })
  await expect(page.locator('.t-dash')).toHaveClass(/hot/)
  await page.evaluate(() => window.__pv.freeze(false))
})
