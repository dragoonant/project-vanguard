// [ARCH-4] Every number the UI shows. The client never does rules maths.
import type { GameState, Hud, SaveSummary } from './types.ts'
import { getMission, resolveTuning } from './tuning.ts'

/** Unit vector of the camera's forward ray; positive pitch looks up. */
export function camDir(yaw: number, pitch: number): { x: number; y: number; z: number } {
  const cp = Math.cos(pitch)
  return { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp }
}

/** [LOCK-1] Living, emerged enemies within lock.range, ordered by angle from the camera's forward ray. */
export function lockCandidates(s: GameState, camYaw: number, camPitch: number): number[] {
  const T = resolveTuning(s.setup)
  const f = s.frame
  const o = { x: f.pos.x, y: f.pos.y + T.frame.hitHeight, z: f.pos.z }
  const d = camDir(camYaw, camPitch)
  const list: { id: number; ang: number }[] = []
  for (const e of s.enemies) {
    if (e.hp <= 0 || e.mode === 'emerge') continue
    const vx = e.pos.x - o.x, vy = e.pos.y + e.radius - o.y, vz = e.pos.z - o.z
    const len = Math.hypot(vx, vy, vz)
    if (len > T.lock.range) continue
    const cos = len < 1e-9 ? 1 : (vx * d.x + vy * d.y + vz * d.z) / len
    list.push({ id: e.id, ang: Math.acos(Math.max(-1, Math.min(1, cos))) })
  }
  list.sort((a, b) => a.ang - b.ang || a.id - b.id)
  return list.map((l) => l.id)
}

export function hud(s: GameState): Hud {
  const T = resolveTuning(s.setup)
  const M = getMission(s.setup.missionId)
  const f = s.frame
  const venting = f.vent > 0
  const lock = f.lockId === null ? null : s.enemies.find((e) => e.id === f.lockId) ?? null
  return {
    hp: f.hp,
    hpMax: T.frame.hpMax,
    heat: f.heat,
    heatMax: T.heat.max,
    venting,
    ventLeft: f.vent,
    dashCharges: f.dashCharges,
    dashMax: T.dash.charges,
    dashRechargeFrac: f.dashCharges >= T.dash.charges ? 1 : Math.min(1, f.dashRecharge / T.dash.rechargeSec),
    dashReady: f.dashCharges > 0 && !venting && f.dash === null,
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
  }
}

/** [SAV-2] What Continue names. */
export function saveSummary(s: GameState): SaveSummary {
  const T = resolveTuning(s.setup)
  const M = getMission(s.setup.missionId)
  const n = M.surges.length
  const cur = s.status === 'won' ? n : Math.min(n, Math.max(0, s.surge.index) + 1)
  return {
    missionName: M.name,
    surgeLabel: `Surge ${cur} of ${n}`,
    kills: s.stats.kills,
    armourPct: Math.round((s.frame.hp / T.frame.hpMax) * 100),
    timeSec: s.tick * T.dt,
  }
}

export const query = { hud, lockCandidates, saveSummary, camDir }
