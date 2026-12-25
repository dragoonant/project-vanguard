// D30 story mode (owner 2026-12-25): levels of linked zones with objective chains, allies, side objectives,
// checkpoints and a rank. Rule ids: docs/spec/10-rules.md section 24.
import { describe, expect, it } from 'vitest'
import { autopilot, personPilot, buildNav, createGame, getLevel, idleInput, inside, levelIds, query, resolveTuning, retryFrom, route, stepInPlace } from '../../src/engine/index.ts'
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
    expect(ev.filter((e) => e.type === 'step').length).toBe(5)
    expect(ev.some((e) => e.type === 'gate')).toBe(true)
    expect(ev.filter((e) => e.type === 'wake')).toHaveLength(1) // [OBJ-14]
    expect(ev.some((e) => e.type === 'elite')).toBe(false) // level 1 is the on-ramp: no elite
  })

  it('OBJ-10 the HUD names the step, its progress and where to go', () => {
    const s = createGame({ missionId: L1, seed: 1 })
    stepInPlace(s, idleInput(0))
    let h = query.hud(s)
    expect(h.story?.text).toBe('Walk to the marker on the landing pad')
    expect(h.story?.marker).toMatchObject({ x: 0, z: 0 })
    s.frame.pos.x = 0; s.frame.pos.z = 0 // reach the pad
    stepInPlace(s, idleInput(0)); stepInPlace(s, idleInput(0))
    h = query.hud(s)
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
    let held = false, moved = 0, tested = false
    const ev = run(s, 360, (x) => {
      const a = x.level!.allies.find((k) => k.id === x.level!.ally)
      if (a?.state === 'blocked') held = true
      if (a) moved = Math.max(moved, a.pathI)
      const e = x.enemies.find((k) => k.hp > 0 && k.kind === 'spore' && k.mode !== 'emerge')
      if (a && a.state === 'moving' && e && !tested) { // a Spore at the convoy's side: it stops [OBJ-5]
        tested = true
        e.pos.x = a.pos.x + 3; e.pos.z = a.pos.z
      }
      return x.level!.done.includes('road')
    })
    expect(tested).toBe(true)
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

  it('LVL-5 every level can be finished: the fight pilot wins it on one of seeds 1-3 within 8 minutes', () => {
    const lost: string[] = []
    for (const id of levelIds()) {
      let ok = false
      for (let seed = 1; seed <= 3 && !ok; seed++) {
        const s = createGame({ missionId: id, seed })
        run(s, 480)
        ok = s.status === 'won'
      }
      if (!ok) lost.push(id)
    }
    expect(lost).toEqual([])
  }, 240000)

  it('ELT-2 a named elite at half armour rages once: faster, with a pack of Spores round it on the ground', () => {
    const s = createGame({ missionId: 's08-burrows', seed: 1 }) // Kesh comes early here
    run(s, 600, (x) => x.enemies.some((e) => e.elite && e.mode !== 'emerge'))
    const e = s.enemies.find((x) => x.elite)
    expect(e).toBeDefined()
    if (!e) return
    const T = resolveTuning(s.setup)
    const before = s.enemies.filter((x) => x.kind === 'spore').length
    e.hp = e.hpMax * T.story.eliteRageAt - 1
    const ev = stepInPlace(s, idleInput())
    expect(ev.filter((x) => x.type === 'eliteRage')).toHaveLength(1)
    expect(e.raged).toBe(true)
    expect(s.enemies.filter((x) => x.kind === 'spore').length).toBe(before + T.story.eliteCall)
    expect(checkInvariants(null, s)).toEqual([])
    expect(stepInPlace(s, idleInput()).some((x) => x.type === 'eliteRage')).toBe(false) // once
  })

  it('OBJ-12 a wave is the level data times story.countMul times the level waveMul', () => {
    const id = 's02-evac-road'
    const s = createGame({ missionId: id, seed: 1 })
    const T = resolveTuning(s.setup)
    const wave = getLevel(id)!.zones[0].steps[0] as { waves?: Record<string, unknown>[] }
    const mul = T.story.countMul * (getLevel(id)!.waveMul ?? 1)
    const want = Object.entries(wave.waves![0]).filter(([k, v]) => typeof v === 'number' && k !== 'next' && k !== 'allyShare').reduce((n, [, v]) => n + Math.round((v as number) * mul), 0)
    s.level!.awake = true
    stepInPlace(s, idleInput())
    const w = s.level!.waves
    expect(w.index).toBe(0)
    expect(w.queue.length + w.ids.length).toBe(want)
  })
})

describe('OBJ-14 the on-ramp, SIM-5 the person-like pilot (owner 2026-12-25: "I get killed in seconds")', () => {
  it('OBJ-14 a level sleeps until the pilot moves or fires: standing still, nothing spawns for story.wakeSec', () => {
    for (const id of levelIds()) {
      const s = createGame({ missionId: id, seed: 1 })
      const T = resolveTuning(s.setup)
      let spawned = 0
      for (let t = 0; t < 60 * (T.story.wakeSec - 1); t++) spawned += stepInPlace(s, idleInput(0)).filter((e) => e.type === 'spawn').length
      expect(spawned, id).toBe(0)
      expect(s.frame.hp, id).toBe(T.frame.hpMax)
      let woke = false
      for (let t = 0; t < 120 && !woke; t++) woke = stepInPlace(s, idleInput(0)).some((e) => e.type === 'wake')
      expect(woke, id).toBe(true)
    }
  })

  it('OBJ-14 firing wakes it, and so does walking story.wakeDist', () => {
    const a = createGame({ missionId: 's02-evac-road', seed: 1 })
    expect(stepInPlace(a, { ...idleInput(0), fire: true }).concat(stepInPlace(a, idleInput(0))).some((e) => e.type === 'wake')).toBe(true)
    const b = createGame({ missionId: 's02-evac-road', seed: 1 })
    let woke = false
    for (let t = 0; t < 240 && !woke; t++) woke = stepInPlace(b, { ...idleInput(0), moveY: 1 }).some((e) => e.type === 'wake')
    expect(woke).toBe(true)
    expect(Math.hypot(b.frame.pos.x - getLevel('s02-evac-road')!.start.x, b.frame.pos.z - getLevel('s02-evac-road')!.start.z)).toBeGreaterThanOrEqual(resolveTuning(b.setup).story.wakeDist)
  })

  it('OBJ-14 the first area of levels 1 and 2 has nothing that shoots', () => {
    for (const id of ['s01-landfall', 's02-evac-road']) {
      for (const st of getLevel(id)!.zones[0].steps) for (const w of ('waves' in st && st.waves) || []) {
        expect((w as Record<string, number>).lancers ?? 0, id).toBe(0)
        expect((w as Record<string, number>).mortars ?? 0, id).toBe(0)
        expect((w as Record<string, number>).skimmers ?? 0, id).toBe(0)
      }
    }
  })

  it('OBJ-14 a Lancer comes out of a vent at least story.rangedVentMin away when the zone has one', () => {
    const s = createGame({ missionId: 's01-landfall', seed: 2 })
    const T = resolveTuning(s.setup)
    const far: number[] = []
    run(s, 300, (x, ev) => {
      for (const e of ev) if (e.type === 'spawn') {
        const en = x.enemies.find((k) => k.id === (e as { id: number }).id)
        if (en?.kind === 'lancer') far.push(Math.hypot(en.pos.x - x.frame.pos.x, en.pos.z - x.frame.pos.z))
      }
      return x.level!.done.includes('stacks')
    })
    expect(far.length).toBeGreaterThan(0)
    expect(Math.min(...far)).toBeGreaterThanOrEqual(T.story.rangedVentMin - 3) // the vent, give or take the spawn jitter
  })

  it('SIM-5 the person-like pilot (400 ms late, poor aim, few dodges, no cancels) lives through the first area of every level', () => {
    const lost: string[] = []
    for (const id of levelIds()) {
      const s = createGame({ missionId: id, seed: 1 })
      run(s, 480, (x) => x.level!.done.length >= 1, personPilot())
      if (s.level!.done.length < 1) lost.push(`${id}: ${s.status}`)
    }
    expect(lost).toEqual([])
  }, 240000)

  it('SIM-5 the person-like pilot wins levels 1-3 most of the time (seeds 1-4)', () => {
    for (const id of ['s01-landfall', 's02-evac-road', 's03-foundry-line']) {
      let wins = 0
      for (let seed = 1; seed <= 4; seed++) {
        const s = createGame({ missionId: id, seed })
        run(s, 900, undefined, personPilot())
        if (s.status === 'won') wins++
      }
      expect(wins, id).toBeGreaterThanOrEqual(3)
    }
  }, 300000)
})

describe('D30 boss levels eased (owner 2026-12-25: "Do it")', () => {
  it('OBJ-16 a level\'s own tuning applies to that level only, and a setup override still wins over it', () => {
    const story = resolveTuning(createGame({ missionId: 's05-brood-mound', seed: 1 }).setup)
    const arena = resolveTuning(createGame({ missionId: 'm2-hive', seed: 1 }).setup)
    expect(story.hive.barrageShells).toBe(3)
    expect(arena.hive.barrageShells).toBe(8) // Survival's Brood Mound is untouched
    expect(arena.hive.shellDamage).toBe(arena.mortar.damage)
    expect(arena.hive.barrageFlight).toBe(arena.mortar.flightSec)
    expect(story.hive.hp).toBe(arena.hive.hp) // the boss's armour is not cut
    const over = resolveTuning(createGame({ missionId: 's05-brood-mound', seed: 1, tuning: { hive: { barrageShells: 5 } } }).setup)
    expect(over.hive.barrageShells).toBe(5)
    expect(over.hive.barrageFlight).toBe(2.3) // the level's other keys stay
  })

  it('CHK-3 a story boss saves a checkpoint at each phase change and at every hive.checkpointEvery of armour lost; a retry starts there', () => {
    const s = createGame({ missionId: 's10-hive-heart', seed: 1 })
    const L = getLevel('s10-hive-heart')!
    s.level!.zone = L.zones.length - 1 // straight to the heart
    const bz = L.zones[s.level!.zone]
    s.frame.pos = { x: bz.steps[0].do === 'boss' ? (bz.steps[0] as { x: number }).x : 0, y: 0, z: (bz.steps[0] as { z: number }).z - 30 }
    let cps = 0, last: GameState | null = null, phaseCp = 0
    for (let t = 0; t < 60 * 60 && s.status === 'playing'; t++) {
      const h = s.enemies.find((e) => e.kind === 'hive')
      if (h) { h.hp = Math.max(1, h.hp - h.hpMax * 0.0012); for (const p of s.enemies) if (p.parent === h.id && p.kind === 'plate') p.hp = 0 }
      s.frame.hp = 100
      const ev = stepInPlace(s, idleInput(s.frame.yaw))
      for (const e of ev) if (e.type === 'checkpoint') { cps++; last = structuredClone(s); if (e.why === 'phase') phaseCp++ }
      if (h && h.hp <= h.hpMax * 0.2) break
    }
    expect(cps).toBeGreaterThanOrEqual(8) // 8% shares down to 20%, and the two phase changes
    expect(phaseCp).toBe(cps)
    const h0 = last!.enemies.find((e) => e.kind === 'hive')!
    const failed = structuredClone(s); failed.status = 'lost'
    const again = retryFrom(last!, failed)
    expect(again.enemies.find((e) => e.kind === 'hive')!.hp).toBe(h0.hp) // the retry keeps the boss where the checkpoint was
    expect(again.frame.hp).toBe(resolveTuning(again.setup).frame.hpMax)
  })

  it('CHK-3 a step marked checkpoint saves one as it starts (the Scar: before the bore\'s last hold)', () => {
    const L = getLevel('s09-the-scar')!
    const th = L.zones.findIndex((z) => z.id === 'throat')
    expect(L.zones[th].steps[1].checkpoint).toBe(true)
    const s = createGame({ missionId: 's09-the-scar', seed: 1 })
    const ev = run(s, 60 * 12, (x, e) => e.some((k) => k.type === 'checkpoint'))
    const cp = ev.find((e) => e.type === 'checkpoint')
    expect(cp).toEqual({ type: 'checkpoint', why: 'step' })
    expect(s.level!.zone).toBe(th)
    expect(s.level!.step).toBe(1)
  }, 300000)
})
