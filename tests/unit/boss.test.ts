// M3: the hive boss, the Brood Mound (spec section 8c). Each rule is driven through step/advance.
import { describe, expect, it } from 'vitest'
import { advance, createGame, idleInput, query } from '../../src/engine/index.ts'
import { autopilot } from '../../src/engine/autopilot.ts'
import type { Enemy, GameState, Setup } from '../../src/engine/index.ts'
import { inp, ofType } from './helpers.ts'

/** The boss sortie with the hive risen and out of its emerge; the escorts are left out unless asked for. */
function hiveGame(tuning: Setup['tuning'] = {}, seed = 1): GameState {
  const s0 = createGame({ missionId: 'm2-hive', seed, loadout: { drones: [] }, tuning: { mission: { firstSurgeDelay: 0.05 }, ...tuning } }) // no drones: the Pike would chip the hive and Aegis would block its blows
  const r = advance(s0, idleInput(0), 0.2)
  const s = r.state
  s.enemies = s.enemies.filter((e) => e.kind === 'hive' || e.parent !== undefined)
  s.surge.queue = []
  const h = hive(s)
  h.mode = 'chase'; h.t = 0
  h.attackIn = 1e9; h.chargeIn = 1e9; h.barrageIn = 1e9
  for (const e of s.enemies) if (e.parent !== undefined) { e.mode = 'hold'; e.t = 0; e.attackIn = e.kind === 'sac' ? 1e9 : e.attackIn }
  return s
}
const hive = (s: GameState) => s.enemies.find((e) => e.kind === 'hive')!
const parts = (s: GameState, kind: 'plate' | 'sac') => s.enemies.filter((e) => e.kind === kind)
/** Put the frame `d` metres out from the hive at `ang` from its facing, turned to it. */
function frameAt(s: GameState, ang: number, d: number) {
  const h = hive(s)
  const a = h.facing + ang
  s.frame.pos = { x: h.pos.x + Math.sin(a) * d, y: 0, z: h.pos.z + Math.cos(a) * d }
  s.frame.yaw = Math.atan2(h.pos.x - s.frame.pos.x, h.pos.z - s.frame.pos.z)
  s.frame.legYaw = s.frame.yaw
}
const still = (s: GameState) => { const h = hive(s); h.mode = 'hold' as Enemy['mode'] } // 'hold' is not a hive mode: it stands still

describe('M3 hive boss', () => {
  it('HIV-1 the surge raises the hive with four plates and three sacs that ride it', () => {
    const s = hiveGame()
    const h = hive(s)
    expect(parts(s, 'plate')).toHaveLength(4)
    expect(parts(s, 'sac')).toHaveLength(3)
    for (const p of [...parts(s, 'plate'), ...parts(s, 'sac')]) expect(p.parent).toBe(h.id)
    frameAt(s, 0, 40)
    h.attackIn = 1e9
    const p0 = parts(s, 'plate')[0]
    const off0 = { x: p0.pos.x - h.pos.x, z: p0.pos.z - h.pos.z }
    const r = advance(s, idleInput(0), 2)
    const h2 = hive(r.state), p2 = r.state.enemies.find((e) => e.id === p0.id)!
    expect(Math.hypot(h2.pos.x - h.pos.x, h2.pos.z - h.pos.z)).toBeGreaterThan(3) // it crawled toward the frame
    expect(Math.hypot(p2.pos.x - h2.pos.x, p2.pos.z - h2.pos.z)).toBeCloseTo(Math.hypot(off0.x, off0.z), 3) // the plate kept its place on it
  })

  it('HIV-2 a blow from a plated quarter mostly lands on the plate; a broken plate leaves that quarter open', () => {
    const s = hiveGame({ hive: { plateHp: 60, plateBlade: 1 } })
    for (const p of parts(s, 'plate')) { p.hp = 60; p.hpMax = 60 }
    still(s)
    frameAt(s, Math.PI / 4, hive(s).radius + 3) // the front-left quarter
    const hp0 = hive(s).hp
    const r = advance(s, inp({ melee: true, camYaw: s.frame.yaw }), 0.5)
    const hits = ofType(r.events, 'hit').filter((e) => e.target === hive(s).id)
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0].final).toBeLessThanOrEqual(hits[0].base * 0.1 + 1e-6) // the first blow: the plate takes the rest
    const broke = ofType(r.events, 'partBreak')
    expect(broke).toHaveLength(1)
    expect(broke[0].kind).toBe('plate')
    expect(hp0 - hive(r.state).hp).toBeGreaterThan(0)
    // the same quarter, now open: the hive takes the whole blow
    const s2 = r.state
    still(s2)
    const before = hive(s2).hp
    const r2 = advance(s2, inp({ melee: true, camYaw: s2.frame.yaw }), 0.6)
    expect(before - hive(r2.state).hp).toBeGreaterThan(20)
  })

  it('HIV-3 a sac spawns Spores beside it while there are few', () => {
    const s = hiveGame()
    still(s)
    frameAt(s, Math.PI, 40)
    for (const p of parts(s, 'sac')) p.attackIn = 0.1
    const r = advance(s, idleInput(0), 0.3)
    expect(r.state.enemies.filter((e) => e.kind === 'spore').length).toBe(3)
  })

  it('HIV-4 phases: enraged below 66% hp (the brood answers with escorts); the core opens only after the minimum time enraged', () => {
    const s = hiveGame({ frame: { hpMax: 1e6 }, stagger: { framePoiseMax: 1e9 } }) // the escorts must not end the sortie first
    frameAt(s, 0, 40)
    const h = hive(s)
    h.hp = h.hpMax * 0.6
    let r = advance(s, idleInput(0), 0.1)
    expect(ofType(r.events, 'phase').map((e) => e.phase)).toEqual([2])
    expect(r.state.enemies.filter((e) => e.kind === 'stalker' || e.kind === 'skimmer').length).toBe(4)
    hive(r.state).hp = hive(r.state).hpMax * 0.2
    r = advance(r.state, idleInput(0), 1)
    expect(hive(r.state).phase).toBe(2) // not yet: phase 2 lasts phase2MinSec
    hive(r.state).chargeIn = 1e9; hive(r.state).barrageIn = 1e9
    r = advance(r.state, idleInput(0), 25)
    expect(hive(r.state).phase).toBe(3)
    expect(query.hud(r.state).boss).toMatchObject({ name: 'BROOD MOUND', phase: 3 })
  })

  it('HIV-6 enraged, it sets itself (telegraph), then charges down the lane and hits a frame in it', () => {
    const s = hiveGame({ hive: { phase2MinSec: 1e9 } })
    const h = hive(s)
    h.phase = 2; h.chargeIn = 0.05
    frameAt(s, 0, 30)
    const r = advance(s, idleInput(0), 0.2)
    const tel = ofType(r.events, 'telegraph').filter((e) => e.attack === 'charge')
    expect(tel).toHaveLength(1)
    const r2 = advance(r.state, idleInput(0), 2.6)
    const hits = ofType(r2.events, 'hit').filter((e) => e.target === 'frame' && e.source === 'charge')
    expect(hits).toHaveLength(1)
  })

  it('HIV-7 the core laid open sends shockwave rings; a grounded frame is hit, a frame in the air clears them', () => {
    const run = (boost: boolean) => {
      const s = hiveGame({ hive: { phase2MinSec: 0 } })
      const h = hive(s)
      h.phase = 3; h.chargeIn = 0.05
      frameAt(s, Math.PI, 20)
      return advance(s, (st) => inp({ boost: boost && st.projectiles.some((p) => p.kind === 'wave') }), 3)
    }
    const grounded = run(false)
    expect(ofType(grounded.events, 'telegraph').filter((e) => e.attack === 'wave')).toHaveLength(1)
    expect(ofType(grounded.events, 'hit').filter((e) => e.target === 'frame' && e.source === 'wave').length).toBeGreaterThanOrEqual(1)
    const jumped = run(true)
    expect(ofType(jumped.events, 'hit').filter((e) => e.target === 'frame' && e.source === 'wave')).toHaveLength(0)
  })

  it('HIV-8 the hive dies: its parts and the swarm go with it, and the sortie is won', () => {
    const s = hiveGame()
    still(s)
    frameAt(s, Math.PI, hive(s).radius + 3)
    hive(s).hp = 1
    hive(s).phase = 3
    const r = advance(s, inp({ melee: true, camYaw: s.frame.yaw }), 1)
    expect(ofType(r.events, 'bossDown')).toHaveLength(1)
    expect(r.state.enemies).toHaveLength(0)
    expect(r.state.status).toBe('won')
    expect(query.hud(r.state).boss).toBeNull()
  })

  it('HIV-8 / SIM: the fighting autopilot beats the boss', () => {
    let s = createGame({ missionId: 'm2-hive', seed: 1 })
    s = advance(s, (st) => autopilot(st), 240).state
    expect(s.status).toBe('won')
  })
})
