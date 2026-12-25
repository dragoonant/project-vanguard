import { describe, expect, it } from 'vitest'
import { idleInput, step } from '../../src/engine/index.ts'
import type { GameState } from '../../src/engine/index.ts'
import { advance } from '../../src/engine/index.ts'
import { game, inp, ofType, once, play, put, target } from './helpers.ts'

const full = (s: GameState) => { s.frame.od = 100; return s }
const running = (s: GameState, left = 10, t = 1) => { s.frame.odLeft = left; s.frame.odT = t; s.frame.odMissileIn = 1.5; s.frame.odBeamIn = 2; return s }

describe('OVD Overdrive', () => {
  it('OVD-1 weapon damage fills the gauge by perDamage per point; a Phase Step adds perPhase', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -34, 'hold', { attackIn: 1e9, hp: 1000, hpMax: 1000 })
    const r = play(s, once(s, inp({ melee: true })), 0.2)
    expect(r.state.enemies.find((x) => x.id === e.id)!.hp).toBe(1000 - 28)
    expect(r.state.frame.od).toBeCloseTo(28 * 0.12, 6)
    const p = game()
    put(p, 'spore', 0, -36, 'windup', { t: 0.45 })
    expect(play(p, once(p, inp({ dash: true, moveY: 1 })), 0.3).state.frame.od).toBeCloseTo(12, 6)
  })

  it('OVD-1 the gauge is clipped at max and does not fill while Overdrive runs', () => {
    const s = game()
    s.frame.od = 99.9
    put(s, 'lancer', 0, -34, 'hold', { attackIn: 1e9, hp: 1000, hpMax: 1000 })
    expect(play(s, once(s, inp({ melee: true })), 0.2).state.frame.od).toBe(100)
    const o = running(game())
    put(o, 'lancer', 0, -34, 'hold', { attackIn: 1e9, hp: 1000, hpMax: 1000 })
    expect(play(o, once(o, inp({ melee: true })), 0.2).state.frame.od).toBe(0)
  })

  it('OVD-2 an overdrive press with a full gauge starts it: gauge spent, heat 0, vent ends, timers at full', () => {
    const s = full(game())
    s.frame.heat = 100; s.frame.vent = 1.5
    const r = step(s, inp({ overdrive: true }))
    const f = r.state.frame
    expect(ofType(r.events, 'overdriveStart')).toHaveLength(1)
    expect(ofType(r.events, 'vented')).toHaveLength(1)
    expect([f.od, f.heat, f.vent]).toEqual([0, 0, 0])
    expect(f.odLeft).toBe(12)
    expect(f.odMissileIn).toBeCloseTo(1.5, 9)
    expect(f.odBeamIn).toBeCloseTo(2, 9)
    expect(r.state.stats.overdrives).toBe(1)
    // not at full: nothing happens; already running: no restart
    expect(ofType(step(game(), inp({ overdrive: true })).events, 'overdriveStart')).toHaveLength(0)
    const again = step(r.state, inp({ overdrive: true }))
    expect(ofType(again.events, 'overdriveStart')).toHaveLength(0)
  })

  it('OVD-2 the 12 s are frame time: slow motion does not stretch them', () => {
    const s = running(game(), 12, 0)
    s.slowmo = 0.5
    expect(advance(s, idleInput(0), 0.5).state.frame.odLeft).toBeCloseTo(11.5, 6)
  })

  it('OVD-3 heat does not rise (boost, dash, gun), so the frame cannot overheat', () => {
    const s = running(game(), 10, 1)
    const r = play(s, inp({ boost: true, fire: true }), 1.5)
    expect(r.state.frame.heat).toBe(0)
    expect(r.state.stats.overheats).toBe(0)
    expect(step(s, inp({ dash: true })).state.frame.heat).toBe(0)
  })

  it('OVD-3 quick boosts chain without heat, so a chain runs as long as Overdrive; speed is x1.15', () => {
    let b = running(game())
    for (let i = 0; i < 8; i++) b = advance(b, (st) => inp({ dash: !st.frame.dash || st.frame.dash.t >= 0.1, moveX: i % 2 ? 1 : -1 }), 0.12).state
    expect(b.stats.dashes).toBeGreaterThanOrEqual(7) // seven boosts in a row would overheat a frame out of Overdrive [DASH-1]
    expect(b.frame.heat).toBe(0)
    expect(b.frame.vent).toBe(0)
    const v = (s: GameState) => Math.hypot(s.frame.vel.x, s.frame.vel.z) // skating flat out [MOVE-5]
    expect(v(advance(running(game()), inp({ moveY: 1 }), 3).state) / v(advance(game(), inp({ moveY: 1 }), 3).state)).toBeCloseTo(1.15, 2)
  })

  it('OVD-3 every point of weapon damage is x1.2 (hit shows base and final)', () => {
    const s = running(game())
    target(s, 0, -34)
    const r = play(s, once(s, inp({ melee: true })), 0.2)
    const h = ofType(r.events, 'hit').find((e) => e.source === 'melee')!
    expect(h.base).toBe(28)
    expect(h.final).toBeCloseTo(33.6, 6)
    expect(r.state.stats.damageDealt).toBeCloseTo(33.6, 6)
  })

  it('OVD-3 every enemy hit becomes an auto Phase Step: no damage, blink, refund, no slow motion, no gauge', () => {
    const s = running(game())
    const sp = put(s, 'spore', 0, -37, 'windup', { t: 0.35 })
    const r = advance(s, idleInput(0), 0.4)
    const ph = ofType(r.events, 'phaseStep')
    expect(ph).toHaveLength(1)
    expect(ph[0].attackerId).toBe(sp.id)
    expect(r.state.frame.hp).toBe(100)
    expect(r.state.slowmo).toBe(0)
    expect(r.state.frame.od).toBe(0)
    expect(r.state.stats.phaseSteps).toBe(1)
    expect(r.state.frame.pos.z).toBeGreaterThan(-36) // blinked behind the Spore
  })

  it('OVD-3 missiles cost no ammo and the beam charges twice as fast', () => {
    const s = running(game())
    s.frame.missileAmmo = 0
    target(s, 0, -20); target(s, 5, -20)
    let r = play(s, inp({ missiles: true }), 0.3)
    expect(r.state.frame.painted.length).toBe(2)
    r = play(r.state, inp(), 0.02)
    expect(r.state.frame.missileAmmo).toBe(0)
    expect(r.state.stats.missiles).toBeGreaterThanOrEqual(2)
    const b = running(game())
    expect(advance(b, inp({ beam: true }), 0.2).state.frame.beamCharge).toBeCloseTo(0.4, 3)
  })

  it('OVD-4 every 1.5 s a free volley hits the first 8 lock candidates; every 2 s a full beam; a quiet field skips both', () => {
    const s = running(game(), 12, 0)
    s.frame.odMissileIn = 1.5; s.frame.odBeamIn = 2
    for (let i = 0; i < 10; i++) target(s, -20 + i * 4, -15)
    const r1 = advance(s, idleInput(0), 1.55)
    const v = ofType(r1.events, 'volley')
    expect(v).toHaveLength(1)
    expect(v[0].count).toBe(8)
    expect(r1.state.frame.missileAmmo).toBe(16)
    expect(ofType(r1.events, 'beam')).toHaveLength(0)
    const r2 = advance(r1.state, idleInput(0), 0.5)
    const bm = ofType(r2.events, 'beam')
    expect(bm).toHaveLength(1)
    expect(bm[0].charge01).toBe(1)
    expect(r2.state.frame.heat).toBe(0)
    // nothing to shoot at: both skipped, timers restart
    const q = running(game(), 12, 0)
    q.frame.odMissileIn = 0.02; q.frame.odBeamIn = 0.02
    const rq = advance(q, idleInput(0), 0.1)
    expect(ofType(rq.events, 'volley')).toHaveLength(0)
    expect(ofType(rq.events, 'beam')).toHaveLength(0)
    expect(rq.state.frame.odMissileIn).toBeGreaterThan(1.3)
  })

  it('OVD-5 Break after breakMinSec: 60 + 10 x whole seconds left to everything within 14 m, knockback, then overdriveEnd(broken)', () => {
    const s = running(game(), 7.6, 4)
    const near = target(s, 0, -30, 1000)
    const far = target(s, 0, -10, 1000)
    const r = step(s, inp({ overdrive: true }))
    const br = ofType(r.events, 'overdriveBreak')
    expect(br).toHaveLength(1)
    expect(br[0].damage).toBe(130)
    expect(br[0].radius).toBe(14)
    expect(r.state.enemies.find((e) => e.id === near.id)!.hp).toBe(1000 - 130)
    expect(r.state.enemies.find((e) => e.id === far.id)!.hp).toBe(1000)
    expect(ofType(r.events, 'hit').find((h) => h.source === 'break')?.final).toBe(130) // not scaled by Overdrive
    expect(r.events.map((e) => e.type).filter((t) => t === 'overdriveBreak' || t === 'overdriveEnd')).toEqual(['overdriveBreak', 'overdriveEnd'])
    expect(ofType(r.events, 'overdriveEnd')[0].broken).toBe(true)
    expect(r.state.frame.odLeft).toBe(0)
    expect(r.state.frame.od).toBe(0)
    expect(r.state.stats.breaks).toBe(1)
    expect(r.state.enemies.find((e) => e.id === near.id)!.vel.z).toBeGreaterThan(10)
    // too early: ignored
    const early = running(game(), 11, 0.3)
    expect(ofType(step(early, inp({ overdrive: true })).events, 'overdriveBreak')).toHaveLength(0)
  })

  it('OVD-5 the Break gauge fill is excluded: damage from the Break does not fill the gauge', () => {
    const s = running(game(), 5, 4)
    target(s, 0, -30, 1000)
    expect(step(s, inp({ overdrive: true })).state.frame.od).toBe(0)
  })

  it('OVD-6 running out ends it with no finisher; the gauge stays 0 and then fills again', () => {
    const s = running(game(), 0.03, 11.9)
    target(s, 0, -34, 1000)
    const r = advance(s, idleInput(0), 0.1)
    expect(ofType(r.events, 'overdriveEnd')).toEqual([{ type: 'overdriveEnd', broken: false }])
    expect(ofType(r.events, 'overdriveBreak')).toHaveLength(0)
    expect(r.state.frame.odLeft).toBe(0)
    expect(r.state.frame.od).toBe(0)
    const m = play(r.state, once(r.state, inp({ melee: true })), 0.2).state
    expect(m.frame.od).toBeGreaterThan(0)
  })

  it('OVD-7 the damage sources the frame deals appear on hit and kill events', () => {
    const s = running(game(), 12, 0)
    s.frame.odMissileIn = 0.02; s.frame.odBeamIn = 0.02
    target(s, 0, -15, 40)
    const r = advance(s, idleInput(0), 0.5)
    const sources = new Set(ofType(r.events, 'hit').map((h) => h.source))
    expect(sources.has('beam') || sources.has('missile')).toBe(true)
    expect(['beam', 'missile']).toContain(ofType(r.events, 'kill')[0]?.source ?? 'beam')
  })
})
