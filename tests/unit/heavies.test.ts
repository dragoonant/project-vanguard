import { describe, expect, it } from 'vitest'
import { advance, idleInput, query, step } from '../../src/engine/index.ts'
import type { GameState, Projectile } from '../../src/engine/index.ts'
import { dummy, game, inp, ofType, once, play, put, target, west } from './helpers.ts'

const hpOf = (s: GameState, id: number) => s.enemies.find((e) => e.id === id)?.hp

describe('BEAM back cannons', () => {
  it('BEAM-1 holding charges at dt, adds heat, slows the frame; capped at chargeMax', () => {
    const r = advance(game(), inp({ beam: true }), 0.5)
    expect(r.state.frame.beamCharge).toBeCloseTo(0.5, 3)
    expect(r.state.frame.heat).toBeCloseTo(10, 1)
    expect(advance(game(), inp({ beam: true }), 3).state.frame.beamCharge).toBeCloseTo(1.2, 6)
    const v = (s: { frame: { vel: { x: number; z: number } } }) => Math.hypot(s.frame.vel.x, s.frame.vel.z) // skating flat out [MOVE-5]
    expect(v(advance(game(), inp({ beam: true, moveY: 1 }), 3).state) / v(advance(game(), inp({ moveY: 1 }), 3).state)).toBeCloseTo(0.6, 2)
  })

  it('BEAM-1 a melee press, a skill or venting drops the charge without firing', () => {
    const charged = () => advance(game(), inp({ beam: true }), 0.6).state
    let r = step(charged(), inp({ beam: true, melee: true }))
    expect(r.state.frame.beamCharge).toBe(0)
    r = step(r.state, inp())
    expect(ofType(r.events, 'beam')).toHaveLength(0)
    const v = charged(); v.frame.vent = 1
    expect(step(v, inp({ beam: true })).state.frame.beamCharge).toBe(0)
    const k = charged(); k.frame.arc = 100
    put(k, 'lancer', 0, -20, 'hold', { attackIn: 1e9 })
    expect(step(k, inp({ beam: true, skill1: true })).state.frame.beamCharge).toBe(0)
  })

  it('BEAM-2 a release below minCharge fires nothing; at full charge it fires, pierces, and stops at a pillar', () => {
    const s = game()
    const cam = west(s, -4) // the line runs through the pillar at (0, -4)
    const a = dummy(s, -30, -4), b = dummy(s, -15, -4), behind = dummy(s, 6, -4)
    let st = advance(s, { ...cam, beam: true }, 0.3).state
    expect(ofType(step(st, cam).events, 'beam')).toHaveLength(0)
    st = advance(s, { ...cam, beam: true }, 1.3).state
    const r = step(st, cam)
    const ev = ofType(r.events, 'beam')
    expect(ev).toHaveLength(1)
    expect(ev[0].charge01).toBe(1)
    expect(ev[0].hits).toEqual([a.id, b.id])
    expect(hpOf(r.state, a.id)).toBe(1e5 - 120)
    expect(hpOf(r.state, b.id)).toBe(1e5 - 120)
    expect(hpOf(r.state, behind.id)).toBe(1e5) // the pillar stopped it
    expect(ev[0].to.x).toBeLessThan(0) // ends at the pillar's near face
    expect(r.state.stats.beams).toBe(1)
    expect(r.state.stats.beamHits).toBe(2)
    expect(r.state.frame.beamCooldown).toBeCloseTo(2.5, 6)
    expect(r.state.frame.heat).toBeGreaterThan(21) // fireHeat 22 (+ the charge heat, cooling)
  })

  it('BEAM-2 damage scales between damageMin and damageMax with the charge', () => {
    const s = game()
    const cam = west(s)
    const e = dummy(s, -30, -10)
    s.frame.beamHeld = true; s.frame.beamCharge = 0.775
    expect(hpOf(step(s, cam).state, e.id)).toBeCloseTo(1e5 - 80, 6)
    s.frame.beamCharge = 0.35
    expect(hpOf(step(s, cam).state, e.id)).toBeCloseTo(1e5 - 40, 6)
  })

  it('BEAM-2 during the cooldown a hold does not charge', () => {
    const s = game()
    s.frame.beamCooldown = 1
    expect(advance(s, inp({ beam: true }), 0.5).state.frame.beamCharge).toBe(0)
    expect(advance(s, inp({ beam: true }), 1.1).state.frame.beamCharge).toBeGreaterThan(0)
  })
})

describe('MSL missile grids', () => {
  const field = (s: GameState) => { target(s, -6, -20); target(s, 0, -20); target(s, 6, -20); return s }

  it('MSL-1 painting starts the tick the hold begins, one target per paintEvery, up to the ammo', () => {
    const s = field(game())
    let r = step(s, inp({ missiles: true }))
    expect(ofType(r.events, 'paint')).toHaveLength(1)
    expect(r.state.frame.painted).toHaveLength(1)
    r = advance(r.state, inp({ missiles: true }), 0.2)
    expect(r.state.frame.painted).toHaveLength(2)
    r = advance(r.state, inp({ missiles: true }), 0.5)
    expect(r.state.frame.painted).toHaveLength(3)
    expect(new Set(r.state.frame.painted).size).toBe(3)
    const lim = field(game()); lim.frame.missileAmmo = 2
    expect(advance(lim, inp({ missiles: true }), 1).state.frame.painted).toHaveLength(2)
  })

  it('MSL-1 only lock candidates inside missiles.range are painted; the dead are dropped', () => {
    const s = game()
    target(s, 0, 40) // 80 m away: lock candidate range edge, outside the 70 m paint range
    expect(advance(s, inp({ missiles: true }), 0.5).state.frame.painted).toHaveLength(0)
    const f = field(game())
    const r = advance(f, inp({ missiles: true }), 0.4).state
    r.enemies[0].hp = 0
    expect(step(r, inp({ missiles: true })).state.frame.painted).not.toContain(r.enemies[0].id)
  })

  it('MSL-2 release fires one missile per painted enemy, costs ammo and heat, clears the list', () => {
    const s = field(game())
    const held = advance(s, inp({ missiles: true }), 0.4).state
    const painted = [...held.frame.painted]
    const r = step(held, inp())
    const v = ofType(r.events, 'volley')
    expect(v).toEqual([{ type: 'volley', count: 3, targets: painted }])
    expect(r.state.frame.missileAmmo).toBe(13)
    expect(r.state.frame.painted).toEqual([])
    expect(r.state.stats.missiles).toBe(3)
    expect(r.state.frame.heat).toBeCloseTo(9, 5)
    const ms = r.state.projectiles.filter((p) => p.kind === 'missile')
    expect(ms.map((p) => p.targetId)).toEqual(painted)
    expect(Math.hypot(ms[0].vel.x, ms[0].vel.y, ms[0].vel.z)).toBeCloseTo(48, 3)
    expect(ms[0].vel.y).toBeGreaterThan(20) // up and out
    expect(ms[0].pos.y).toBeCloseTo(7.2 + 48 * 0.5 * 0.0166667 * 0 + (ms[0].vel.y > 0 ? 0 : 0), 0)
    // nothing painted: nothing fires
    expect(ofType(step(advance(game(), inp({ missiles: true }), 0.3).state, inp()).events, 'volley')).toHaveLength(0)
  })

  it('MSL-3 a missile homes on its target, explodes on it: direct damage to it, splash to the others in range', () => {
    const s = game()
    const a = dummy(s, 0, -10), near = dummy(s, 2.5, -10), far = dummy(s, 12, -10)
    const m: Projectile = { id: s.nextId++, kind: 'missile', targetId: a.id, owner: 'frame', sourceId: 0, pos: { x: -10, y: 7, z: -30 }, vel: { x: 30, y: 0, z: 0 }, life: 3, radius: 0.5, damage: 22 }
    s.projectiles.push(m)
    const r = advance(s, idleInput(0), 2)
    expect(ofType(r.events, 'explode')).toHaveLength(1)
    expect(hpOf(r.state, a.id)).toBe(1e5 - 22)
    expect(hpOf(r.state, near.id)).toBe(1e5 - 10)
    expect(hpOf(r.state, far.id)).toBe(1e5)
    expect(r.state.projectiles).toHaveLength(0)
    expect(r.state.stats.missileHits).toBe(2)
  })

  it('MSL-3 a missile with no target flies straight, explodes on the ground, and expires after life', () => {
    const s = game()
    const e = dummy(s, 0, -20)
    s.projectiles.push({ id: s.nextId++, kind: 'missile', targetId: 9999, owner: 'frame', sourceId: 0, pos: { x: 0, y: 6, z: -40 }, vel: { x: 0, y: -30, z: 20 }, life: 3, radius: 0.5, damage: 22 })
    const r = advance(s, idleInput(0), 1)
    const ex = ofType(r.events, 'explode')
    expect(ex).toHaveLength(1)
    expect(ex[0].pos.y).toBe(0)
    expect(hpOf(r.state, e.id)).toBe(1e5) // too far for the splash
    const t = game()
    t.projectiles.push({ id: t.nextId++, kind: 'missile', targetId: null, owner: 'frame', sourceId: 0, pos: { x: 0, y: 30, z: -40 }, vel: { x: 0, y: 0, z: 1 }, life: 0.05, radius: 0.5, damage: 22 })
    const rt = advance(t, idleInput(0), 0.2)
    expect(ofType(rt.events, 'explode')).toHaveLength(0)
    expect(rt.state.projectiles).toHaveLength(0)
  })

  it('MSL-3 a missile ignores Phase Step slow motion', () => {
    const s = game(); s.slowmo = 1
    s.projectiles.push({ id: s.nextId++, kind: 'missile', targetId: null, owner: 'frame', sourceId: 0, pos: { x: 0, y: 30, z: -40 }, vel: { x: 0, y: 0, z: 10 }, life: 3, radius: 0.5, damage: 22 })
    expect(step(s, idleInput(0)).state.projectiles[0].pos.z).toBeCloseTo(-40 + 10 / 60, 6)
  })

  it('MSL-4 rounds come back one per reloadSec, but not while the button is held', () => {
    const s = game(); s.frame.missileAmmo = 10
    expect(advance(s, idleInput(0), 1.25).state.frame.missileAmmo).toBe(12)
    expect(advance(s, inp({ missiles: true }), 1.25).state.frame.missileAmmo).toBe(10)
    s.frame.missileAmmo = 15
    expect(advance(s, idleInput(0), 5).state.frame.missileAmmo).toBe(16)
  })
})

describe('ARC skills', () => {
  const meleeAt = (s: GameState) => play(s, once(s, inp({ melee: true })), 0.2).state

  it('ARC-1 a blade hit adds perMeleeHit per enemy (x3 in Overdrive); a skill hit adds perSkillHit', () => {
    const s = game(); target(s, 0, -34, 1000)
    expect(meleeAt(s).frame.arc).toBe(8)
    const o = game(); o.frame.odLeft = 5; o.frame.odMissileIn = 9; o.frame.odBeamIn = 9; target(o, 0, -34, 1000)
    expect(meleeAt(o).frame.arc).toBe(24)
    const k = game(); k.frame.arc = 50; target(k, 0, -34, 1000); target(k, 3, -34, 1000)
    expect(step(k, inp({ skill1: true })).state.frame.arc).toBe(6)
  })

  it('ARC-2 Wing Storm: costs 50, hits all around within 9 m, knocks back, invulnerable and rooted for 0.45 s', () => {
    const s = game(); s.frame.arc = 60
    const ids = [put(s, 'lancer', 0, -32, 'hold', { attackIn: 1e9, hp: 1000, hpMax: 1000 }), put(s, 'lancer', 0, -48, 'hold', { attackIn: 1e9, hp: 1000, hpMax: 1000 })]
    const out = put(s, 'lancer', 0, -20, 'hold', { attackIn: 1e9, hp: 1000, hpMax: 1000 }) // 20 m away
    const r = step(s, inp({ skill1: true, moveY: 1 }))
    expect(ofType(r.events, 'skill')).toEqual([{ type: 'skill', kind: 'storm' }])
    expect(r.state.frame.arc).toBe(10 + 2 * 3)
    for (const e of ids) expect(hpOf(r.state, e.id)).toBe(955)
    expect(hpOf(r.state, out.id)).toBe(1000)
    expect(r.state.enemies.find((e) => e.id === ids[0].id)!.vel.z).toBeGreaterThan(10)
    expect(r.state.stats.storms).toBe(1)
    // rooted and invulnerable; melee, dash and skill presses are ignored (ARC-4)
    const k = advance(r.state, inp({ moveY: 1, fire: true, melee: true, dash: true, skill2: true }), 0.2)
    expect(k.state.frame.pos.z).toBeCloseTo(-40, 6)
    expect(k.state.frame.melee).toBeNull()
    expect(k.state.frame.dash).toBeNull()
    expect(k.state.stats.shots).toBe(0)
    expect(k.state.frame.invuln).toBeGreaterThan(0)
    expect(advance(r.state, idleInput(0), 0.5).state.frame.skill).toBeNull()
    // too little Arc: nothing
    const poor = game(); poor.frame.arc = 49
    expect(ofType(step(poor, inp({ skill1: true })).events, 'skill')).toHaveLength(0)
  })

  it('ARC-3 Blade Rush: flies at the lock target, strikes it for 70 and what the blades would hit, invulnerable on the way', () => {
    const s = game(); s.frame.arc = 50
    const t = target(s, 0, -12, 1000)
    const side = target(s, 3, -12, 1000)
    const r = step(s, inp({ skill2: true }))
    expect(ofType(r.events, 'skill')).toEqual([{ type: 'skill', kind: 'rush' }])
    expect(r.state.frame.arc).toBe(0)
    expect(r.state.frame.invuln).toBeGreaterThan(0.4)
    const done = advance(r.state, idleInput(0), 0.6)
    const st = ofType(done.events, 'strike').find((e) => e.step === 'rush')!
    expect(st.hits.map((h) => h.id).sort()).toEqual([t.id, side.id].sort())
    expect(hpOf(done.state, t.id)).toBe(930)
    expect(hpOf(done.state, side.id)).toBe(930)
    expect(Math.hypot(done.state.frame.pos.x, done.state.frame.pos.z + 12 )).toBeLessThan(8)
    expect(done.state.frame.skill).toBeNull()
    expect(done.state.stats.rushes).toBe(1)
    expect(done.state.frame.arc).toBe(6)
  })

  it('ARC-3 no target in range: the press does nothing and spends nothing; an emerging enemy is not a target', () => {
    const s = game(); s.frame.arc = 100
    dummy(s, 0, -20)
    const r = step(s, inp({ skill2: true }))
    expect(r.state.frame.arc).toBe(100)
    expect(r.state.frame.skill).toBeNull()
    expect(query.hud(s).rushReady).toBe(false)
    const far = game(); far.frame.arc = 100; target(far, 0, 20) // 60 m
    expect(query.hud(far).rushReady).toBe(false)
    const near = game(); near.frame.arc = 100; target(near, 0, -20)
    expect(query.hud(near).rushReady).toBe(true)
    near.frame.arc = 40
    expect(query.hud(near).rushReady).toBe(false)
  })

  it('ARC-4 a skill press during a dash is ignored and spends nothing', () => {
    const s = game(); s.frame.arc = 100; target(s, 0, -20)
    let r = step(s, inp({ dash: true }))
    r = step(r.state, inp({ skill1: true, skill2: true }))
    expect(r.state.frame.skill).toBeNull()
    expect(r.state.frame.arc).toBe(100)
    // and during a melee step
    const m = game(); m.frame.arc = 100; target(m, 0, -34)
    const a = step(m, inp({ melee: true })).state
    expect(step(a, inp({ skill1: true })).state.frame.skill).toBeNull()
  })
})

describe('GUN-3 crosshair aim (owner report: rounds never hit)', () => {
  /** The client's chase camera: focus 6.8 m above the frame, 19 m back along the view, 3.2 m to the right. */
  const camFor = (s: GameState, yaw: number, pitch: number) => {
    const f = s.frame.pos
    const cp = Math.cos(pitch)
    const d = { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp }
    const r = { x: -Math.cos(yaw), z: Math.sin(yaw) }
    return { x: f.x + 0 - d.x * 19 + r.x * 3.2, y: f.y + 6.8 - d.y * 19, z: f.z - d.z * 19 + r.z * 3.2 }
  }

  for (const dist of [8, 15, 40, 60]) {
    it(`a crosshair dead on a stationary enemy hits it at ${dist} m`, () => {
      const s = game()
      west(s)
      const e = dummy(s, -60 + dist, -10)
      const c = { x: -60 + dist, y: e.radius, z: -10 }
      let yaw = Math.PI / 2, pitch = 0
      let cam = camFor(s, yaw, pitch)
      for (let i = 0; i < 8; i++) {
        yaw = Math.atan2(c.x - cam.x, c.z - cam.z)
        pitch = Math.atan2(c.y - cam.y, Math.hypot(c.x - cam.x, c.z - cam.z))
        cam = camFor(s, yaw, pitch)
      }
      // measured without the assist cone so only the ray geometry is tested
      const noAssist = game({ gun: { assistConeDeg: 0.0001 } })
      west(noAssist)
      dummy(noAssist, -60 + dist, -10)
      const pilot = (st: GameState) => inp({ camYaw: yaw, camPitch: pitch, aimFrom: cam, fire: st.tick < 60 })
      const r = advance(noAssist, pilot, 1.6).state
      expect(r.stats.shots).toBeGreaterThan(8)
      expect(r.stats.shotHits / r.stats.shots).toBeGreaterThanOrEqual(0.8)
    })
  }

  it('GUN-3 with no aimFrom the ray starts at the frame centre (the M1 behaviour); lock ordering follows the same ray', () => {
    const s = game()
    const a = target(s, -8, -10), b = target(s, 8, -10)
    expect(query.lockCandidates(s, 0, 0).length).toBe(2)
    // from a camera far to the left, looking straight along +z, the left enemy is nearer the ray... swap the order with aimFrom
    const left = query.lockCandidates(s, 0, 0, { x: -8, y: 2.8, z: -60 })
    const right = query.lockCandidates(s, 0, 0, { x: 8, y: 2.8, z: -60 })
    expect(left[0]).toBe(a.id)
    expect(right[0]).toBe(b.id)
  })

  it('GUN-3 a malformed aimFrom means the frame centre', () => {
    const s = game(); const e = target(s, 0, -10)
    const ok = step(s, { ...inp({ fire: true }), aimFrom: { x: NaN, y: 1, z: 2 } as never })
    const base = step(s, inp({ fire: true }))
    expect(ok.state).toEqual(base.state)
    expect(e.id).toBeGreaterThan(0)
  })
})

describe('MEL-3 strike event (owner report: the swing did not land where it was drawn)', () => {
  it('the hit moment emits strike with the frame position and facing at that moment and each enemy hit', () => {
    const s = game()
    const e = put(s, 'lancer', 0, -33, 'hold', { attackIn: 1e9, hp: 1000, hpMax: 1000 })
    const r = play(s, once(s, inp({ melee: true })), 0.2)
    const st = ofType(r.events, 'strike')
    expect(st).toHaveLength(1)
    expect(st[0].step).toBe(0)
    expect(st[0].hits.map((h) => h.id)).toEqual([e.id])
    expect(st[0].hits[0].pos.y).toBeCloseTo(e.radius, 6)
    expect(st[0].pos.z).toBeGreaterThan(-40) // after the lunge, not where the step started
    expect(Math.abs(Math.sin(st[0].yaw))).toBeLessThan(0.15)
    expect(ofType(r.events, 'slash')).toHaveLength(1)
  })

  it('a whiff still emits strike with no hits', () => {
    const s = game()
    const r = play(s, once(s, inp({ melee: true })), 0.2)
    const st = ofType(r.events, 'strike')
    expect(st).toHaveLength(1)
    expect(st[0].hits).toEqual([])
  })
})
