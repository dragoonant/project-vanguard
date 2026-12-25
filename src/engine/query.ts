// [ARCH-4] Every number the UI shows. The client never does rules maths.
import type { GameState, Hud, LevelDef, SaveSummary, StoryHud } from './types.ts'
import { getLevel, getMission, resolveTuning } from './tuning.ts'
import { curStep, markerOf, progressOf, rankOf } from './story.ts'

/** Unit vector of the camera's forward ray; positive pitch looks up. */
export function camDir(yaw: number, pitch: number): { x: number; y: number; z: number } {
  const cp = Math.cos(pitch)
  return { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp }
}

/** [LOCK-1] Living, emerged enemies within lock.range, ordered by angle from the camera's forward ray. */
export function lockCandidates(s: GameState, camYaw: number, camPitch: number, aimFrom: { x: number; y: number; z: number } | null = null): number[] {
  const T = resolveTuning(s.setup)
  const f = s.frame
  const fc = { x: f.pos.x, y: f.pos.y + T.frame.hitHeight, z: f.pos.z }
  const o = aimFrom ?? fc // [GUN-3] the crosshair ray starts at the camera
  const d = camDir(camYaw, camPitch)
  const list: { id: number; ang: number }[] = []
  for (const e of s.enemies) {
    if (e.hp <= 0 || e.mode === 'emerge') continue
    if (Math.hypot(e.pos.x - fc.x, e.pos.y + e.radius - fc.y, e.pos.z - fc.z) > T.lock.range) continue
    const vx = e.pos.x - o.x, vy = e.pos.y + e.radius - o.y, vz = e.pos.z - o.z
    const len = Math.hypot(vx, vy, vz)
    const cos = len < 1e-9 ? 1 : (vx * d.x + vy * d.y + vz * d.z) / len
    list.push({ id: e.id, ang: Math.acos(Math.max(-1, Math.min(1, cos))) })
  }
  list.sort((a, b) => a.ang - b.ang || a.id - b.id)
  return list.map((l) => l.id)
}

/** [ARC-3] The Blade Rush target: the lock target if alive within arc.rushRange, else the nearest emerged enemy in range (horizontal). */
export function rushTarget(s: GameState): number | null {
  const T = resolveTuning(s.setup)
  const f = s.frame
  const hd = (e: { pos: { x: number; z: number } }) => Math.hypot(e.pos.x - f.pos.x, e.pos.z - f.pos.z)
  const locked = f.lockId === null ? undefined : s.enemies.find((e) => e.id === f.lockId && e.hp > 0)
  if (locked && hd(locked) <= T.arc.rushRange) return locked.id
  let best: number | null = null
  let bestD = Infinity
  for (const e of s.enemies) {
    if (e.hp <= 0 || e.mode === 'emerge') continue
    const d = hd(e)
    if (d <= T.arc.rushRange && d < bestD) { bestD = d; best = e.id }
  }
  return best
}

/** [CMP-2] The objective's progress for the HUD's top line. */
function objectiveText(s: GameState, M: ReturnType<typeof getMission>): string {
  if (M.objective === 'nests') {
    const planted = M.surges.reduce((n, g) => n + Math.min(g.nests, M.arena.vents.length), 0)
    return `NESTS ${s.stats.nests} / ${planted}`
  }
  if (M.objective === 'boss') return s.enemies.some((e) => e.kind === 'hive') ? 'KILL THE BROOD MOUND' : 'THE BROOD MOUND RISES'
  return ''
}

/** [HIV-8] The boss bar: the hive's name, hp, phase marks and standing parts. */
function bossHud(s: GameState, T: ReturnType<typeof resolveTuning>): Hud['boss'] {
  const h = s.enemies.find((e) => e.kind === 'hive' && e.hp > 0)
  if (!h) return null
  const parts = (k: string) => s.enemies.filter((e) => e.parent === h.id && e.kind === k && e.hp > 0).length
  return { name: h.elite ? h.elite.toUpperCase() : 'BROOD MOUND', hp: h.hp, hpMax: h.hpMax, phase: h.phase ?? 1, marks: [T.hive.phase2At, T.hive.phase3At], plates: parts('plate'), sacs: parts('sac') }
}

/** [DASH-1] The heat the next quick boost adds: dearer with each boost of a chain (none reaches the reactor in Overdrive, OVD-3). */
export function dashHeatNext(s: GameState): number {
  const T = resolveTuning(s.setup)
  const f = s.frame
  const n = f.dashIdle < T.dash.chainWindow ? f.dashChain : 0
  return T.dash.heat + T.dash.chainHeat * n
}

export function hud(s: GameState): Hud {
  const T = resolveTuning(s.setup)
  const M = getMission(s.setup.missionId)
  const f = s.frame
  const venting = f.vent > 0
  const playing = s.status === 'playing'
  const lock = f.lockId === null ? null : s.enemies.find((e) => e.id === f.lockId) ?? null
  return {
    hp: f.hp,
    hpMax: T.frame.hpMax,
    heat: f.heat,
    heatMax: T.heat.max,
    venting,
    ventLeft: f.vent,
    dashHeatNext: dashHeatNext(s),
    dashChain: f.dashIdle < T.dash.chainWindow ? f.dashChain : 0,
    dashOverheats: !venting && f.heat + dashHeatNext(s) >= T.heat.max,
    dashReady: !venting && f.skill === null && (f.dash === null || f.dash.t >= T.dash.chainFrom), // [DASH-2] chains
    gunReady: !venting && f.melee === null,
    boosting: f.boosting,
    altitude: f.pos.y,
    surgeIndex: s.surge.index,
    surgeCount: M.surges.length,
    enemiesLeft: s.enemies.length + s.surge.queue.length,
    nextSurgeIn: s.surge.delay > 0 ? s.surge.delay : 0,
    lockId: lock ? lock.id : null,
    lockHp: lock ? lock.hp : null,
    lockHpMax: lock ? lock.hpMax : null,
    slowmo: s.slowmo > 0,
    timeSec: s.tick * T.dt,
    status: s.status,
    stats: s.stats,
    missionName: M.name,
    od: f.od,
    odMax: T.overdrive.max,
    odReady: playing && f.odLeft <= 0 && f.od >= T.overdrive.max,
    odActive: f.odLeft > 0,
    odLeft: f.odLeft,
    breakReady: playing && f.odLeft > 0 && f.odT >= T.overdrive.breakMinSec - 1e-9,
    arc: f.arc,
    arcMax: T.arc.max,
    stormReady: playing && f.arc >= T.arc.stormCost,
    rushReady: playing && f.arc >= T.arc.rushCost && rushTarget(s) !== null,
    beamCharge01: Math.min(1, f.beamCharge / T.beam.chargeMax),
    beamArmed: f.beamCharge >= T.beam.minCharge - 1e-9,
    beamReady: playing && !venting && f.melee === null && f.skill === null && f.dash === null && f.beamCooldown <= 0,
    beamCooldownFrac: f.beamCooldown <= 0 ? 1 : 1 - f.beamCooldown / T.beam.cooldown,
    missileAmmo: f.missileAmmo,
    missileAmmoMax: T.missiles.ammo,
    painted: [...f.painted],
    missilesReady: playing && !venting && f.melee === null && f.skill === null && (f.missileAmmo > 0 || f.odLeft > 0),
    drones: s.drones.map((d) => ({
      kind: d.kind,
      ready: d.cd <= 0,
      frac: d.cd <= 0 ? 1 : 1 - d.cd / (d.kind === 'pike' ? T.pike.interval : T.aegis.rechargeSec),
    })),
    shieldUp: s.drones.some((d) => d.kind === 'aegis' && d.cd <= 0),
    boss: bossHud(s, T),
    objective: s.level ? progressOf(s, getLevel(s.setup.missionId) as LevelDef) : objectiveText(s, M),
    story: storyHud(s),
  }
}

/** [OBJ-10] */
export function storyHud(s: GameState): StoryHud | null {
  const lv = s.level
  const L = lv ? getLevel(s.setup.missionId) : null
  if (!lv || !L) return null
  const zone = L.zones[Math.min(lv.zone, L.zones.length - 1)]
  const st = lv.entered ? curStep(L, lv) : null
  return {
    level: L.name,
    zone: zone.name,
    zoneIndex: lv.zone,
    zones: L.zones.length,
    text: st ? st.text : lv.zone < L.zones.length ? `Move to ${zone.name}` : '',
    progress: progressOf(s, L),
    marker: markerOf(s, L),
    allies: lv.allies.filter((a) => a.state !== 'done').map((a) => ({ id: a.id, kind: a.kind, name: a.name, hp: a.hp, hpMax: a.hpMax, x: a.pos.x, z: a.pos.z, state: a.state })),
    sides: L.sides.map((d, i) => ({ id: d.id, text: d.text, state: lv.sides[i].state, got: lv.sides[i].got })),
    charges: lv.charges.map((c) => ({ ...c })),
    time: lv.time,
    par: L.par,
    failed: lv.failed,
  }
}

/** [RNK-1] The rank at the end of a story level (null in Survival). */
export function rank(s: GameState) {
  const L = s.level ? getLevel(s.setup.missionId) : null
  return L ? rankOf(s, L, resolveTuning(s.setup)) : null
}

/** [SAV-2] What Continue names. */
export function saveSummary(s: GameState): SaveSummary {
  const T = resolveTuning(s.setup)
  const M = getMission(s.setup.missionId)
  const n = M.surges.length
  const cur = s.status === 'won' ? n : Math.min(n, Math.max(0, s.surge.index) + 1)
  const L = s.level ? getLevel(s.setup.missionId) : null
  return {
    missionName: M.name,
    surgeLabel: L && s.level ? `Zone ${Math.min(L.zones.length, s.level.zone + 1)} of ${L.zones.length}` : `Surge ${cur} of ${n}`,
    kills: s.stats.kills,
    armourPct: Math.round((s.frame.hp / T.frame.hpMax) * 100),
    timeSec: s.tick * T.dt,
  }
}

export const query = { hud, lockCandidates, saveSummary, camDir, rushTarget, dashHeatNext, storyHud, rank }
