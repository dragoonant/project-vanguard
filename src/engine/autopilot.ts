// A pure, deterministic CPU pilot: reads the same state the HUD does and returns one tick of input. No RNG of its own.
// Used by the sim, the golden tests and the e2e. Behaviour: kite Spores at 14-20 m while firing, melee what gets close,
// dash toward an attack that is about to land (which produces Phase Steps), let the rifle cool above ~78 heat. M2: starts
// Overdrive with a full gauge and 3+ enemies, Breaks it at 3 s left with 3+ enemies close, paints and fires missiles at 3+
// candidates, charges the beam on far Lancers, Wing Storms a crowd and Blade Rushes a far Lancer.
import type { Enemy, GameState, PilotInput } from './types.ts'
import { idleInput } from './types.ts'
import { getMission, resolveTuning } from './tuning.ts'
import { lockCandidates } from './query.ts'

const SPORE_BAND: [number, number] = [14, 20]
const LANCER_BAND: [number, number] = [16, 24]
const FIRE_STOP_HEAT = 78
const FIRE_START_HEAT = 45
const MELEE_REACH = 6
const ARC_BUILD_REACH = 14
const SPORE_NEAR_DANGER = 8
const DASH_BOLT_LEAD = 0.1
const DASH_SPORE_LEAD = 0.12
const WALL_MARGIN = 20
const PILLAR_MARGIN = 9

export function autopilot(s: GameState): PilotInput {
  const T = resolveTuning(s.setup)
  const M = getMission(s.setup.missionId)
  const f = s.frame
  const live = s.enemies.filter((e) => e.hp > 0)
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
    return { x, z }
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
  if (nearSpore && hd(nearSpore) <= 12) target = nearSpore
  else target = nearest(lancers.filter((e) => e.mode !== 'emerge')) ?? nearest(emerged) ?? nearest(live)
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
  for (const e of spores) {
    const d = hd(e)
    if (d < SPORE_BAND[0] && d > 1e-6) {
      const w = (SPORE_BAND[0] - d) / SPORE_BAND[0] * 2
      wx -= ((e.pos.x - f.pos.x) / d) * w
      wz -= ((e.pos.z - f.pos.z) / d) * w
    }
  }
  const band = target.kind === 'spore' ? SPORE_BAND : LANCER_BAND
  const ux = td > 1e-6 ? tx / td : 0, uz = td > 1e-6 ? tz / td : 0
  if (td > band[1]) { wx += ux; wz += uz }
  else if (td < band[0] && target.kind === 'lancer') { wx -= ux; wz -= uz }
  const sign = Math.floor(s.tick / 150) % 2 === 0 ? 1 : -1
  wx += -uz * sign * 0.7
  wz += ux * sign * 0.7
  const a = avoid()
  wx += a.x
  wz += a.z
  setMove(wx, wz, out.camYaw)

  // --- weapons
  const heatOk = f.firing ? f.heat < FIRE_STOP_HEAT : f.heat < FIRE_START_HEAT && f.vent <= 0
  out.fire = heatOk && td <= T.gun.range

  const winding = spores.filter((e) => e.mode === 'windup' && hd(e) <= SPORE_NEAR_DANGER)
  // build Arc with the blades while the meter is short: the lunge reaches 16 m
  const reach = f.arc < T.arc.stormCost ? ARC_BUILD_REACH : MELEE_REACH
  const closeEnemy = emerged.some((e) => hd(e) - e.radius <= reach)
  if (closeEnemy && winding.length === 0) { out.melee = true; out.fire = false }
  if (f.melee || f.skill) out.fire = false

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

  if (!f.skill && !f.dash && !f.melee && f.arc >= T.arc.stormCost) {
    const lockedLancer = emerged.find((e) => e.id === f.lockId && e.kind === 'lancer')
    if (emerged.filter((e) => hd(e) <= 8).length >= 3) { out.skill1 = true; out.melee = false; out.fire = false }
    else if (lockedLancer && hd(lockedLancer) >= 12 && hd(lockedLancer) <= 30) { out.skill2 = true; out.melee = false; out.fire = false }
  }

  // --- dash toward an attack that is about to land (a Phase Step when it connects inside the window)
  if (f.dashCharges > 0 && f.vent <= 0 && !f.dash) {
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
    if (dashAt) {
      out.dash = true
      out.melee = false
      const dx = dashAt.x - f.pos.x, dz = dashAt.z - f.pos.z
      out.moveX = 0; out.moveY = 0
      setMove(dx, dz, out.camYaw)
    }
  }
  return out
}
