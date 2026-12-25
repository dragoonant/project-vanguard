// [INV-1..6] Checked by tools/sim.ts after every tick and by the unit tests.
import type { GameState } from './types.ts'
import { getLevel, getMission, resolveTuning } from './tuning.ts'
import { buildNav, depth } from './nav.ts'
import { view } from './engine.ts'

const TOL = 0.05
const finite = (...v: number[]) => v.every((x) => Number.isFinite(x))

/** `prev` is the state before the tick (null for the first check). Returns a list of violations. */
export function checkInvariants(prev: GameState | null, s: GameState): string[] {
  const T = resolveTuning(s.setup)
  const M = getMission(s.setup.missionId)
  const bad: string[] = []
  const f = s.frame
  // INV-1
  if (!(f.hp >= 0 && f.hp <= T.frame.hpMax)) bad.push(`INV-1 hp ${f.hp}`)
  if (!(f.heat >= 0 && f.heat <= T.heat.max)) bad.push(`INV-1 heat ${f.heat}`)
  if (!(f.dashChain >= 0 && Number.isInteger(f.dashChain))) bad.push(`INV-1 dashChain ${f.dashChain}`)
  if (f.dash && !(f.dash.speed >= T.dash.speed - 1e-9)) bad.push(`INV-1 dash speed ${f.dash.speed}`)
  for (const e of s.enemies) if (!(e.hp > 0 && e.hp <= e.hpMax)) bad.push(`INV-1 enemy ${e.id} hp ${e.hp}`)
  // INV-2
  const L = s.level ? getLevel(s.setup.missionId) : null
  const nav = L && s.level ? buildNav(L, s.level.done) : null
  const inside = (x: number, z: number, r: number, who: string) => {
    if (!finite(x, z)) { bad.push(`INV-2 ${who} not finite`); return }
    if (nav ? depth(nav, x, z, r) < -TOL : Math.hypot(x, z) > M.arena.radius - r + TOL) bad.push(`INV-2 ${who} outside ${nav ? 'the ground' : 'arena'}`)
    for (const p of M.arena.pillars) if (Math.hypot(x - p.x, z - p.z) < p.r + r - TOL) bad.push(`INV-2 ${who} inside pillar`)
  }
  if (!finite(f.pos.x, f.pos.y, f.pos.z, f.vel.x, f.vel.y, f.vel.z, f.yaw)) bad.push('INV-2 frame not finite')
  inside(f.pos.x, f.pos.z, T.frame.radius, 'frame')
  if (!(f.pos.y >= 0 && f.pos.y <= T.frame.hoverMax)) bad.push(`INV-2 frame y ${f.pos.y}`)
  for (const e of s.enemies) {
    if (!finite(e.pos.y, e.vel.x, e.vel.z)) bad.push(`INV-2 enemy ${e.id} not finite`)
    if (e.parent === undefined) inside(e.pos.x, e.pos.z, e.radius, `enemy ${e.id}`) // a hive part rides the hive and may overhang a pillar or the wall [HIV-1]
  }
  for (const p of s.projectiles) if (!finite(p.pos.x, p.pos.y, p.pos.z, p.vel.x, p.vel.y, p.vel.z)) bad.push(`INV-2 projectile ${p.id} not finite`)
  // INV-3
  if (prev) {
    if (s.tick !== prev.tick + 1) bad.push(`INV-3 tick ${prev.tick} -> ${s.tick}`)
    if (prev.status !== 'playing' && s.status !== prev.status) bad.push('INV-3 status left a finished state')
    if (s.surge.index < prev.surge.index) bad.push('INV-3 surge index fell')
  }
  // INV-4
  if (view(s) !== s) bad.push('INV-4 view is not the identity')
  // INV-5
  const json = JSON.stringify(s)
  if (JSON.stringify(JSON.parse(json)) !== json) bad.push('INV-5 JSON round trip differs')
  // INV-6
  if (s.projectiles.length > T.caps.projectiles) bad.push(`INV-6 projectiles ${s.projectiles.length}`)
  if (s.enemies.length > T.caps.enemies) bad.push(`INV-6 enemies ${s.enemies.length}`)
  // INV-7
  if (!(f.od >= 0 && f.od <= T.overdrive.max)) bad.push(`INV-7 od ${f.od}`)
  if (!(f.arc >= 0 && f.arc <= T.arc.max)) bad.push(`INV-7 arc ${f.arc}`)
  if (!(f.missileAmmo >= 0 && f.missileAmmo <= T.missiles.ammo)) bad.push(`INV-7 missileAmmo ${f.missileAmmo}`)
  if (f.painted.length > T.missiles.maxTargets || new Set(f.painted).size !== f.painted.length) bad.push(`INV-7 painted ${JSON.stringify(f.painted)}`)
  if (!(f.beamCharge >= 0 && f.beamCharge <= T.beam.chargeMax + 1e-9)) bad.push(`INV-7 beamCharge ${f.beamCharge}`)
  if (f.odLeft > 0 && f.od !== 0) bad.push(`INV-7 gauge ${f.od} while Overdrive runs`)
  if (s.drones.length > T.drones.slots || new Set(s.drones.map((d) => d.kind)).size !== s.drones.length) bad.push('INV-7 drones')
  return bad
}
