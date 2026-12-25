// D28 (owner 2026-12-24, "Build the plan"): quick-boost cancels, the double dash, and heat as the only limit on boosts.
import { describe, expect, it } from 'vitest'
import { advance, idleInput, query, step } from '../../src/engine/index.ts'
import type { GameState, PilotInput } from '../../src/engine/index.ts'
import { DT, dist2, game, inp, ofType, once, play, put } from './helpers.ts'
import { readSave, SAVE_KEY, writeSave } from '../../src/client/save.ts'

const speed = (s: GameState) => Math.hypot(s.frame.vel.x, s.frame.vel.z)
const hpOf = (s: GameState, id: number) => s.enemies.find((e) => e.id === id)?.hp

describe('DASH-1 heat is the limit', () => {
  it('DASH-1 no charges: each boost of a chain costs chainHeat more, until the reactor overheats', () => {
    let s = game()
    const costs: number[] = []
    for (let i = 0; i < 5; i++) {
      const h0 = s.frame.heat
      expect(query.hud(s).dashHeatNext).toBe(16 + 5 * i)
      s = step(s, inp({ dash: true, moveX: i % 2 ? 1 : -1 })).state
      costs.push(Math.round((s.frame.heat - h0) * 1000) / 1000)
      if (s.frame.vent > 0) break
      expect(query.hud(s).dashChain).toBe(i + 1)
      s = advance(s, idleInput(0), 0.12).state // chained: inside chainWindow, after chainFrom
    }
    expect(costs.slice(0, 4)).toEqual([16, 21, 26, 31]) // 94 heat: near the redline
    expect(s.frame.vent).toBeGreaterThan(0) // the fifth overheats [HEAT-3, HEAT-4]
    expect(s.stats.overheats).toBe(1)
    expect(step(s, inp({ dash: true })).state.stats.dashes).toBe(s.stats.dashes) // venting: no boost
  })

  it('DASH-1 the chain lapses after chainWindow without a boost: the next costs the base heat again', () => {
    let s = step(game(), inp({ dash: true })).state
    s = advance(s, idleInput(0), 0.12).state
    s = step(s, inp({ dash: true })).state
    expect(query.hud(s).dashHeatNext).toBe(26)
    s = advance(s, idleInput(0), 0.8).state
    expect(query.hud(s).dashChain).toBe(0)
    expect(query.hud(s).dashHeatNext).toBe(16)
  })

  it('DASH-1 the hud warns when the next boost would overheat', () => {
    const s = game()
    s.frame.heat = 85
    expect(query.hud(s).dashOverheats).toBe(true)
    s.frame.heat = 83
    expect(query.hud(s).dashOverheats).toBe(false)
  })
})

describe('DASH-7 boost and lunge cancel into each other', () => {
  it('DASH-7 a melee press during a quick boost ends it and starts a blade step at once', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -20, 'hold') // 20 m ahead
    let r = step(s, inp({ dash: true, moveY: 1 }))
    r = step(r.state, inp({ melee: true }))
    const slash = ofType(r.events, 'slash')
    expect(slash).toEqual([{ type: 'slash', step: 0, fromDash: true, lunge: true }])
    expect(r.state.frame.dash).toBeNull()
    expect(r.state.frame.melee?.targetId).toBe(e.id)
    expect(r.state.frame.invuln).toBeGreaterThan(0.2) // the boost's invulnerability runs on [DASH-3]
  })

  it('RULING DASH-7: a melee press on the same tick a boost starts is ignored (the boost wins)', () => {
    const s = game()
    put(s, 'lancer', 0, -20, 'hold')
    const r = step(s, inp({ dash: true, melee: true, moveY: 1 }))
    expect(r.state.frame.dash).not.toBeNull()
    expect(r.state.frame.melee).toBeNull()
  })

  it('DASH-7 a boost before the hit moment cancels the step: no hit, no damage, no strike; the boost starts at once', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -16, 'hold') // 24 m: a lunge
    let r = play(s, once(s, inp({ melee: true })), 0.2)
    expect(r.state.frame.melee?.lunging).toBe(true)
    const hp = hpOf(r.state, e.id)
    r = step(r.state, inp({ dash: true }))
    const d = ofType(r.events, 'dash')
    expect(d).toHaveLength(1)
    expect(d[0].cancel).toBe('lunge')
    expect(r.state.frame.melee).toBeNull()
    const after = play(r.state, idleInput(0), 0.5)
    expect(ofType(after.events, 'strike')).toHaveLength(0)
    expect(hpOf(after.state, e.id)).toBe(hp)
    expect(after.state.stats.cancels).toBe(1)
  })

  it('DASH-7 a boost after the hit moment cuts the recovery: the hit has landed', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -35, 'hold') // 5 m: no lunge
    let r = play(s, once(s, inp({ melee: true })), 0.15) // past hitAt (0.12 s)
    expect(ofType(r.events, 'strike')).toHaveLength(1)
    expect(hpOf(r.state, e.id)).toBe(70 - 28)
    r = step(r.state, inp({ dash: true, moveX: 1 }))
    expect(ofType(r.events, 'dash')[0].cancel).toBe('swing')
    expect(r.state.frame.melee).toBeNull()
  })

  it('DASH-8 a boost out of a lunge carries its speed; with the stick centred it goes on along the lunge', () => {
    const s = game()
    put(s, 'lancer', 0, -10, 'hold') // 30 m straight ahead (+z)
    let r = play(s, once(s, inp({ melee: true })), 0.2)
    expect(speed(r.state)).toBeCloseTo(50, 0) // the lunge flies at lungeSpeed
    r = step(r.state, inp({ dash: true }))
    const f = r.state.frame
    expect(f.dash!.dir.z).toBeCloseTo(1, 3) // not straight back
    expect(f.dash!.speed).toBeCloseTo(50, 0) // above dash.speed (42)
    expect(speed(r.state)).toBeCloseTo(50, 0)
    // a boost across the lunge does not carry it
    let x = play(s, once(s, inp({ melee: true })), 0.2)
    x = step(x.state, inp({ dash: true, moveX: 1 }))
    expect(x.state.frame.dash!.speed).toBe(42)
  })

  it('DASH-7 the gap close: lunge, cancel into a boost, lunge out of it, cancel... covers ground far faster than a skate', () => {
    const s = game()
    s.frame.pos = { x: 0, y: 0, z: -60 }
    const e = put(s, 'lancer', 0, 50, 'hold', { hp: 999, hpMax: 999 })
    // a lure that keeps a lunge target ahead of the frame: it is moved 26 m ahead before every lunge
    const lure = (st: GameState) => { const l = st.enemies.find((x) => x.id === e.id)!; l.pos.z = st.frame.pos.z + 26; l.pos.x = 0 }
    const skate = play(s, inp({ moveY: 1 }), 1.5).state
    let chain = s
    let cancels = 0
    for (let i = 0; i < 90; i++) {
      const f = chain.frame
      let p: Partial<PilotInput> = {}
      if (!f.dash && !f.melee) { lure(chain); p = { melee: true } } else if (f.dash && f.dash.t >= 0.12) { lure(chain); p = { melee: true } } else if (f.melee && f.melee.lunging && f.melee.lunge >= 0.2) p = { dash: true }
      const r = step(chain, inp(p))
      cancels += ofType(r.events, 'dash').filter((d) => d.cancel === 'lunge').length
      chain = r.state
    }
    expect(chain.frame.pos.z - s.frame.pos.z).toBeGreaterThan(skate.frame.pos.z - s.frame.pos.z + 25)
    expect(cancels).toBeGreaterThanOrEqual(2)
    expect(ofType(play(chain, idleInput(0), 0.01).events, 'strike')).toHaveLength(0) // every lunge was cancelled
  })
})

describe('DASH-9 the double dash', () => {
  it('DASH-9 a chained boost in a new direction snaps onto the new line at once: no blending', () => {
    let s = step(game(), inp({ dash: true, moveX: 1 })).state // camera yaw 0: moveX 1 is world -x
    s = advance(s, idleInput(0), 0.1).state
    expect(s.frame.vel.x).toBeCloseTo(-42, 3)
    const r = step(s, inp({ dash: true, moveY: 1 }))
    expect(ofType(r.events, 'dash')[0].cancel).toBe('chain')
    expect(ofType(r.events, 'dash')[0].chain).toBe(2)
    expect(r.state.frame.vel.x).toBeCloseTo(0, 6)
    expect(r.state.frame.vel.z).toBeCloseTo(42, 3)
  })

  it('DASH-9 two quick taps both register: the second, inside chainFrom, fires as the chain opens', () => {
    let s = step(game(), inp({ dash: true, moveX: 1 })).state
    s = advance(s, inp({ moveX: 1 }), 2 * DT).state
    const r = advance(s, (st) => inp({ dash: st.tick === s.tick, moveX: -1 }), 0.2)
    expect(ofType(r.events, 'dash')).toHaveLength(1)
    expect(r.state.stats.dashes).toBe(2)
  })
})

describe('DASH-10 a boost drops a charge-up', () => {
  it('DASH-10 a boost drops a beam charge unfired; a held button charges again after the boost', () => {
    const s = game()
    let r = play(s, inp({ beam: true }), 0.5)
    expect(r.state.frame.beamCharge).toBeGreaterThan(0.4)
    r = step(r.state, inp({ beam: true, dash: true }))
    expect(ofType(r.events, 'dash')[0].cancel).toBe('beam')
    expect(r.state.frame.beamCharge).toBe(0)
    const rel = play(r.state, idleInput(0), 0.1) // released during the boost: nothing fires
    expect(ofType(rel.events, 'beam')).toHaveLength(0)
    const again = play(r.state, inp({ beam: true }), 0.5).state
    expect(again.frame.beamCharge).toBeGreaterThan(0.2)
  })

  it('DASH-10 a boost drops a missile paint unfired; no ammo is spent', () => {
    const s = game()
    put(s, 'lancer', -4, -20, 'hold'); put(s, 'lancer', 4, -20, 'hold')
    s.frame.yaw = Math.PI
    let r = play(s, inp({ missiles: true, camYaw: Math.PI }), 0.3)
    expect(r.state.frame.painted.length).toBe(2)
    const ammo = r.state.frame.missileAmmo
    r = step(r.state, inp({ missiles: true, dash: true, camYaw: Math.PI }))
    expect(ofType(r.events, 'dash')[0].cancel).toBe('paint')
    expect(r.state.frame.painted).toEqual([])
    const rel = play(r.state, idleInput(Math.PI), 0.1)
    expect(ofType(rel.events, 'volley')).toHaveLength(0)
    expect(rel.state.frame.missileAmmo).toBe(ammo)
  })

  it('ARC-4 a boost still cancels nothing in a skill', () => {
    const s = game()
    s.frame.skill = { kind: 'storm', t: 0.1, targetId: null, struck: false }
    const r = step(s, inp({ dash: true }))
    expect(r.state.frame.skill).not.toBeNull()
    expect(r.state.stats.dashes).toBe(0)
  })
})

describe('MEL-7 the long lunge', () => {
  it('MEL-7 a far target: the step waits while the frame flies in at lungeSpeed, then strikes on arrival', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -12, 'hold') // 28 m
    const r = play(s, once(s, inp({ melee: true })), 0.9)
    const strike = ofType(r.events, 'strike')
    expect(strike).toHaveLength(1)
    expect(hpOf(r.state, e.id)).toBe(70 - 28)
    expect(dist2(strike[0].pos, e.pos)).toBeLessThan(4.5)
    // it got there well inside lungeMaxSec: about 0.5 s of flight for 24 m at 50 m/s, plus the swing to the hit moment
    const at = play(s, once(s, inp({ melee: true })), 0.2).state
    expect(at.frame.melee?.lunging).toBe(true)
    expect(at.frame.melee?.t).toBe(0)
    expect(play(s, once(s, inp({ melee: true })), 0.45).state.frame.melee?.lunging).toBe(false) // 18 m at 50 m/s: 0.36 s
  })

  it('MEL-7 the lunge gives up at lungeMaxSec and swings where it is', () => {
    const s = game({ melee: { lungeSpeed: 20 } })
    put(s, 'lancer', 0, -12, 'hold') // 28 m at 20 m/s: too far for 0.7 s
    const r = play(s, once(s, inp({ melee: true })), 0.75)
    expect(r.state.frame.melee?.lunging).toBe(false)
    expect(r.state.frame.melee!.lunge).toBeCloseTo(0.7, 1)
  })
})

describe('SAV mid-chain', () => {
  it('SAV-1 a state saved mid-chain (in a boost, a buffered press, a lunge) round-trips and plays on the same', () => {
    let s = game()
    put(s, 'lancer', 0, -10, 'hold')
    s = play(s, once(s, inp({ dash: true, moveY: 1 })), 0.05).state
    s = step(s, inp({ dash: true, moveY: 1 })).state // buffered
    expect(s.frame.dashBuffered).toBe(true)
    const copy = JSON.parse(JSON.stringify(s)) as GameState
    const pilot = (st: GameState) => inp({ melee: !!st.frame.dash && st.frame.dash.t > 0.12, moveY: 1 })
    expect(advance(copy, pilot, 1).state).toEqual(advance(s, pilot, 1).state)
  })

  it('SAV-3 a version 4 sortie (dash charges) is upgraded on read and continues', () => {
    const store = new Map<string, string>()
    ;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
    const s = step(game(), inp({ dash: true })).state
    expect(writeSave(s)).toBe(true)
    const env = JSON.parse(store.get(SAVE_KEY)!)
    env.version = 4
    const f = env.snapshot.frame
    env.snapshot.v = 4
    delete f.dashChain; delete f.dashIdle; delete f.dashBuffered; delete f.dash.speed; delete env.snapshot.stats.cancels
    f.dashCharges = 2; f.dashRecharge = 0.3
    store.set(SAVE_KEY, JSON.stringify(env))
    const read = readSave()
    expect(read && read.ok).toBe(true)
    if (!read || !read.ok) return
    const snap = read.save.snapshot
    expect(snap.v).toBe(5)
    expect(snap.frame.dash!.speed).toBe(42)
    expect('dashCharges' in snap.frame).toBe(false)
    expect(() => advance(snap, idleInput(0), 1)).not.toThrow()
    delete (globalThis as { localStorage?: unknown }).localStorage
  })
})
