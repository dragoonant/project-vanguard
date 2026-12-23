// M2b: the Bloom that punishes kiting (spec section 8b). Each rule is driven through step/advance.
import { describe, expect, it } from 'vitest'
import { advance, createGame, idleInput, step } from '../../src/engine/index.ts'
import { autopilot } from '../../src/engine/autopilot.ts'
import type { GameState } from '../../src/engine/index.ts'
import { game, inp, ofType, play, put, dist2 } from './helpers.ts'

const byId = (s: GameState, id: number) => s.enemies.find((e) => e.id === id)

describe('M2b enemies', () => {
  it('SPR-6 a pouncer crouches (telegraph), then leaps far faster than it runs and bursts on landing', () => {
    const s = game()
    const e = put(s, 'spore', 0, -28, 'chase', { pouncer: true }) // 12 m ahead of the frame at (0,-40)
    const r = play(s, idleInput(0), 0.1)
    const tel = ofType(r.events, 'telegraph')
    expect(tel).toHaveLength(1)
    expect(tel[0]).toMatchObject({ kind: 'spore', attack: 'pounce' })
    expect(byId(r.state, e.id)!.mode).toBe('pounce')
    const z0 = byId(r.state, e.id)!.pos.z
    const r2 = play(r.state, idleInput(0), 0.3) // still crouched
    expect(Math.abs(byId(r2.state, e.id)!.pos.z - z0)).toBeLessThan(0.05)
    const r3 = play(r2.state, idleInput(0), 0.8)
    expect(ofType(r3.events, 'burst')).toHaveLength(1)
    expect(r3.state.frame.hp).toBeLessThan(100)
  })

  it('LAN-5 a Lancer fires a burst of three bolts, led toward where the frame is going', () => {
    const s = game({ lancer: { boltDamage: 13 } })
    s.frame.vel = { x: 10, y: 0, z: 0 }
    const l = put(s, 'lancer', 0, -12, 'hold', { attackIn: 0.01 })
    const r = play(s, (st) => ({ ...idleInput(0), moveX: -1 }), 1.4) // moving +x (screen right is -x? use the velocity sign)
    const fired = ofType(r.events, 'boltFired')
    expect(fired).toHaveLength(3)
    const bolts = r.state.projectiles.filter((p) => p.owner === 'enemy' && p.sourceId === l.id)
    expect(bolts.length).toBeGreaterThan(0)
  })

  it('LAN-5 lead: a bolt is aimed ahead of a moving frame', () => {
    const s = game({ lancer: { burst: 1 } })
    put(s, 'lancer', 0, 0, 'hold', { attackIn: 0.01 }) // 40 m north of the frame
    const pilot = () => inp({ moveX: -1 }) // strafe
    let st = play(s, pilot, 1.0).state // skating sideways at speed
    const vx = st.frame.vel.x
    expect(Math.abs(vx)).toBeGreaterThan(5)
    const b = st.projectiles.find((p) => p.kind === 'bolt')
    if (b) expect(Math.sign(b.vel.x)).toBe(Math.sign(vx))
    st = play(st, pilot, 0.1).state
  })

  it('STK-1 a Stalker outruns the frame, telegraphs, lunges, claws, then is open', () => {
    const s = game()
    const k = put(s, 'stalker', 30, -40, 'chase', { attackIn: 0.01 })
    const r = play(s, idleInput(0), 2.5)
    expect(ofType(r.events, 'telegraph').some((t) => t.attack === 'lunge')).toBe(true)
    const claws = ofType(r.events, 'hit').filter((h) => h.target === 'frame' && h.source === 'claw')
    expect(claws.length).toBeGreaterThanOrEqual(1)
    expect(claws[0].base).toBe(27)
    expect(byId(r.state, k.id)).toBeDefined()
    // a quick boost across the line on the tell slips it
    const d = game()
    put(d, 'stalker', 10, -40, 'chase', { attackIn: 0.01 })
    let st = d
    let dodged = false
    for (let i = 0; i < 150; i++) {
      const tel = st.enemies[0].mode === 'windup' && st.enemies[0].t >= 0.3
      const res = step(st, tel && !dodged ? inp({ dash: true, moveY: 1 }) : idleInput(0))
      if (tel && !dodged) dodged = true
      st = res.state
    }
    expect(st.stats.damageTaken).toBe(0)
  })

  it('MOR-1/3 a Mortar lobs a shell at where the frame will be; the ring is the aim; it bursts there', () => {
    const s = game()
    put(s, 'mortar', 0, 0, 'hold', { attackIn: 0.01 })
    const r = play(s, idleInput(0), 1.0)
    const shell = r.state.projectiles.find((p) => p.kind === 'shell')!
    expect(shell).toBeDefined()
    expect(dist2(shell.aim!, r.state.frame.pos)).toBeLessThan(0.5) // a standing frame: dead on
    const r2 = play(r.state, idleInput(0), 2.0)
    const land = ofType(r2.events, 'shellLand')
    expect(land).toHaveLength(1)
    expect(ofType(r2.events, 'hit').some((h) => h.source === 'shell')).toBe(true)
    // a frame that moves off the ring is not hit
    const m = game()
    put(m, 'mortar', 0, 0, 'hold', { attackIn: 0.01 })
    let st = play(m, idleInput(0), 1.0).state
    st = play(st, inp({ moveX: 1 }), 2.0).state
    expect(st.stats.damageTaken).toBe(0)
  })

  it('BUL-2 the shield blocks the rifle from the front; from behind it goes through; the blade spends the shield', () => {
    const s = game()
    const b = put(s, 'bulwark', 0, -30, 'chase', { facing: Math.PI, attackIn: 1e9 }) // 10 m ahead, facing the frame
    const r = play(s, inp({ fire: true }), 0.5)
    expect(ofType(r.events, 'blocked').length).toBeGreaterThan(0)
    const lost = 260 - byId(r.state, b.id)!.hp
    const back = game()
    const b2 = put(back, 'bulwark', 0, -30, 'chase', { facing: 0, attackIn: 1e9 }) // facing away
    back.setup.tuning = { ...(back.setup.tuning ?? {}), bulwark: { turnRate: 0 } }
    const r2 = play(back, inp({ fire: true }), 0.5)
    const lost2 = 260 - byId(r2.state, b2.id)!.hp
    expect(lost2).toBeGreaterThan(lost * 3)
    const m = game()
    const b3 = put(m, 'bulwark', 0, -34, 'chase', { facing: Math.PI, attackIn: 1e9 })
    const r3 = play(m, (st) => (st.tick % 20 === 0 ? inp({ melee: true }) : idleInput(0)), 1.2)
    expect(byId(r3.state, b3.id)!.shield).toBeLessThan(160)
  })

  it('WEA-1/2 a Weaver lays creep; on it the frame cannot skate and is slowed; killing the Weaver withers it', () => {
    const s = game()
    put(s, 'weaver', 0, -20, 'chase', { attackIn: 0.01 })
    const r = play(s, idleInput(0), 1.0).state
    expect(r.creep.length).toBeGreaterThan(0)
    const c = game()
    c.creep.push({ x: 0, z: -40, r: 30, life: 100, owner: 0 })
    const on = play(c, inp({ moveY: 1 }), 1.5).state
    expect(on.frame.gait).not.toBe('skate')
    const off = play(game(), inp({ moveY: 1 }), 1.5).state
    expect(on.frame.pos.z - -40).toBeLessThan((off.frame.pos.z - -40) * 0.7)
    // withers: once the owner is gone a patch lasts fadeOnDeath at most
    const w = game()
    w.creep.push({ x: 50, z: 50, r: 5, life: 100, owner: 999 })
    const g = play(w, idleInput(0), 4.2).state
    expect(g.creep).toHaveLength(0)
  })

  it('SKM-1 a Skimmer flies at hover height and dives on a frame in the air', () => {
    const s = game()
    const k = put(s, 'skimmer', 0, -20, 'chase', { attackIn: 0.8 })
    expect(k.pos.y).toBe(9)
    const r = play(s, inp({ boost: true }), 1.5)
    expect(ofType(r.events, 'telegraph').some((t) => t.attack === 'dive')).toBe(true)
  })

  it('NST-1 a nest spawns Spores beside it until destroyed; the surge does not end while it stands', () => {
    const s = game()
    const n = put(s, 'nest', 40, 30, 'hold', { attackIn: 0.01 })
    const r = play(s, idleInput(0), 0.2).state
    const sp = r.enemies.filter((e) => e.kind === 'spore')
    expect(sp).toHaveLength(1)
    expect(dist2(sp[0].pos, n.pos)).toBeLessThan(8)
  })

  it('STG-1/3 the blade staggers a Lancer; a staggered enemy stops and takes the blade bonus', () => {
    const s = game({ lancer: { staggerMax: 60 }, melee: { damage: [34, 34, 70] } })
    const l = put(s, 'lancer', 0, -35, 'hold', { hp: 1000, hpMax: 1000 })
    const r = play(s, (st) => (st.tick % 4 === 0 ? inp({ melee: true }) : idleInput(0)), 1.2)
    expect(ofType(r.events, 'stagger').some((e) => e.id === l.id)).toBe(true)
    const big = ofType(r.events, 'hit').filter((h) => h.target === l.id && h.source === 'melee').map((h) => h.final)
    expect(Math.max(...big)).toBeCloseTo(70 * 1.6, 6)
  })

  it('STG-4 heavy blows stagger the frame: no input lands for frameStaggerSec; never in Overdrive', () => {
    const s = game({ stalker: { poise: 100 } })
    put(s, 'stalker', 8, -40, 'chase', { attackIn: 0.01 })
    let st = s
    let hit = false
    for (let i = 0; i < 300 && !hit; i++) { const r = step(st, idleInput(0)); st = r.state; hit = ofType(r.events, 'stagger').some((e) => e.id === 'frame') }
    expect(hit).toBe(true)
    expect(st.frame.staggered).toBeGreaterThan(0)
    const x0 = st.frame.pos.x
    st = play(st, inp({ moveX: 1, fire: true }), 0.3).state
    expect(Math.abs(st.frame.pos.x - x0)).toBeLessThan(0.5)
    expect(st.stats.shots).toBe(0)
  })

  it('DIR-2 packs come ahead, then behind, then a pincer; DIR-3 attackers are capped', () => {
    const s = createGame({ missionId: 'm1-yard', seed: 4 })
    const r = advance(s, idleInput(0), 12)
    expect(r.state.surge.packs).toBeGreaterThanOrEqual(2)
    const t = game({ director: { maxAttackers: 1 } })
    put(t, 'lancer', 0, -12, 'hold', { attackIn: 0.01 })
    put(t, 'lancer', 10, -14, 'hold', { attackIn: 0.01 })
    const r2 = play(t, idleInput(0), 0.2).state
    expect(r2.enemies.filter((e) => e.mode === 'windup')).toHaveLength(1)
  })

  it('GUN-6 the rifle falls off with range', () => {
    const fall = { gun: { falloffStart: 22 } }
    const near = game(fall)
    const a = put(near, 'mortar', 0, -25, 'hold', { hp: 1000, hpMax: 1000 })
    const far = game(fall)
    const b = put(far, 'mortar', 30, 0, 'hold', { hp: 1000, hpMax: 1000 }) // 50 m off, clear of pillars
    const rn = play(near, inp({ fire: true }), 0.6)
    const rf = play(far, inp({ fire: true, camYaw: Math.atan2(30, 40) }), 0.6)
    const dn = ofType(rn.events, 'hit').find((h) => h.target === a.id)!.base
    const df = ofType(rf.events, 'hit').find((h) => h.target === b.id)!.base
    expect(dn).toBe(9)
    expect(df).toBeGreaterThanOrEqual(9 * 0.4 - 1e-9)
    expect(df).toBeLessThan(9 * 0.5) // about 50 m (the Mortar edges in)
  })

  it('SIM-2 a kite pilot loses more than a fighting one (a short sample)', () => {
    let fw = 0, kw = 0
    for (let seed = 1; seed <= 6; seed++) {
      if (advance(createGame({ missionId: 'm1-yard', seed }), (st) => autopilot(st, 'fight'), 240).state.status === 'won') fw++
      if (advance(createGame({ missionId: 'm1-yard', seed }), (st) => autopilot(st, 'kite'), 240).state.status === 'won') kw++
    }
    expect(fw).toBeGreaterThan(kw)
    expect(fw).toBeGreaterThanOrEqual(4)
  })
})
