// The pure game engine. Spec: docs/spec/10-rules.md sections 0-10. Every number comes from tuning.json / missions.json.
// Tick order: sanitise -> frame timers -> lock -> dash -> melee -> gun -> frame movement -> enemies -> separation
// -> projectiles -> deaths -> surge/spawn -> win/lose -> tick++.
import type {
  Enemy, EnemyKind, GameEvent, GameState, MissionData, PilotInput, Projectile, Setup, StepResult, Tuning, Vec3,
} from './types.ts'
import { rand, seedRng } from './rng.ts'
import { getMission, resolveTuning } from './tuning.ts'
import { camDir, lockCandidates } from './query.ts'

const PI = Math.PI
const EPS = 1e-6

interface Ctx {
  s: GameState
  T: Tuning
  M: MissionData
  ev: GameEvent[]
  dt: number // frame time
  wdt: number // world time (slowed by a Phase Step) [PHASE-3]
  killedBy: Map<number, 'gun' | 'melee'>
  burst: Set<number> // Spores that self-destructed (not kills) [SPR-4]
}

// ---------------------------------------------------------------- small maths
const fwd = (a: number) => ({ x: Math.sin(a), z: Math.cos(a) })
const rgt = (a: number) => ({ x: -Math.cos(a), z: Math.sin(a) }) // screen-right for yaw a (turning right lowers yaw)
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const frameCentre = (c: Ctx): Vec3 => ({ x: c.s.frame.pos.x, y: c.s.frame.pos.y + c.T.frame.hitHeight, z: c.s.frame.pos.z })
const enemyCentre = (e: Enemy): Vec3 => ({ x: e.pos.x, y: e.pos.y + e.radius, z: e.pos.z })
const findEnemy = (s: GameState, id: number | null) => (id === null ? undefined : s.enemies.find((e) => e.id === id && e.hp > 0))

function turnToward(yaw: number, target: number, maxStep: number): number {
  const d = wrapPi(target - yaw)
  return Math.abs(d) <= maxStep ? target : wrapPi(yaw + Math.sign(d) * maxStep)
}

/** [ARCH-2] Non-finite numbers become 0, sticks are clamped to length 1, missing booleans are false. */
export function sanitiseInput(raw: unknown): PilotInput {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  let moveX = num(r.moveX), moveY = num(r.moveY)
  const len = Math.hypot(moveX, moveY)
  if (len > 1) { moveX /= len; moveY /= len }
  return {
    moveX, moveY,
    camYaw: num(r.camYaw),
    camPitch: clamp(num(r.camPitch), -PI / 2, PI / 2),
    boost: r.boost === true, dash: r.dash === true, melee: r.melee === true, fire: r.fire === true, lockCycle: r.lockCycle === true,
  }
}

/** Push a circle out of the arena wall and the pillars (shortest way out). [MOVE-4, SWM-2] */
function resolveCircle(pos: { x: number; z: number }, radius: number, M: MissionData) {
  for (let i = 0; i < 4; i++) {
    for (const p of M.arena.pillars) {
      const dx = pos.x - p.x, dz = pos.z - p.z
      const d = Math.hypot(dx, dz), min = p.r + radius
      if (d < min) {
        if (d < EPS) { pos.x = p.x + min; continue }
        pos.x = p.x + (dx / d) * min
        pos.z = p.z + (dz / d) * min
      }
    }
    const lim = M.arena.radius - radius
    const d = Math.hypot(pos.x, pos.z)
    if (d > lim) { pos.x = (pos.x / d) * lim; pos.z = (pos.z / d) * lim }
  }
}

/** Heat gain: clipped at max, resets the cool-down timer, may start a vent. [HEAT-1..4] */
function addHeat(c: Ctx, amount: number) {
  const f = c.s.frame
  if (f.vent > 0 || amount <= 0) return
  f.heat = Math.min(c.T.heat.max, f.heat + amount)
  f.heatIdle = 0
  if (f.heat >= c.T.heat.max) {
    f.vent = c.T.heat.ventTime
    c.s.stats.overheats++
    c.ev.push({ type: 'overheat' })
  }
}

// ---------------------------------------------------------------- creation
export function createGame(setup: Setup): GameState {
  const M = getMission(setup.missionId)
  const stored: Setup = JSON.parse(JSON.stringify(setup)) // plain JSON, no undefined [ARCH-6]
  const T = resolveTuning(stored)
  const st = M.arena.playerStart
  return {
    v: 1,
    setup: stored,
    tick: 0,
    status: 'playing',
    rng: seedRng(setup.seed),
    nextId: 1,
    frame: {
      pos: { x: st.x, y: 0, z: st.z },
      vel: { x: 0, y: 0, z: 0 },
      yaw: st.yaw,
      hp: T.frame.hpMax,
      heat: 0,
      heatIdle: 0,
      vent: 0,
      dashCharges: T.dash.charges,
      dashRecharge: 0,
      dash: null,
      invuln: 0,
      melee: null,
      gunCooldown: 0,
      firing: false,
      aimYaw: st.yaw,
      boosting: false,
      lockId: null,
    },
    enemies: [],
    projectiles: [],
    surge: { index: -1, queue: [], spawnTimer: 0, delay: T.mission.firstSurgeDelay, spawned: 0 },
    slowmo: 0,
    stats: { kills: 0, shots: 0, shotHits: 0, meleeHits: 0, dashes: 0, dodges: 0, phaseSteps: 0, overheats: 0, damageTaken: 0, damageDealt: 0 },
  }
}

// ---------------------------------------------------------------- step
/** Mutating core of `step`: the caller owns `s`. Used by `advance` and the sim to avoid a clone per tick. */
export function stepInPlace(s: GameState, rawInput: unknown): GameEvent[] {
  const ev: GameEvent[] = []
  if (s.status !== 'playing') { s.tick++; return ev } // [MIS-4]
  const T = resolveTuning(s.setup)
  const c: Ctx = { s, T, M: getMission(s.setup.missionId), ev, dt: T.dt, wdt: s.slowmo > 0 ? T.dt * T.phase.slowScale : T.dt, killedBy: new Map(), burst: new Set() }
  const inp = sanitiseInput(rawInput)

  frameTimers(c)
  lockStage(c, inp)
  dashStage(c, inp)
  meleeStage(c, inp)
  gunStage(c, inp)
  moveFrame(c, inp)
  enemyStage(c)
  separationStage(c)
  projectileStage(c)
  deathStage(c)
  surgeStage(c)
  outcomeStage(c)

  s.slowmo = Math.max(0, s.slowmo - c.dt)
  s.tick++
  normaliseZero(s)
  return ev
}

/** [ARCH-2] Pure: never mutates `state`, never throws on a bad input. */
export function step(state: GameState, input: unknown): StepResult {
  const s = structuredClone(state)
  const events = stepInPlace(s, input)
  return { state: s, events }
}

/** [ARCH-3a] `round(seconds / dt)` ticks; a function input is called with the current state before every tick. */
export function advance(state: GameState, inputOrPilot: PilotInput | ((s: GameState) => PilotInput), seconds: number): StepResult {
  const s = structuredClone(state)
  const dt = resolveTuning(s.setup).dt
  const n = Math.max(0, Math.round(seconds / dt))
  const events: GameEvent[] = []
  for (let i = 0; i < n; i++) {
    const input = typeof inputOrPilot === 'function' ? inputOrPilot(s) : inputOrPilot
    for (const e of stepInPlace(s, input)) events.push(e)
  }
  return { state: s, events }
}

/** [ARCH-5] One player, no hidden information: the identity. */
export function view(state: GameState): GameState {
  return state
}

/** JSON turns -0 into 0 and Vitest's toEqual does not; keep the state free of -0. */
function normaliseZero(o: unknown) {
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) {
      if (typeof o[i] === 'number') { if (Object.is(o[i], -0)) o[i] = 0 } else normaliseZero(o[i])
    }
  } else if (o && typeof o === 'object') {
    const r = o as Record<string, unknown>
    for (const k of Object.keys(r)) {
      const v = r[k]
      if (typeof v === 'number') { if (Object.is(v, -0)) r[k] = 0 } else normaliseZero(v)
    }
  }
}

// ---------------------------------------------------------------- frame timers [HEAT, DASH]
function frameTimers(c: Ctx) {
  const { s, T, dt } = c
  const f = s.frame
  f.invuln = Math.max(0, f.invuln - dt)
  if (f.dash) {
    f.dash.t += dt
    if (f.dash.t >= T.dash.time) f.dash = null
  }
  // [DASH-1] recharge while below the maximum
  if (f.dashCharges >= T.dash.charges) f.dashRecharge = 0
  else {
    f.dashRecharge += dt
    if (f.dashRecharge >= T.dash.rechargeSec) {
      f.dashCharges++
      f.dashRecharge = f.dashCharges >= T.dash.charges ? 0 : f.dashRecharge - T.dash.rechargeSec
    }
  }
  // [HEAT-2, HEAT-3]
  if (f.vent > 0) {
    f.vent -= dt
    if (f.vent <= 0) { f.vent = 0; f.heat = 0; f.heatIdle = 0; c.ev.push({ type: 'vented' }) }
    else f.heat = T.heat.max * (f.vent / T.heat.ventTime)
  } else {
    f.heatIdle += dt
    if (f.heatIdle >= T.heat.coolDelay) f.heat = Math.max(0, f.heat - T.heat.coolPerSec * dt)
  }
  f.gunCooldown = Math.max(f.gunCooldown - dt, -dt)
}

// ---------------------------------------------------------------- lock [LOCK]
function lockStage(c: Ctx, inp: PilotInput) {
  const f = c.s.frame
  if (f.lockId !== null && !findEnemy(c.s, f.lockId)) f.lockId = null
  if (!inp.lockCycle) return
  const cands = lockCandidates(c.s, inp.camYaw, inp.camPitch)
  let next: number | null
  const idx = f.lockId === null ? -1 : cands.indexOf(f.lockId)
  if (cands.length === 0) next = null
  else if (idx < 0) next = cands[0]
  else next = cands.length === 1 ? null : cands[(idx + 1) % cands.length]
  if (next !== f.lockId) { f.lockId = next; c.ev.push({ type: 'lock', id: next }) }
}

// ---------------------------------------------------------------- dash [DASH]
function dashStage(c: Ctx, inp: PilotInput) {
  const { s, T } = c
  const f = s.frame
  if (!inp.dash || f.dashCharges <= 0 || f.vent > 0 || f.dash) return // [ARCH-3] ignored, emits nothing
  const w = worldMove(inp)
  const len = Math.hypot(w.x, w.z)
  const dir = len > 1e-3 ? { x: w.x / len, z: w.z / len } : (() => { const b = fwd(f.yaw); return { x: -b.x, z: -b.z } })()
  f.dashCharges--
  f.dash = { t: 0, dir }
  f.invuln = Math.max(f.invuln, T.dash.invuln)
  f.melee = null // [DASH-4]
  s.stats.dashes++
  addHeat(c, T.dash.heat)
  c.ev.push({ type: 'dash', dir: { x: dir.x, z: dir.z } })
}

/** [IN-2] */
function worldMove(inp: PilotInput): { x: number; z: number } {
  const F = fwd(inp.camYaw), R = rgt(inp.camYaw)
  let x = inp.moveY * F.x + inp.moveX * R.x
  let z = inp.moveY * F.z + inp.moveX * R.z
  const len = Math.hypot(x, z)
  if (len > 1) { x /= len; z /= len }
  return { x, z }
}

// ---------------------------------------------------------------- melee [MEL]
function startMeleeStep(c: Ctx, step: 0 | 1 | 2) {
  const { s, T } = c
  const f = s.frame
  f.melee = { step, t: 0, queued: false, struck: false, targetId: pickLungeTarget(c) }
  if (step === 2) addHeat(c, T.melee.heat[2]) // [MEL-5]
  c.ev.push({ type: 'slash', step })
}

/** [MEL-2] */
function pickLungeTarget(c: Ctx): number | null {
  const { s, T } = c
  const f = s.frame
  const locked = findEnemy(s, f.lockId)
  if (locked && Math.hypot(locked.pos.x - f.pos.x, locked.pos.z - f.pos.z) <= T.melee.lungeRange) return locked.id
  const F = fwd(f.yaw)
  const cone = (T.melee.lungeConeDeg * PI) / 180
  let best: Enemy | null = null
  let bestD = Infinity
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    const dx = e.pos.x - f.pos.x, dz = e.pos.z - f.pos.z
    const d = Math.hypot(dx, dz)
    if (d > T.melee.lungeRange) continue
    const ang = d < EPS ? 0 : Math.acos(clamp((dx * F.x + dz * F.z) / d, -1, 1))
    if (ang > cone) continue
    if (d < bestD) { bestD = d; best = e }
  }
  return best ? best.id : null
}

function meleeStage(c: Ctx, inp: PilotInput) {
  const { s, T, dt } = c
  const f = s.frame
  if (inp.melee) {
    if (!f.melee) { if (!f.dash) startMeleeStep(c, 0) } // a dash is a commitment: the press is ignored [ARCH-3]
    else if (f.melee.step < 2 && f.melee.t >= T.melee.queueFrom) f.melee.queued = true // [MEL-4]
  }
  const m = f.melee
  if (!m) return
  m.t += dt
  if (!m.struck && m.t >= T.melee.hitAt[m.step]) { m.struck = true; meleeStrike(c, m.step) }
  if (m.t >= T.melee.stepTime[m.step]) {
    if (m.queued && m.step < 2) startMeleeStep(c, (m.step + 1) as 1 | 2)
    else f.melee = null
  }
}

/** [MEL-3] */
function meleeStrike(c: Ctx, step: 0 | 1 | 2) {
  const { s, T } = c
  const f = s.frame
  const F = fwd(f.yaw)
  const half = (T.melee.arcDeg * PI) / 360
  f.vel.x = 0 // the lunge ends at the hit moment: no sliding through the target
  f.vel.z = 0
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    const dx = e.pos.x - f.pos.x, dz = e.pos.z - f.pos.z
    const d = Math.hypot(dx, dz)
    if (d - e.radius > T.melee.range) continue
    const ang = d < EPS ? 0 : Math.acos(clamp((dx * F.x + dz * F.z) / d, -1, 1))
    if (ang > half) continue
    if (Math.abs(e.pos.y - f.pos.y) > T.melee.maxDy) continue
    s.stats.meleeHits++
    if (e.mode !== 'emerge' && d > EPS) {
      e.vel.x = (dx / d) * T.melee.knockback[step]
      e.vel.z = (dz / d) * T.melee.knockback[step]
    }
    damageEnemy(c, e, T.melee.damage[step], 'melee')
  }
}

function damageEnemy(c: Ctx, e: Enemy, amount: number, source: 'gun' | 'melee') {
  e.hp = Math.max(0, e.hp - amount)
  c.s.stats.damageDealt += amount
  if (e.hp <= 0) c.killedBy.set(e.id, source)
  c.ev.push({ type: 'hit', target: e.id, source, base: amount, final: amount, hpAfter: e.hp, pos: enemyCentre(e) })
}

// ---------------------------------------------------------------- gun [GUN]
function gunStage(c: Ctx, inp: PilotInput) {
  const { s, T } = c
  const f = s.frame
  const able = inp.fire && f.vent <= 0 && !f.melee
  f.firing = able
  if (!able) return
  const aim = aimPoint(c, inp)
  f.aimYaw = Math.atan2(aim.x - f.pos.x, aim.z - f.pos.z)
  if (f.gunCooldown > 0) return
  f.gunCooldown += T.gun.interval
  const R = rgt(f.yaw)
  const from: Vec3 = { x: f.pos.x + R.x * T.gun.muzzleRight, y: f.pos.y + T.gun.muzzleUp, z: f.pos.z + R.z * T.gun.muzzleRight }
  const dx = aim.x - from.x, dy = aim.y - from.y, dz = aim.z - from.z
  const len = Math.hypot(dx, dy, dz) || 1
  const id = s.nextId++
  s.projectiles.push({
    id, owner: 'frame', sourceId: 0, pos: from,
    vel: { x: (dx / len) * T.gun.speed, y: (dy / len) * T.gun.speed, z: (dz / len) * T.gun.speed },
    life: T.gun.range / T.gun.speed, radius: T.gun.radius, damage: T.gun.damage,
  })
  capProjectiles(c)
  s.stats.shots++
  c.ev.push({ type: 'shot', id, from: { ...from }, to: { x: from.x + (dx / len) * T.gun.range, y: from.y + (dy / len) * T.gun.range, z: from.z + (dz / len) * T.gun.range } })
  addHeat(c, T.gun.heat)
}

/** [GUN-3] lock target > assisted enemy near the camera ray > straight along the ray. */
function aimPoint(c: Ctx, inp: PilotInput): Vec3 {
  const { s, T } = c
  const locked = findEnemy(s, s.frame.lockId)
  if (locked) return enemyCentre(locked)
  const o = frameCentre(c)
  const d = camDir(inp.camYaw, inp.camPitch)
  const cone = (T.gun.assistConeDeg * PI) / 180
  let best: Enemy | null = null
  let bestAng = Infinity
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    const ec = enemyCentre(e)
    const vx = ec.x - o.x, vy = ec.y - o.y, vz = ec.z - o.z
    const len = Math.hypot(vx, vy, vz)
    if (len > T.gun.range) continue
    const ang = len < EPS ? 0 : Math.acos(clamp((vx * d.x + vy * d.y + vz * d.z) / len, -1, 1))
    if (ang <= cone && ang < bestAng) { bestAng = ang; best = e }
  }
  if (best) return enemyCentre(best)
  return { x: o.x + d.x * T.gun.range, y: o.y + d.y * T.gun.range, z: o.z + d.z * T.gun.range }
}

function capProjectiles(c: Ctx) {
  const over = c.s.projectiles.length - c.T.caps.projectiles
  if (over > 0) c.s.projectiles.splice(0, over) // the oldest is dropped [MIS-6]
}

// ---------------------------------------------------------------- frame movement [MOVE]
function moveFrame(c: Ctx, inp: PilotInput) {
  const { s, T, dt, M } = c
  const f = s.frame

  // MOVE-3 boost / gravity
  const wantBoost = inp.boost && f.vent <= 0
  if (f.dash) f.vel.y = 0
  else if (wantBoost) {
    if (f.pos.y < T.frame.hoverMax) f.vel.y = T.frame.boostClimb
    else { f.vel.y = 0; f.pos.y = T.frame.hoverMax }
  } else f.vel.y -= T.frame.gravity * dt
  if (wantBoost) addHeat(c, T.frame.boostHeatPerSec * dt)
  f.boosting = wantBoost && f.vent <= 0

  // horizontal velocity
  const wish = worldMove(inp)
  const moving = Math.hypot(wish.x, wish.z) > 1e-3
  const approach = 1 - Math.exp(-T.frame.moveAccel * dt)
  let faceYaw: number | null = null // set directly (lunge, melee)
  let wantYaw: number | null = null // turned toward at turnRate
  const m = f.melee
  if (f.dash) {
    f.vel.x = f.dash.dir.x * T.dash.speed
    f.vel.z = f.dash.dir.z * T.dash.speed
  } else if (m) {
    const t = findEnemy(s, m.targetId)
    if (t && !m.struck) {
      const dx = t.pos.x - f.pos.x, dz = t.pos.z - f.pos.z
      const d = Math.hypot(dx, dz)
      if (d > EPS) faceYaw = Math.atan2(dx, dz)
      if (d > T.melee.lungeStop) {
        const sp = Math.min(T.melee.lungeSpeed, (d - T.melee.lungeStop) / dt)
        f.vel.x = (dx / d) * sp
        f.vel.z = (dz / d) * sp
      } else { f.vel.x = 0; f.vel.z = 0 }
    } else { f.vel.x -= f.vel.x * approach; f.vel.z -= f.vel.z * approach } // stick ignored during a step [MEL-2]
  } else {
    let speed = T.frame.moveSpeed
    if (f.boosting) speed *= T.frame.boostSpeedScale
    if (f.firing) speed *= T.gun.moveScale
    if (f.vent > 0) speed *= T.heat.ventMoveScale
    f.vel.x += (wish.x * speed - f.vel.x) * approach
    f.vel.z += (wish.z * speed - f.vel.z) * approach
  }

  // MOVE-2 facing
  if (faceYaw === null && !m) {
    const locked = findEnemy(s, f.lockId)
    if (f.firing) wantYaw = f.aimYaw
    else if (locked) wantYaw = Math.atan2(locked.pos.x - f.pos.x, locked.pos.z - f.pos.z)
    else if (moving && !f.dash) wantYaw = Math.atan2(wish.x, wish.z)
  }
  if (faceYaw !== null) f.yaw = faceYaw
  else if (wantYaw !== null) f.yaw = turnToward(f.yaw, wantYaw, T.frame.turnRate * dt)

  // integrate
  f.pos.x += f.vel.x * dt
  f.pos.z += f.vel.z * dt
  if (!f.dash) f.pos.y += f.vel.y * dt
  if (f.pos.y <= 0) { f.pos.y = 0; if (f.vel.y < 0) f.vel.y = 0 }
  if (f.pos.y > T.frame.hoverMax) { f.pos.y = T.frame.hoverMax; f.vel.y = Math.min(f.vel.y, 0) }
  resolveCircle(f.pos, T.frame.radius, M) // [MOVE-4]
}

// ---------------------------------------------------------------- hits on the frame [DASH-3, PHASE]
function hitFrame(c: Ctx, source: 'burst' | 'bolt', base: number, attacker: Enemy | null, pos: Vec3) {
  const { s, T } = c
  const f = s.frame
  if (f.dash && f.dash.t <= T.phase.window && f.invuln > 0) { phaseStep(c, attacker); return }
  if (f.invuln > 0) { s.stats.dodges++; c.ev.push({ type: 'dodged', source }); return }
  f.hp = Math.max(0, f.hp - base)
  s.stats.damageTaken += base
  c.ev.push({ type: 'hit', target: 'frame', source, base, final: base, hpAfter: f.hp, pos: { ...pos } })
}

function phaseStep(c: Ctx, attacker: Enemy | null) {
  const { s, T, M } = c
  const f = s.frame
  const from: Vec3 = { ...f.pos }
  if (attacker) {
    let dx = attacker.pos.x - f.pos.x, dz = attacker.pos.z - f.pos.z
    let d = Math.hypot(dx, dz)
    if (d < EPS) { const b = fwd(f.yaw); dx = b.x; dz = b.z; d = 1 }
    f.pos.x = attacker.pos.x + (dx / d) * T.phase.behind
    f.pos.z = attacker.pos.z + (dz / d) * T.phase.behind
    resolveCircle(f.pos, T.frame.radius, M)
    f.yaw = Math.atan2(attacker.pos.x - f.pos.x, attacker.pos.z - f.pos.z)
  }
  f.dash = null
  f.vel.x = 0; f.vel.z = 0
  f.invuln = Math.max(f.invuln, T.phase.invulnSec)
  f.dashCharges = Math.min(T.dash.charges, f.dashCharges + T.phase.refundCharges)
  if (f.vent <= 0) f.heat = Math.max(0, f.heat - T.phase.heatVent)
  s.slowmo = T.phase.slowmoSec // restarts, does not stack [PHASE-3]
  s.stats.phaseSteps++
  c.ev.push({ type: 'phaseStep', from, to: { ...f.pos }, attackerId: attacker ? attacker.id : null })
}

// ---------------------------------------------------------------- enemies [SWM, SPR, LAN]
function spawnEnemy(c: Ctx, kind: EnemyKind) {
  const { s, T, M } = c
  const v = M.arena.vents[s.surge.spawned % M.arena.vents.length]
  const jit = T.mission.spawnJitter
  const jx = (rand(s) * 2 - 1) * jit
  const jz = (rand(s) * 2 - 1) * jit
  const kt = kind === 'spore' ? T.spore : T.lancer
  const e: Enemy = {
    id: s.nextId++, kind, pos: { x: v.x + jx, y: 0, z: v.z + jz }, vel: { x: 0, z: 0 },
    hp: kt.hp, hpMax: kt.hp, radius: kt.radius, mode: 'emerge', t: 0, attackIn: 0, strafe: 1,
  }
  if (kind === 'lancer') {
    e.strafe = rand(s) < 0.5 ? 1 : -1
    e.attackIn = T.lancer.attackInterval + rand(s) * T.lancer.attackJitter
  }
  resolveCircle(e.pos, e.radius, M)
  s.enemies.push(e)
  s.surge.spawned++
  c.ev.push({ type: 'spawn', id: e.id, kind, pos: { ...e.pos } })
}

function enemyStage(c: Ctx) {
  const { s, T, wdt } = c
  const f = s.frame
  for (const e of [...s.enemies]) {
    if (e.hp <= 0) continue // killed this tick: no burst, no shot [SPR-4]
    e.t += wdt
    if (e.mode === 'emerge') { // [SWM-1]
      if (e.t >= (e.kind === 'spore' ? T.spore.emergeSec : T.lancer.emergeSec)) { e.mode = e.kind === 'spore' ? 'chase' : 'hold'; e.t = 0 }
      continue
    }
    let mx = 0, mz = 0 // own movement velocity
    const dx = f.pos.x - e.pos.x, dz = f.pos.z - e.pos.z
    const d = Math.hypot(dx, dz)
    const ux = d > EPS ? dx / d : 0, uz = d > EPS ? dz / d : 0
    if (e.kind === 'spore') sporeAi(c, e, ux, uz, (v) => { mx = v.x; mz = v.z })
    else lancerAi(c, e, d, ux, uz, (v) => { mx = v.x; mz = v.z })
    e.pos.x += (mx + e.vel.x) * wdt
    e.pos.z += (mz + e.vel.z) * wdt
    const decay = Math.exp(-T.frame.moveAccel * wdt) // knockback fades at the frame's accel rate
    e.vel.x *= decay
    e.vel.z *= decay
  }
}

function sporeAi(c: Ctx, e: Enemy, ux: number, uz: number, move: (v: { x: number; z: number }) => void) {
  const { s, T } = c
  const f = s.frame
  if (e.mode === 'chase') {
    move({ x: ux * T.spore.speed, z: uz * T.spore.speed })
    const fc = frameCentre(c), ec = enemyCentre(e)
    if (Math.hypot(fc.x - ec.x, fc.y - ec.y, fc.z - ec.z) <= T.spore.triggerRange) { e.mode = 'windup'; e.t = 0 } // [SPR-3]
  } else if (e.mode === 'windup' && e.t >= T.spore.windupSec) {
    const fc = frameCentre(c), ec = enemyCentre(e)
    const reach = Math.hypot(fc.x - ec.x, fc.y - ec.y, fc.z - ec.z) <= T.spore.blastRadius
    c.ev.push({ type: 'burst', id: e.id, pos: ec })
    e.hp = 0
    c.burst.add(e.id)
    if (reach) hitFrame(c, 'burst', T.spore.blastDamage, e, f.pos) // [SPR-4]
  }
}

function lancerAi(c: Ctx, e: Enemy, d: number, ux: number, uz: number, move: (v: { x: number; z: number }) => void) {
  const { s, T, wdt } = c
  if (e.mode === 'hold') {
    let radial = 0
    if (d > T.lancer.preferredRange + T.lancer.rangeBand) radial = T.lancer.speed
    else if (d < T.lancer.preferredRange - T.lancer.rangeBand) radial = -T.lancer.speed
    const sx = -uz * e.strafe * T.lancer.strafeSpeed, sz = ux * e.strafe * T.lancer.strafeSpeed
    move({ x: ux * radial + sx, z: uz * radial + sz })
    e.attackIn -= wdt
    if (e.attackIn <= 0) { e.mode = 'windup'; e.t = 0 } // [LAN-3]
  } else if (e.mode === 'windup' && e.t >= T.lancer.windupSec) {
    const from: Vec3 = { x: e.pos.x, y: e.pos.y + T.lancer.aimHeight, z: e.pos.z }
    const to = frameCentre(c)
    const vx = to.x - from.x, vy = to.y - from.y, vz = to.z - from.z
    const len = Math.hypot(vx, vy, vz) || 1
    const id = s.nextId++
    s.projectiles.push({
      id, owner: 'enemy', sourceId: e.id, pos: from,
      vel: { x: (vx / len) * T.lancer.boltSpeed, y: (vy / len) * T.lancer.boltSpeed, z: (vz / len) * T.lancer.boltSpeed },
      life: T.lancer.boltLife, radius: T.lancer.boltRadius, damage: T.lancer.boltDamage,
    })
    capProjectiles(c)
    c.ev.push({ type: 'boltFired', id, from: { ...from } })
    e.strafe = e.strafe === 1 ? -1 : 1
    e.attackIn = T.lancer.attackInterval + rand(s) * T.lancer.attackJitter
    e.mode = 'hold'
    e.t = 0
  }
}

/** [SWM-2] Enemies push apart, out of pillars and out of the frame; the frame is never pushed. */
function separationStage(c: Ctx) {
  const { s, T, M } = c
  const f = s.frame
  const en = s.enemies
  for (let i = 0; i < en.length; i++) {
    for (let j = i + 1; j < en.length; j++) {
      const a = en[i], b = en[j]
      let dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z
      const d0 = Math.hypot(dx, dz)
      const min = a.radius + b.radius
      if (d0 >= min) continue
      let d = d0
      if (d0 < EPS) { dx = 1; dz = 0; d = 1 } // exactly stacked: split along +x
      const push = (min - d0) / 2
      a.pos.x -= (dx / d) * push; a.pos.z -= (dz / d) * push
      b.pos.x += (dx / d) * push; b.pos.z += (dz / d) * push
    }
  }
  for (const e of en) {
    if (f.pos.y <= e.pos.y + e.radius * 2) { // a hovering frame does not shove what is below it
      const dx = e.pos.x - f.pos.x, dz = e.pos.z - f.pos.z
      const d = Math.hypot(dx, dz), min = T.frame.radius + e.radius
      if (d < min) {
        if (d < EPS) { e.pos.x = f.pos.x + min; e.pos.z = f.pos.z } else { e.pos.x = f.pos.x + (dx / d) * min; e.pos.z = f.pos.z + (dz / d) * min }
      }
    }
    resolveCircle(e.pos, e.radius, M)
  }
}

// ---------------------------------------------------------------- projectiles [GUN-4, LAN-4]
/** First t in [0,1] where the segment p0 + t*d touches a sphere, or -1. */
function segSphere(p0: Vec3, d: Vec3, ctr: Vec3, r: number): number {
  const fx = p0.x - ctr.x, fy = p0.y - ctr.y, fz = p0.z - ctr.z
  const c0 = fx * fx + fy * fy + fz * fz - r * r
  if (c0 <= 0) return 0
  const a = d.x * d.x + d.y * d.y + d.z * d.z
  const b = fx * d.x + fy * d.y + fz * d.z
  if (a < EPS) return -1
  const disc = b * b - a * c0
  if (disc < 0) return -1
  const t = (-b - Math.sqrt(disc)) / a
  return t >= 0 && t <= 1 ? t : -1
}

/** First t in [0,1] where the segment is inside a pillar cylinder (0..h), or -1. */
function segPillar(p0: Vec3, d: Vec3, p: { x: number; z: number; r: number; h: number }): number {
  const fx = p0.x - p.x, fz = p0.z - p.z
  const inY = (t: number) => { const y = p0.y + d.y * t; return y >= 0 && y <= p.h }
  const c0 = fx * fx + fz * fz - p.r * p.r
  if (c0 <= 0 && inY(0)) return 0
  const a = d.x * d.x + d.z * d.z
  if (a < EPS) return -1
  const b = fx * d.x + fz * d.z
  const disc = b * b - a * c0
  if (disc < 0) return -1
  const sq = Math.sqrt(disc)
  const t1 = (-b - sq) / a, t2 = (-b + sq) / a
  if (t1 >= 0 && t1 <= 1 && inY(t1)) return t1
  if (t2 >= 0 && t2 <= 1 && t1 < 0 && inY(t2)) return t2
  return -1
}

function projectileStage(c: Ctx) {
  const { s, T, M } = c
  const keep: Projectile[] = []
  for (const p of s.projectiles) {
    const pdt = p.owner === 'frame' ? c.dt : c.wdt // enemy bolts feel slow motion [PHASE-3]
    const d: Vec3 = { x: p.vel.x * pdt, y: p.vel.y * pdt, z: p.vel.z * pdt }
    let tWall = 2
    for (const pl of M.arena.pillars) {
      const t = segPillar(p.pos, d, pl)
      if (t >= 0 && t < tWall) tWall = t
    }
    let removed = false
    if (p.owner === 'frame') {
      let tHit = 2
      let target: Enemy | null = null
      for (const e of s.enemies) {
        if (e.hp <= 0) continue
        const t = segSphere(p.pos, d, enemyCentre(e), e.radius + p.radius)
        if (t >= 0 && t < tHit) { tHit = t; target = e }
      }
      if (target && tHit <= tWall) {
        s.stats.shotHits++
        damageEnemy(c, target, p.damage, 'gun')
        removed = true
      } else if (tWall <= 1) removed = true
    } else {
      const t = segSphere(p.pos, d, frameCentre(c), T.frame.hitRadius + p.radius)
      if (t >= 0 && t <= tWall) {
        hitFrame(c, 'bolt', p.damage, findEnemyAny(s, p.sourceId), p.pos)
        removed = true
      } else if (tWall <= 1) removed = true
    }
    if (!removed) {
      p.pos.x += d.x; p.pos.y += d.y; p.pos.z += d.z
      p.life -= pdt
      if (p.life <= 0 || p.pos.y < 0 || Math.hypot(p.pos.x, p.pos.z) > M.arena.radius) removed = true
    }
    if (!removed) keep.push(p)
  }
  s.projectiles = keep
}

const findEnemyAny = (s: GameState, id: number): Enemy | null => s.enemies.find((e) => e.id === id && e.hp > 0) ?? null

// ---------------------------------------------------------------- deaths [SWM-3]
function deathStage(c: Ctx) {
  const { s } = c
  const alive: Enemy[] = []
  for (const e of s.enemies) {
    if (e.hp > 0) { alive.push(e); continue }
    if (!c.burst.has(e.id)) {
      s.stats.kills++
      c.ev.push({ type: 'kill', id: e.id, kind: e.kind, source: c.killedBy.get(e.id) ?? 'gun', pos: enemyCentre(e) })
    }
    if (s.frame.lockId === e.id) { s.frame.lockId = null; c.ev.push({ type: 'lock', id: null }) } // [LOCK-2]
  }
  s.enemies = alive
}

// ---------------------------------------------------------------- surges [MIS]
function surgeStage(c: Ctx) {
  const { s, T, M, wdt } = c
  const sg = s.surge
  const last = M.surges.length - 1
  if (sg.delay >= 0) {
    sg.delay -= wdt
    if (sg.delay > 0 || sg.index >= last) return
    sg.index++
    const def = M.surges[sg.index]
    sg.queue = [...Array<EnemyKind>(def.spores).fill('spore'), ...Array<EnemyKind>(def.lancers).fill('lancer')] // Lancers after Spores
    sg.spawnTimer = 0
    sg.delay = -1
    c.ev.push({ type: 'surge', index: sg.index, of: M.surges.length })
  }
  if (sg.queue.length > 0) {
    sg.spawnTimer -= wdt
    while (sg.queue.length > 0 && sg.spawnTimer <= 0 && s.enemies.length < T.caps.enemies) {
      spawnEnemy(c, sg.queue.shift() as EnemyKind)
      sg.spawnTimer += T.mission.spawnInterval
    }
    if (sg.queue.length > 0 && sg.spawnTimer < 0) sg.spawnTimer = 0 // spawning waits at the cap
  } else if (s.enemies.length === 0 && sg.index < last) {
    sg.delay = T.mission.surgeDelay // [MIS-2]
  }
}

function outcomeStage(c: Ctx) {
  const { s, M } = c
  if (s.frame.hp <= 0) { s.frame.hp = 0; s.status = 'lost'; c.ev.push({ type: 'missionFailed' }); return }
  const sg = s.surge
  if (sg.index === M.surges.length - 1 && sg.delay < 0 && sg.queue.length === 0 && s.enemies.length === 0) {
    s.status = 'won'
    c.ev.push({ type: 'missionComplete' })
  }
}
