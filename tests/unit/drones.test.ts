import { describe, expect, it } from 'vitest'
import { advance, checkInvariants, createGame, idleInput, query, sanitiseInput, step } from '../../src/engine/index.ts'
import type { GameEvent, GameState } from '../../src/engine/index.ts'
import { dummy, game, inp, ofType, once, play, put, target, west } from './helpers.ts'

const hpOf = (s: GameState, id: number) => s.enemies.find((e) => e.id === id)?.hp
const bolt = (s: GameState, x: number, z: number, vz: number) =>
  s.projectiles.push({ id: s.nextId++, kind: 'bolt', targetId: null, owner: 'enemy', sourceId: 9999, pos: { x, y: 2.8, z }, vel: { x: 0, y: 0, z: vz }, life: 4, radius: 0.8, damage: 7 })

describe('DRN drones', () => {
  it('DRN-1 the loadout is sanitised, stored in the setup (and so the save), and defaults to pike + aegis', () => {
    const kinds = (loadout: unknown, tuning?: object) => createGame({ missionId: 'm1-yard', seed: 1, loadout: loadout as never, tuning: tuning as never })
    expect(kinds(undefined).drones).toEqual([{ kind: 'pike', cd: 0 }, { kind: 'aegis', cd: 0 }])
    expect(kinds(undefined).setup.loadout).toEqual({ drones: ['pike', 'aegis'] })
    expect(kinds({ drones: ['aegis', 'aegis', 'zap', 7, 'pike'] }).setup.loadout).toEqual({ drones: ['aegis', 'pike'] })
    expect(kinds({ drones: [] }).drones).toEqual([])
    expect(kinds('junk').setup.loadout).toEqual({ drones: ['pike', 'aegis'] })
    expect(kinds({ drones: ['pike', 'aegis'] }, { drones: { slots: 1 } }).drones.map((d) => d.kind)).toEqual(['pike'])
    const s = kinds({ drones: ['pike'] })
    expect(JSON.parse(JSON.stringify(s))).toEqual(s)
    expect(s.v).toBe(5)
  })

  it('DRN-3 Pike fires a homing shot at the lock target (else the first candidate) every 1.2 s, 12 damage, no splash', () => {
    const s = game({}, 1, ['pike'])
    const a = target(s, 0, -20, 1000), b = target(s, 8, -20, 1000)
    const r = advance(s, idleInput(0), 2.5)
    const shots = ofType(r.events, 'pike')
    expect(shots).toHaveLength(3) // t = 0, 1.2, 2.4
    expect(r.state.stats.pikeShots).toBe(3)
    const hits = ofType(r.events, 'hit').filter((h) => h.source === 'pike')
    expect(hits.length).toBeGreaterThanOrEqual(2)
    expect(hits.every((h) => h.base === 12)).toBe(true)
    expect(ofType(r.events, 'explode')).toHaveLength(0)
    expect(hpOf(r.state, a.id)! + hpOf(r.state, b.id)!).toBeLessThan(2000)
    // the lock target is preferred
    const l = game({}, 1, ['pike'])
    target(l, 0, -20, 1000); const second = target(l, 30, -20, 1000)
    l.frame.lockId = second.id
    expect(ofType(step(l, idleInput(0)).events, 'pike')[0].targetId).toBe(second.id)
  })

  it('DRN-3 with no target the timer waits at 0 and it fires the tick one appears; out of range is no target', () => {
    const s = game({}, 1, ['pike'])
    let r = advance(s, idleInput(0), 3)
    expect(r.state.drones[0].cd).toBe(0)
    expect(ofType(r.events, 'pike')).toHaveLength(0)
    target(r.state, 0, 25) // 65 m away: beyond pike.range 60
    expect(ofType(step(r.state, idleInput(0)).events, 'pike')).toHaveLength(0)
    const near = r.state
    target(near, 0, -20)
    r = step(near, idleInput(0))
    expect(ofType(r.events, 'pike')).toHaveLength(1)
    expect(r.state.drones[0].cd).toBeCloseTo(1.2, 6)
    expect(r.state.projectiles.find((p) => p.kind === 'pike')!.pos.y).toBeCloseTo(7.5, 0)
  })

  it('DRN-4 Aegis absorbs a hit from the front (burst or bolt) once, then recharges after 8 s', () => {
    const s = game({}, 1, ['aegis'])
    put(s, 'spore', 0, -37, 'windup', { t: 0.35 }) // in front (frame faces +z)
    const r = advance(s, idleInput(0), 0.4)
    expect(r.state.frame.hp).toBe(100)
    expect(ofType(r.events, 'shielded')).toEqual([{ type: 'shielded', source: 'burst' }])
    expect(r.state.stats.shielded).toBe(1)
    expect(query.hud(r.state).shieldUp).toBe(false)
    expect(query.hud(r.state).drones[0].ready).toBe(false)
    // a second hit before it is back lands
    put(r.state, 'spore', 0, -37, 'windup', { t: 0.35 })
    expect(advance(r.state, idleInput(0), 0.4).state.frame.hp).toBe(91)
    expect(query.hud(advance(r.state, idleInput(0), 8.1).state).shieldUp).toBe(true)
    // a bolt from the front
    const b = game({}, 1, ['aegis']); bolt(b, 0, -34, -32)
    const rb = advance(b, idleInput(0), 0.3)
    expect(ofType(rb.events, 'shielded')).toEqual([{ type: 'shielded', source: 'bolt' }])
    expect(rb.state.frame.hp).toBe(100)
  })

  it('DRN-4 a hit from behind, and a hit with no Aegis, lands in full', () => {
    const s = game({}, 1, ['aegis'])
    put(s, 'spore', 0, -43, 'windup', { t: 0.35 }) // behind
    const r = advance(s, idleInput(0), 0.4)
    expect(r.state.frame.hp).toBe(91)
    expect(r.state.stats.shielded).toBe(0)
    const n = game({}, 1, [])
    put(n, 'spore', 0, -37, 'windup', { t: 0.35 })
    expect(advance(n, idleInput(0), 0.4).state.frame.hp).toBe(91)
  })

  it('DRN-4 dash invulnerability / Phase Step and Overdrive auto Phase Step come before the shield', () => {
    const s = game({}, 1, ['aegis'])
    put(s, 'spore', 0, -36, 'windup', { t: 0.45 })
    const r = play(s, once(s, inp({ dash: true, moveY: 1 })), 0.3)
    expect(r.state.stats.phaseSteps).toBe(1)
    expect(r.state.stats.shielded).toBe(0)
    expect(r.state.drones[0].cd).toBe(0)
    const o = game({}, 1, ['aegis'])
    o.frame.odLeft = 10; o.frame.odT = 1; o.frame.odMissileIn = 9; o.frame.odBeamIn = 9
    put(o, 'spore', 0, -37, 'windup', { t: 0.35 })
    const ro = advance(o, idleInput(0), 0.4)
    expect(ro.state.stats.phaseSteps).toBe(1)
    expect(ro.state.stats.shielded).toBe(0)
    expect(ro.state.drones[0].cd).toBe(0)
  })

  it('DRN-5 with Pike the Break fires breakVolley shots round-robin to the lock candidates', () => {
    const s = game({}, 1, ['pike'])
    s.frame.odLeft = 5; s.frame.odT = 3; s.frame.odMissileIn = 9; s.frame.odBeamIn = 9
    s.drones[0].cd = 5 // isolate the Break volley from the drone's own timer
    const a = target(s, -30, -10), b = target(s, 30, -10)
    const r = step(s, inp({ overdrive: true }))
    const pk = r.state.projectiles.filter((p) => p.kind === 'pike')
    expect(pk).toHaveLength(6)
    expect(pk.filter((p) => p.targetId === a.id)).toHaveLength(3)
    expect(pk.filter((p) => p.targetId === b.id)).toHaveLength(3)
    expect(r.state.stats.pikeShots).toBe(6)
    // no candidates: no shots
    const q = game({}, 1, ['pike']); q.frame.odLeft = 5; q.frame.odT = 3; q.drones[0].cd = 5
    expect(step(q, inp({ overdrive: true })).state.projectiles).toHaveLength(0)
  })

  it('DRN-5 with Aegis the Break leaves 3 s of invulnerability and restores the shield', () => {
    const s = game({}, 1, ['aegis'])
    s.frame.odLeft = 5; s.frame.odT = 3
    s.drones[0].cd = 6
    const r = step(s, inp({ overdrive: true }))
    expect(r.state.frame.invuln).toBeGreaterThan(2.9)
    expect(r.state.drones[0].cd).toBe(0)
    expect(query.hud(r.state).shieldUp).toBe(true)
    put(r.state, 'spore', 0, -37, 'windup', { t: 0.35 })
    const k = advance(r.state, idleInput(0), 0.4)
    expect(k.state.frame.hp).toBe(100)
    expect(k.state.stats.dodges).toBe(1) // the Break shield dodges first
    const n = game({}, 1, []); n.frame.odLeft = 5; n.frame.odT = 3
    expect(step(n, inp({ overdrive: true })).state.frame.invuln).toBe(0)
  })
})

describe('IN-1 EVT-2 SAV-1 INV-7', () => {
  it('IN-1 the new booleans default to false; aimFrom is a finite point or null', () => {
    const i = sanitiseInput({ beam: 'yes', missiles: 1, skill1: true, aimFrom: { x: 1, y: 2, z: 3 } })
    expect([i.beam, i.missiles, i.overdrive, i.skill1, i.skill2]).toEqual([false, false, false, true, false])
    expect(i.aimFrom).toEqual({ x: 1, y: 2, z: 3 })
    expect(sanitiseInput({ aimFrom: { x: 1, y: 'a', z: 3 } }).aimFrom).toBeNull()
    expect(sanitiseInput(null).aimFrom).toBeNull()
    expect(sanitiseInput({ aimFrom: { x: Infinity, y: 0, z: 0 } }).aimFrom).toBeNull()
  })

  it('EVT-2 the M2 events carry their fields', () => {
    const seen = new Map<string, GameEvent>()
    const take = (ev: GameEvent[]) => { for (const e of ev) if (!seen.has(e.type)) seen.set(e.type, e) }
    // Overdrive start, arsenal, Break
    const s = game({}, 1, ['pike', 'aegis']); s.frame.od = 100
    target(s, -10, -20, 1e5); target(s, 10, -20, 1e5)
    let r = advance(s, (st) => inp({ overdrive: st.tick === 0 || st.tick === 100 }), 1.9); take(r.events)
    r = advance(r.state, idleInput(0), 0.5); take(r.events)
    r = advance(r.state, (st) => inp({ overdrive: st.frame.odLeft > 0 && st.frame.odT > 3 }), 3.5); take(r.events)
    // manual weapons, skills, shield, strike
    const w = game({}, 1, ['aegis']); const cam = west(w); dummy(w, -30, -10)
    take(advance(w, (st) => ({ ...cam, beam: st.tick < 80 }), 1.6).events)
    const m = game(); target(m, 0, -20); target(m, 5, -20)
    take(advance(m, (st) => inp({ missiles: st.tick < 30 }), 1).events)
    const k = game(); k.frame.arc = 100; target(k, 0, -34)
    take(advance(k, (st) => inp({ skill2: st.tick === 0, melee: st.tick === 40 }), 1.5).events)
    const a = game({}, 1, ['aegis']); put(a, 'spore', 0, -37, 'windup', { t: 0.35 })
    take(advance(a, idleInput(0), 0.4).events)
    const keys = (t: string) => Object.keys(seen.get(t) ?? {}).sort()
    expect(keys('overdriveStart')).toEqual(['type'])
    expect(keys('overdriveEnd')).toEqual(['broken', 'type'])
    expect(keys('overdriveBreak')).toEqual(['damage', 'pos', 'radius', 'type'])
    expect(keys('beam')).toEqual(['charge01', 'from', 'hits', 'to', 'type'])
    expect(keys('paint')).toEqual(['id', 'type'])
    expect(keys('volley')).toEqual(['count', 'targets', 'type'])
    expect(keys('explode')).toEqual(['pos', 'type'])
    expect(keys('pike')).toEqual(['id', 'targetId', 'type'])
    expect(keys('shielded')).toEqual(['source', 'type'])
    expect(keys('skill')).toEqual(['kind', 'type'])
    expect(keys('strike')).toEqual(['hits', 'pos', 'step', 'type', 'yaw'])
  })

  it('SAV-1 a mid-Overdrive state with missiles, paint and drones survives a JSON round trip and keeps playing identically', () => {
    const s = game({}, 1, ['pike', 'aegis']); s.frame.od = 100
    target(s, -10, -20, 1e5); target(s, 10, -20, 1e5)
    const mid = advance(s, (st) => inp({ overdrive: st.tick === 0, missiles: st.tick > 100 && st.tick < 130 }), 2.1).state
    const copy = JSON.parse(JSON.stringify(mid))
    expect(copy).toEqual(mid)
    expect(advance(copy, idleInput(0), 2).state).toEqual(advance(mid, idleInput(0), 2).state)
  })

  it('INV-7 passes on a normal state and names each broken bound', () => {
    const s = game({}, 1, ['pike', 'aegis'])
    expect(checkInvariants(null, s)).toEqual([])
    const bad = structuredClone(s)
    bad.frame.od = 101; bad.frame.arc = -1; bad.frame.missileAmmo = 17; bad.frame.beamCharge = 2
    bad.frame.painted = [1, 1]; bad.frame.odLeft = 3; bad.drones.push({ kind: 'pike', cd: 0 })
    const out = checkInvariants(null, bad).join('|')
    for (const k of ['od 101', 'arc -1', 'missileAmmo 17', 'beamCharge 2', 'painted', 'gauge', 'drones']) expect(out).toContain(k)
    const many = structuredClone(s); many.frame.painted = [1, 2, 3, 4, 5, 6, 7, 8, 9]
    expect(checkInvariants(null, many).join('|')).toContain('INV-7 painted')
  })
})
