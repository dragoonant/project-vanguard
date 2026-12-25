import { describe, expect, it } from 'vitest'
import { advance, autopilot, checkInvariants, createGame, idleInput, query, resolveTuning, step, stepInPlace, view } from '../../src/engine/index.ts'
import type { GameState } from '../../src/engine/index.ts'
import { DT, game, inp, ofType, play, put } from './helpers.ts'

const fresh = () => createGame({ missionId: 'm1-yard', seed: 7 })

describe('ARCH engine contract', () => {
  it('ARCH-1 createGame builds a state from a setup and merges tuning per group', () => {
    const s = createGame({ missionId: 'm1-yard', seed: 3, tuning: { dash: { heat: 5 } } })
    expect(s.setup.seed).toBe(3)
    expect(resolveTuning(s.setup).dash.heat).toBe(5)
    expect(query.hud(s).dashHeatNext).toBe(5)
    expect(resolveTuning(s.setup).dash.time).toBe(0.22) // the other dash keys are kept
    expect(() => createGame({ missionId: 'nope', seed: 1 })).toThrow()
  })

  it('ARCH-2 step is pure and never throws on a bad input', () => {
    const s = advance(fresh(), idleInput(0), 3).state
    const before = structuredClone(s)
    const r = step(s, inp({ moveY: 1, fire: true }))
    expect(s).toEqual(before)
    expect(r.state).not.toBe(s)
    expect(r.state.tick).toBe(s.tick + 1)
    const bad = { moveX: NaN, moveY: Infinity, camYaw: 'x', camPitch: undefined, boost: 1, dash: 'yes', melee: null, fire: 0 }
    expect(() => step(s, bad)).not.toThrow()
    expect(() => step(s, null)).not.toThrow()
    expect(() => step(s, undefined)).not.toThrow()
    expect(step(s, bad).state).toEqual(step(s, idleInput(0)).state) // sanitised to the idle input
  })

  it('ARCH-2 sticks are clamped to length 1', () => {
    const a = advance(game(), inp({ moveX: 50, moveY: 50 }), 2).state.frame
    const b = advance(game(), inp({ moveX: 1, moveY: 1 }), 2).state.frame
    expect(a.pos).toEqual(b.pos)
    expect(Math.hypot(a.vel.x, a.vel.z)).toBeLessThanOrEqual(16 + 1e-9)
  })

  it('ARCH-3 an input that cannot act is ignored and emits nothing; the hud says why', () => {
    const s = game()
    s.frame.skill = { kind: 'storm', t: 0, targetId: null, struck: false } // [ARC-4] a skill is a commitment
    const r = step(s, inp({ dash: true }))
    expect(ofType(r.events, 'dash')).toEqual([])
    expect(r.state.stats.dashes).toBe(0)
    expect(query.hud(r.state).dashReady).toBe(false)
    // venting: boost 4 s overheats, then fire and dash do nothing
    let v = advance(game(), inp({ boost: true }), 4.2).state
    expect(query.hud(v).venting).toBe(true)
    expect(query.hud(v).gunReady).toBe(false)
    const shots = v.stats.shots
    const r2 = step(v, inp({ fire: true, dash: true }))
    expect(r2.state.stats.shots).toBe(shots)
    expect(r2.state.stats.dashes).toBe(0)
    expect(ofType(r2.events, 'shot')).toHaveLength(0)
    v = r2.state
  })

  it('ARCH-3a advance runs round(seconds/dt) ticks and calls a pilot before every tick', () => {
    expect(advance(fresh(), idleInput(0), 1).state.tick).toBe(60)
    expect(advance(fresh(), idleInput(0), 0.5).state.tick).toBe(30)
    let calls = 0
    const r = advance(fresh(), (s) => { calls++; expect(s.tick).toBe(calls - 1); return idleInput(0) }, 0.25)
    expect(calls).toBe(15)
    expect(r.state.tick).toBe(15)
    // advance equals repeated step
    let s = fresh()
    for (let i = 0; i < 90; i++) s = step(s, inp({ moveY: 1 })).state
    expect(advance(fresh(), inp({ moveY: 1 }), 1.5).state).toEqual(s)
  })

  it('ARCH-4 query.hud computes every number the UI shows', () => {
    let s = fresh()
    const h0 = query.hud(s)
    expect(h0).toMatchObject({ hp: 100, hpMax: 100, heat: 0, heatMax: 100, dashHeatNext: 16, dashChain: 0, dashOverheats: false, dashReady: true, gunReady: true, surgeIndex: -1, surgeCount: 3, lockId: null, status: 'playing' })
    expect(h0.nextSurgeIn).toBeCloseTo(2, 6)
    expect(h0.missionName).toBe('Sortie 01: Kessler Yard')
    s = advance(s, inp({ boost: true }), 1).state
    const h1 = query.hud(s)
    expect(h1.boosting).toBe(true)
    expect(h1.altitude).toBeGreaterThan(5)
    expect(h1.heat).toBeCloseTo(26 * 0.9, 0) // after the 0.1 s takeoff squat [MOVE-3]
    expect(h1.timeSec).toBeCloseTo(1, 6)
    s = advance(s, inp({ dash: true }), DT).state
    expect(query.hud(s).dashChain).toBe(1)
    expect(query.hud(s).dashHeatNext).toBe(16 + 5) // the next boost of the chain costs more [DASH-1]
    expect(query.hud(s).dashReady).toBe(false) // already dashing, before chainFrom
  })

  it('ARCH-5 view is the identity', () => {
    const s = fresh()
    expect(view(s)).toBe(s)
  })

  it('ARCH-6 state is plain JSON and round-trips', () => {
    const s = advance(fresh(), autopilot, 20).state
    const copy = JSON.parse(JSON.stringify(s))
    expect(copy).toEqual(s)
    expect(JSON.stringify(copy)).toBe(JSON.stringify(s))
    const walk = (v: unknown) => {
      expect(v).not.toBeUndefined()
      expect(typeof v).not.toBe('function')
      expect(v instanceof Map || v instanceof Set).toBe(false)
      if (v && typeof v === 'object') Object.values(v).forEach(walk)
    }
    walk(s)
    expect(createGame({ missionId: 'm1-yard', seed: 1 })).toEqual(JSON.parse(JSON.stringify(createGame({ missionId: 'm1-yard', seed: 1 }))))
  })

  it('ARCH-7 same seed and inputs give the same game; the seed matters; rng lives in state.rng', () => {
    const a = advance(createGame({ missionId: 'm1-yard', seed: 5 }), autopilot, 60).state
    const b = advance(createGame({ missionId: 'm1-yard', seed: 5 }), autopilot, 60).state
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    const c = advance(createGame({ missionId: 'm1-yard', seed: 6 }), autopilot, 60).state
    expect(JSON.stringify(c)).not.toBe(JSON.stringify(a))
    const s = createGame({ missionId: 'm1-yard', seed: 5 })
    expect(s.rng).toHaveLength(4)
    const r = advance(s, idleInput(0), 5).state // the spawn jitter draws numbers
    expect(r.rng).not.toEqual(s.rng)
  })

  it('ARCH-8 damage events carry the full breakdown', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -20, 'emerge')
    const r = play(s, inp({ fire: true }), 0.6)
    const hit = ofType(r.events, 'hit').find((h) => h.target === e.id)!
    expect(hit).toMatchObject({ source: 'gun', base: 9, final: 9 })
    expect(hit.hpAfter).toBeLessThan(70)
    const s2 = game()
    put(s2, 'spore', 0, -37, 'windup', { t: 0.5 })
    const r2 = play(s2, idleInput(0), 0.2)
    expect(ofType(r2.events, 'hit').find((h) => h.target === 'frame')).toMatchObject({ source: 'burst', base: 9, final: 9, hpAfter: 91 })
  })

  it('ARCH-9 tick counts ticks, stats keep counters, the input list is not stored', () => {
    const s = advance(fresh(), inp({ fire: true, moveY: 1 }), 2).state
    expect(s.tick).toBe(120)
    expect(s.stats.shots).toBeGreaterThan(10)
    expect(Object.keys(s)).not.toContain('inputs')
    expect(JSON.stringify(s).length).toBeLessThan(20000)
  })
})

describe('SAV summary', () => {
  it('SAV-2 query.saveSummary names the mission, surge, kills, armour and time', () => {
    const s = fresh()
    expect(query.saveSummary(s)).toEqual({ missionName: 'Sortie 01: Kessler Yard', surgeLabel: 'Surge 1 of 3', kills: 0, armourPct: 100, timeSec: 0 })
    const r = advance(s, autopilot, 40).state
    const sum = query.saveSummary(r)
    expect(sum.surgeLabel).toBe(`Surge ${r.surge.index + 1} of 3`)
    expect(sum.kills).toBe(r.stats.kills)
    expect(sum.timeSec).toBeCloseTo(40, 6)
    const hurt = structuredClone(r)
    hurt.frame.hp = 41.6
    expect(query.saveSummary(hurt).armourPct).toBe(42)
    const mid = advance(createGame({ missionId: 'm1-yard', seed: 1 }), autopilot, 70).state
    expect(query.saveSummary(mid).surgeLabel).toBe(mid.status === 'won' ? 'Surge 3 of 3' : `Surge ${mid.surge.index + 1} of 3`)
  })
})

describe('INV invariants', () => {
  const runChecked = (seed: number, seconds: number, pilot: (s: GameState) => ReturnType<typeof idleInput>) => {
    const s = createGame({ missionId: 'm1-yard', seed })
    const problems: string[] = []
    for (let i = 0; i < seconds * 60 && s.status === 'playing'; i++) {
      const prev = structuredClone(s)
      stepInPlace(s, pilot(s))
      problems.push(...checkInvariants(prev, s).map((p) => `seed ${seed} tick ${s.tick}: ${p}`))
    }
    return problems
  }

  it('INV-1 INV-2 INV-3 INV-5 INV-6 hold after every tick of autopilot games', () => {
    for (const seed of [1, 2, 3]) expect(runChecked(seed, 90, autopilot)).toEqual([])
  })

  it('INV-1 INV-2 INV-6 hold while a pilot mashes every button', () => {
    const mash = (s: GameState) => ({
      moveX: Math.sin(s.tick / 7), moveY: Math.cos(s.tick / 11), camYaw: s.tick / 30, camPitch: Math.sin(s.tick / 50),
      boost: s.tick % 200 < 120, dash: s.tick % 37 === 0, melee: s.tick % 23 === 0, fire: s.tick % 300 < 200, lockCycle: s.tick % 41 === 0,
      aimFrom: null, beam: s.tick % 90 < 50, missiles: s.tick % 130 < 60, overdrive: s.tick % 97 === 0, skill1: s.tick % 71 === 0, skill2: s.tick % 83 === 0,
    })
    expect(runChecked(4, 120, mash)).toEqual([])
  })

  it('INV-3 a finished game only advances the tick; status never leaves won or lost', () => {
    const s = game({ frame: { hpMax: 1 } })
    put(s, 'spore', 0, -37, 'windup', { t: 0.5 })
    let r = advance(s, idleInput(0), 0.5)
    expect(r.state.status).toBe('lost')
    const after = step(r.state, inp({ moveY: 1, fire: true, dash: true }))
    expect(after.events).toEqual([])
    expect(after.state.status).toBe('lost')
    expect({ ...after.state, tick: 0 }).toEqual({ ...r.state, tick: 0 })
    expect(after.state.tick).toBe(r.state.tick + 1)
  })

  it('INV-4 view leaks nothing', () => {
    const s = advance(fresh(), autopilot, 10).state
    expect(view(s)).toBe(s)
    expect(checkInvariants(null, s).filter((p) => p.startsWith('INV-4'))).toEqual([])
  })

  it('INV-5 save then load deep-equals the state', () => {
    const s = advance(fresh(), autopilot, 25).state
    expect(JSON.parse(JSON.stringify(s))).toEqual(s)
    // and a loaded state keeps playing identically
    const loaded = JSON.parse(JSON.stringify(s))
    expect(advance(loaded, autopilot, 5).state).toEqual(advance(s, autopilot, 5).state)
  })
})
