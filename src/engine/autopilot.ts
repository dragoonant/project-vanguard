// A pure, deterministic CPU pilot: reads the same state the HUD does and returns one tick of input. No RNG of its own.
// Used by the sim, the golden tests and the e2e. Behaviour: kite Spores at 14-20 m while firing, melee what gets close,
// dash toward an attack that is about to land (which produces Phase Steps), let the rifle cool above ~78 heat. M2: starts
// Overdrive with a full gauge and 3+ enemies, Breaks it at 3 s left with 3+ enemies close, paints and fires missiles at 3+
// candidates, charges the beam on far Lancers, Wing Storms a crowd and Blade Rushes a far Lancer.
import type { Enemy, GameState, PilotInput } from './types.ts'
import { idleInput } from './types.ts'
import { getLevel, getMission, resolveTuning } from './tuning.ts'
import { buildNav, clear, depth, pieceAt, route } from './nav.ts'
import { curStep, markerOf } from './story.ts'
import { dashHeatNext, lockCandidates } from './query.ts'

const SPORE_BAND: [number, number] = [14, 20]
const LANCER_BAND: [number, number] = [16, 24]
const FIRE_STOP_HEAT = 78
const FIRE_START_HEAT = 45
const MELEE_REACH = 6
const ARC_BUILD_REACH = 14
const SPORE_NEAR_DANGER = 8
const DASH_BOLT_LEAD = 0.1
const DASH_SPORE_LEAD = 0.12
const GAP_FROM = 13 // [DASH-7] past this a far target is closed on with the lunge-cancel chain
const GAP_HEAT_SPARE = 22 // the chain stops while this much heat is left before the redline
const WALL_MARGIN = 20
const PILLAR_MARGIN = 9

/**
 * [SIM-2] Two pilots for the challenge check. 'fight' (the default): dodges every tell, flanks Bulwarks, blades
 * openings, goes for nests, Mortars and Weavers, and keeps off creep. 'kite': keeps away from everything and shoots,
 * never closes in or uses the blade, and dodges only what the M1 pilot dodged. A kite pilot should lose most sorties.
 */
export type PilotStyle = 'fight' | 'kite'

export function autopilot(s: GameState, style: PilotStyle = 'fight'): PilotInput {
  const fight = style === 'fight'
  const T = resolveTuning(s.setup)
  const M = getMission(s.setup.missionId)
  const f = s.frame
  // [SIM-3] in a story level the pilot fights what it can see and otherwise walks to the objective marker
  const L = s.level ? getLevel(s.setup.missionId) : null
  const nav = L && s.level ? buildNav(L, s.level.done) : null
  const all = s.enemies.filter((e) => e.hp > 0)
  const live = nav ? all.filter((e) => Math.hypot(e.pos.x - f.pos.x, e.pos.z - f.pos.z) < 70 && clear(nav, f.pos.x, f.pos.z, e.pos.x, e.pos.z, 0.2)) : all
  const out = idleInput(f.yaw)
  const fcY = f.pos.y + T.frame.hitHeight
  const hd = (e: Enemy) => Math.hypot(e.pos.x - f.pos.x, e.pos.z - f.pos.z)

  // --- movement helpers: world vector -> camera space for a given camYaw
  const setMove = (wx: number, wz: number, yaw: number) => {
    const len = Math.hypot(wx, wz)
    if (len < 1e-6) return
    const k = len > 1 ? 1 / len : 1
    out.moveX = (-wx * Math.cos(yaw) + wz * Math.sin(yaw)) * k
    out.moveY = (wx * Math.sin(yaw) + wz * Math.cos(yaw)) * k
  }
  const avoid = (): { x: number; z: number } => {
    let x = 0, z = 0
    const r = Math.hypot(f.pos.x, f.pos.z)
    if (r > M.arena.radius - WALL_MARGIN) {
      const w = (r - (M.arena.radius - WALL_MARGIN)) / WALL_MARGIN * 2.5
      x -= (f.pos.x / r) * w
      z -= (f.pos.z / r) * w
    }
    for (const p of M.arena.pillars) {
      const dx = f.pos.x - p.x, dz = f.pos.z - p.z
      const d = Math.hypot(dx, dz)
      const lim = p.r + T.frame.radius + PILLAR_MARGIN
      if (d < lim && d > 1e-6) {
        const w = ((lim - d) / PILLAR_MARGIN) * 2.5
        x += (dx / d) * w
        z += (dz / d) * w
      }
    }
    if (nav) { // [SIM-3] keep off the walls of the level's ground
      const dp = depth(nav, f.pos.x, f.pos.z, T.frame.radius)
      if (dp < 3) {
        const pc = nav.pieces[pieceAt(nav, f.pos.x, f.pos.z)]
        const dx = pc.x - f.pos.x, dz = pc.z - f.pos.z, dl = Math.hypot(dx, dz)
        if (dl > 1e-6) { x += (dx / dl) * (3 - dp) / 3; z += (dz / dl) * (3 - dp) / 3 }
      }
    }
    if (fight) for (const k of s.creep) { // keep off creep
      const dx = f.pos.x - k.x, dz = f.pos.z - k.z
      const d = Math.hypot(dx, dz)
      const lim = k.r + 3
      if (d < lim && d > 1e-6) { x += (dx / d) * 1.2 * (lim - d) / lim; z += (dz / d) * 1.2 * (lim - d) / lim }
    }
    return { x, z }
  }

  // [SIM-3] the story objective: where to be, how close, and how hard to pull while fighting
  const goal = L ? markerOf(s, L) : null
  const lv = s.level
  const st = L && lv && lv.entered ? curStep(L, lv) : null
  let stopAt = 2, leash = Infinity, pullW = 0
  if (st) {
    if (st.do === 'sabotage') { stopAt = lv && lv.fuse >= 0 ? 1 : T.story.plantRange - 1.2; leash = stopAt; pullW = lv && lv.fuse >= 0 ? 5 : 3 }
    else if (st.do === 'escort') { stopAt = 7; leash = 14; pullW = 1.5 }
    else if (st.do === 'defend' || (st.do === 'rescue' && lv?.reached)) { stopAt = 8; leash = 16; pullW = 1.2 }
    else if (st.do === 'reach' || st.do === 'rescue') { stopAt = 1.5; leash = 0; pullW = 0.8 }
    else if (st.do === 'clear' || st.do === 'destroy') { stopAt = 6 }
  }
  const toGoal = (): { x: number; z: number; d: number } | null => {
    if (!goal || !nav) return null
    const r = route(nav, f.pos, goal, T.frame.radius + 0.5)
    const p = r ?? goal
    const gx = p.x - f.pos.x, gz = p.z - f.pos.z, gl = Math.hypot(gx, gz) || 1
    let ux = gx / gl, uz = gz / gl
    for (const q of M.arena.pillars) { // [SIM-3] steer round a pillar that stands on the way (the route only knows the walls)
      const qx = q.x - f.pos.x, qz = q.z - f.pos.z
      const along = qx * ux + qz * uz
      if (along <= 0 || along > Math.min(gl, 14)) continue
      const side = -qx * uz + qz * ux
      const clearR = q.r + T.frame.radius + 1.5
      if (Math.abs(side) >= clearR) continue
      const k = side >= 0 ? 1 : -1 // the pillar is on the left: go right, and the other way round
      const nx = ux + uz * k * 1.3, nz = uz - ux * k * 1.3, nl = Math.hypot(nx, nz)
      ux = nx / nl; uz = nz / nl
      break
    }
    return { x: ux * gl, z: uz * gl, d: Math.hypot(goal.x - f.pos.x, goal.z - f.pos.z) }
  }
  if (live.length === 0 && goal && nav) {
    const g = toGoal()
    if (g && g.d > stopAt) {
      const a = avoid()
      out.camYaw = Math.atan2(g.x, g.z)
      setMove(g.x / Math.max(1, Math.hypot(g.x, g.z)) + a.x * 0.3, g.z / Math.max(1, Math.hypot(g.x, g.z)) + a.z * 0.3, out.camYaw)
    }
    return out
  }

  if (live.length === 0) {
    // between surges: drift toward open ground
    const a = avoid()
    const toX = -f.pos.x * 0.02 + a.x, toZ = (-15 - f.pos.z) * 0.02 + a.z
    setMove(toX, toZ, out.camYaw)
    return out
  }

  const emerged = live.filter((e) => e.mode !== 'emerge')
  const spores = emerged.filter((e) => e.kind === 'spore')
  const nearSpore = spores.reduce<Enemy | null>((b, e) => (!b || hd(e) < hd(b) ? e : b), null)
  const lancers = live.filter((e) => e.kind === 'lancer')

  // --- target: nearest Spore when one is within 12 m, else nearest Lancer, else nearest anything
  const nearest = (list: Enemy[]) => list.reduce<Enemy | null>((b, e) => (!b || hd(e) < hd(b) ? e : b), null)
  let target: Enemy | null = null
  const open = fight ? nearest(emerged.filter((e) => (e.mode === 'stagger' || e.mode === 'recover') && hd(e) <= 18)) : null
  const closeThreat = nearest(emerged.filter((e) => e.kind !== 'nest' && hd(e) <= 10))
  const priority = fight ? nearest(emerged.filter((e) => e.kind === 'nest' || e.kind === 'mortar' || e.kind === 'weaver')) : null
  // [HIV] the boss: the plate on the quarter we are on (then the next), else the sacs, else the core
  const hive = fight ? emerged.find((e) => e.kind === 'hive') ?? null : null
  let bossPart: Enemy | null = null
  if (hive) {
    const plates = emerged.filter((e) => e.kind === 'plate' && e.parent === hive.id)
    const sacs = emerged.filter((e) => e.kind === 'sac' && e.parent === hive.id)
    bossPart = nearest(plates) ?? nearest(sacs) ?? hive
  }
  if (open && open.kind !== 'hive') target = open
  else if (nearSpore && hd(nearSpore) <= 12) target = nearSpore
  else if (bossPart) target = bossPart
  else if (fight && closeThreat) target = closeThreat
  else if (priority) target = priority
  else target = nearest(lancers.filter((e) => e.mode !== 'emerge')) ?? nearest(emerged.filter((e) => e.kind !== 'nest')) ?? nearest(emerged) ?? nearest(live)
  if (!target) return out
  const tx = target.pos.x - f.pos.x, tz = target.pos.z - f.pos.z
  const td = Math.hypot(tx, tz)
  out.camYaw = Math.atan2(tx, tz)
  out.camPitch = Math.atan2(target.pos.y + target.radius - fcY, Math.max(td, 1e-6))

  // --- lock: take one when there is none; cycle until it is the one we want
  if (target.mode !== 'emerge') {
    if (f.lockId === null) out.lockCycle = lockCandidates(s, out.camYaw, out.camPitch).length > 0
    else if (f.lockId !== target.id) out.lockCycle = true
  }

  // --- movement
  let wx = 0, wz = 0
  for (const e of fight ? spores : emerged) { // a kite pilot runs from everything
    const d = hd(e)
    if (d < SPORE_BAND[0] && d > 1e-6) {
      const w = (SPORE_BAND[0] - d) / SPORE_BAND[0] * 2
      wx -= ((e.pos.x - f.pos.x) / d) * w
      wz -= ((e.pos.z - f.pos.z) / d) * w
    }
  }
  const band: [number, number] = !fight ? [18, 26] : hive && (target.kind === 'plate' || target.kind === 'sac' || target.kind === 'hive') ? [4, 10] : target.kind === 'spore' ? SPORE_BAND : target.kind === 'lancer' || target.kind === 'mortar' || target.kind === 'skimmer' ? LANCER_BAND : [3, 9]
  const ux = td > 1e-6 ? tx / td : 0, uz = td > 1e-6 ? tz / td : 0
  if (td > band[1]) { wx += ux; wz += uz }
  else if (td < band[0] && (target.kind === 'lancer' || !fight)) { wx -= ux; wz -= uz }
  const sign = Math.floor(s.tick / 150) % 2 === 0 ? 1 : -1
  let orbit = 0.7
  if (fight && target.kind === 'bulwark' && target.shield > 0) { // flank: get round the shield
    const ang = Math.abs(Math.atan2(Math.sin(Math.atan2(f.pos.x - target.pos.x, f.pos.z - target.pos.z) - target.facing), Math.cos(Math.atan2(f.pos.x - target.pos.x, f.pos.z - target.pos.z) - target.facing)))
    if (ang < 1.4) orbit = 1.6
  }
  if (hive) { // keep off the hive's front (the sweep and the charge lane) by circling it
    const rel = Math.atan2(f.pos.x - hive.pos.x, f.pos.z - hive.pos.z) - hive.facing
    if (Math.abs(Math.atan2(Math.sin(rel), Math.cos(rel))) < 1.2) orbit = 1.8
    const hx = f.pos.x - hive.pos.x, hz = f.pos.z - hive.pos.z, hdist = Math.hypot(hx, hz)
    const lim = hive.radius + 3
    if (hdist < lim && hdist > 1e-6) { wx += (hx / hdist) * 2; wz += (hz / hdist) * 2 }
  }
  wx += -uz * sign * orbit
  wz += ux * sign * orbit
  if (fight) { // step out of every shell's ring before it lands
    for (const p of s.projectiles) {
      if (p.kind !== 'shell' || !p.aim) continue
      const dx = f.pos.x - p.aim.x, dz = f.pos.z - p.aim.z
      const d = Math.hypot(dx, dz)
      const lim = T.mortar.blastRadius + T.frame.radius + 2
      if (d < lim) { const k = d > 1e-6 ? 1 / d : 0; wx += (d > 1e-6 ? dx : 1) * k * 3; wz += (d > 1e-6 ? dz : 0) * k * 3 }
    }
  }
  const a = avoid()
  wx += a.x
  wz += a.z
  const g = pullW > 0 ? toGoal() : null
  if (g && g.d > leash) { const gl = Math.hypot(g.x, g.z) || 1; wx += (g.x / gl) * pullW; wz += (g.z / gl) * pullW } // [SIM-3]
  setMove(wx, wz, out.camYaw)

  // --- weapons
  const heatOk = f.firing ? f.heat < FIRE_STOP_HEAT : f.heat < FIRE_START_HEAT && f.vent <= 0
  out.fire = heatOk && td <= T.gun.range

  const winding = spores.filter((e) => e.mode === 'windup' && hd(e) <= SPORE_NEAR_DANGER)
  // build Arc with the blades while the meter is short: the lunge reaches 16 m
  const reach = f.arc < T.arc.stormCost ? ARC_BUILD_REACH : MELEE_REACH
  const closeEnemy = emerged.some((e) => hd(e) - e.radius <= reach)
  const openNear = !!open && hd(open) - open.radius <= T.melee.lungeRange
  const shieldNear = emerged.some((e) => e.kind === 'bulwark' && e.shield > 0 && hd(e) - e.radius <= MELEE_REACH && e.mode !== 'windup')
  if (fight && (openNear || shieldNear || (closeEnemy && winding.length === 0))) { out.melee = true; out.fire = false }
  if (f.melee || f.skill) out.fire = false
  if (f.dash) out.melee = false // [DASH-7] a press in a boost breaks it into a lunge: only the gap close below does that

  // --- [DASH-7, DASH-8] the gap close: lunge, cancel into a boost that carries the speed, lunge out of the boost, ...
  // The last lunge arrives and strikes. Only at shooters and pests that the fight pilot goes for, never into a crowd.
  const qbHeat = dashHeatNext(s)
  const heatRoom = f.vent <= 0 && f.heat + qbHeat < T.heat.max - GAP_HEAT_SPARE
  const gapKind = target.kind === 'lancer' || target.kind === 'mortar' || target.kind === 'weaver' || target.kind === 'nest' || target.kind === 'skimmer'
  const crowded = emerged.filter((e) => hd(e) <= 9).length >= 3
  if (fight && gapKind && target.mode !== 'emerge' && !crowded && !f.skill && winding.length === 0) {
    const arrive = T.melee.lungeStop + T.melee.lungeSpeed * T.melee.hitAt[0] + target.radius
    const m = f.melee
    if (m && m.lunging && m.targetId === target.id && m.lunge >= 0.18 && td > arrive + 8 && heatRoom) {
      out.dash = true; out.melee = false; out.moveX = 0; out.moveY = 0 // centred: on along the lunge
    } else if (f.dash && f.dash.t >= 0.12 && td > arrive && td <= T.melee.lungeRange) {
      out.melee = true; out.fire = false // out of the boost into the next lunge
    } else if (!m && !f.dash && td >= GAP_FROM && td <= T.melee.lungeRange && f.lockId === target.id) {
      out.melee = true; out.fire = false
    }
  }

  // --- M2 weapons (all stateless: held buttons are read back from the frame's own flags)
  const d3 = (e: Enemy) => Math.hypot(e.pos.x - f.pos.x, e.pos.y + e.radius - fcY, e.pos.z - f.pos.z)
  const od = f.odLeft > 0
  if (!od && f.od >= T.overdrive.max && live.length >= 3) out.overdrive = true
  else if (od && f.odLeft <= 3 && f.odT >= T.overdrive.breakMinSec && emerged.filter((e) => d3(e) <= T.overdrive.breakRadius).length >= 3) out.overdrive = true

  const free = !f.melee && !f.skill && f.vent <= 0
  const cands = lockCandidates(s, out.camYaw, out.camPitch).filter((id) => { const e = live.find((x) => x.id === id); return !!e && d3(e) <= T.missiles.range })
  if (f.missilesHeld) {
    const want = Math.min(6, cands.length, od ? T.missiles.maxTargets : f.missileAmmo)
    out.missiles = free && f.painted.length < want
  } else out.missiles = free && !f.dash && cands.length >= 3 && (od || f.missileAmmo >= 3)

  const farLancer = target.kind === 'lancer' && target.mode !== 'emerge' && td >= 15
  if (f.beamCharge > 0) out.beam = free && farLancer && f.beamCharge < T.beam.chargeMax - 1e-9
  else out.beam = free && !f.dash && farLancer && f.heat < 50 && f.beamCooldown <= 0
  if (out.melee) { out.beam = false }

  if (fight && !f.skill && !f.dash && !f.melee && f.arc >= T.arc.stormCost) {
    const lockedLancer = emerged.find((e) => e.id === f.lockId && e.kind === 'lancer')
    if (emerged.filter((e) => hd(e) <= 8).length >= 3) { out.skill1 = true; out.melee = false; out.fire = false }
    else if (lockedLancer && hd(lockedLancer) >= 12 && hd(lockedLancer) <= 30) { out.skill2 = true; out.melee = false; out.fire = false }
  }

  // [HIV-7] jump the shockwave ring as it reaches the frame
  if (fight) for (const p of s.projectiles) {
    if (p.kind !== 'wave' || p.targetId !== null) continue
    const d = Math.hypot(f.pos.x - p.pos.x, f.pos.z - p.pos.z)
    const gap = d - p.radius
    if (gap > -T.hive.waveWidth && gap < T.hive.waveSpeed * 0.45) { out.boost = true; out.dash = false }
  }
  if (fight && hive && hive.mode === 'windup' && !hive.aim && hive.t >= T.hive.waveWarn - 0.15) out.boost = true

  // --- dash toward an attack that is about to land (a Phase Step when it connects inside the window)
  if (f.vent <= 0 && !f.dash) {
    const fc = { x: f.pos.x, y: fcY, z: f.pos.z }
    let dashAt: { x: number; z: number } | null = null
    for (const e of spores) {
      if (e.mode !== 'windup') continue
      const left = T.spore.windupSec - e.t
      const d3 = Math.hypot(e.pos.x - fc.x, e.pos.y + e.radius - fc.y, e.pos.z - fc.z)
      if (left <= DASH_SPORE_LEAD + 1e-9 && d3 <= T.spore.blastRadius) { dashAt = e.pos; break }
    }
    if (!dashAt) {
      for (const p of s.projectiles) {
        if (p.owner !== 'enemy') continue
        const rx = fc.x - p.pos.x, ry = fc.y - p.pos.y, rz = fc.z - p.pos.z
        const v2 = p.vel.x ** 2 + p.vel.y ** 2 + p.vel.z ** 2
        const tc = (rx * p.vel.x + ry * p.vel.y + rz * p.vel.z) / v2
        if (tc <= 0 || tc > DASH_BOLT_LEAD) continue
        const mx = p.pos.x + p.vel.x * tc - fc.x, my = p.pos.y + p.vel.y * tc - fc.y, mz = p.pos.z + p.vel.z * tc - fc.z
        if (Math.hypot(mx, my, mz) > T.frame.hitRadius + p.radius) continue
        const src = s.enemies.find((e) => e.id === p.sourceId)
        dashAt = src ? src.pos : { x: p.pos.x, z: p.pos.z }
        break
      }
    }
    if (!dashAt && fight) dashAt = tellDodge(s, T, fcY)
    if (dashAt) {
      out.dash = true
      out.melee = false
      const dx = dashAt.x - f.pos.x, dz = dashAt.z - f.pos.z
      out.moveX = 0; out.moveY = 0
      setMove(dx, dz, out.camYaw)
    }
  }

  // --- [DASH-9] the double dash: a dodge hooks round the attacker with a second boost across the first
  if (fight && f.dash && f.dashChain === 1 && !out.dash && !out.melee && td <= 18 && f.heat + qbHeat < T.heat.max - GAP_HEAT_SPARE
    && f.dash.t >= T.dash.chainFrom && f.dash.t < T.dash.chainFrom + 1.5 * T.dt) {
    let px = -f.dash.dir.z, pz = f.dash.dir.x
    if (px * ux + pz * uz < 0) { px = -px; pz = -pz }
    out.dash = true
    setMove(px + ux * 0.5, pz + uz * 0.5, out.camYaw)
  }
  return out
}

/** [SIM-2] A tell that is about to land on the frame: where to dash (across the attack's line), or null. */
function tellDodge(s: GameState, T: ReturnType<typeof resolveTuning>, fcY: number): { x: number; z: number } | null {
  const f = s.frame
  const side = (e: Enemy) => { // a point off to the side of the line from the enemy to the frame
    const dx = f.pos.x - e.pos.x, dz = f.pos.z - e.pos.z
    const d = Math.hypot(dx, dz) || 1
    const sgn = (e.id % 2) * 2 - 1
    return { x: f.pos.x - (dz / d) * 10 * sgn, z: f.pos.z + (dx / d) * 10 * sgn }
  }
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    const d = Math.hypot(e.pos.x - f.pos.x, e.pos.z - f.pos.z)
    if (e.kind === 'stalker' && e.mode === 'windup' && T.stalker.warnSec - e.t <= 0.12 && d < 14) return side(e)
    if (e.kind === 'spore' && e.mode === 'pounce' && e.t >= T.spore.pounceWarnSec - 0.05 && d < 8) return side(e)
    if (e.kind === 'bulwark' && e.mode === 'windup' && T.bulwark.windupSec - e.t <= 0.15 && d < T.bulwark.slamRadius + 2) {
      return { x: f.pos.x + (f.pos.x - e.pos.x), z: f.pos.z + (f.pos.z - e.pos.z) } // straight away
    }
    if (e.kind === 'skimmer' && e.mode === 'lunge' && Math.hypot(d, e.pos.y - fcY) < 12) return side(e)
    if (e.kind === 'hive') { // [HIV-5, HIV-6] off the charge lane; out of the sweep
      if (e.mode === 'pounce' && T.hive.chargeWarn - e.t <= 0.3) {
        const F = { x: Math.sin(e.facing), z: Math.cos(e.facing) }
        const rx = f.pos.x - e.pos.x, rz = f.pos.z - e.pos.z
        const along = rx * F.x + rz * F.z, across = rx * F.z - rz * F.x
        if (along > -2 && Math.abs(across) < e.radius + 4) { const sg = across >= 0 ? 1 : -1; return { x: f.pos.x + F.z * 12 * sg, z: f.pos.z - F.x * 12 * sg } }
      }
      if (e.mode === 'windup' && e.aim && T.hive.sweepWarn - e.t <= 0.2 && Math.hypot(f.pos.x - e.aim.x, f.pos.z - e.aim.z) < T.hive.sweepRadius + 2) {
        return { x: f.pos.x + (f.pos.x - e.aim.x) * 2, z: f.pos.z + (f.pos.z - e.aim.z) * 2 }
      }
    }
  }
  for (const p of s.projectiles) {
    if (p.kind !== 'shell' || !p.aim) continue
    const inside = Math.hypot(f.pos.x - p.aim.x, f.pos.z - p.aim.z) < T.mortar.blastRadius + T.frame.radius
    if (inside && p.pos.y < 8 && p.vel.y < 0) return { x: f.pos.x + (f.pos.x - p.aim.x) * 3 + 0.1, z: f.pos.z + (f.pos.z - p.aim.z) * 3 }
  }
  return null
}

/** [SIM-5] A person-like pilot for the balance gate: the fighting pilot's choices, acted on `REACT_TICKS` late (about
 * 400 ms, so it also aims where things were), with a slow aim wobble; it keeps only one dodge in four, never cancels a
 * boost or a blade step and never chains a boost into a lunge, and does not use Wing Storm or Blade Rush.
 * Stateful (it keeps its own queue), so make one per run. Deterministic: its noise comes from the tick. */
export const REACT_TICKS = 24
export function personPilot(): (s: GameState) => PilotInput {
  const q: PilotInput[] = []
  const coin = (n: number) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x) }
  return (s) => {
    const raw = autopilot(s, 'fight')
    if (raw.dash && coin(s.tick + 0.5) > 0.25) raw.dash = false // rarely dodges
    raw.dashHeld = false
    raw.skill1 = false
    raw.skill2 = false
    q.push(raw)
    const out = q.length > REACT_TICKS ? q.shift()! : idleInput(s.frame.yaw)
    if (s.frame.dash || s.frame.melee) { out.dash = false; out.melee = false } // no cancels, no lunge chains
    const t = s.tick
    out.camYaw += 0.06 * Math.sin(t / 37) + 0.035 * Math.sin(t / 11.3 + 1.7) // poor aim
    out.camPitch += 0.03 * Math.sin(t / 23 + 0.4)
    return out
  }
}
