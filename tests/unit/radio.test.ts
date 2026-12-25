// D32 The Sync, phase 2 (owner via the hub, 2026-12-25: "Start phase 2"): the reactive radio. Spec section 27.
import { describe, expect, it } from 'vitest'
import { DAX_FIRST_S, GAP_MS, RADIO, ReactiveRadio, type RadioCtx } from '../../src/client/radio.ts'
import type { GameEvent } from '../../src/engine/types.ts'
import levelsJson from '../../src/data/levels.json' with { type: 'json' }

const ctx = (o: Partial<RadioCtx> = {}): RadioCtx => ({ levelId: 's02-evac-road', time: 100, par: 600, zones: 4, allies: [{ id: 7, name: 'Evac Convoy', hpMax: 200 }], ...o })
const rig = () => {
  const out: string[] = []
  let busy = false
  const cut: string[] = []
  const r = new ReactiveRadio((id) => out.push(id), () => busy, (id) => cut.push(id))
  return { r, out, cut, setBusy: (b: boolean) => { busy = b } }
}
const ev = (e: unknown) => e as GameEvent
const pos = { x: 0, y: 0, z: 0 }

describe('STY-6 the reactive radio answers by name', () => {
  it('every ally and elite named in the levels has its lines', () => {
    const allies = new Set<string>(), elites = new Set<string>()
    const walk = (o: unknown): void => {
      if (Array.isArray(o)) { o.forEach(walk); return }
      if (!o || typeof o !== 'object') return
      const r = o as Record<string, unknown>
      if (r.ally && typeof r.ally === 'object') allies.add((r.ally as { name: string }).name)
      if (r.elite && typeof r.elite === 'object') elites.add((r.elite as { name: string }).name)
      Object.values(r).forEach(walk)
    }
    walk(levelsJson.levels)
    for (const a of allies) { expect(RADIO.allyHit[a], a).toBeDefined(); expect(RADIO.allyDown[a], a).toBeDefined() }
    for (const e of elites) { expect(RADIO.eliteSeen[e], e).toBeDefined(); expect(RADIO.eliteDown[e], e).toBeDefined() }
    for (const id of ['s07-signal-hill', 's08-burrows', 's09-the-scar', 's10-hive-heart']) expect(RADIO.dax[id]?.length, id).toBeGreaterThanOrEqual(2)
    for (const id of ['s01-landfall', 's06-reservoir']) expect(RADIO.dax[id]).toBeUndefined()
  })

  it('an ally under fire is called once, by name, when it drops below half; an ally lost is called by name', () => {
    const { r, out } = rig()
    r.event(ev({ type: 'allyHit', id: 7, hpAfter: 150, pos }), ctx(), 0)
    r.tick(ctx(), 0)
    expect(out).toEqual([])
    r.event(ev({ type: 'allyHit', id: 7, hpAfter: 90, pos }), ctx(), 100)
    r.tick(ctx(), 100)
    expect(out).toEqual([RADIO.allyHit['Evac Convoy'].id])
    r.event(ev({ type: 'allyHit', id: 7, hpAfter: 40, pos }), ctx(), 20000)
    r.tick(ctx(), 20000)
    expect(out).toHaveLength(1) // once a run
    r.event(ev({ type: 'allyDown', id: 7, pos }), ctx(), 30000)
    r.tick(ctx(), 30000)
    expect(out[1]).toBe(RADIO.allyDown['Evac Convoy'].id)
    expect(RADIO.allyDown['Evac Convoy'].text).toMatch(/convoy/i)
  })

  it('an elite seen and the same elite killed, by name; other kills say nothing', () => {
    const { r, out } = rig()
    r.event(ev({ type: 'elite', id: 40, name: 'Ironjaw', kind: 'bulwark' }), ctx(), 0)
    r.tick(ctx(), 0)
    r.event(ev({ type: 'kill', id: 41, kind: 'spore', source: 'gun', pos }), ctx(), 9000)
    r.tick(ctx(), 9000)
    r.event(ev({ type: 'kill', id: 40, kind: 'bulwark', source: 'blade', pos }), ctx(), 10000)
    r.tick(ctx(), 10000)
    expect(out).toEqual([RADIO.eliteSeen.Ironjaw.id, RADIO.eliteDown.Ironjaw.id])
  })

  it('sides done and missed take turns through their lines; a fast zone is called, a slow one and the last are not', () => {
    const { r, out } = rig()
    r.reset(100) // the run starts at level time 100
    let t = 0
    const step = (e: unknown, c = ctx()) => { r.event(ev(e), c, t); r.tick(c, t); t += GAP_MS + 1 }
    step({ type: 'sideDone', id: 'a' })
    step({ type: 'sideDone', id: 'b' })
    step({ type: 'sideFailed', id: 'c' })
    expect(out).toEqual([RADIO.sideDone[0].id, RADIO.sideDone[1].id, RADIO.sideMissed[0].id])
    // par 600 over 4 zones = 150 s a zone; under 45% of that (67.5 s) is fast
    step({ type: 'zoneDone', zone: 0, id: 'z1' }, ctx({ time: 160 })) // 60 s after the run's start at 100
    expect(out[3]).toBe(RADIO.fastZone[0].id)
    step({ type: 'zoneDone', zone: 1, id: 'z2' }, ctx({ time: 300 })) // 140 s: not fast
    step({ type: 'zoneDone', zone: 3, id: 'z4' }, ctx({ time: 310 })) // the last zone: the win line has the radio
    expect(out).toHaveLength(4)
  })

  it('low armour once a run; a retry is answered and lets low armour be called again', () => {
    const { r, out } = rig()
    r.reset(0)
    r.lowArmour(0); r.tick(ctx(), 0)
    r.lowArmour(9000); r.tick(ctx(), 9000)
    expect(out).toEqual([RADIO.armour[0].id])
    r.retried(50, 20000); r.tick(ctx(), 20000)
    expect(out[1]).toBe(RADIO.retry[0].id)
    r.lowArmour(30000); r.tick(ctx(), 30000)
    expect(out[2]).toBe(RADIO.armour[1].id)
  })

  it('Dax breaks in on levels 7-10 only: the first line 20 s in, the second after the first zone done', () => {
    for (const levelId of ['s07-signal-hill', 's10-hive-heart']) {
      const { r, out } = rig()
      r.reset(0)
      r.tick(ctx({ levelId, time: DAX_FIRST_S - 1 }), 0)
      expect(out).toEqual([])
      r.tick(ctx({ levelId, time: DAX_FIRST_S }), 1000)
      expect(out).toEqual([RADIO.dax[levelId][0].id])
      r.event(ev({ type: 'zoneDone', zone: 0, id: 'z1' }), ctx({ levelId, time: 200 }), 20000)
      r.tick(ctx({ levelId, time: 200 }), 20000)
      expect(out).toEqual([RADIO.dax[levelId][0].id, RADIO.dax[levelId][1].id])
      expect(RADIO.dax[levelId].every((l) => l.who === 'dax')).toBe(true)
    }
    const { r, out } = rig()
    r.tick(ctx({ levelId: 's03-foundry-line', time: 300 }), 0)
    expect(out).toEqual([])
  })
})

describe('STY-7 at most one line every 8 s, never over a boss warning', () => {
  it('a second line inside 8 s waits, and plays once the gap is up if it is still fresh', () => {
    const { r, out } = rig()
    r.event(ev({ type: 'sideDone', id: 'a' }), ctx(), 0); r.tick(ctx(), 0)
    r.event(ev({ type: 'sideFailed', id: 'b' }), ctx(), 1000)
    for (let t = 1000; t < GAP_MS; t += 500) r.tick(ctx(), t)
    expect(out).toHaveLength(1)
    r.tick(ctx(), GAP_MS)
    expect(out).toEqual([RADIO.sideDone[0].id, RADIO.sideMissed[0].id])
  })

  it('a waiting line that goes stale is dropped; a more important one takes the slot', () => {
    const { r, out } = rig()
    r.event(ev({ type: 'sideDone', id: 'a' }), ctx(), 0); r.tick(ctx(), 0)
    r.event(ev({ type: 'allyHit', id: 7, hpAfter: 50, pos }), ctx(), 1000) // waits 4 s at most
    r.tick(ctx(), 9000)
    expect(out).toHaveLength(1)
    r.event(ev({ type: 'sideDone', id: 'b' }), ctx(), 10000)
    r.event(ev({ type: 'allyDown', id: 7, pos }), ctx(), 10000) // more important
    r.event(ev({ type: 'sideFailed', id: 'c' }), ctx(), 10001) // less important: does not replace it
    r.tick(ctx(), 10001)
    expect(out[1]).toBe(RADIO.allyDown['Evac Convoy'].id)
  })

  it('a busy radio (a beat on air) holds the line', () => {
    const { r, out, setBusy } = rig()
    setBusy(true)
    r.event(ev({ type: 'allyDown', id: 7, pos }), ctx(), 0)
    r.tick(ctx(), 0)
    expect(out).toEqual([])
    setBusy(false)
    r.tick(ctx(), 2000)
    expect(out).toHaveLength(1)
  })

  it("a boss's tell holds the radio for its seconds, and cuts a reactive line on air", () => {
    const { r, out, cut } = rig()
    r.event(ev({ type: 'sideDone', id: 'a' }), ctx(), 0); r.tick(ctx(), 0)
    r.event(ev({ type: 'telegraph', id: 1, kind: 'hive', attack: 'charge', at: pos, sec: 2 }), ctx(), 500)
    expect(cut).toEqual([RADIO.sideDone[0].id])
    r.event(ev({ type: 'telegraph', id: 2, kind: 'mortar', attack: 'shell', at: pos, sec: 2 }), ctx(), 600) // not a boss
    r.event(ev({ type: 'allyDown', id: 7, pos }), ctx(), 8100)
    r.event(ev({ type: 'telegraph', id: 1, kind: 'hive', attack: 'wave', at: pos, sec: 3 }), ctx(), 8100)
    r.tick(ctx(), 8200)
    r.tick(ctx(), 11000)
    expect(out).toHaveLength(1)
    r.tick(ctx(), 11800) // 3 s + the pad after the tell
    expect(out).toEqual([RADIO.sideDone[0].id, RADIO.allyDown['Evac Convoy'].id])
  })
})
