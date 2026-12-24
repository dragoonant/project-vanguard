import { describe, expect, it } from 'vitest'
import { advance, idleInput, query, step } from '../../src/engine/index.ts'
import type { GameState } from '../../src/engine/index.ts'
import { DT, dist2, game, inp, ofType, once, play, put } from './helpers.ts'

const speed = (s: GameState) => Math.hypot(s.frame.vel.x, s.frame.vel.z)

describe('IN input', () => {
  it('IN-1 sticks are in camera space; camYaw rotates them', () => {
    const a = play(game(), inp({ moveY: 1, camYaw: Math.PI / 2 }), 1).state.frame
    expect(a.pos.x).toBeGreaterThan(8)
    expect(Math.abs(a.pos.z + 40)).toBeLessThan(0.01)
    const b = play(game(), inp({ moveY: 1, camYaw: Math.PI }), 1).state.frame
    expect(b.pos.z).toBeLessThan(-48)
  })

  it('IN-1 dash, melee and lockCycle are presses: one tick of input is one action; boost and fire are held', () => {
    let s = game()
    put(s, 'lancer', 0, -20, 'hold')
    let r = step(s, inp({ dash: true, lockCycle: true, melee: true }))
    expect(ofType(r.events, 'dash')).toHaveLength(1)
    expect(ofType(r.events, 'lock')).toHaveLength(1)
    s = r.state
    r = step(s, idleInput(0))
    expect(ofType(r.events, 'dash')).toHaveLength(0)
    expect(r.state.stats.dashes).toBe(1)
    const held = play(game(), inp({ fire: true, boost: true }), 1)
    expect(held.state.stats.shots).toBeGreaterThanOrEqual(9)
    expect(held.state.frame.pos.y).toBeGreaterThan(5)
  })

  it('IN-2 world direction = moveY forward + moveX right, clamped to length 1', () => {
    const f = play(game(), inp({ moveY: 1 }), 1).state.frame
    expect(f.pos.z).toBeGreaterThan(-40 + 10)
    expect(Math.abs(f.pos.x)).toBeLessThan(1e-9)
    const r = play(game(), inp({ moveX: 1 }), 1).state.frame
    expect(r.pos.x).toBeLessThan(-10) // yaw 0, moveX=+1 strafes right on screen: toward -x
    expect(play(game(), inp({ moveX: 1, camYaw: Math.PI / 2 }), 1).state.frame.pos.z).toBeGreaterThan(-40 + 10)
    const diag = play(game(), inp({ moveX: 1, moveY: 1 }), 3).state
    expect(speed(diag)).toBeLessThanOrEqual(16 + 1e-9)
  })
})

describe('MOVE frame movement', () => {
  it('MOVE-1 walk: from rest velocity approaches wish x walkSpeed at moveAccel', () => {
    const s = play(game(), inp({ moveY: 1 }), 0.1).state
    expect(s.frame.vel.z).toBeCloseTo(9 * (1 - Math.exp(-1)), 3)
    expect(s.frame.gait).toBe('walk')
    expect(play(game(), idleInput(0), 0.5).state.frame.gait).toBe('stand')
  })

  it('MOVE-5 after skateSpool of held stick the frame skates, building to moveSpeed', () => {
    expect(play(game(), inp({ moveY: 1 }), 0.25).state.frame.gait).toBe('walk')
    const s = play(game(), inp({ moveY: 1 }), 3).state
    expect(s.frame.gait).toBe('skate')
    expect(speed(s)).toBeCloseTo(16, 1)
    // a half stick never spools: it walks
    expect(play(game(), inp({ moveY: 0.5 }), 3).state.frame.gait).toBe('walk')
  })

  it('MOVE-5 skating, the heading swings round at skateTurn; a release or a reversal skids at brakeDecel', () => {
    const fast = play(game(), inp({ moveY: 1 }), 3).state
    const turned = step(fast, inp({ moveX: 1 })).state // a 90 degree turn: the heading moves skateTurn x dt, no skid
    expect(turned.frame.gait).toBe('skate')
    expect(Math.atan2(turned.frame.vel.x, turned.frame.vel.z)).toBeCloseTo(-4.5 * DT, 4)
    const rel = play(fast, idleInput(0), 0.1).state
    expect(rel.frame.gait).toBe('brake')
    expect(speed(rel)).toBeCloseTo(speed(fast) - 36 * 0.1, 1)
    const rev = step(fast, inp({ moveY: -1 })).state
    expect(rev.frame.gait).toBe('brake')
    // the skid ends in a walk the other way, then the skate builds again
    const back = play(fast, inp({ moveY: -1 }), 3).state
    expect(back.frame.vel.z).toBeLessThan(-15)
  })

  it('MOVE-1 boost x1.25 (in the air), firing x0.8, venting x0.45', () => {
    expect(speed(play(game(), inp({ moveY: 1, boost: true }), 3).state)).toBeCloseTo(20, 1)
    expect(speed(play(game(), inp({ moveY: 1, fire: true }), 3).state)).toBeCloseTo(12.8, 1)
    const vented = play(game(), inp({ boost: true }), 4.2).state
    expect(vented.frame.vent).toBeGreaterThan(0)
    const v = play(vented, inp({ moveY: 1 }), 1.6).state // falls, lands, then walks: venting keeps the leg boosters off
    expect(v.frame.gait).toBe('walk')
    expect(speed(v)).toBeCloseTo(7.2, 1)
  })

  it('MOVE-6 in the air the frame answers the stick at airAccel only', () => {
    const s = game()
    s.frame.pos.y = 10
    const r = step(s, inp({ moveY: 1 })).state
    expect(r.frame.gait).toBe('air')
    expect(r.frame.vel.z).toBeCloseTo(16 * (1 - Math.exp(-3 * DT)), 6)
  })

  it('MOVE-7 a landing from a fall of landMinFall or more emits land and skids for landLagSec x strength; a quick boost cancels it', () => {
    const s = game()
    s.frame.pos.y = 14
    s.frame.vel.x = 0
    const r = play(s, idleInput(0), 1.2)
    const land = ofType(r.events, 'land')
    expect(land).toHaveLength(1)
    expect(land[0].strength).toBeGreaterThan(0.95)
    const at = advance(s, idleInput(0), 1.0).state // just after touchdown (0.97 s to fall 14 m)
    expect(at.frame.gait).toBe('land')
    expect(at.frame.landLag).toBeGreaterThan(0.15)
    expect(step(at, inp({ dash: true, moveY: 1 })).state.frame.landLag).toBe(0)
    // a small hop does not count
    const hop = game()
    hop.frame.pos.y = 0.5
    expect(ofType(play(hop, idleInput(0), 0.5).events, 'land')).toHaveLength(0)
  })

  it('MOVE-3 a boost from the ground squats for takeoffSec first (emits takeoff); in the air it climbs at once', () => {
    const r = play(game(), inp({ boost: true }), 0.1 - DT / 2)
    expect(ofType(r.events, 'takeoff')).toHaveLength(1)
    expect(r.state.frame.pos.y).toBe(0)
    expect(r.state.frame.boosting).toBe(false)
    expect(play(game(), inp({ boost: true }), 0.15).state.frame.pos.y).toBeGreaterThan(0)
    const air = game()
    air.frame.pos.y = 5
    expect(step(air, inp({ boost: true })).state.frame.boosting).toBe(true)
  })

  it('MOVE-8 the legs follow the travel (backwards when nearer the torso) and never twist past 110 degrees from it', () => {
    const s = game({ lancer: { speed: 0, strafeSpeed: 0 } })
    put(s, 'lancer', 0, 0, 'hold') // straight ahead, standing still
    const locked = step(s, inp({ lockCycle: true })).state
    expect(locked.frame.lockId).not.toBeNull()
    const side = play(locked, inp({ moveX: 1 }), 1).state.frame // strafing right (toward -x) with the torso on the lock
    expect(side.yaw).toBeCloseTo(Math.atan2(-side.pos.x, -side.pos.z), 1) // the torso stays on the lock
    expect(side.legYaw).toBeLessThan(-1.2) // the legs run sideways, toward -x
    const back = play(locked, inp({ moveY: -1 }), 1).state.frame // backing off: the legs face forward and walk backwards
    expect(Math.abs(back.legYaw)).toBeLessThan(0.1)
    for (const f of [side, back]) expect(Math.abs(Math.atan2(Math.sin(f.yaw - f.legYaw), Math.cos(f.yaw - f.legYaw)))).toBeLessThanOrEqual(Math.PI * 110 / 180 + 1e-9)
    // standing, the legs stay put until the torso is twistMax away, then step round under it
    const still = game()
    put(still, 'lancer', 30, -40, 'emerge')
    const f = play(still, inp({ fire: true, camYaw: Math.PI / 2 }), 1).state.frame
    expect(f.yaw).toBeCloseTo(Math.PI / 2, 1)
    expect(f.legYaw).toBeCloseTo(Math.PI / 2, 1)
  })

  it('MOVE-2 facing turns at turnRate toward the move direction', () => {
    const one = step(game(), inp({ moveX: 1 })).state.frame
    expect(one.yaw).toBeCloseTo(-12 * DT, 6) // turning right lowers the yaw
    expect(play(game(), inp({ moveX: 1 }), 1).state.frame.yaw).toBeCloseTo(-Math.PI / 2, 6)
    expect(play(game(), idleInput(0), 1).state.frame.yaw).toBe(0) // unchanged when still
  })

  it('MOVE-2 aim beats lock beats move', () => {
    // firing: faces the aim direction (an enemy to the +x side) even while stepping -x
    const s = game()
    put(s, 'lancer', 30, -40, 'emerge')
    const f = play(s, inp({ moveX: -1, fire: true, camYaw: Math.PI / 2 }), 1).state.frame
    expect(f.aimYaw).toBeCloseTo(Math.PI / 2, 1)
    expect(f.yaw).toBeCloseTo(Math.PI / 2, 1)
    // locked, not firing: faces the lock target while moving the other way
    const s2 = game()
    put(s2, 'lancer', 30, -40, 'emerge', {})
    s2.enemies[0].mode = 'hold'
    const locked = step(s2, inp({ lockCycle: true, camYaw: Math.PI / 2 })).state
    expect(locked.frame.lockId).toBe(s2.enemies[0].id)
    const f2 = play(locked, inp({ moveX: -1, camYaw: 0 }), 1).state.frame
    expect(f2.yaw).toBeGreaterThan(1.3)
    expect(f2.yaw).toBeLessThan(1.9)
  })

  it('MOVE-3 boost climbs at boostClimb to hoverMax, heat rises, gravity brings it down', () => {
    const half = play(game(), inp({ boost: true }), 0.5).state // 0.1 s squat, then 0.4 s of climb
    expect(half.frame.pos.y).toBeCloseTo(3.6, 1)
    expect(half.frame.heat).toBeCloseTo(26 * 0.4, 0)
    const top = play(game(), inp({ boost: true }), 2.2).state
    expect(top.frame.pos.y).toBe(14)
    expect(top.frame.boosting).toBe(true)
    expect(top.frame.heat).toBeCloseTo(26 * 2.1, 0)
    const down = play(top, idleInput(0), 1.5).state
    expect(down.frame.pos.y).toBe(0)
    expect(down.frame.boosting).toBe(false)
  })

  it('MOVE-3 gravity is paused during a dash', () => {
    let s = play(game(), inp({ boost: true }), 0.8).state
    const y = s.frame.pos.y
    s = step(s, inp({ dash: true })).state
    s = advance(s, idleInput(0), 0.2).state
    expect(s.frame.pos.y).toBeCloseTo(y, 6)
    s = advance(s, idleInput(0), 0.4).state
    expect(s.frame.pos.y).toBeLessThan(y)
  })

  it('DASH-2 quick boosts chain: a press after chainFrom starts a new burst, one before it is ignored', () => {
    let s = step(game(), inp({ dash: true, moveX: 1 })).state
    s = advance(s, inp({ moveX: 1 }), 0.05).state
    let r = step(s, inp({ dash: true, moveY: 1 }))
    expect(ofType(r.events, 'dash')).toHaveLength(0)
    s = advance(r.state, inp({ moveX: 1 }), 0.07).state
    r = step(s, inp({ dash: true, moveY: 1 }))
    expect(ofType(r.events, 'dash')).toHaveLength(1)
    expect(r.state.frame.dashCharges).toBe(1)
    expect(r.state.frame.dash!.dir.z).toBeCloseTo(1, 6)
  })

  it('DASH-5 when the burst ends, dash.carry of its speed carries on (into a skate with the stick held, a skid without)', () => {
    const r = advance(step(game(), inp({ dash: true, moveY: 1 })).state, idleInput(0), 0.24).state
    expect(r.frame.dash).toBeNull()
    expect(r.frame.gait).toBe('brake')
    expect(speed(r)).toBeGreaterThan(42 * 0.55 - 36 * 0.05)
    const held = advance(step(game(), inp({ dash: true, moveY: 1 })).state, inp({ moveY: 1 }), 0.3).state
    expect(held.frame.gait).toBe('skate')
    expect(speed(held)).toBeGreaterThan(16)
  })

  it('DASH-6 a held quick boost slides on at slideSpeed, drifts wide, runs straight with the stick centred, heats, and ends on release', () => {
    const start = step(game(), inp({ dash: true, dashHeld: true, moveX: 1 })).state
    const slid = advance(start, inp({ dashHeld: true, moveX: 1 }), 1).state
    expect(slid.frame.slide).toBe(true)
    expect(slid.frame.gait).toBe('skate')
    expect(speed(slid)).toBeGreaterThan(25) // a plain skate tops out at moveSpeed (16)
    expect(slid.frame.heat).toBeGreaterThan(18 + 14 * 0.7)
    const plain = advance(step(game(), inp({ dash: true, moveX: 1 })).state, inp({ moveX: 1 }), 1).state
    expect(plain.frame.slide).toBe(false)
    expect(speed(plain)).toBeLessThan(18) // the dash carry (23 m/s) is still settling toward moveSpeed
    // stick centred: it keeps running along its heading
    const coast = advance(slid, inp({ dashHeld: true }), 0.5).state
    expect(speed(coast)).toBeGreaterThan(25)
    expect(Math.abs(coast.frame.vel.x * slid.frame.vel.z - coast.frame.vel.z * slid.frame.vel.x) / (speed(coast) * speed(slid))).toBeLessThan(0.01)
    // reversing the stick swings the heading round no faster than slideTurn
    const turn = advance(slid, inp({ dashHeld: true, moveX: -1 }), 0.5).state
    const swung = Math.acos((turn.frame.vel.x * slid.frame.vel.x + turn.frame.vel.z * slid.frame.vel.z) / (speed(turn) * speed(slid)))
    expect(swung).toBeLessThan(2.4 * 0.5 + 0.05)
    expect(swung).toBeGreaterThan(1)
    // letting go ends it; it skids down
    const off = advance(slid, idleInput(0), 0.1).state
    expect(off.frame.slide).toBe(false)
    expect(off.frame.gait).toBe('brake')
    // holding the button without a quick boost does nothing
    expect(advance(game(), inp({ dashHeld: true, moveX: 1 }), 1).state.frame.slide).toBe(false)
  })

  it('MOVE-4 the frame stays inside the arena and out of pillars', () => {
    const wall = play(game(), inp({ moveY: 1, camYaw: Math.PI }), 6).state.frame
    expect(Math.hypot(wall.pos.x, wall.pos.z)).toBeLessThanOrEqual(68 + 0.05)
    const pillar = play(game(), inp({ moveY: 1 }), 4).state.frame // straight at the pillar at (0,-4) r2.5
    expect(dist2(pillar.pos, { x: 0, z: -4 })).toBeGreaterThanOrEqual(4.5 - 0.05)
    expect(pillar.pos.z).toBeLessThan(-4)
  })
})

describe('HEAT', () => {
  it('HEAT-1 boost, dash, gun shots and the third melee step add heat', () => {
    const air = game()
    air.frame.pos.y = 5
    expect(step(air, inp({ boost: true })).state.frame.heat).toBeCloseTo(26 * DT, 6)
    expect(step(game(), inp({ dash: true })).state.frame.heat).toBe(18)
    expect(step(game(), inp({ fire: true })).state.frame.heat).toBeCloseTo(2.2, 6)
    let s = game()
    put(s, 'lancer', 0, -30, 'hold')
    s = play(s, inp({ melee: true }), 0.3).state
    expect(s.frame.heat).toBe(0)
  })

  it('HEAT-2 cooling starts coolDelay after the last gain, at coolPerSec', () => {
    const s = play(game(), inp({ boost: true }), 1).state
    const h = s.frame.heat
    expect(play(s, idleInput(0), 0.4).state.frame.heat).toBe(h)
    expect(play(s, idleInput(0), 0.9).state.frame.heat).toBeCloseTo(h - 30 * 0.4, 0)
    expect(play(s, idleInput(0), 3).state.frame.heat).toBe(0)
  })

  it('HEAT-3 overheat vents for ventTime: heat falls linearly, boost dash and gun are off, melee still works', () => {
    const r = play(game(), inp({ boost: true }), 4)
    expect(ofType(r.events, 'overheat')).toHaveLength(1)
    let s = r.state
    expect(s.stats.overheats).toBe(1)
    expect(s.frame.vent).toBeGreaterThan(0)
    expect(s.frame.heat).toBeLessThanOrEqual(100)
    const mid = play(s, idleInput(0), 1).state
    expect(mid.frame.heat).toBeCloseTo(100 * (mid.frame.vent / 2), 3)
    expect(mid.frame.vent).toBeCloseTo(s.frame.vent - 1, 3)
    const blocked = play(s, inp({ boost: true, fire: true, dash: true }), 1)
    expect(blocked.state.stats.shots).toBe(0)
    expect(blocked.state.stats.dashes).toBe(0)
    expect(blocked.state.frame.boosting).toBe(false)
    expect(blocked.state.frame.pos.y).toBe(0)
    const g = game()
    g.frame.heat = 99.5
    const vg = step(g, inp({ fire: true })).state // the shot tips it over: venting on the ground
    expect(vg.frame.vent).toBeGreaterThan(0)
    put(vg, 'lancer', 0, -32, 'hold')
    const slash = play(vg, once(vg, inp({ melee: true })), 0.5)
    expect(ofType(slash.events, 'slash')).toHaveLength(1)
    expect(slash.state.stats.meleeHits).toBe(1)
    const done = play(s, idleInput(0), 2.1)
    expect(ofType(done.events, 'vented')).toHaveLength(1)
    expect(done.state.frame.heat).toBe(0)
    expect(done.state.frame.vent).toBe(0)
  })

  it('HEAT-4 heat never exceeds max and a gain past it triggers the vent that tick', () => {
    let s = game()
    for (let i = 0; i < 600; i++) {
      s = step(s, inp({ boost: true })).state
      expect(s.frame.heat).toBeLessThanOrEqual(100)
    }
    const g = game()
    g.frame.heat = 99
    const r = step(g, inp({ dash: true }))
    expect(r.state.frame.heat).toBe(100)
    expect(r.state.frame.vent).toBeGreaterThan(0)
    expect(ofType(r.events, 'overheat')).toHaveLength(1)
  })
})

describe('DASH', () => {
  it('DASH-1 three charges, one restored every rechargeSec while below max', () => {
    let s = step(game(), inp({ dash: true })).state
    expect(s.frame.dashCharges).toBe(2)
    expect(query.hud(s).dashRechargeFrac).toBeLessThan(0.1)
    expect(advance(s, idleInput(0), 1.0).state.frame.dashCharges).toBe(2)
    s = advance(s, idleInput(0), 1.2).state
    expect(s.frame.dashCharges).toBe(3)
    expect(query.hud(s).dashRechargeFrac).toBe(1)
    let t = game()
    for (let i = 0; i < 3; i++) t = advance(t, i === 0 ? inp({ dash: true }) : inp({ dash: true }), 0.3).state
    expect(t.frame.dashCharges).toBe(0)
    expect(step(t, inp({ dash: true })).events).toEqual([])
  })

  it('DASH-2 a dash spends a charge, adds heat, moves at dash.speed for dash.time in the move direction', () => {
    const r = play(game(), once(game(), inp({ dash: true, moveX: 1, camYaw: 0 })), 0.22)
    expect(r.state.stats.dashes).toBe(1)
    expect(r.state.frame.heat).toBeCloseTo(18, 6)
    const ev = ofType(r.events, 'dash')
    expect(ev).toHaveLength(1)
    expect(ev[0].dir.x).toBeCloseTo(-1, 6)
    expect(r.state.frame.pos.x).toBeLessThan(-8.5)
    expect(r.state.frame.pos.x).toBeGreaterThan(-10.5)
    expect(Math.abs(r.state.frame.pos.z + 40)).toBeLessThan(0.01)
    const back = play(game(), once(game(), inp({ dash: true })), 0.22).state // centred stick: straight back from the facing
    expect(back.frame.pos.z).toBeLessThan(-40 - 8.5)
    // not while already dashing: a second press right away is ignored
    let s = step(game(), inp({ dash: true })).state
    s = step(s, inp({ dash: true })).state
    expect(s.stats.dashes).toBe(1)
  })

  it('DASH-3 a hit landing on an invulnerable frame does no damage and emits dodged', () => {
    const s = game({ dash: { speed: 0 } }) // stand still so the blast still reaches
    put(s, 'spore', 0, -37, 'windup', { t: 0.55 - 0.2 })
    const r = play(s, once(s, inp({ dash: true })), 0.4)
    expect(r.state.frame.hp).toBe(100)
    expect(r.state.stats.dodges).toBe(1)
    expect(ofType(r.events, 'dodged')).toEqual([{ type: 'dodged', source: 'burst' }])
    expect(r.state.stats.phaseSteps).toBe(0)
    // without the dash the same blast hurts
    const t = game({ dash: { speed: 0 } })
    put(t, 'spore', 0, -37, 'windup', { t: 0.35 })
    expect(play(t, idleInput(0), 0.4).state.frame.hp).toBe(91)
  })

  it('DASH-3 invulnerability lasts dash.invuln from the start of the dash', () => {
    const r = step(game(), inp({ dash: true })).state
    expect(r.frame.invuln).toBeCloseTo(0.25, 6)
    expect(advance(r, idleInput(0), 0.3).state.frame.invuln).toBe(0)
  })

  it('DASH-4 a dash cancels a melee combo in progress', () => {
    let s = game()
    put(s, 'lancer', 0, -30, 'emerge')
    s = play(s, inp({ melee: true }), 0.1).state
    expect(s.frame.melee).not.toBeNull()
    s = step(s, inp({ dash: true })).state
    expect(s.frame.melee).toBeNull()
    expect(s.frame.dash).not.toBeNull()
  })
})

describe('PHASE', () => {
  const nearBurst = (tuning = {}, left = 0.1) => {
    const s = game(tuning)
    const sp = put(s, 'spore', 0, -36, 'windup', { t: 0.55 - left })
    return { s, sp }
  }

  it('PHASE-1 PHASE-2 a hit inside the window becomes a Phase Step: no damage, blink behind the attacker, refund', () => {
    const { s, sp } = nearBurst({ dash: { speed: 0 } })
    const r = play(s, once(s, inp({ dash: true })), 0.3)
    const ph = ofType(r.events, 'phaseStep')
    expect(ph).toHaveLength(1)
    expect(ph[0].attackerId).toBe(sp.id)
    expect(ph[0].from).toEqual({ x: 0, y: 0, z: -40 })
    const f = r.state.frame
    expect(f.hp).toBe(100)
    expect(r.state.stats.phaseSteps).toBe(1)
    expect(r.state.stats.dodges).toBe(0)
    expect(ph[0].to.z).toBeCloseTo(-36 + 4.5, 1) // far side of the Spore from where the frame was
    expect(f.pos.z).toBeCloseTo(-31.5, 1)
    expect(f.yaw).toBeCloseTo(Math.PI, 1) // faces back toward the attacker (-z)
    expect(f.dashCharges).toBe(3) // spent one, refunded one
    expect(f.heat).toBe(3) // +18 dash -15 phase
    expect(f.dash).toBeNull()
    expect(f.invuln).toBeGreaterThan(0.1)
    expect(f.invuln).toBeLessThanOrEqual(0.5)
  })

  it('PHASE-1 with default tuning, dashing toward a Spore about to burst gives a Phase Step', () => {
    const { s } = nearBurst({}, 0.1)
    const r = play(s, once(s, inp({ dash: true, moveY: 1 })), 0.3)
    expect(r.state.stats.phaseSteps).toBe(1)
    expect(r.state.frame.hp).toBe(100)
  })

  it('PHASE-1 a hit after the window is only a dodge', () => {
    const { s } = nearBurst({ dash: { speed: 0 } }, 0.2)
    const r = play(s, once(s, inp({ dash: true })), 0.4)
    expect(r.state.stats.phaseSteps).toBe(0)
    expect(r.state.stats.dodges).toBe(1)
  })

  it('PHASE-2 a bolt whose Lancer is dead gives every effect except the blink', () => {
    const s = game({ dash: { speed: 0 } })
    s.projectiles.push({ id: s.nextId++, kind: 'bolt', targetId: null, owner: 'enemy', sourceId: 9999, pos: { x: 0, y: 2.8, z: -34 }, vel: { x: 0, y: 0, z: -32 }, life: 4, radius: 0.8, damage: 7 })
    // the bolt flies toward -z, away; aim it at the frame instead
    s.projectiles[0].pos = { x: 0, y: 2.8, z: -34 }
    s.projectiles[0].vel = { x: 0, y: 0, z: -32 }
    const r = play(s, once(s, inp({ dash: true })), 0.3)
    const ph = ofType(r.events, 'phaseStep')
    expect(ph).toHaveLength(1)
    expect(ph[0].attackerId).toBeNull()
    expect(ph[0].to).toEqual(ph[0].from)
    expect(r.state.frame.pos.z).toBeCloseTo(-40, 6)
    expect(r.state.frame.hp).toBe(100)
    expect(r.state.frame.dashCharges).toBe(3)
    expect(r.state.slowmo).toBeGreaterThan(0)
  })

  it('PHASE-3 after a Phase Step enemies run at slowScale while the frame is at full speed; it restarts, never stacks', () => {
    const { s } = nearBurst({ dash: { speed: 0 } })
    const far = put(s, 'spore', 0, 40, 'chase')
    const x0 = far.pos.z
    let r = play(s, once(s, inp({ dash: true })), 0.12)
    expect(r.state.stats.phaseSteps).toBe(1)
    expect(r.state.slowmo).toBeGreaterThan(0.3)
    expect(r.state.slowmo).toBeLessThanOrEqual(0.5)
    const e0 = r.state.enemies.find((e) => e.id === far.id)!
    const z1 = e0.pos.z
    const slow = play(r.state, idleInput(0), 0.2)
    const z2 = slow.state.enemies.find((e) => e.id === far.id)!.pos.z
    expect(z1 - z2).toBeCloseTo(9 * 0.3 * 0.2, 0) // 0.54 m instead of 1.8 m
    expect(z1 - z2).toBeLessThan(0.8)
    const after = play(slow.state, idleInput(0), 0.5)
    expect(after.state.slowmo).toBe(0)
    const z3 = after.state.enemies.find((e) => e.id === far.id)!.pos.z
    expect(z2 - z3).toBeGreaterThan(9 * 0.2) // back to normal speed for the tail
    expect(x0).toBeGreaterThan(z1) // it did chase
    // the frame's own movement is not slowed
    const moving = play(r.state, inp({ moveY: 1 }), 0.2).state.frame
    const plain = structuredClone(r.state)
    plain.slowmo = 0
    const base = play(plain, inp({ moveY: 1 }), 0.2).state.frame
    expect(Math.hypot(moving.vel.x, moving.vel.z)).toBeCloseTo(Math.hypot(base.vel.x, base.vel.z), 6)
    expect(Math.hypot(moving.vel.x, moving.vel.z)).toBeGreaterThan(5)
    // a second Phase Step restarts the timer, it does not add
    const again = r.state
    again.frame.invuln = 0
    again.frame.dashCharges = 3
    again.slowmo = 0.2
    put(again, 'spore', again.frame.pos.x, again.frame.pos.z + 3.5, 'windup', { t: 0.55 - 0.003 }) // bursts on the next tick, even in slow motion
    const two = play(again, once(again, inp({ dash: true })), 0.15)
    expect(two.state.stats.phaseSteps).toBe(2)
    expect(two.state.slowmo).toBeGreaterThan(0.3)
    expect(two.state.slowmo).toBeLessThanOrEqual(0.5)
  })
})
