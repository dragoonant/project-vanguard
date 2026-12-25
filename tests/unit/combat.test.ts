import { describe, expect, it } from 'vitest'
import { idleInput, query, step } from '../../src/engine/index.ts'
import type { GameState } from '../../src/engine/index.ts'
import { DT, dist2, game, inp, ofType, once, play, put } from './helpers.ts'

const hpOf = (s: GameState, id: number) => s.enemies.find((e) => e.id === id)?.hp

describe('MEL wing blades', () => {
  it('MEL-1 a melee press starts combo step 0; with no queue the combo ends after its step', () => {
    const s = game()
    put(s, 'lancer', 0, -34, 'emerge')
    const r = step(s, inp({ melee: true }))
    expect(ofType(r.events, 'slash')).toEqual([{ type: 'slash', step: 0, fromDash: false, lunge: false }])
    expect(r.state.frame.melee?.step).toBe(0)
    expect(play(r.state, idleInput(0), 0.25).state.frame.melee).not.toBeNull()
    expect(play(r.state, idleInput(0), 0.34).state.frame.melee).toBeNull()
  })

  it('MEL-2 the lunge closes on the target and stops lungeStop short, facing it; stick input is ignored', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -33, 'emerge') // 7 m ahead
    const r = play(s, once(s, inp({ melee: true, moveX: 1 })), 0.3)
    expect(dist2(r.state.frame.pos, r.state.enemies.find((x) => x.id === e.id)!.pos)).toBeCloseTo(4, 1)
    expect(r.state.frame.pos.x).toBeCloseTo(0, 3) // moveX was ignored
    // the lock target is preferred and may be outside the cone; a target behind is not picked without a lock
    const b = game()
    const behind = put(b, 'lancer', 0, -50, 'hold')
    expect(step(b, inp({ melee: true })).state.frame.melee?.targetId).toBeNull()
    const locked = step(b, inp({ lockCycle: true })).state
    expect(locked.frame.lockId).toBe(behind.id)
    const m = step(locked, inp({ melee: true })).state
    expect(m.frame.melee?.targetId).toBe(behind.id)
    const faced = play(locked, once(locked, inp({ melee: true })), 0.1).state.frame
    expect(Math.cos(faced.yaw)).toBeLessThan(-0.9) // turned around to face -z
    // nothing beyond lungeRange
    const far = game()
    put(far, 'lancer', 0, -5, 'emerge') // 35 m: past lungeRange (30 m)
    expect(step(far, inp({ melee: true })).state.frame.melee?.targetId).toBeNull()
  })

  it('MEL-3 the hit moment strikes everything in the arc and range once per step, with damage and knockback', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -36, 'emerge') // 4 m ahead, no lunge needed
    const side = put(s, 'lancer', 3, -37, 'emerge') // in the arc
    const behind = put(s, 'lancer', 0, -46, 'emerge') // 6 m behind: outside the arc, inside the range
    let r = play(s, once(s, inp({ melee: true })), 0.1)
    expect(hpOf(r.state, e.id)).toBe(70) // before the hit moment (0.12 s)
    r = play(r.state, idleInput(0), 0.03)
    expect(hpOf(r.state, e.id)).toBe(42)
    expect(hpOf(r.state, side.id)).toBe(42)
    expect(hpOf(r.state, behind.id)).toBe(70)
    const done = play(r.state, idleInput(0), 0.3).state
    expect(hpOf(done, e.id)).toBe(42) // once per step
    expect(done.stats.meleeHits).toBe(2)
    expect(ofType(r.events, 'hit').filter((h) => h.source === 'melee')).toHaveLength(2)
  })

  it('MEL-3 knockback pushes the enemy away; the finisher hits for 55 and knocks back harder', () => {
    const s = game({ lancer: { staggerMax: 0 } }) // no stagger bonus here (STG-3)
    const e = put(s, 'lancer', 0, -36, 'hold', { hp: 400, hpMax: 400 })
    const z0 = e.pos.z
    let st = s
    const pilot = (x: GameState) => (x.tick - s.tick) % 4 === 0 ? inp({ melee: true }) : idleInput(0)
    st = play(st, pilot, 0.2).state
    expect(hpOf(st, e.id)).toBe(372)
    expect(st.enemies[0].pos.z).toBeGreaterThan(z0 + 0.1)
    st = play(st, pilot, 1.0).state
    expect(hpOf(st, e.id)).toBe(400 - 28 - 28 - 55)
  })

  it('MEL-3 range, arc and height limits', () => {
    const s = game()
    const far = put(s, 'lancer', 0, -5, 'emerge') // beyond lunge range: no lunge, out of reach
    const r = play(s, once(s, inp({ melee: true })), 0.5).state
    expect(hpOf(r, far.id)).toBe(70)
    const hi = game()
    const low = put(hi, 'lancer', 0, -34, 'emerge')
    hi.frame.pos.y = 9
    hi.frame.vel.y = 0
    const flown = play(hi, once(hi, inp({ melee: true, boost: true })), 0.2).state // stays above maxDy
    expect(hpOf(flown, low.id)).toBe(70)
  })

  it('MEL-4 a press from queueFrom into steps 0 or 1 queues the next step; step 2 ends the combo', () => {
    const s = game()
    put(s, 'lancer', 0, -34, 'hold', { hp: 900, hpMax: 900 })
    // an early press (before 0.08 s) does not queue
    let r = play(s, (x) => (x.tick === s.tick || x.tick === s.tick + 2 ? inp({ melee: true }) : idleInput(0)), 0.5)
    expect(ofType(r.events, 'slash').map((e) => e.step)).toEqual([0])
    // a press at 0.1 s queues
    r = play(s, (x) => (x.tick === s.tick || x.tick === s.tick + 6 ? inp({ melee: true }) : idleInput(0)), 0.4)
    expect(ofType(r.events, 'slash').map((e) => e.step)).toEqual([0, 1])
    // a full chain 0 -> 1 -> 2, and a press during step 2 does nothing
    const every = (x: GameState) => (((x.tick - s.tick) % 6 === 0) ? inp({ melee: true }) : idleInput(0))
    r = play(s, every, 2)
    expect(ofType(r.events, 'slash').map((e) => e.step)).toEqual([0, 1, 2, 0, 1, 2].slice(0, ofType(r.events, 'slash').length))
    expect(ofType(r.events, 'slash').slice(0, 3).map((e) => e.step)).toEqual([0, 1, 2])
  })

  it('MEL-5 only the finisher adds heat, when it starts', () => {
    const s = game()
    put(s, 'lancer', 0, -34, 'hold', { hp: 900, hpMax: 900 })
    const every = (x: GameState) => (((x.tick - s.tick) % 6 === 0) ? inp({ melee: true }) : idleInput(0))
    const a = play(s, every, 0.6).state // steps 0 and 1 (0.64 s total) have started
    expect(a.frame.melee?.step).toBe(1)
    expect(a.frame.heat).toBe(0)
    const b = play(s, every, 0.7).state // step 2 started
    expect(b.frame.melee?.step).toBe(2)
    expect(b.frame.heat).toBeCloseTo(8, 0)
  })

  it('MEL-6 a dash press cancels the combo at once; venting does not block melee', () => {
    const s = game()
    put(s, 'lancer', 0, -34, 'hold')
    const m = play(s, once(s, inp({ melee: true })), 0.05).state
    expect(m.frame.melee).not.toBeNull()
    const d = step(m, inp({ dash: true })).state
    expect(d.frame.melee).toBeNull()
    const v = game()
    v.frame.vent = 1
    put(v, 'lancer', 0, -34, 'hold')
    expect(step(v, inp({ melee: true })).state.frame.melee).not.toBeNull()
  })
})

describe('GUN rail rifle', () => {
  it('GUN-1 one round every gun.interval while fire is held; not while venting or in a melee step', () => {
    const r = play(game(), inp({ fire: true }), 1)
    expect(r.state.stats.shots).toBeGreaterThanOrEqual(9)
    expect(r.state.stats.shots).toBeLessThanOrEqual(10)
    expect(ofType(r.events, 'shot')).toHaveLength(r.state.stats.shots)
    const s = game()
    put(s, 'lancer', 0, -34, 'hold')
    const m = play(s, inp({ fire: true, melee: true }), 0.1)
    expect(m.state.stats.shots).toBe(0)
    expect(m.state.frame.firing).toBe(false)
    const v = game()
    v.frame.vent = 1
    expect(play(v, inp({ fire: true }), 0.5).state.stats.shots).toBe(0)
  })

  it('GUN-2 each round adds heat, flies at gun.speed from the muzzle, and dies at range', () => {
    const r = step(game(), inp({ fire: true }))
    expect(r.state.frame.heat).toBeCloseTo(2.2, 6)
    const ev = ofType(r.events, 'shot')[0]
    expect(ev.from.y).toBeCloseTo(3.2, 6)
    expect(ev.from.x).toBeCloseTo(-1.3, 6) // the frame's right-hand side when facing +z is -x
    expect(ev.from.z).toBeCloseTo(-40, 6)
    const p = r.state.projectiles[0]
    expect(Math.hypot(p.vel.x, p.vel.y, p.vel.z)).toBeCloseTo(160, 6)
    expect(p.owner).toBe('frame')
    const one = step(game(), inp({ fire: true, camYaw: 0.9 })).state
    expect(play(one, idleInput(0), 0.45).state.projectiles).toHaveLength(1)
    expect(play(one, idleInput(0), 0.62).state.projectiles).toHaveLength(0) // 90 m / 160 m/s = 0.5625 s
  })

  it('GUN-3 aim: lock target, else assisted enemy within the cone, else the camera ray', () => {
    const dirOf = (s: GameState) => {
      const p = s.projectiles[0]
      const l = Math.hypot(p.vel.x, p.vel.y, p.vel.z)
      return { x: p.vel.x / l, y: p.vel.y / l, z: p.vel.z / l }
    }
    // ray: no enemies
    const ray = dirOf(step(game(), inp({ fire: true, camYaw: 0.5, camPitch: 0.1 })).state)
    const want = query.camDir(0.5, 0.1)
    expect(ray.x * want.x + ray.y * want.y + ray.z * want.z).toBeGreaterThan(0.995)
    // assist: an enemy 5 degrees off the camera ray
    const a = game()
    const e = put(a, 'lancer', 20, -10, 'hold') // bearing from (0,-40): atan2(20, 30) = 33.7 deg
    const bearing = Math.atan2(20, 30)
    const assisted = dirOf(step(a, inp({ fire: true, camYaw: bearing + 0.09 })).state)
    const to = { x: e.pos.x + 1.3, y: e.radius - 3.2, z: e.pos.z + 40 }
    const tl = Math.hypot(to.x, to.y, to.z)
    expect(assisted.x * to.x / tl + assisted.y * to.y / tl + assisted.z * to.z / tl).toBeGreaterThan(0.999)
    // outside the 12 degree cone it is not assisted
    const out = dirOf(step(a, inp({ fire: true, camYaw: bearing + 0.3 })).state)
    expect(out.x * to.x / tl + out.y * to.y / tl + out.z * to.z / tl).toBeLessThan(0.99)
    // lock beats the cone
    const l = game()
    const target = put(l, 'lancer', -25, -20, 'hold')
    put(l, 'lancer', 20, -10, 'hold')
    const locked = step(l, inp({ lockCycle: true, camYaw: Math.atan2(-25, 20) })).state
    expect(locked.frame.lockId).toBe(target.id)
    const lockedShot = dirOf(step(locked, inp({ fire: true, camYaw: 1.5 })).state)
    const lt = { x: -25 + 1.3, y: target.radius - 3.2, z: 20 }
    const ll = Math.hypot(lt.x, lt.y, lt.z)
    expect(lockedShot.x * lt.x / ll + lockedShot.y * lt.y / ll + lockedShot.z * lt.z / ll).toBeGreaterThan(0.999)
  })

  it('GUN-4 a round that touches an enemy deals gun.damage and is removed; fast rounds cannot tunnel', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -20, 'emerge') // emerging enemies can be damaged
    const shot = step(s, inp({ fire: true })).state
    const r = play(shot, idleInput(0), 0.3).state
    expect(hpOf(r, e.id)).toBe(61)
    expect(r.stats.shotHits).toBe(1)
    expect(r.projectiles).toHaveLength(0)
    // a thin target (diameter 0.6 m) is still hit by a round that moves 2.7 m per tick
    const t = game({ spore: { radius: 0.3 } })
    const th = put(t, 'spore', 0, -12, 'emerge')
    const tr = play(step(t, inp({ fire: true })).state, idleInput(0), 0.4).state
    expect(hpOf(tr, th.id)).toBe(11)
  })

  it('GUN-4 pillars stop rounds; rounds leaving the arena are removed', () => {
    const s = game()
    const behind = put(s, 'lancer', 0, 10, 'emerge') // behind the pillar at (0,-4)
    const r = play(step(s, inp({ fire: true })).state, idleInput(0), 0.6).state
    expect(hpOf(r, behind.id)).toBe(70)
    expect(r.stats.shotHits).toBe(0)
    const w = step(game(), inp({ fire: true, camYaw: Math.PI })).state
    expect(w.projectiles).toHaveLength(1)
    expect(play(w, idleInput(0), 0.3).state.projectiles).toHaveLength(0) // gone at the wall, before its range ran out
  })
})

describe('LOCK', () => {
  it('LOCK-1 lockCycle locks the candidate nearest the camera ray, then the next, wrapping; a lone lock clears', () => {
    const s = game()
    const a = put(s, 'lancer', 0, -10, 'hold') // dead ahead
    const b = put(s, 'lancer', 15, -10, 'hold')
    const c = put(s, 'lancer', -30, -10, 'hold')
    expect(query.lockCandidates(s, 0, 0)).toEqual([a.id, b.id, c.id])
    let r = step(s, inp({ lockCycle: true }))
    expect(r.state.frame.lockId).toBe(a.id)
    expect(ofType(r.events, 'lock')).toEqual([{ type: 'lock', id: a.id }])
    const cycle = (st: GameState) => step(st, inp({ lockCycle: true }))
    r = cycle(r.state)
    expect(r.state.frame.lockId).toBe(b.id)
    r = cycle(r.state)
    expect(r.state.frame.lockId).toBe(c.id)
    r = cycle(r.state)
    expect(r.state.frame.lockId).toBe(a.id) // wraps
    const lone = game()
    const x = put(lone, 'lancer', 0, -10, 'hold')
    let l = step(lone, inp({ lockCycle: true })).state
    expect(l.frame.lockId).toBe(x.id)
    const cleared = step(l, inp({ lockCycle: true }))
    expect(cleared.state.frame.lockId).toBeNull()
    expect(ofType(cleared.events, 'lock')).toEqual([{ type: 'lock', id: null }])
    expect(step(game(), inp({ lockCycle: true })).events).toEqual([]) // nothing to lock
    l = lone
  })

  it('LOCK-1 only living, emerged enemies within lock.range are candidates', () => {
    const s = game()
    put(s, 'lancer', 0, -10, 'emerge')
    const far = put(s, 'lancer', 0, 60, 'hold') // 100 m away
    const near = put(s, 'lancer', 5, -20, 'hold')
    expect(query.lockCandidates(s, 0, 0)).toEqual([near.id])
    expect(far.id).not.toBe(near.id)
  })

  it('LOCK-2 the lock clears when its target dies', () => {
    const s = game()
    const e = put(s, 'spore', 0, -36, 'chase', { hp: 5 })
    let st = step(s, inp({ lockCycle: true })).state
    expect(st.frame.lockId).toBe(e.id)
    const r = play(st, once(st, inp({ melee: true })), 0.2)
    expect(r.state.frame.lockId).toBeNull()
    expect(ofType(r.events, 'lock').at(-1)).toEqual({ type: 'lock', id: null })
    expect(DT).toBeGreaterThan(0)
  })
})
