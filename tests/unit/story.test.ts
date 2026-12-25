// D30 story mode (owner 2026-12-25): levels of linked zones with objective chains, allies, side objectives,
// checkpoints and a rank. Rule ids: docs/spec/10-rules.md section 24.
import { describe, expect, it } from 'vitest'
import { autopilot, buildNav, createGame, getLevel, idleInput, inside, levelIds, query, resolveTuning, retryFrom, route, stepInPlace } from '../../src/engine/index.ts'
import type { GameEvent, GameState, LevelDef, PilotInput } from '../../src/engine/index.ts'
import { checkInvariants } from '../../src/engine/invariants.ts'

const L1 = 's01-landfall'

/** Plays on the fight autopilot until `until` is true or the level ends; returns every event. */
function run(s: GameState, sec: number, until?: (s: GameState, ev: GameEvent[]) => boolean, pilot: (s: GameState) => PilotInput = (x) => autopilot(x)): GameEvent[] {
  const all: GameEvent[] = []
  for (let t = 0; t < sec * 60 && s.status === 'playing'; t++) {
    const ev = stepInPlace(s, pilot(s))
    all.push(...ev)
    if (until && until(s, ev)) break
  }
  return all
}

describe('LVL story levels', () => {
  it('LVL-1 every level id resolves to a level and a mission view; Survival sorties have no level state', () => {
    expect(levelIds()).toContain(L1)
    const s = createGame({ missionId: L1, seed: 1 })
    expect(s.level).toBeDefined()
    expect(s.level!.zone).toBe(0)
    expect(createGame({ missionId: 'm1-yard', seed: 1 }).level).toBeUndefined()
    expect(JSON.parse(JSON.stringify(s))).toEqual(s) // plain JSON [ARCH-6]
  })

  it('LVL-2 the ground: a point outside every zone and open link is pulled back in', () => {
    const L = getLevel(L1) as LevelDef
    const n = buildNav(L, [])
    expect(inside(n, 0, 0)).toBe(true)
    expect(inside(n, 0, 40)).toBe(false) // the corridor north is gated shut
    expect(inside(buildNav(L, ['bays']), 0, 40)).toBe(true)
  })

  it('LVL-3 a gated link stays shut until its zone is done: the frame cannot leave the bays early', () => {
    const s = createGame({ missionId: L1, seed: 1, tuning: { frame: { hpMax: 1e6 } } })
    s.frame.hp = 1e6
    for (let t = 0; t < 60 * 6; t++) stepInPlace(s, { ...idleInput(0), moveY: 1, camYaw: 0 })
    expect(s.level!.done).toEqual([])
    expect(s.frame.pos.z).toBeLessThan(25)
  })

  it('NAV-2 the route from the bays to the stacks runs through the link once it is open', () => {
    const L = getLevel(L1) as LevelDef
    expect(route(buildNav(L, []), { x: -20, z: -10 }, { x: 0, z: 85 })).toBeNull()
    const r = route(buildNav(L, ['bays']), { x: -20, z: -10 }, { x: 0, z: 85 })
    expect(r).not.toBeNull()
    expect(r!.direct).toBe(false)
    expect(r!.len).toBeGreaterThan(95)
  })
})

describe('OBJ the objective chain', () => {
  it('OBJ-1, LVL-5 the fight pilot clears Landfall: every zone done in order, then the level is won', () => {
    const s = createGame({ missionId: L1, seed: 1 })
    const ev = run(s, 360)
    expect(s.status).toBe('won')
    expect(ev.filter((e) => e.type === 'zoneDone').map((e) => (e as { id: string }).id)).toEqual(['bays', 'stacks', 'mast'])
    expect(ev.filter((e) => e.type === 'step').length).toBe(4)
    expect(ev.some((e) => e.type === 'gate')).toBe(true)
    expect(ev.some((e) => e.type === 'elite')).toBe(true) // [ELT-1] Razorback
  })

  it('OBJ-10 the HUD names the step, its progress and where to go', () => {
    const s = createGame({ missionId: L1, seed: 1 })
    stepInPlace(s, idleInput(0))
    const h = query.hud(s)
    expect(h.story?.text).toBe('Clear the landing bays')
    expect(h.story?.progress).toMatch(/^WAVE 1 \/ 2$/)
    expect(h.story?.marker).not.toBeNull()
    expect(h.objective).toBe(h.story?.progress)
    expect(query.saveSummary(s).surgeLabel).toBe('Zone 1 of 3')
  })

  it('INV level runs keep every invariant (ground, pillars, hp)', () => {
    const s = createGame({ missionId: L1, seed: 3 })
    const bad: string[] = []
    for (let t = 0; t < 60 * 120 && s.status === 'playing'; t++) {
      stepInPlace(s, autopilot(s))
      if (t % 20 === 0) bad.push(...checkInvariants(null, s))
    }
    expect(bad).toEqual([])
  })
})

describe('ALY allies', () => {
  it('ALY-3 enemies sent at the relay strike it; a destroyed step ally fails the level', () => {
    const s = createGame({ missionId: L1, seed: 2, tuning: { frame: { hpMax: 1e6 } } }) // the frame outlives the test
    s.frame.hp = 1e6
    run(s, 360, (x) => x.level!.ally >= 0)
    expect(s.level!.ally).toBeGreaterThan(0)
    const ev = run(s, 60, (_x, e) => e.some((k) => k.type === 'allyHit'), (x) => idleInput(x.frame.yaw)) // the frame stands by and lets them through
    expect(ev.some((e) => e.type === 'allyHit')).toBe(true)
    const relay = s.level!.allies.find((a) => a.id === s.level!.ally)!
    relay.hp = 0.01
    run(s, 60, undefined, (x) => idleInput(x.frame.yaw))
    expect(s.status).toBe('lost')
    expect(s.level!.failed).toBe('Relay Mast was destroyed')
  })
})

describe('CHK, RNK checkpoints and rank', () => {
  it('CHK-2 a retry from the last checkpoint restores armour, counts the retry and keeps the clock', () => {
    const s = createGame({ missionId: L1, seed: 1 })
    let cp: GameState | null = null
    run(s, 360, (x, e) => { if (e.some((k) => k.type === 'zoneDone')) cp = structuredClone(x); return x.level!.zone === 1 && x.level!.entered })
    expect(cp).not.toBeNull()
    s.frame.hp = 0
    stepInPlace(s, idleInput(0))
    expect(s.status).toBe('lost')
    const r = retryFrom(cp!, s)
    expect(r.status).toBe('playing')
    expect(r.frame.hp).toBe(100)
    expect(r.level!.retries).toBe(1)
    expect(r.level!.zone).toBe(1)
    expect(r.level!.time).toBe(s.level!.time)
  })

  it('RNK-1 a won level has a rank and pays salvage for the rank and the sides done', () => {
    const s = createGame({ missionId: L1, seed: 1 })
    run(s, 360)
    const r = query.rank(s)!
    expect(['S', 'A', 'B', 'C']).toContain(r.rank)
    const sidesPaid = (getLevel(L1) as LevelDef).sides.reduce((n, d, i) => n + (s.level!.sides[i].state === 'done' ? d.reward.salvage : 0), 0)
    expect(r.salvage).toBe(120 + ({ S: 120, A: 80, B: 40, C: 0 } as Record<string, number>)[r.rank] + sidesPaid)
    expect(query.rank(createGame({ missionId: 'm1-yard', seed: 1 }))).toBeNull()
  })

  it('OBJ-9 side objectives: the bay nests are a side; par is judged at the end', () => {
    const s = createGame({ missionId: L1, seed: 1 })
    const ev = run(s, 360)
    expect(ev.some((e) => e.type === 'sideDone' && e.id === 'baynests')).toBe(true)
    expect(s.level!.sides.find((x) => x.id === 'par')!.state).toBe(s.level!.time <= 540 ? 'done' : 'failed')
  })
})

describe('OBJ step kinds on the later levels', () => {
  it('OBJ-5 the convoy walks its path, waits while threatened, and the road zone finishes when it arrives', () => {
    const s = createGame({ missionId: 's02-evac-road', seed: 1 })
    let held = false, moved = 0
    const ev = run(s, 360, (x) => {
      const a = x.level!.allies.find((k) => k.id === x.level!.ally)
      if (a?.state === 'blocked') held = true
      if (a) moved = Math.max(moved, a.pathI)
      return x.level!.done.includes('road')
    })
    expect(held).toBe(true)
    expect(moved).toBeGreaterThanOrEqual(1)
    expect(ev.some((e) => e.type === 'zoneDone' && e.id === 'road')).toBe(true)
  })

  it('OBJ-7 the Foundry charges: three plants, then a blast that clears the hall', () => {
    const s = createGame({ missionId: 's03-foundry-line', seed: 1 })
    const ev = run(s, 360, (x) => x.level!.done.includes('furnace'))
    expect(ev.filter((e) => e.type === 'planted').length).toBe(3)
    expect(ev.some((e) => e.type === 'blast')).toBe(true)
  })

  it('OBJ-6 the Alpha crew is lifted out after the hold', () => {
    const s = createGame({ missionId: 's04-lumen', seed: 1 })
    const ev = run(s, 360, (x) => x.level!.done.includes('alpha'))
    expect(ev.some((e) => e.type === 'zoneDone' && e.id === 'alpha')).toBe(true)
    expect(s.level!.allies.find((a) => a.name === 'Alpha Crew')!.state).toBe('done')
  })

  it('OBJ-11 the Reservoir pumps have a time limit: idle past it and the level is lost with its reason', () => {
    const s = createGame({ missionId: 's06-reservoir', seed: 1, tuning: { frame: { hpMax: 1e6 } } })
    s.frame.hp = 1e6
    run(s, 360, (x) => x.level!.zone === 1 && x.level!.entered)
    run(s, 240, undefined, (x) => idleInput(x.frame.yaw))
    expect(s.status).toBe('lost')
    expect(s.level!.failed).toBe('The pumps flooded the lower belt')
  })

  it('OBJ-8 the Hive Heart boss is the hive renamed and tougher', () => {
    const s = createGame({ missionId: 's10-hive-heart', seed: 1 })
    run(s, 360, (x) => x.enemies.some((e) => e.kind === 'hive'))
    expect(query.hud(s).boss?.name).toBe('BLOOM SOVEREIGN')
    expect(query.hud(s).boss!.hpMax).toBeCloseTo(resolveTuning({ missionId: 'm2-hive', seed: 1 }).hive.hp * 1.6)
  })

  it('LVL-5 the fight pilot can finish every level (seed 1, within 6 minutes each)', () => {
    const lost: string[] = []
    for (const id of levelIds()) {
      const s = createGame({ missionId: id, seed: 1 })
      run(s, 360)
      if (s.status !== 'won') lost.push(`${id}: ${s.status} zone ${s.level!.zone}`)
    }
    expect(lost).toEqual([])
  }, 120000)
})
