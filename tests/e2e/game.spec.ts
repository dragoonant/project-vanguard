// End-to-end gates for M1. The game is driven through window.__pv.advance(sec) and the autopilot, never wall-clock
// waits or held keys (KB recipe 11). Rule ids: 22 (save/Continue), 24 (no long-press selection), 21 (own look).
import { test, expect, chromium, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import missions from '../../src/data/missions.json' with { type: 'json' }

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

const QB_CLIP = /^qb_(f|fl|l|bl|b|br|r|fr)$/ // [DASH-11] the eight boost moves

test('smoke: title, a sortie starts, HUD has no undefined/NaN/null', async ({ page }) => {
  const errors = errorsOf(page)
  await startSortie(page)
  await page.evaluate(() => { window.__pv.autopilot(true); window.__pv.advance(6) })
  const text = await page.locator('#ui').innerText()
  expect(text).not.toMatch(/undefined|NaN|null/)
  expect(text).toContain('ARMOUR')
  expect(text).toMatch(/REACTOR|OVERHEAT|BOOST/)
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

test('M2: a mission on autopilot uses Overdrive, the heavies and both drones', async ({ page }) => {
  const errors = errorsOf(page)
  await startSortie(page)
  await page.evaluate(() => window.__pv.autopilot(true))
  let status = 'playing'
  for (let i = 0; i < 40 && status === 'playing'; i++) status = await page.evaluate(() => window.__pv.advance(5).status)
  const st = await page.evaluate(() => window.__pv.state().stats)
  expect(status).toBe('won')
  expect(st.overdrives).toBeGreaterThanOrEqual(1)
  expect(st.beams).toBeGreaterThan(0)
  expect(st.missiles).toBeGreaterThan(0)
  expect(st.pikeShots).toBeGreaterThan(0)
  const text = await page.locator('#ui').innerText()
  expect(text).not.toMatch(/undefined|NaN/)
  expect(errors).toEqual([])
})

test('GUN-3 (owner bug): with the crosshair on an enemy and no lock, the rifle hits it', async ({ page }) => {
  await startSortie(page)
  const pillars = missions.missions[0].arena.pillars
  let setup: { id: number; shots0: number; shotHits0: number } | null = null
  for (let tries = 0; tries < 40 && !setup; tries++) {
    await page.evaluate(() => window.__pv.advance(0.25))
    // aim at a Spore 10-18 m out that the frame can see (no tower between): the old parallel aim always missed
    // there (spec GUN-3 note). It runs straight at the frame,
    // so it stays under the crosshair for a short burst
    setup = await page.evaluate((pillars) => {
      const pv = window.__pv
      const s = pv.state()
      const f = s.frame
      const clear = (e: { pos: { x: number; z: number } }) => pillars.every((p) => {
        const dx = e.pos.x - f.pos.x, dz = e.pos.z - f.pos.z
        const t = Math.max(0, Math.min(1, ((p.x - f.pos.x) * dx + (p.z - f.pos.z) * dz) / (dx * dx + dz * dz)))
        return Math.hypot(f.pos.x + dx * t - p.x, f.pos.z + dz * t - p.z) > p.r + 2
      })
      const dist = (e: { pos: { x: number; z: number } }) => Math.hypot(e.pos.x - f.pos.x, e.pos.z - f.pos.z)
      const e = s.enemies.filter((x) => x.mode !== 'emerge' && clear(x) && dist(x) > 10 && dist(x) < 18).sort((a, b) => dist(a) - dist(b))[0]
      if (!e) return null
      const t = { x: e.pos.x, y: e.pos.y + e.radius, z: e.pos.z }
      let yaw = Math.atan2(t.x - f.pos.x, t.z - f.pos.z), pitch = -0.1
      for (let i = 0; i < 8; i++) {
        const c = pv.look(yaw, pitch)!
        yaw = Math.atan2(t.x - c.x, t.z - c.z)
        pitch = Math.atan2(t.y - c.y, Math.hypot(t.x - c.x, t.z - c.z))
      }
      pv.look(yaw, pitch)
      return { id: e.id, shots0: s.stats.shots, shotHits0: s.stats.shotHits }
    }, pillars)
  }
  expect(setup).not.toBeNull()
  await page.keyboard.down('KeyJ')
  await page.evaluate(() => window.__pv.advance(0.35))
  await page.keyboard.up('KeyJ')
  const st = await page.evaluate(() => window.__pv.state().stats)
  const target = await page.evaluate((id) => window.__pv.state().enemies.find((e) => e.id === id) ?? null, setup!.id)
  const shots = st.shots - setup!.shots0
  const landed = st.shotHits - setup!.shotHits0
  expect(shots).toBeGreaterThan(2)
  // three rounds kill a Spore, so the burst outlives its target: it must have died, or be taking hits
  expect(landed).toBeGreaterThanOrEqual(2)
  expect(target === null || target.hp < target.hpMax).toBe(true)
})

test('M2: Overdrive by keyboard: V starts it, V again breaks it', async ({ page }) => {
  await startSortie(page)
  await page.evaluate(() => { window.__pv.advance(6); window.__pv.fill({ od: 100 }) })
  await page.keyboard.down('KeyV'); await page.evaluate(() => window.__pv.advance(0.05)); await page.keyboard.up('KeyV')
  expect(await page.evaluate(() => window.__pv.state().frame.odLeft)).toBeGreaterThan(0)
  await expect(page.locator('.hud-od-label')).toContainText('OVERDRIVE')
  await page.evaluate(() => window.__pv.advance(1))
  await page.keyboard.down('KeyV'); await page.evaluate(() => window.__pv.advance(0.05)); await page.keyboard.up('KeyV')
  expect(await page.evaluate(() => window.__pv.state().stats.breaks)).toBe(1)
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
  await page.evaluate(() => localStorage.setItem('pv-save', JSON.stringify({ game: 'project-vanguard', version: 2, snapshot: { v: 2, frame: {}, enemies: [], status: 'playing', setup: { missionId: 'gone' } } })))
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

test('M2 gallery: the rigged frame model loads with its clips, and a sortie plays them (rule 26)', async ({ page }) => {
  await page.goto('/?gallery')
  await expect.poll(() => page.evaluate(() => window.__pv.model().status), { timeout: 20000 }).toBe('rigged')
  const m = await page.evaluate(() => window.__pv.model())
  for (const c of ['idle', 'walk', 'fly', 'melee', 'shoot', 'dash', 'guard', 'overdrive', 'destroyed']) expect(m.clips).toContain(c)
  expect(m.bones).toContain('weapon_R')
  // FRM-8: the back cannons ride their own bones and fold forward (tips move ahead of the chest)
  for (const b of ['cannon_R', 'cannon_L']) expect(m.bones).toContain(b)
  const tipsAt = async (t: number) => { await page.evaluate((v) => window.__pv.fold(v), t); await page.waitForTimeout(200); return page.evaluate(() => window.__pv.cannonTips()) }
  const tipsIn = await tipsAt(0)
  const tipsOut2 = await tipsAt(1)
  await page.evaluate(() => window.__pv.fold(null))
  for (const [i, t] of tipsOut2.entries()) expect(t.z).toBeGreaterThan(tipsIn[i].z + 1)
  await expect(page.locator('.gallery-clip')).toHaveCount(m.clips.length + 1) // the clips and the cannon toggle
  await page.locator('[data-clip="dash"]').click()
  await expect.poll(() => page.evaluate(() => window.__pv.model().clip)).toBe('dash')

  await page.goto('/')
  await expect.poll(() => page.evaluate(() => window.__pv.model().status), { timeout: 20000 }).toBe('rigged')
  const seen = await page.evaluate(() => {
    const pv = window.__pv
    pv.action('new')
    if (pv.modal()) pv.action('yes')
    pv.autopilot(true)
    const s = new Set<string>()
    for (let i = 0; i < 300 && pv.state().status === 'playing'; i++) { pv.advance(0.1); s.add(pv.model().clip) }
    return [...s]
  })
  expect(seen).toContain('skate') // M2b: firing is an arm layer over the gait, not a clip
  expect(seen.some((c) => c.startsWith('slash_'))).toBe(true) // FRM-7: the blade plays its moves
})

test('FRM-7 / FRM-2a (owner): blade combos change with the situation; a boost chain plays the move for its direction', async ({ page }) => {
  await page.goto('/?seed=5')
  await expect.poll(() => page.evaluate(() => window.__pv.model().status), { timeout: 20000 }).toBe('rigged')
  const r = await page.evaluate(() => {
    const pv = window.__pv
    pv.action('new')
    if (pv.modal()) pv.action('yes')
    pv.freeze(true) // only advance() ticks: exact moments
    const tick = (i: Record<string, unknown>, sec: number) => { pv.drive({ camYaw: 0, ...i }); pv.advance(1 / 60); pv.drive({ camYaw: 0 }); pv.advance(Math.max(0, sec - 1 / 60)) }
    const combo = (move: Record<string, unknown> = {}) => {
      const clips: string[] = []
      for (let step = 0; step < 3; step++) {
        // press once the step before may queue the next, then wait for this step to start and read its move
        tick({ melee: true, ...(step === 0 ? move : {}) }, 1 / 60)
        for (let i = 0; i < 60 && pv.state().frame.melee?.step !== step; i++) { if (i % 6 === 0) tick({ melee: true }, 1 / 60); else pv.advance(1 / 60) }
        pv.advance(2 / 60)
        clips.push(pv.model().clip)
        pv.advance(0.08)
      }
      pv.drive({ camYaw: 0 }); pv.advance(1.2)
      return clips
    }
    const a = combo(), b = combo()
    pv.drive({ moveY: 1, camYaw: 0 }); pv.advance(1.5) // skating
    const c = combo({ moveY: 1 })
    pv.drive({ camYaw: 0 }); pv.advance(1.5)
    const boosts: string[] = []
    for (let i = 0; i < 2; i++) { tick({ dash: true, moveX: 1 }, 0.15); boosts.push(pv.model().clip) } // a chain of two, same direction
    pv.drive(null)
    pv.freeze(false)
    return { a, b, c, boosts }
  })
  expect(r.a).toEqual(['slash_dd', 'slash_ru', 'slash_fh'])
  expect(r.b).toEqual(['slash_fh', 'slash_bh', 'slash_oh'])
  expect(r.c[0]).toBe('slash_th')
  for (const b of r.boosts) expect(b).toMatch(QB_CLIP)
})

test('DASH-11 (owner): each boost plays its direction\'s move; feet off together at the snap; the frame tilts in; touchdown; chain whip keeps the chest on target; the held glide banks', async ({ page }) => {
  test.setTimeout(300000) // every tick draws, headless
  await page.goto('/?seed=5')
  await expect.poll(() => page.evaluate(() => window.__pv.model().status), { timeout: 20000 }).toBe('rigged')
  const r = await page.evaluate(() => {
    const pv = window.__pv
    pv.action('new')
    if (pv.modal()) pv.action('yes')
    pv.freeze(true)
    const TAGS = ['f', 'fl', 'l', 'bl', 'b', 'br', 'r', 'fr']
    const wrap = (a: number) => ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI
    // the Bloom are parked far off and never attack: only the frame's moves count here
    const calm = () => { const st = pv.state(); for (const e of st.enemies) { e.pos = { x: 400 + e.id, y: e.pos.y, z: 400 }; e.attackIn = 1e9; e.mode = 'hold' } st.projectiles.length = 0 }
    const step = (input: Record<string, unknown>, n = 1) => { for (let i = 0; i < n; i++) { calm(); pv.drive({ camYaw: 0, ...input }); pv.advance(1 / 60) } }
    // the sim runs on, then the last half second tick by tick so the view's boost clock runs past its recovery too
    const rest = (sec: number) => { pv.drive({ camYaw: 0 }); for (let t = 0.5; t < sec; t += 0.25) { calm(); pv.advance(0.25) } step({}, 30) }
    rest(1)
    const foot0 = pv.footY()
    // every stick direction: the move picked matches the travel in the legs' frame
    const picks: { clip: string; want: string }[] = []
    const sticks = [[0, 1], [0.7, 0.7], [1, 0], [0.7, -0.7], [0, -1], [-0.7, -0.7], [-1, 0], [-0.7, 0.7]]
    let snap = { feet: [0, 0], tilt: 0 }
    let touch = { key: 0, feet: [9, 9] }
    for (const [k, [mx, my]] of sticks.entries()) {
      const legYaw = pv.state().frame.legYaw
      step({ dash: true, moveX: mx, moveY: my })
      const d = pv.state().frame.dash
      if (!d) { picks.push({ clip: `none #${k} ` + JSON.stringify({ g: pv.state().frame.gait, y: pv.state().frame.pos.y, v: pv.state().frame.vent, ll: pv.state().frame.landLag, st: pv.state().status, ev: (pv.state() as unknown as { events?: { type: string }[] }).events?.map((e) => e.type) }), want: 'a boost' }); rest(2.2); continue }
      const c = Math.cos(legYaw), s = Math.sin(legYaw)
      const x = d.dir.x * c - d.dir.z * s, y = d.dir.x * s + d.dir.z * c
      picks.push({ clip: pv.model().clip, want: 'qb_' + TAGS[(((Math.round(Math.atan2(x, y) / (Math.PI / 4))) % 8) + 8) % 8] })
      if (k === 0) {
        let tilt = 0
        for (let i = 0; i < 12; i++) { step({}); const b = pv.model().boost; tilt = Math.max(tilt, Math.hypot(b.pitch, b.roll)); if (i === 5) snap = { feet: pv.footY(), tilt: 0 } }
        snap.tilt = tilt
        for (let i = 0; i < 30; i++) { step({}); const b = pv.model().boost; if (b.key >= 10 && b.key <= 11.5) { touch = { key: b.key, feet: pv.footY() }; break } }
      }
      rest(2.2)
    }
    // a double dash: right, then left inside the chain window; the hips whip (one overshoot) and the chest stays on the torso's facing
    rest(1)
    step({ dash: true, moveX: 1 })
    step({}, 6)
    step({ dash: true, moveX: -1 })
    const whip: number[] = []
    let chestOff = 0
    for (let i = 0; i < 24; i++) {
      step({})
      const b = pv.model().boost
      whip.push(b.hip)
      if (b.chestYaw !== null) chestOff = Math.max(chestOff, Math.abs(wrap(b.chestYaw - pv.state().frame.yaw)))
    }
    // the held boost: on into the glide, leg boosters lit; a turn banks the frame
    rest(2.5)
    step({ dash: true, dashHeld: true, moveY: 1 })
    step({ dashHeld: true, moveY: 1 }, 40)
    const glide = { clip: pv.model().clip, slide: pv.state().frame.slide, jets: pv.model().boost.legJets }
    step({ dashHeld: true, moveY: 1, moveX: 1 }, 30)
    const bank = pv.model().boost.roll
    pv.drive(null)
    pv.freeze(false)
    return { picks, foot0, snap, touch, whip, chestOff, glide, bank }
  })
  console.log('DASH-11', JSON.stringify({ foot0: r.foot0, snap: r.snap, touch: r.touch, whip: r.whip.map((h) => +h.toFixed(3)), chestOff: r.chestOff, bank: r.bank }))
  expect(r.picks.length).toBeGreaterThanOrEqual(6)
  for (const p of r.picks) expect(p.clip).toBe(p.want)
  expect(new Set(r.picks.map((p) => p.clip)).size).toBeGreaterThanOrEqual(5)
  // the snap: both feet off the ground together, level with each other; the whole frame tilted 15-20 degrees into the boost
  for (const [i, y] of r.snap.feet.entries()) expect(y).toBeGreaterThan(r.foot0[i] + 0.15)
  expect(Math.abs(r.snap.feet[0] - r.snap.feet[1])).toBeLessThan(0.45)
  expect(r.snap.tilt).toBeGreaterThan(0.24)
  expect(r.snap.tilt).toBeLessThan(0.42)
  // the touchdown: the feet back down at the knee dip
  expect(r.touch.key).toBeGreaterThan(9)
  for (const [i, y] of r.touch.feet.entries()) expect(y).toBeLessThan(r.foot0[i] + 0.25)
  // the whip: the hips swing through square (a sign change) with a real swing, then settle
  const peak = Math.max(...r.whip.map(Math.abs))
  expect(peak).toBeGreaterThan(0.15)
  expect(r.whip.some((h) => h * r.whip[0] < -0.01)).toBe(true)
  expect(Math.abs(r.whip[r.whip.length - 1])).toBeLessThan(peak * 0.5)
  expect(r.chestOff).toBeLessThan(0.35)
  expect(r.glide).toEqual({ clip: 'glide', slide: true, jets: 2 })
  expect(Math.abs(r.bank)).toBeGreaterThan(0.08)
})

test('M2b movement: walk, skate, skid, a quick-boost lean, the takeoff squat, flight and the stomp each pose the frame', async ({ page }) => {
  await page.goto('/?seed=5')
  await expect.poll(() => page.evaluate(() => window.__pv.model().status), { timeout: 20000 }).toBe('rigged')
  const seen = await page.evaluate(() => {
    const pv = window.__pv
    pv.action('new')
    if (pv.modal()) pv.action('yes')
    const out: Record<string, string> = {}
    const look = () => `${pv.state().frame.gait}/${pv.model().clip}`
    const run = (name: string, input: Record<string, unknown>, sec: number) => { pv.drive({ camYaw: 0, ...input }); pv.advance(sec); out[name] = look() }
    run('walk', { moveY: 1 }, 0.15)
    run('skate', { moveY: 1 }, 1)
    run('brake', {}, 0.1)
    run('rest', {}, 1)
    run('qb', { moveX: 1, dash: true }, 1 / 60)
    run('after', {}, 1)
    run('takeoff', { boost: true }, 0.05)
    run('fly', { boost: true }, 1)
    pv.drive({ camYaw: 0 })
    for (let i = 0; i < 120 && pv.state().frame.gait !== 'land'; i++) pv.advance(1 / 60)
    pv.advance(2 / 60)
    out.land = look()
    pv.drive(null)
    return out
  })
  expect(seen.walk).toBe('walk/walk')
  expect(seen.skate).toBe('skate/skate')
  expect(seen.brake).toBe('brake/brake')
  expect(seen.qb).toMatch(/^dash\/qb_(f|fl|l|bl|b|br|r|fr)$/)
  expect(seen.takeoff).toBe('stand/takeoff')
  expect(seen.fly).toBe('air/fly')
  expect(seen.land).toBe('land/land')
})

test('SAV-1 (M2b): a version 2 save from before the movement change still continues', async ({ page }) => {
  await page.goto('/?seed=7')
  await page.waitForFunction(() => !!window.__pv)
  const v2 = await page.evaluate(() => {
    const pv = window.__pv
    pv.action('new')
    if (pv.modal()) pv.action('yes')
    pv.autopilot(true)
    pv.advance(4)
    pv.autopilot(false)
    pv.action('quit') // saves and goes to the title, so nothing writes the slot again on reload
    const s = JSON.parse(JSON.stringify(pv.state()))
    s.v = 2
    for (const k of ['gait', 'legYaw', 'spool', 'takeoff', 'landLag', 'pivot']) delete s.frame[k]
    delete s.stats.swings
    const env = JSON.parse(localStorage.getItem('pv-save')!)
    env.version = 2
    env.snapshot = s
    localStorage.setItem('pv-save', JSON.stringify(env))
    return s.tick
  })
  await page.reload()
  await page.waitForFunction(() => !!window.__pv)
  const cont = page.getByRole('button', { name: /CONTINUE SORTIE/ })
  await expect(cont).toBeVisible()
  await cont.click()
  const f = await page.evaluate(() => { const s = window.__pv.state(); return { v: s.v, tick: s.tick, gait: s.frame.gait, legYaw: s.frame.legYaw, yaw: s.frame.yaw } })
  expect(f.v).toBe(5) // v2 -> v3 -> v4 -> v5 (D28)
  expect(f.tick).toBe(v2)
  expect(f.gait).toBe('stand')
  expect(f.legYaw).toBe(f.yaw)
  expect(await page.evaluate(() => window.__pv.state().stats.swings)).toBe(0)
  await page.getByRole('button', { name: 'RESUME' }).click()
  expect((await page.evaluate(() => window.__pv.advance(1))).status).toBe('playing')
})

test('M3 (HIV-8): the boss sortie launches from the carrier, shows the boss bar, and the autopilot kills the Brood Mound', async ({ page }) => {
  const errors = errorsOf(page)
  await page.goto('./?seed=1')
  await page.waitForFunction(() => !!window.__pv)
  await page.evaluate(() => { // a campaign with the first two sorties cleared, so the boss is open (CMP-1)
    localStorage.removeItem('pv-save')
    localStorage.setItem('pv-campaign', JSON.stringify({ v: 1, done: ['m1-yard', 'm3-foundry'], salvage: 0, loadout: { drones: ['pike', 'aegis'] }, best: {}, savedAt: 0 }))
  })
  await page.reload()
  await page.waitForFunction(() => !!window.__pv)
  await page.getByRole('button', { name: /CARRIER/ }).click()
  await page.locator('[data-action="sortie:m2-hive"]').click() // Survival: the arena boss (CMP-8 lists the story above it)
  await page.getByRole('button', { name: 'LAUNCH' }).click()
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  await page.evaluate(() => { window.__pv.autopilot(true); window.__pv.advance(8) })
  await expect(page.locator('.hud-boss')).toBeVisible()
  await expect(page.locator('.hud-boss-name')).toContainText('BROOD MOUND')
  await page.screenshot({ path: 'test-results/m3-boss.png' })
  let status = 'playing'
  for (let i = 0; i < 40 && status === 'playing'; i++) status = await page.evaluate(() => { window.__pv.advance(6); return window.__pv.state().status })
  expect(status).toBe('won')
  expect(errors).toEqual([])
})

test('M4 (CMP-1, CMP-3, CMP-5): the campaign carries over: a won sortie opens the next, survives a reload, and the refit flies with the next sortie', async ({ page }) => {
  const errors = errorsOf(page)
  await page.goto('./?seed=1')
  await page.waitForFunction(() => !!window.__pv)
  await page.evaluate(() => { localStorage.removeItem('pv-save'); localStorage.removeItem('pv-campaign') })
  await page.reload()
  await page.waitForFunction(() => !!window.__pv)
  await page.getByRole('button', { name: /CARRIER/ }).click()
  await expect(page.locator('[data-action="sortie:m3-foundry"]')).toContainText('LOCKED')
  await page.locator('[data-action="sortie:m1-yard"]').click() // Survival (CMP-8)
  await page.getByRole('button', { name: 'LAUNCH' }).click()
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  let status = 'playing'
  for (let i = 0; i < 40 && status === 'playing'; i++) status = await page.evaluate(() => { window.__pv.autopilot(true); window.__pv.advance(6); return window.__pv.state().status })
  expect(status).toBe('won')
  await expect.poll(() => page.evaluate(() => window.__pv.screen()), { timeout: 10000 }).toBe('end')
  await expect(page.locator('[data-paid]')).toContainText('opened Sortie 02: The Foundry Line')
  await page.getByRole('button', { name: 'RETURN TO CARRIER' }).click()
  await expect(page.locator('[data-action="sortie:m1-yard"]')).toContainText('CLEARED')
  // a reload keeps it
  await page.reload()
  await page.waitForFunction(() => !!window.__pv)
  await expect(page.getByRole('button', { name: /CARRIER/ })).toContainText('Story: 0 of 10 levels')
  await page.getByRole('button', { name: /CARRIER/ }).click()
  await expect(page.locator('[data-action="sortie:m3-foundry"]')).toContainText('OPEN')
  // refit: fly the Foundry Line with the Aegis only
  await page.getByRole('button', { name: 'HANGAR' }).click()
  await page.getByRole('button', { name: /PIKE DRONE/ }).click()
  await expect(page.locator('[data-record]')).toContainText('DRONES AEGIS')
  await page.getByRole('button', { name: 'SORTIES' }).click()
  await page.locator('[data-action="sortie:m3-foundry"]').click()
  await page.getByRole('button', { name: 'LAUNCH' }).click()
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  const s = await page.evaluate(() => { const st = window.__pv.state(); return { m: st.setup.missionId, drones: st.drones.map((d) => d.kind) } })
  expect(s).toEqual({ m: 'm3-foundry', drones: ['aegis'] })
  await page.screenshot({ path: 'test-results/m4-foundry.png' })
  expect(errors).toEqual([])
})

test('M5 (HNG-1..6): the hangar buys and fits a part within the power cap, the pilot learns a skill, the kit and difficulty change, and the next sortie flies all of it', async ({ page }) => {
  const errors = errorsOf(page)
  await page.goto('./?seed=1&nobrief&nocut')
  await page.waitForFunction(() => !!window.__pv)
  await page.evaluate(() => {
    localStorage.removeItem('pv-save')
    localStorage.setItem('pv-campaign', JSON.stringify({ v: 2, done: ['m1-yard'], salvage: 1000, loadout: { drones: [] }, best: {}, savedAt: 0, kit: 'vanguard', kits: ['vanguard', 'skirmisher'], fits: {}, owned: [], skills: [], xp: 300, difficulty: 'pilot' }))
  })
  await page.reload()
  await page.waitForFunction(() => !!window.__pv)
  await page.getByRole('button', { name: /CARRIER/ }).click()
  await page.getByRole('button', { name: 'HANGAR' }).click()
  await page.getByRole('button', { name: /^ARMOUR/ }).click()
  await page.getByRole('button', { name: /AP-3 heavy plating/ }).click()
  await expect(page.locator('[data-record]')).toContainText('SALVAGE 550')
  await expect(page.locator('[data-power-text]')).toHaveText('POWER 116 / 120')
  await expect(page.locator('[data-stat-grid]')).toContainText('125')
  // the prototype coil rifle costs more than the salvage left: refused with the numbers, nothing spent
  await page.getByRole('button', { name: /^ARMS/ }).click()
  await page.getByRole('button', { name: /PX coil rifle/ }).click()
  await expect(page.locator('[data-hub-note]')).toContainText('costs 1000 salvage')
  await page.getByRole('button', { name: 'PILOT' }).click()
  await page.getByRole('button', { name: /Long reach/ }).click()
  await expect(page.locator('[data-points]')).toContainText('skill points left 0')
  await page.getByRole('button', { name: 'SORTIES' }).click()
  await page.getByRole('button', { name: /DIFFICULTY/ }).click() // pilot -> ace
  await expect(page.locator('[data-record]')).toContainText('ACE')
  // it all survives a reload and flies
  await page.reload()
  await page.waitForFunction(() => !!window.__pv)
  await page.getByRole('button', { name: /CARRIER/ }).click()
  await page.getByRole('button', { name: 'LAUNCH' }).click()
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  const f = await page.evaluate(() => { const st = window.__pv.state(); return { hp: st.frame.hp, tuning: st.setup.tuning as Record<string, Record<string, number>> } })
  expect(f.hp).toBe(125)
  expect(f.tuning.melee.range).toBeGreaterThan(7.5) // Long reach
  expect(f.tuning.director.maxAttackers).toBe(5) // Ace
  // the SKIRMISHER kit: back to the hangar and switch
  await page.evaluate(() => window.__pv.action('quit'))
  await page.getByRole('button', { name: /CARRIER/ }).click()
  await page.getByRole('button', { name: 'HANGAR' }).click()
  await page.getByRole('button', { name: /^SKIRMISHER/ }).click()
  await expect(page.locator('[data-power-text]')).toHaveText('POWER 88 / 100')
  await page.screenshot({ path: 'test-results/m5-hangar.png' })
  expect(errors).toEqual([])
})

test('D15 models: every Bloom kind loads its Hunyuan model, and the SKIRMISHER kit puts its own rigged model on the frame', async ({ page }) => {
  const errors = errorsOf(page)
  await page.goto('./?seed=2&nobrief&nocut')
  await page.waitForFunction(() => !!window.__pv)
  await expect.poll(() => page.evaluate(() => window.__pv.bloomModels()), { timeout: 30000 }).toBe(9)
  await expect.poll(() => page.evaluate(() => window.__pv.model().kit), { timeout: 20000 }).toBe('vanguard')
  await page.evaluate(() => {
    localStorage.removeItem('pv-save')
    localStorage.setItem('pv-campaign', JSON.stringify({ v: 2, done: ['m1-yard'], salvage: 0, loadout: { drones: [] }, best: {}, savedAt: 0, kit: 'skirmisher', kits: ['vanguard', 'skirmisher'], fits: {}, owned: [], skills: [], xp: 0, difficulty: 'pilot' }))
  })
  await page.reload()
  await page.waitForFunction(() => !!window.__pv)
  await page.getByRole('button', { name: /CARRIER/ }).click()
  await expect.poll(() => page.evaluate(() => window.__pv.model().kit), { timeout: 20000 }).toBe('skirmisher')
  const m = await page.evaluate(() => window.__pv.model())
  for (const c of ['idle', 'walk', 'skate', 'qb_l', 'slash_dd', 'shoot']) expect(m.clips).toContain(c)
  await page.getByRole('button', { name: 'LAUNCH' }).click()
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  const seen = await page.evaluate(() => {
    const pv = window.__pv
    pv.autopilot(true)
    const s = new Set<string>()
    for (let i = 0; i < 120 && pv.state().status === 'playing'; i++) { pv.advance(0.1); s.add(pv.model().clip) }
    return [...s]
  })
  expect(seen.length).toBeGreaterThan(2)
  await page.screenshot({ path: 'test-results/d15-skirmisher.png' })
  expect(errors).toEqual([])
})

test('AUD-1..3, STORY-1..2: a sortie opens the radio and plays the frame and the score', async ({ page }) => {
  const errors = errorsOf(page)
  await page.goto('./?seed=7&audio=all')
  await page.waitForFunction(() => !!window.__pv)
  await page.getByRole('button', { name: 'NEW SORTIE' }).click() // the click is the gesture that opens the context
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  // STORY-2: the sortie's own opening line, with its subtitle box
  await expect.poll(() => page.evaluate(() => window.__pv.audio().said)).toContain('m1-start')
  await expect(page.locator('.comms.show .comms-who')).toContainText('MERIDIAN')
  await page.evaluate(() => { window.__pv.autopilot(true); window.__pv.advance(30) })
  const a = await page.evaluate(() => window.__pv.audio())
  expect(a.context).toBe('running')
  const missing = a.failures.length
  if (missing) console.warn(`AUD: ${missing} audio file(s) missing (not generated on this checkout): ${a.failures.slice(0, 3).join(', ')}`)
  else {
    expect(a.played).toContain('rifle-shot')
    // music loads and decodes after the tick that asks for it
    await expect.poll(() => page.evaluate(() => window.__pv.audio().music), { timeout: 10000 }).toBe('battle')
  }
  expect(errors).toEqual([])
})

test('AUD-5: the sound panel steps the music down and keeps it', async ({ page }) => {
  await page.goto('./')
  await page.waitForFunction(() => !!window.__pv)
  await page.getByRole('button', { name: 'CONTROLS' }).click()
  const music = page.locator('[data-vol="music"]')
  await expect(music).toHaveText('MUSIC 70%')
  await music.click()
  await expect(music).toHaveText('MUSIC 40%')
  await page.reload()
  await page.waitForFunction(() => !!window.__pv)
  expect(await page.evaluate(() => window.__pv.audio().settings.music)).toBe(0.4)
})

// ART-1, ART-6: each sortie builds its own themed arena, inside the triangle budget, with every texture loaded
for (const [id, theme] of [['m1-yard', 'yard'], ['m3-foundry', 'foundry'], ['m2-hive', 'hive']] as const) {
  test(`ART-1, ART-6: ${id} is dressed as the ${theme}, under 150k arena triangles, no failed loads`, async ({ page }) => {
    const errors = errorsOf(page)
    const failed: string[] = []
    page.on('response', (r) => { if (r.status() >= 400) failed.push(r.url()) })
    await page.goto(`./?seed=7&calm&mission=${id}`)
    await page.waitForFunction(() => !!window.__pv)
    await page.getByRole('button', { name: 'NEW SORTIE' }).click()
    await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
    await page.waitForLoadState('networkidle')
    const info = await page.evaluate(() => window.__pv.renderInfo())
    expect(info.theme).toBe(theme)
    expect(info.arenaTris).toBeLessThan(150000)
    expect(info.calls).toBeLessThan(160)
    expect(failed).toEqual([])
    expect(errors).toEqual([])
  })
}

// ART-10, ART-11: contact shadows are baked under the scenery and blobs lie under the frame's feet and the Bloom,
// shrinking and fading as the frame rises, for one extra draw call
test('ART-10, ART-11: contact shadows under the scenery, blobs that shrink with height', async ({ page }) => {
  const errors = errorsOf(page)
  await page.goto('./?seed=7&calm&sturdy')
  await page.waitForFunction(() => !!window.__pv)
  await page.getByRole('button', { name: 'NEW SORTIE' }).click()
  await expect.poll(() => page.evaluate(() => window.__pv.screen())).toBe('play')
  await expect.poll(() => page.evaluate(() => window.__pv.model().status), { timeout: 60000 }).toBe('rigged')
  const info = await page.evaluate(() => window.__pv.renderInfo())
  expect(info.contacts).toBeGreaterThan(100)
  expect(info.bakeMs).toBeLessThan(1500)
  const spots = await page.evaluate(() => {
    const pv = window.__pv
    pv.freeze(true)
    const f = pv.state().frame
    const at = (h: number) => { f.pos = { x: 6, y: h, z: -44 }; f.vel.y = 0; pv.advance(0); return pv.blobs().filter((b) => Math.hypot(b.x - 6, b.z + 44) < 3) }
    return { ground: at(0), high: at(8) }
  })
  expect(spots.ground.length).toBe(3) // two feet and the body
  expect(spots.high.length).toBe(3)
  const big = (l: { r: number }[]) => Math.max(...l.map((b) => b.r)), dark = (l: { a: number }[]) => Math.max(...l.map((b) => b.a))
  expect(big(spots.high)).toBeLessThan(big(spots.ground))
  expect(dark(spots.high)).toBeLessThan(dark(spots.ground))
  expect(errors).toEqual([])
})

// VFX-5, VFX-7, VFX-9: in a real-time fight, kills throw chunks and spark streaks and the bodies fall instead of vanishing
test('VFX-5, VFX-9: a kill throws chunks and sparks and leaves a falling body', async ({ page }) => {
  const errors = errorsOf(page)
  await startSortie(page)
  await page.evaluate(() => window.__pv.autopilot(true))
  let seen = { streaks: 0, gibs: 0, falling: 0 }
  await expect.poll(async () => {
    const c = await page.evaluate(() => window.__pv.fxCounts())
    seen = { streaks: Math.max(seen.streaks, c.streaks), gibs: Math.max(seen.gibs, c.gibs), falling: Math.max(seen.falling, c.falling) }
    return seen.falling > 0 && seen.gibs > 0 && seen.streaks > 0
  }, { timeout: 60000, intervals: [100] }).toBe(true)
  expect(errors).toEqual([])
})

test('D28 (DASH-7..9, FRM-9): keyboard and controller both reach the lunge cancel, the boost-to-lunge and the double dash; cancels snap and leave afterimages', async ({ page }) => {
  // a stand-in controller the input reads like a real one (B dash, X melee)
  await page.addInitScript(() => {
    const pad = { id: 'test pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })) }
    ;(window as unknown as { __pad: typeof pad }).__pad = pad
    Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] })
  })
  await page.goto('./?seed=7')
  await expect.poll(() => page.evaluate(() => window.__pv.model().status), { timeout: 20000 }).toBe('rigged')
  await page.evaluate(() => { const pv = window.__pv; pv.action('new'); if (pv.modal()) pv.action('yes'); pv.advance(7); pv.freeze(true) })
  // put the nearest enemy 24 m straight ahead of the frame and look at it: a far lunge target
  const place = () => page.evaluate(() => {
    const pv = window.__pv
    const s = pv.state()
    const f = s.frame
    const e = s.enemies.filter((x) => x.mode !== 'emerge' && x.kind !== 'nest').sort((a, b) => Math.hypot(a.pos.x - f.pos.x, a.pos.z - f.pos.z) - Math.hypot(b.pos.x - f.pos.x, b.pos.z - f.pos.z))[0]
    f.pos = { x: 0, y: 0, z: -40 }; f.vel = { x: 0, y: 0, z: 0 }; f.yaw = 0; f.legYaw = 0; f.heat = 0; f.melee = null; f.dash = null; f.lockId = null
    for (const o of s.enemies) if (o !== e) o.pos = { x: o.pos.x > 0 ? 60 : -60, y: o.pos.y, z: 40 } // out of the way
    e.pos = { x: 0, y: e.pos.y, z: -16 }; e.hp = e.hpMax = 5000; e.mode = 'hold'; e.t = 0; e.attackIn = 1e9
    pv.look(0, -0.05)
    return e.id
  })
  const press = async (key: string) => { await page.keyboard.down(key); await page.evaluate(() => window.__pv.advance(1 / 60)); await page.keyboard.up(key) }
  const padPress = async (i: number) => {
    await page.evaluate((i) => { const p = (window as unknown as { __pad: { buttons: { pressed: boolean; value: number }[] } }).__pad; p.buttons[i].pressed = true; p.buttons[i].value = 1; window.__pv.advance(1 / 60); p.buttons[i].pressed = false; p.buttons[i].value = 0 }, i)
  }
  const read = () => page.evaluate(() => { const pv = window.__pv; const f = pv.state().frame; return { lunging: !!f.melee?.lunging, melee: !!f.melee, dash: f.dash ? { x: f.dash.dir.x, z: f.dash.dir.z, speed: f.dash.speed } : null, chain: f.dashChain, cancels: pv.state().stats.cancels, ghosts: pv.model().ghosts, clip: pv.model().clip } })
  const adv = (s: number) => page.evaluate((s) => window.__pv.advance(s), s)

  for (const dev of ['keyboard', 'controller'] as const) {
    await place()
    const dashP = () => (dev === 'keyboard' ? press('ShiftLeft') : padPress(1))
    const meleeP = () => (dev === 'keyboard' ? press('KeyF') : padPress(2))
    await meleeP()
    await adv(0.15)
    const lunge = await read()
    expect(lunge.lunging, dev).toBe(true)
    expect(lunge.clip, dev).toBe('slash_th') // the lunge pose: blade drawn back
    await dashP()
    const cut = await read()
    expect(cut.melee, dev).toBe(false)
    expect(cut.dash, dev).not.toBeNull()
    expect(cut.dash!.z, dev).toBeGreaterThan(0.9) // on along the lunge
    expect(cut.dash!.speed, dev).toBeGreaterThan(45) // the lunge's speed carried
    expect(cut.cancels, dev).toBe(lunge.cancels + 1)
    expect(cut.ghosts, dev).toBeGreaterThan(lunge.ghosts) // the afterimage
    expect(cut.clip, dev).toMatch(/^qb_/) // snapped straight into the boost
    await adv(0.1)
    await meleeP() // out of the boost into the next lunge
    const again = await read()
    expect(again.dash, dev).toBeNull()
    expect(again.melee, dev).toBe(true)
    await adv(1.2)
  }

  // the double dash, by keyboard: left, then a quick tap right; the second snaps onto its own line
  await place()
  await page.keyboard.down('KeyA'); await press('ShiftLeft')
  const first = await read()
  await adv(0.04)
  await page.keyboard.up('KeyA'); await page.keyboard.down('KeyD'); await press('ShiftLeft') // inside chainFrom: held
  await adv(0.08)
  const second = await read()
  await page.keyboard.up('KeyD')
  expect(first.dash).not.toBeNull()
  expect(second.chain).toBe(2)
  expect(Math.sign(second.dash!.x)).toBe(-Math.sign(first.dash!.x))
  expect(second.ghosts).toBeGreaterThan(first.ghosts)
  await page.evaluate(() => window.__pv.freeze(false))
})
