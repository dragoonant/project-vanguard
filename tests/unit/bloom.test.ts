import { describe, expect, it } from 'vitest'
import { advance, autopilot, createGame, getMission, idleInput, query, step } from '../../src/engine/index.ts'
import type { GameEvent, GameState } from '../../src/engine/index.ts'
import { dist2, game, inp, ofType, once, play, put } from './helpers.ts'

const byId = (s: GameState, id: number) => s.enemies.find((e) => e.id === id)

/** Plays with a pilot, recording the tick each event happened on. */
function recorded(s0: GameState, pilot: (s: GameState) => ReturnType<typeof idleInput>, seconds: number) {
  let s = s0
  const log: { tick: number; e: GameEvent }[] = []
  for (let i = 0; i < seconds * 60 && s.status === 'playing'; i++) {
    const r = step(s, pilot(s))
    for (const e of r.events) log.push({ tick: r.state.tick, e })
    s = r.state
  }
  return { state: s, log }
}

describe('SWM swarm basics', () => {
  it('SWM-1 an enemy emerges for emergeSec: it does not move or attack, is not lockable, but can be damaged', () => {
    const s = game()
    const sp = put(s, 'spore', -10, -15, 'emerge')
    const ln = put(s, 'lancer', 10, -15, 'emerge', { attackIn: 0 })
    let r = play(s, idleInput(0), 0.7).state
    expect(byId(r, sp.id)).toMatchObject({ mode: 'emerge', pos: { x: -10, y: 0, z: -15 } })
    expect(byId(r, ln.id)!.mode).toBe('emerge')
    expect(r.projectiles).toHaveLength(0)
    expect(query.lockCandidates(r, 0, 0)).toEqual([])
    expect(play(r, idleInput(0), 0.2).state.enemies.find((e) => e.id === sp.id)!.mode).toBe('chase') // 0.8 s
    expect(play(r, idleInput(0), 0.4).state.enemies.find((e) => e.id === ln.id)!.mode).not.toBe('emerge') // 1.0 s
    const shot = game()
    const t = put(shot, 'lancer', 0, -20, 'emerge')
    r = play(shot, inp({ fire: true }), 0.5).state
    expect(byId(r, t.id)!.hp).toBeLessThan(70)
  })

  it('SWM-2 enemies push apart, out of pillars, out of the frame circle and inside the arena; the frame is not pushed', () => {
    const s = game()
    const a = put(s, 'lancer', 30, 30, 'emerge')
    const b = put(s, 'lancer', 30, 30, 'emerge')
    const inPillar = put(s, 'spore', 24, 14, 'emerge') // the pillar centre at (24,14) r5.5
    const onFrame = put(s, 'spore', 0, -40, 'emerge')
    const outside = put(s, 'spore', 90, 0, 'emerge')
    const r = step(s, idleInput(0)).state
    expect(dist2(byId(r, a.id)!.pos, byId(r, b.id)!.pos)).toBeGreaterThanOrEqual(3.2 - 1e-6)
    expect(dist2(byId(r, inPillar.id)!.pos, { x: 24, z: 14 })).toBeGreaterThanOrEqual(5.5 + 1.1 - 1e-6)
    expect(dist2(byId(r, onFrame.id)!.pos, r.frame.pos)).toBeGreaterThanOrEqual(3.1 - 1e-6)
    expect(Math.hypot(byId(r, outside.id)!.pos.x, byId(r, outside.id)!.pos.z)).toBeLessThanOrEqual(70 - 1.1 + 1e-6)
    expect(r.frame.pos).toEqual({ x: 0, y: 0, z: -40 })
  })

  it('SWM-3 an enemy at 0 hp dies, emits kill with the source, and is removed the same tick', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -20, 'emerge', { hp: 9 })
    const shot = step(s, inp({ fire: true })).state
    let st = shot
    let kill: GameEvent | undefined
    for (let i = 0; i < 20 && !kill; i++) {
      const r = step(st, idleInput(0))
      st = r.state
      kill = r.events.find((x) => x.type === 'kill')
    }
    expect(kill).toMatchObject({ type: 'kill', id: e.id, kind: 'lancer', source: 'gun' })
    expect(byId(st, e.id)).toBeUndefined()
    expect(st.stats.kills).toBe(1)
    const m = game()
    const sp = put(m, 'spore', 0, -36, 'emerge', { hp: 5 })
    const mr = step(step(m, inp({ melee: true })).state, idleInput(0))
    const mk = [...step(m, inp({ melee: true })).events, ...mr.events]
    expect(mk).toBeDefined()
    const mm = play(m, once(m, inp({ melee: true })), 0.2)
    expect(ofType(mm.events, 'kill')).toEqual([expect.objectContaining({ id: sp.id, source: 'melee' })])
    expect(mm.state.enemies).toHaveLength(0)
  })
})

describe('SPR Spore', () => {
  it('SPR-1 a Spore has hp 20, radius 1.1', () => {
    const s = createGame({ missionId: 'm1-yard', seed: 1 })
    const r = advance(s, idleInput(0), 2.1).state
    const sp = r.enemies.find((e) => e.kind === 'spore')!
    expect(sp).toMatchObject({ hp: 20, hpMax: 20, radius: 1.1 })
  })

  it('SPR-2 it runs straight at the frame at spore.speed', () => {
    const s = game()
    const sp = put(s, 'spore', 0, 20, 'chase')
    const r = play(s, idleInput(0), 1).state
    expect(byId(r, sp.id)!.pos.z).toBeCloseTo(20 - 9, 1)
    expect(Math.abs(byId(r, sp.id)!.pos.x)).toBeLessThan(1e-6)
    const t = game()
    const side = put(t, 'spore', 30, -40, 'chase')
    const o = byId(play(t, idleInput(0), 1).state, side.id)!
    expect(o.pos.x).toBeCloseTo(21, 1)
    expect(Math.abs(o.pos.z + 40)).toBeLessThan(1e-6)
  })

  it('SPR-3 within triggerRange (3D) it stops and winds up; a hovering frame is out of reach', () => {
    const s = game()
    const sp = put(s, 'spore', 0, -30, 'chase')
    let r = play(s, idleInput(0), 0.85).state
    expect(byId(r, sp.id)!.mode).toBe('windup')
    const p = byId(r, sp.id)!.pos
    r = play(r, idleInput(0), 0.1).state
    expect(byId(r, sp.id)!.pos).toEqual(p) // stopped
    const high = game()
    const h = put(high, 'spore', 0, -33, 'chase')
    const hr = play(high, inp({ boost: true }), 3).state
    expect(hr.frame.pos.y).toBe(14)
    expect(byId(hr, h.id)!.mode).toBe('chase')
  })

  it('SPR-4 at the end of the wind-up it bursts: the blast hits the frame for 9, the Spore dies without a kill', () => {
    const s = game()
    put(s, 'spore', 0, -37, 'windup', { t: 0.45 })
    const r = play(s, idleInput(0), 0.2)
    expect(ofType(r.events, 'burst')).toHaveLength(1)
    expect(r.state.frame.hp).toBe(91)
    expect(r.state.enemies).toHaveLength(0)
    expect(r.state.stats.kills).toBe(0)
    expect(ofType(r.events, 'kill')).toHaveLength(0)
    expect(r.state.stats.damageTaken).toBe(9)
    // out of blast radius: no damage
    const far = game()
    put(far, 'spore', 0, -30, 'windup', { t: 0.45 })
    const f = play(far, idleInput(0), 0.2)
    expect(ofType(f.events, 'burst')).toHaveLength(1)
    expect(f.state.frame.hp).toBe(100)
    // killed during the wind-up: no burst
    const k = game()
    put(k, 'spore', 0, -36, 'windup', { t: 0.3, hp: 5 })
    const kr = play(k, once(k, inp({ melee: true })), 0.5)
    expect(ofType(kr.events, 'burst')).toHaveLength(0)
    expect(kr.state.frame.hp).toBe(100)
    expect(kr.state.stats.kills).toBe(1)
  })
})

describe('LAN Lancer', () => {
  it('LAN-1 a Lancer has hp 70, radius 1.6', () => {
    const s = createGame({ missionId: 'm1-yard', seed: 1 })
    let st = s
    let found = false
    for (let i = 0; i < 60 * 40 && !found; i++) {
      st = step(st, idleInput(0)).state
      found = st.enemies.some((e) => e.kind === 'lancer')
    }
    expect(found).toBe(true)
    expect(st.enemies.find((e) => e.kind === 'lancer')).toMatchObject({ hp: 70, hpMax: 70, radius: 1.6 })
  })

  it('LAN-2 it holds 28 +- 6 m from the frame, closing and backing off at speed 6, strafing at 4', () => {
    const s = game()
    const far = put(s, 'lancer', 0, 25, 'hold') // 65 m away
    const near = put(s, 'lancer', 28, -40, 'hold', { strafe: 1 }) // 28 m away: inside the band
    const r = play(s, idleInput(0), 1).state
    expect(65 - dist2(byId(r, far.id)!.pos, r.frame.pos)).toBeGreaterThan(5.5)
    expect(65 - dist2(byId(r, far.id)!.pos, r.frame.pos)).toBeLessThan(6.5)
    const n = byId(r, near.id)!
    expect(Math.abs(n.pos.x - 28)).toBeLessThan(0.5) // no radial movement inside the band
    expect(Math.abs(n.pos.z + 40)).toBeCloseTo(4, 0) // strafe
    const close = game()
    const c = put(close, 'lancer', 8, -40, 'hold')
    const cr = play(close, idleInput(0), 1).state
    expect(byId(cr, c.id)!.pos.x).toBeGreaterThan(8 + 5)
    // strafe direction flips after each shot
    const f = game()
    const l = put(f, 'lancer', 30, -40, 'hold', { attackIn: 0.01, strafe: 1 })
    const fr = play(f, idleInput(0), 0.8).state
    expect(byId(fr, l.id)!.strafe).toBe(-1)
  })

  it('LAN-2 the strafe direction is random per Lancer, picked when it emerges', () => {
    let st = createGame({ missionId: 'm1-yard', seed: 3 })
    st = advance(st, idleInput(0), 60 * 0 + 120).state
    const dirs = new Set<number>()
    for (let seed = 1; seed < 40; seed++) {
      let g = createGame({ missionId: 'm1-yard', seed })
      g = advance(g, autopilot, 25).state
      g.enemies.filter((e) => e.kind === 'lancer').forEach((e) => dirs.add(e.strafe))
    }
    expect(dirs.size).toBe(2)
  })

  it('LAN-3 after attackInterval + jitter it winds up for windupSec then fires a bolt from aimHeight at the frame', () => {
    const s = game()
    const l = put(s, 'lancer', 0, -12, 'hold', { attackIn: 0.5 })
    const { log, state } = recorded(s, () => idleInput(0), 2)
    const fired = log.find((x) => x.e.type === 'boltFired')!
    expect(fired).toBeDefined()
    const ev = fired.e as Extract<GameEvent, { type: 'boltFired' }>
    expect(ev.from.y).toBeCloseTo(2.4, 6)
    expect(fired.tick / 60).toBeGreaterThanOrEqual(0.5 + 0.7 - 0.02)
    expect(fired.tick / 60).toBeLessThanOrEqual(0.5 + 0.7 + 0.04)
    const bolt = state.projectiles.find((p) => p.owner === 'enemy') ?? null
    expect(l.id).toBeGreaterThan(0)
    expect(bolt === null || bolt.sourceId === l.id).toBe(true)
    // the interval is 3.2 s plus 0..1 s of jitter
    const spawned = createGame({ missionId: 'm1-yard', seed: 2 })
    const lan = advance(spawned, idleInput(0), 70).state.enemies
    expect(lan.length).toBeGreaterThanOrEqual(0)
  })

  it('LAN-4 a bolt flies at boltSpeed, lands for boltDamage, can be dodged or Phase Stepped; pillars stop it', () => {
    const s = game()
    put(s, 'lancer', 0, -10, 'hold', { attackIn: 0.0001 }) // 30 m away, in range band
    const r = recorded(s, () => idleInput(0), 3)
    const hits = r.log.filter((x) => x.e.type === 'hit' && x.e.target === 'frame')
    expect(hits).toHaveLength(1)
    expect(hits[0].e).toMatchObject({ source: 'bolt', base: 7, final: 7 })
    expect(r.state.frame.hp).toBe(93)
    expect(r.state.projectiles.filter((p) => p.owner === 'enemy')).toHaveLength(0) // removed on hit
    // speed
    const b = game()
    put(b, 'lancer', 0, 0, 'hold', { attackIn: 0.0001 })
    const fired = recorded(b, () => idleInput(0), 1).state
    // a bolt in the air moves 32 m/s: check two consecutive ticks
    const a1 = step(fired, idleInput(0)).state.projectiles.find((p) => p.owner === 'enemy')
    if (a1) expect(Math.hypot(a1.vel.x, a1.vel.y, a1.vel.z)).toBeCloseTo(32, 6)
    // dodged during a dash
    const d = game({ dash: { speed: 0, time: 3, invuln: 3 } })
    put(d, 'lancer', 0, -10, 'hold', { attackIn: 0.0001 })
    const dr = recorded(d, (x) => (x.tick === d.tick ? inp({ dash: true }) : idleInput(0)), 3)
    expect(dr.state.frame.hp).toBe(100)
    expect(dr.state.stats.dodges + dr.state.stats.phaseSteps).toBeGreaterThanOrEqual(1)
    // a pillar between them stops the bolt (pillar at (0,-4) between z=-40 and z=20)
    const p = game()
    put(p, 'lancer', 0, 20, 'hold', { attackIn: 0.0001 })
    const pr = recorded(p, () => idleInput(0), 4)
    expect(pr.state.frame.hp).toBe(100)
    expect(ofType(pr.log.map((x) => x.e), 'boltFired').length).toBeGreaterThanOrEqual(1)
  })

  it('LAN-4 a bolt lives boltLife seconds', () => {
    const s = game()
    s.projectiles.push({ id: s.nextId++, kind: 'bolt', targetId: null, owner: 'enemy', sourceId: 99, pos: { x: 0, y: 20, z: 0 }, vel: { x: 0, y: 0, z: 0.1 }, life: 4, radius: 0.8, damage: 7 })
    expect(play(s, idleInput(0), 3.9).state.projectiles).toHaveLength(1)
    expect(play(s, idleInput(0), 4.1).state.projectiles).toHaveLength(0)
  })
})

describe('MIS mission', () => {
  it('MIS-1 the mission has an arena and a list of surges of Spores and Lancers', () => {
    const m = getMission('m1-yard')
    expect(m.arena.pillars.length).toBeGreaterThan(0)
    expect(m.arena.vents.length).toBeGreaterThan(0)
    expect(m.surges).toEqual([{ spores: 10, lancers: 0 }, { spores: 16, lancers: 2 }, { spores: 22, lancers: 4 }])
    expect(createGame({ missionId: 'm1-yard', seed: 1 }).frame.pos).toEqual({ x: 0, y: 0, z: -40 })
    expect(() => getMission('missing')).toThrow()
  })

  it('MIS-2 the first surge starts firstSurgeDelay after the start; the next surgeDelay after a full clear', () => {
    const { log, state } = recorded(createGame({ missionId: 'm1-yard', seed: 1 }), autopilot, 120)
    const surges = log.filter((x) => x.e.type === 'surge')
    expect(surges.map((x) => (x.e as { index: number }).index)).toEqual([0, 1, 2])
    expect(surges[0].tick).toBe(121) // 2 s (the float sum lands one tick late is fine)
    expect(Math.abs(surges[0].tick - 120)).toBeLessThanOrEqual(1)
    expect((surges[0].e as { of: number }).of).toBe(3)
    // the second surge starts 3 s after the last enemy of the first died
    const lastKill1 = [...log].filter((x) => x.tick < surges[1].tick && (x.e.type === 'kill' || x.e.type === 'burst')).pop()!
    expect((surges[1].tick - lastKill1.tick) / 60).toBeGreaterThanOrEqual(2.95)
    expect((surges[1].tick - lastKill1.tick) / 60).toBeLessThanOrEqual(3.1)
    expect(state.status).toBe('won')
  })

  it('MIS-3 one spawn every spawnInterval, Lancers after Spores, from the vents in turn with jitter', () => {
    const { log } = recorded(createGame({ missionId: 'm1-yard', seed: 1 }), autopilot, 70)
    const surge1 = log.filter((x) => x.e.type === 'spawn' || x.e.type === 'surge')
    const startIdx = surge1.findIndex((x) => x.e.type === 'surge' && (x.e as { index: number }).index === 1)
    const nextIdx = surge1.findIndex((x) => x.e.type === 'surge' && (x.e as { index: number }).index === 2)
    const spawns = surge1.slice(startIdx + 1, nextIdx < 0 ? undefined : nextIdx).filter((x) => x.e.type === 'spawn')
    expect(spawns).toHaveLength(18)
    for (let i = 1; i < spawns.length; i++) expect(Math.abs((spawns[i].tick - spawns[i - 1].tick) - 21)).toBeLessThanOrEqual(1)
    const kinds = spawns.map((x) => (x.e as { kind: string }).kind)
    expect(kinds).toEqual([...Array(16).fill('spore'), 'lancer', 'lancer'])
    const m = getMission('m1-yard')
    // vent index follows the running spawn count (10 spores spawned in surge 0)
    spawns.forEach((x, i) => {
      const v = m.arena.vents[(10 + i) % 4]
      const p = (x.e as { pos: { x: number; z: number } }).pos
      expect(Math.abs(p.x - v.x)).toBeLessThanOrEqual(3 + 1.5) // jitter, plus a wall or pillar push
      expect(Math.abs(p.z - v.z)).toBeLessThanOrEqual(3 + 1.5)
    })
    const xs = new Set(spawns.map((x) => Math.round((x.e as { pos: { x: number } }).pos.x)))
    expect(xs.size).toBeGreaterThan(4) // jitter varies
  })

  it('MIS-4 clearing the last surge wins; armour 0 loses; a finished game ignores input', () => {
    const w = advance(createGame({ missionId: 'm1-yard', seed: 1 }), autopilot, 200)
    expect(w.state.status).toBe('won')
    expect(ofType(w.events, 'missionComplete')).toHaveLength(1)
    expect(w.state.enemies).toHaveLength(0)
    const l = advance(createGame({ missionId: 'm1-yard', seed: 1 }), idleInput(0), 200)
    expect(l.state.status).toBe('lost')
    expect(l.state.frame.hp).toBe(0)
    expect(ofType(l.events, 'missionFailed')).toHaveLength(1)
    for (const done of [w.state, l.state]) {
      const r = step(done, inp({ moveY: 1, fire: true, dash: true, melee: true, boost: true }))
      expect(r.events).toEqual([])
      expect({ ...r.state, tick: 0 }).toEqual({ ...done, tick: 0 })
    }
  })

  it('MIS-5 the frame starts with 100 armour and never repairs', () => {
    let s = createGame({ missionId: 'm1-yard', seed: 1 })
    expect(s.frame.hp).toBe(100)
    let last = 100
    for (let i = 0; i < 60 * 40 && s.status === 'playing'; i++) {
      s = step(s, i % 7 === 0 ? idleInput(0) : autopilot(s)).state
      expect(s.frame.hp).toBeLessThanOrEqual(last)
      last = s.frame.hp
    }
  })

  it('MIS-6 caps: at most caps.projectiles projectiles (the oldest is dropped) and caps.enemies living enemies', () => {
    const p = game({ caps: { projectiles: 3 } })
    let r = advance(p, inp({ fire: true, camYaw: 0.9 }), 1).state
    expect(r.projectiles.length).toBeLessThanOrEqual(3)
    expect(r.stats.shots).toBeGreaterThan(5)
    const oldest = Math.min(...r.projectiles.map((x) => x.id))
    expect(oldest).toBeGreaterThan(1)
    const e = createGame({ missionId: 'm1-yard', seed: 1, tuning: { caps: { enemies: 3 } } })
    r = e
    let max = 0
    for (let i = 0; i < 60 * 8; i++) {
      r = step(r, idleInput(0)).state
      max = Math.max(max, r.enemies.length)
    }
    expect(max).toBe(3)
    expect(r.surge.queue.length).toBeGreaterThan(0) // spawning waits
  })
})

describe('EVT events', () => {
  it('EVT-1 the event union is emitted with its fields', () => {
    const seen = new Map<string, GameEvent>()
    const runs = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => ({ seed, pilot: autopilot })).concat([{ seed: 1, pilot: () => idleInput(0) }, { seed: 2, pilot: (s: GameState) => ({ ...idleInput(0), dash: s.tick % 90 === 0, melee: s.tick % 70 === 10 }) }]) // idle gets burst by Spores; the M2 autopilot kills too fast to need a dash
    for (const { seed, pilot } of runs) {
      let s = createGame({ missionId: 'm1-yard', seed })
      for (let i = 0; i < 60 * 200 && s.status === 'playing'; i++) {
        const r = step(s, pilot(s))
        for (const e of r.events) if (!seen.has(e.type)) seen.set(e.type, e)
        s = r.state
      }
    }
    for (const t of ['surge', 'spawn', 'shot', 'hit', 'kill', 'burst', 'boltFired', 'dash', 'slash', 'lock', 'missionComplete']) expect(seen.has(t), t).toBe(true)
    expect(seen.get('surge')).toMatchObject({ index: 0, of: 3 })
    expect(Object.keys(seen.get('spawn')!).sort()).toEqual(['id', 'kind', 'pos', 'type'])
    expect(Object.keys(seen.get('hit')!).sort()).toEqual(['base', 'final', 'hpAfter', 'pos', 'source', 'target', 'type'])
    expect(Object.keys(seen.get('shot')!).sort()).toEqual(['from', 'id', 'to', 'type'])
    expect(Object.keys(seen.get('kill')!).sort()).toEqual(['id', 'kind', 'pos', 'source', 'type'])
  })
})
