// The pure game engine. Spec: docs/spec/10-rules.md sections 0-15. Every number comes from tuning.json / missions.json.
// Tick order (M2): sanitise -> frame timers (invuln, dash, heat, cooldowns, Overdrive-scaled dash recharge) -> lock
// -> Overdrive (timer, end, start, Break) -> dash -> skills (Wing Storm / Blade Rush) -> melee -> beam cannons
// -> rifle -> missile grids (paint / fire / reload) -> Overdrive arsenal (free volley + beam) -> drones (Pike, Aegis)
// -> frame movement -> enemies -> separation -> projectiles (rounds, bolts, missiles, pike shots) -> deaths
// -> surge/spawn -> win/lose -> tick++.
// Every point of damage the frame deals goes through dealDamage (Overdrive scale, damageDealt, gauge, kill source).
import type {
  DroneKind, Enemy, EnemyKind, FrameSource, GameEvent, GameState, MissionData, PilotInput, Projectile, Setup, StepResult, Tuning, Vec3,
} from './types.ts'
import { rand, seedRng } from './rng.ts'
import { getMission, resolveTuning } from './tuning.ts'
import { camDir, lockCandidates, rushTarget } from './query.ts'

const PI = Math.PI
const EPS = 1e-6

interface Ctx {
  s: GameState
  T: Tuning
  M: MissionData
  ev: GameEvent[]
  dt: number // frame time
  wdt: number // world time (slowed by a Phase Step) [PHASE-3]
  killedBy: Map<number, FrameSource>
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

function sanitiseVec(v: unknown): Vec3 | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
  return ok(r.x) && ok(r.y) && ok(r.z) ? { x: r.x, y: r.y, z: r.z } : null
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
    beam: r.beam === true, missiles: r.missiles === true, overdrive: r.overdrive === true, skill1: r.skill1 === true, skill2: r.skill2 === true,
    aimFrom: sanitiseVec(r.aimFrom),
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
  if (f.vent > 0 || amount <= 0 || f.odLeft > 0) return // Overdrive: heat does not rise [OVD-3]
  f.heat = Math.min(c.T.heat.max, f.heat + amount)
  f.heatIdle = 0
  if (f.heat >= c.T.heat.max) {
    f.vent = c.T.heat.ventTime
    c.s.stats.overheats++
    c.ev.push({ type: 'overheat' })
  }
}

// ---------------------------------------------------------------- creation
const DRONE_KINDS: readonly string[] = ['pike', 'aegis']

/** [DRN-1] Unknown kinds and duplicates are dropped, extra slots are cut, a missing loadout is the default. Never throws. */
export function sanitiseLoadout(raw: unknown, slots: number): DroneKind[] {
  const drones = raw && typeof raw === 'object' ? (raw as { drones?: unknown }).drones : undefined
  if (!Array.isArray(drones)) return ['pike', 'aegis']
  const out: DroneKind[] = []
  for (const k of drones) if (typeof k === 'string' && DRONE_KINDS.includes(k) && !out.includes(k as DroneKind) && out.length < slots) out.push(k as DroneKind)
  return out
}

export function createGame(setup: Setup): GameState {
  const M = getMission(setup.missionId)
  const stored: Setup = JSON.parse(JSON.stringify(setup)) // plain JSON, no undefined [ARCH-6]
  const T = resolveTuning(stored)
  stored.loadout = { drones: sanitiseLoadout(stored.loadout, T.drones.slots) } // [DRN-1, DRN-6]
  const st = M.arena.playerStart
  return {
    v: 3,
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
      od: 0, odLeft: 0, odT: 0, odMissileIn: 0, odBeamIn: 0,
      arc: 0, skill: null,
      beamCharge: 0, beamCooldown: 0, beamHeld: false,
      missilesHeld: false, painted: [], paintIn: 0, missileAmmo: T.missiles.ammo, missileReload: 0,
      shieldFor: 0,
      gait: 'stand', legYaw: st.yaw, spool: 0, takeoff: 0, landLag: 0, pivot: false,
    },
    drones: (stored.loadout.drones as DroneKind[]).map((kind) => ({ kind, cd: 0 })),
    enemies: [],
    projectiles: [],
    surge: { index: -1, queue: [], spawnTimer: 0, delay: T.mission.firstSurgeDelay, spawned: 0 },
    slowmo: 0,
    stats: { kills: 0, shots: 0, shotHits: 0, meleeHits: 0, dashes: 0, dodges: 0, phaseSteps: 0, overheats: 0, damageTaken: 0, damageDealt: 0,
      overdrives: 0, breaks: 0, beams: 0, beamHits: 0, missiles: 0, missileHits: 0, pikeShots: 0, shielded: 0, storms: 0, rushes: 0, swings: 0,
    },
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
  overdriveStage(c, inp)
  dashStage(c, inp)
  skillStage(c, inp)
  meleeStage(c, inp)
  beamStage(c, inp)
  gunStage(c, inp)
  missileStage(c, inp)
  arsenalStage(c, inp)
  droneStage(c, inp)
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
    if (f.dash.t >= T.dash.time) { // [DASH-5] the burst ends; part of its speed carries into a skate or a skid
      f.vel.x = f.dash.dir.x * T.dash.speed * T.dash.carry
      f.vel.z = f.dash.dir.z * T.dash.speed * T.dash.carry
      f.dash = null
    }
  }
  f.landLag = Math.max(0, f.landLag - dt)
  // [DASH-1] recharge while below the maximum
  if (f.dashCharges >= T.dash.charges) f.dashRecharge = 0
  else {
    f.dashRecharge += dt * (f.odLeft > 0 ? T.overdrive.dashRechargeScale : 1) // [OVD-3]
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
  f.beamCooldown = Math.max(0, f.beamCooldown - dt)
  f.shieldFor = Math.max(0, f.shieldFor - dt)
  // [MSL-4] one round back every reloadSec while the missile button is not held
  if (f.missileAmmo >= T.missiles.ammo) f.missileReload = 0
  else if (!f.missilesHeld) {
    f.missileReload += dt
    if (f.missileReload >= T.missiles.reloadSec) {
      f.missileAmmo++
      f.missileReload = f.missileAmmo >= T.missiles.ammo ? 0 : f.missileReload - T.missiles.reloadSec
    }
  }
}

// ---------------------------------------------------------------- lock [LOCK]
function lockStage(c: Ctx, inp: PilotInput) {
  const f = c.s.frame
  if (f.lockId !== null && !findEnemy(c.s, f.lockId)) f.lockId = null
  if (!inp.lockCycle) return
  const cands = lockCandidates(c.s, inp.camYaw, inp.camPitch, inp.aimFrom)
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
  if (!inp.dash || f.dashCharges <= 0 || f.vent > 0 || f.skill) return // [ARCH-3] ignored, emits nothing
  if (f.dash && f.dash.t < T.dash.chainFrom) return // [DASH-2] a quick boost chains only after chainFrom
  const w = worldMove(inp)
  const len = Math.hypot(w.x, w.z)
  const dir = len > 1e-3 ? { x: w.x / len, z: w.z / len } : (() => { const b = fwd(f.yaw); return { x: -b.x, z: -b.z } })()
  f.dashCharges--
  f.dash = { t: 0, dir }
  f.invuln = Math.max(f.invuln, T.dash.invuln)
  f.melee = null // [DASH-4]
  f.landLag = 0 // [MOVE-7] a quick boost cancels the landing
  f.spool = T.frame.skateSpool // [MOVE-5] the boosters are lit: it comes out of the burst skating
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
  s.stats.swings++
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
    if (!f.melee) { if (!f.dash && !f.skill) startMeleeStep(c, 0) } // a dash is a commitment: the press is ignored [ARCH-3]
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
  const struck: { id: number; pos: Vec3 }[] = []
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    const dx = e.pos.x - f.pos.x, dz = e.pos.z - f.pos.z
    const d = Math.hypot(dx, dz)
    if (d - e.radius > T.melee.range) continue
    const ang = d < EPS ? 0 : Math.acos(clamp((dx * F.x + dz * F.z) / d, -1, 1))
    if (ang > half) continue
    if (Math.abs(e.pos.y - f.pos.y) > T.melee.maxDy) continue
    s.stats.meleeHits++
    addArc(c, T.arc.perMeleeHit) // [ARC-1]
    if (e.mode !== 'emerge' && d > EPS) {
      e.vel.x = (dx / d) * T.melee.knockback[step]
      e.vel.z = (dz / d) * T.melee.knockback[step]
    }
    struck.push({ id: e.id, pos: enemyCentre(e) })
    dealDamage(c, e, T.melee.damage[step], 'melee')
  }
  c.ev.push({ type: 'strike', step, pos: { ...f.pos }, yaw: f.yaw, hits: struck }) // [MEL-3]
}

/** Every point of damage the frame deals. [OVD-1, OVD-3, OVD-7] */
function dealDamage(c: Ctx, e: Enemy, amount: number, source: FrameSource) {
  const f = c.s.frame
  const running = f.odLeft > 0
  const final = source !== 'break' && running ? amount * c.T.overdrive.damageScale : amount
  e.hp = Math.max(0, e.hp - final)
  c.s.stats.damageDealt += final
  if (source !== 'break' && !running) f.od = Math.min(c.T.overdrive.max, f.od + c.T.overdrive.perDamage * final) // [OVD-1]
  if (e.hp <= 0 && !c.killedBy.has(e.id)) c.killedBy.set(e.id, source)
  c.ev.push({ type: 'hit', target: e.id, source, base: amount, final, hpAfter: e.hp, pos: enemyCentre(e) })
}

/** [ARC-1] Arc gains are multiplied in Overdrive. */
function addArc(c: Ctx, amount: number) {
  const f = c.s.frame
  f.arc = Math.min(c.T.arc.max, f.arc + amount * (f.odLeft > 0 ? c.T.overdrive.arcScale : 1))
}

// ---------------------------------------------------------------- gun [GUN]
function gunStage(c: Ctx, inp: PilotInput) {
  const { s, T } = c
  const f = s.frame
  const able = inp.fire && f.vent <= 0 && !f.melee && !f.skill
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
    id, kind: 'round', targetId: null, owner: 'frame', sourceId: 0, pos: from,
    vel: { x: (dx / len) * T.gun.speed, y: (dy / len) * T.gun.speed, z: (dz / len) * T.gun.speed },
    life: T.gun.range / T.gun.speed, radius: T.gun.radius, damage: T.gun.damage,
  })
  capProjectiles(c)
  s.stats.shots++
  c.ev.push({ type: 'shot', id, from: { ...from }, to: { x: from.x + (dx / len) * T.gun.range, y: from.y + (dy / len) * T.gun.range, z: from.z + (dz / len) * T.gun.range } })
  addHeat(c, T.gun.heat)
}

/** [GUN-3] lock target > assisted enemy near the crosshair ray > first thing the ray touches beyond the frame > ray end. */
function aimPoint(c: Ctx, inp: PilotInput): Vec3 {
  const { s, T } = c
  const locked = findEnemy(s, s.frame.lockId)
  if (locked) return enemyCentre(locked)
  const fc = frameCentre(c)
  const o = inp.aimFrom ?? fc
  const d = camDir(inp.camYaw, inp.camPitch)
  const cone = (T.gun.assistConeDeg * PI) / 180
  let best: Enemy | null = null
  let bestAng = Infinity
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    const ec = enemyCentre(e)
    if (Math.hypot(ec.x - fc.x, ec.y - fc.y, ec.z - fc.z) > T.gun.range) continue
    const vx = ec.x - o.x, vy = ec.y - o.y, vz = ec.z - o.z
    const len = Math.hypot(vx, vy, vz)
    const ang = len < EPS ? 0 : Math.acos(clamp((vx * d.x + vy * d.y + vz * d.z) / len, -1, 1))
    if (ang <= cone && ang < bestAng) { bestAng = ang; best = e }
  }
  if (best) return enemyCentre(best)
  // the ray from the point level with the frame (hits nearer the camera are ignored) for gun.range
  const tf = Math.max(0, (fc.x - o.x) * d.x + (fc.y - o.y) * d.y + (fc.z - o.z) * d.z)
  const p0: Vec3 = { x: o.x + d.x * tf, y: o.y + d.y * tf, z: o.z + d.z * tf }
  const seg: Vec3 = { x: d.x * T.gun.range, y: d.y * T.gun.range, z: d.z * T.gun.range }
  let tBest = 1
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    const t = segSphere(p0, seg, enemyCentre(e), e.radius)
    if (t >= 0 && t < tBest) tBest = t
  }
  for (const pl of c.M.arena.pillars) {
    const t = segPillar(p0, seg, pl)
    if (t >= 0 && t < tBest) tBest = t
  }
  if (seg.y < 0 && p0.y > 0) tBest = Math.min(tBest, p0.y / -seg.y)
  return { x: p0.x + seg.x * tBest, y: p0.y + seg.y * tBest, z: p0.z + seg.z * tBest }
}

function capProjectiles(c: Ctx) {
  const over = c.s.projectiles.length - c.T.caps.projectiles
  if (over > 0) c.s.projectiles.splice(0, over) // the oldest is dropped [MIS-6]
}

// ---------------------------------------------------------------- frame movement [MOVE]
const DEG = PI / 180

function moveFrame(c: Ctx, inp: PilotInput) {
  const { s, T, dt, M } = c
  const f = s.frame
  const F = T.frame
  const grounded = f.pos.y <= 0

  // MOVE-3 boost: a squat on the ground first, then the climb; gravity otherwise
  const wantBoost = inp.boost && f.vent <= 0 && !f.skill
  if (!wantBoost) { f.boosting = false; f.takeoff = 0 }
  else if (!f.boosting) {
    if (f.takeoff > 0) {
      f.takeoff = Math.max(0, f.takeoff - dt)
      if (f.takeoff <= 1e-9) { f.takeoff = 0; f.boosting = true }
    } else if (grounded && !f.dash) {
      f.landLag = 0 // [MOVE-7] boosting cancels the landing
      c.ev.push({ type: 'takeoff', pos: { ...f.pos } })
      if (F.takeoffSec > 0) f.takeoff = F.takeoffSec
      else f.boosting = true
    } else f.boosting = true // already in the air (or in a quick boost): climb at once
  }
  if (f.dash) f.vel.y = 0
  else if (f.boosting) {
    if (f.pos.y < F.hoverMax) f.vel.y = F.boostClimb
    else { f.vel.y = 0; f.pos.y = F.hoverMax }
  } else if (grounded) f.vel.y = Math.min(0, f.vel.y)
  else f.vel.y -= F.gravity * dt
  if (f.boosting) addHeat(c, F.boostHeatPerSec * dt)

  // horizontal velocity
  const wish = worldMove(inp)
  const wl = Math.hypot(wish.x, wish.z)
  const moving = wl > 1e-3
  const m = f.melee
  // MOVE-5 the skate spool: a held stick on the ground lights the leg boosters after skateSpool
  if (f.vent > 0 || m || f.skill || (grounded && wl < 0.6)) f.spool = 0
  else if (grounded) f.spool = Math.min(F.skateSpool, f.spool + dt)
  let faceYaw: number | null = null // set directly (lunge, melee)
  let wantYaw: number | null = null // turned toward at turnRate
  const hs = Math.hypot(f.vel.x, f.vel.z)
  if (f.dash) {
    f.vel.x = f.dash.dir.x * T.dash.speed
    f.vel.z = f.dash.dir.z * T.dash.speed
    f.gait = 'dash'
  } else if (f.skill) {
    f.gait = 'stand'
    if (f.skill.kind === 'storm') { f.vel.x = 0; f.vel.z = 0 } // cannot move during the spin [ARC-2]
    else {
      const t = findEnemy(s, f.skill.targetId)
      if (t) {
        const dx = t.pos.x - f.pos.x, dz = t.pos.z - f.pos.z
        const d = Math.hypot(dx, dz)
        if (d > EPS) faceYaw = Math.atan2(dx, dz)
        const sp = Math.min(T.arc.rushSpeed, Math.max(0, d - T.melee.lungeStop) / dt)
        f.vel.x = d > EPS ? (dx / d) * sp : 0
        f.vel.z = d > EPS ? (dz / d) * sp : 0
        f.gait = 'dash'
      } else { f.vel.x = 0; f.vel.z = 0 }
    }
  } else if (m) {
    f.gait = 'stand'
    const t = findEnemy(s, m.targetId)
    if (t && !m.struck) {
      const dx = t.pos.x - f.pos.x, dz = t.pos.z - f.pos.z
      const d = Math.hypot(dx, dz)
      if (d > EPS) faceYaw = Math.atan2(dx, dz)
      if (d > T.melee.lungeStop) {
        const sp = Math.min(T.melee.lungeSpeed, (d - T.melee.lungeStop) / dt)
        f.vel.x = (dx / d) * sp
        f.vel.z = (dz / d) * sp
        f.gait = 'dash'
      } else { f.vel.x = 0; f.vel.z = 0 }
    } else { // stick ignored during a step [MEL-2]
      const approach = 1 - Math.exp(-F.moveAccel * dt)
      f.vel.x -= f.vel.x * approach; f.vel.z -= f.vel.z * approach
    }
  } else {
    let speed = F.moveSpeed
    if (f.boosting) speed *= F.boostSpeedScale
    if (f.firing) speed *= T.gun.moveScale
    if (f.vent > 0) speed *= T.heat.ventMoveScale
    if (f.beamCharge > 0) speed *= T.beam.moveScale // [BEAM-1]
    if (f.odLeft > 0) speed *= T.overdrive.speedScale // [OVD-3]
    const brakeTo = (rate: number) => { // slow along the current heading
      const n = Math.max(0, hs - rate * dt)
      const k = hs > EPS ? n / hs : 0
      f.vel.x *= k; f.vel.z *= k
    }
    const fast = hs > F.walkSpeed + 1
    const off = moving && hs > EPS ? Math.acos(clamp((f.vel.x * wish.x + f.vel.z * wish.z) / (hs * wl), -1, 1)) : 0
    if (f.landLag > 0) { brakeTo(F.brakeDecel); f.gait = 'land' } // MOVE-7
    else if (!grounded) { // MOVE-6 air: heavy, slow to change
      const k = 1 - Math.exp(-F.airAccel * dt)
      f.vel.x += (wish.x * speed - f.vel.x) * k
      f.vel.z += (wish.z * speed - f.vel.z) * k
      f.gait = 'air'
    } else if (fast && (!moving || off > F.brakeAngleDeg * DEG)) { brakeTo(F.brakeDecel); f.gait = 'brake' } // MOVE-5 skid
    else if (f.spool >= F.skateSpool && moving) { // MOVE-5 skate: the heading swings round at skateTurn, speed builds slowly
      const target = speed * Math.min(1, wl)
      let h = hs > 0.5 ? Math.atan2(f.vel.x, f.vel.z) : Math.atan2(wish.x, wish.z)
      h = turnToward(h, Math.atan2(wish.x, wish.z), F.skateTurn * dt)
      let n = hs + (target - hs) * (1 - Math.exp(-F.skateAccel * dt))
      if (hs < Math.min(F.walkSpeed, target)) n = Math.max(n, hs + (Math.min(F.walkSpeed, target) - hs) * (1 - Math.exp(-F.moveAccel * dt))) // never slower off the mark than a walk
      f.vel.x = Math.sin(h) * n
      f.vel.z = Math.cos(h) * n
      f.gait = 'skate'
    } else { // MOVE-1 walk
      const k = 1 - Math.exp(-F.moveAccel * dt)
      const sp = Math.min(F.walkSpeed, speed)
      f.vel.x += (wish.x * sp - f.vel.x) * k
      f.vel.z += (wish.z * sp - f.vel.z) * k
      f.gait = Math.hypot(f.vel.x, f.vel.z) > 0.8 ? 'walk' : 'stand'
    }
  }

  // MOVE-2 torso facing
  if (faceYaw === null && !m && !f.skill) {
    const locked = findEnemy(s, f.lockId)
    if (f.firing) wantYaw = f.aimYaw
    else if (locked) wantYaw = Math.atan2(locked.pos.x - f.pos.x, locked.pos.z - f.pos.z)
    else if (moving && !f.dash) wantYaw = Math.atan2(wish.x, wish.z)
  }
  if (faceYaw !== null) f.yaw = faceYaw
  else if (wantYaw !== null) f.yaw = turnToward(f.yaw, wantYaw, F.turnRate * dt)

  // MOVE-8 legs: along the travel on the ground (backwards when that is nearer the torso), else under the torso
  const ns = Math.hypot(f.vel.x, f.vel.z)
  let legWant: number | null = null
  if (f.dash) f.pivot = false // the legs hold through a quick boost: the frame is thrown sideways or back, not turned
  else if (grounded && ns > 1.5) {
    f.pivot = false
    legWant = Math.atan2(f.vel.x, f.vel.z)
    if (Math.abs(wrapPi(legWant - f.yaw)) > 120 * DEG) legWant = wrapPi(legWant + PI) // backing off
  } else if (!grounded) { f.pivot = false; legWant = f.yaw }
  else {
    const tw = Math.abs(wrapPi(f.yaw - f.legYaw))
    if (tw > F.twistMaxDeg * DEG) f.pivot = true // past twistMax the legs step all the way round
    else if (tw < 2 * DEG) f.pivot = false
    if (f.pivot) legWant = f.yaw
  }
  if (legWant !== null) f.legYaw = wrapPi(turnToward(f.legYaw, legWant, F.legTurn * dt))
  const twist = wrapPi(f.yaw - f.legYaw), lim = PI / 2 + 20 * DEG
  if (Math.abs(twist) > lim) f.legYaw = wrapPi(f.yaw - Math.sign(twist) * lim) // never past 110 degrees

  // integrate
  f.pos.x += f.vel.x * dt
  f.pos.z += f.vel.z * dt
  if (!f.dash) f.pos.y += f.vel.y * dt
  if (f.pos.y <= 0) {
    const fall = -f.vel.y
    f.pos.y = 0
    if (f.vel.y < 0) f.vel.y = 0
    if (!grounded && fall >= F.landMinFall) { // MOVE-7 landing
      const strength = clamp(fall / Math.sqrt(2 * F.gravity * F.hoverMax), 0, 1)
      f.landLag = F.landLagSec * strength
      c.ev.push({ type: 'land', pos: { ...f.pos }, strength })
    }
  }
  if (f.pos.y > F.hoverMax) { f.pos.y = F.hoverMax; f.vel.y = Math.min(f.vel.y, 0) }
  resolveCircle(f.pos, F.radius, M) // [MOVE-4]
}

// ---------------------------------------------------------------- Overdrive [OVD]
function endOverdrive(c: Ctx, broken: boolean) {
  const f = c.s.frame
  f.odLeft = 0; f.odT = 0; f.odMissileIn = 0; f.odBeamIn = 0
  c.ev.push({ type: 'overdriveEnd', broken })
}

function overdriveStage(c: Ctx, inp: PilotInput) {
  const { s, T, dt } = c
  const f = s.frame
  if (f.odLeft > 0) { // frame time: slow motion does not stretch it [OVD-2]
    f.odT += dt
    f.odLeft -= dt
    if (f.odLeft <= 1e-9) endOverdrive(c, false) // [OVD-6]
  }
  if (!inp.overdrive) return
  if (f.odLeft <= 0) {
    if (f.od < T.overdrive.max) return
    if (f.vent > 0) { f.vent = 0; c.ev.push({ type: 'vented' }) } // [OVD-2]
    f.heat = 0; f.heatIdle = 0
    f.od = 0
    f.odLeft = T.overdrive.duration; f.odT = 0
    // the arsenal stage counts down on this same tick, so the first shots come a full interval after the start
    f.odMissileIn = T.overdrive.missileEvery + dt; f.odBeamIn = T.overdrive.beamEvery + dt
    s.stats.overdrives++
    c.ev.push({ type: 'overdriveStart' })
  } else if (f.odT >= T.overdrive.breakMinSec - 1e-9) {
    overdriveBreak(c, inp)
  }
}

/** [OVD-5, DRN-5] */
function overdriveBreak(c: Ctx, inp: PilotInput) {
  const { s, T } = c
  const f = s.frame
  const damage = T.overdrive.breakBase + T.overdrive.breakPerSec * Math.floor(f.odLeft + 1e-9)
  const fc = frameCentre(c)
  f.odLeft = 0
  s.stats.breaks++
  c.ev.push({ type: 'overdriveBreak', pos: { ...fc }, radius: T.overdrive.breakRadius, damage })
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    const ec = enemyCentre(e)
    if (Math.hypot(ec.x - fc.x, ec.y - fc.y, ec.z - fc.z) > T.overdrive.breakRadius) continue
    const dx = e.pos.x - f.pos.x, dz = e.pos.z - f.pos.z
    const d = Math.hypot(dx, dz)
    if (e.mode !== 'emerge' && d > EPS) { e.vel.x = (dx / d) * T.overdrive.breakKnockback; e.vel.z = (dz / d) * T.overdrive.breakKnockback }
    dealDamage(c, e, damage, 'break')
  }
  for (const dr of s.drones) {
    if (dr.kind === 'pike') {
      const cands = lockCandidates(s, inp.camYaw, inp.camPitch, inp.aimFrom)
      if (cands.length > 0) for (let i = 0; i < T.pike.breakVolley; i++) { const t = findEnemy(s, cands[i % cands.length]); if (t) firePike(c, t) }
    } else {
      f.invuln = Math.max(f.invuln, T.aegis.breakShieldSec)
      f.shieldFor = T.aegis.breakShieldSec
      dr.cd = 0
    }
  }
  endOverdrive(c, true)
}

/** [OVD-4] While running the shoulder grids and back cannons fire for free. */
function arsenalStage(c: Ctx, inp: PilotInput) {
  const { s, T, dt } = c
  const f = s.frame
  if (f.odLeft <= 0) return
  f.odMissileIn -= dt
  if (f.odMissileIn <= 1e-9) {
    const cands = lockCandidates(s, inp.camYaw, inp.camPitch, inp.aimFrom).slice(0, T.overdrive.missileTargets)
    if (cands.length > 0) fireMissiles(c, cands)
    f.odMissileIn = T.overdrive.missileEvery
  }
  f.odBeamIn -= dt
  if (f.odBeamIn <= 1e-9) {
    const tgt = findEnemy(s, f.lockId) ?? findEnemy(s, lockCandidates(s, inp.camYaw, inp.camPitch, inp.aimFrom)[0] ?? null)
    if (tgt) fireBeam(c, enemyCentre(tgt), T.beam.chargeMax, false)
    f.odBeamIn = T.overdrive.beamEvery
  }
}

// ---------------------------------------------------------------- Arc skills [ARC]
function skillStage(c: Ctx, inp: PilotInput) {
  const { s, T, dt } = c
  const f = s.frame
  if (f.skill) {
    const sk = f.skill
    sk.t += dt
    if (sk.kind === 'storm') {
      if (sk.t >= T.arc.stormTime - 1e-9) f.skill = null
    } else {
      const t = findEnemy(s, sk.targetId)
      const d = t ? Math.hypot(t.pos.x - f.pos.x, t.pos.z - f.pos.z) : 0
      if (!t || d <= T.melee.lungeStop + 1e-6 || sk.t >= T.arc.rushTime - 1e-9) {
        f.vel.x = 0; f.vel.z = 0
        if (t) f.yaw = Math.atan2(t.pos.x - f.pos.x, t.pos.z - f.pos.z)
        bladeArea(c, T.arc.rushDamage, T.melee.knockback[2], 'rush', t ?? null)
        f.invuln = Math.max(0, f.invuln - Math.max(0, T.arc.rushTime - sk.t)) // the rush's own invulnerability ends with it
        f.skill = null
      }
    }
  }
  if (f.skill || f.dash || f.melee) return // [ARC-4]
  if (inp.skill1 && f.arc >= T.arc.stormCost) {
    f.arc -= T.arc.stormCost
    f.skill = { kind: 'storm', t: 0, targetId: null, struck: true }
    f.invuln = Math.max(f.invuln, T.arc.stormTime)
    f.vel.x = 0; f.vel.z = 0
    s.stats.storms++
    c.ev.push({ type: 'skill', kind: 'storm' })
    for (const e of s.enemies) {
      if (e.hp <= 0) continue
      const dx = e.pos.x - f.pos.x, dz = e.pos.z - f.pos.z
      const d = Math.hypot(dx, dz)
      if (d - e.radius > T.arc.stormRadius || Math.abs(e.pos.y - f.pos.y) > T.melee.maxDy) continue
      if (e.mode !== 'emerge' && d > EPS) { e.vel.x = (dx / d) * T.arc.stormKnockback; e.vel.z = (dz / d) * T.arc.stormKnockback }
      addArc(c, T.arc.perSkillHit)
      dealDamage(c, e, T.arc.stormDamage, 'storm')
    }
  } else if (inp.skill2 && f.arc >= T.arc.rushCost) {
    const id = rushTarget(s)
    if (id === null) return // nothing to rush: no press, no cost [ARC-3]
    f.arc -= T.arc.rushCost
    f.skill = { kind: 'rush', t: 0, targetId: id, struck: false }
    f.invuln = Math.max(f.invuln, T.arc.rushTime)
    s.stats.rushes++
    c.ev.push({ type: 'skill', kind: 'rush' })
  }
}

/** The blade-shaped area of MEL-3 (range, arc, height) for the Rush strike; `forced` is always hit. */
function bladeArea(c: Ctx, damage: number, knock: number, source: FrameSource, forced: Enemy | null) {
  const { s, T } = c
  const f = s.frame
  const F = fwd(f.yaw)
  const half = (T.melee.arcDeg * PI) / 360
  const struck: { id: number; pos: Vec3 }[] = []
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    const dx = e.pos.x - f.pos.x, dz = e.pos.z - f.pos.z
    const d = Math.hypot(dx, dz)
    if (e !== forced) {
      if (d - e.radius > T.melee.range) continue
      const ang = d < EPS ? 0 : Math.acos(clamp((dx * F.x + dz * F.z) / d, -1, 1))
      if (ang > half || Math.abs(e.pos.y - f.pos.y) > T.melee.maxDy) continue
    }
    if (e.mode !== 'emerge' && d > EPS) { e.vel.x = (dx / d) * knock; e.vel.z = (dz / d) * knock }
    addArc(c, T.arc.perSkillHit)
    struck.push({ id: e.id, pos: enemyCentre(e) })
    dealDamage(c, e, damage, source)
  }
  c.ev.push({ type: 'strike', step: 'rush', pos: { ...f.pos }, yaw: f.yaw, hits: struck })
}

// ---------------------------------------------------------------- back beam cannons [BEAM]
function beamStage(c: Ctx, inp: PilotInput) {
  const { s, T, dt } = c
  const f = s.frame
  const blocked = f.vent > 0 || f.melee !== null || f.skill !== null || inp.melee
  const released = f.beamHeld && !inp.beam
  if (blocked) f.beamCharge = 0
  else if (released) {
    if (f.beamCharge >= T.beam.minCharge - 1e-9 && f.beamCooldown <= 0) {
      fireBeam(c, aimPoint(c, inp), f.beamCharge, true)
      f.beamCooldown = T.beam.cooldown
    }
    f.beamCharge = 0
  } else if (inp.beam && f.beamCooldown <= 0 && (f.beamCharge > 0 || !f.dash)) { // a hold during a dash starts when it ends
    f.beamCharge = Math.min(T.beam.chargeMax, f.beamCharge + dt * (f.odLeft > 0 ? T.overdrive.beamChargeScale : 1))
    addHeat(c, T.beam.chargeHeatPerSec * dt)
    if (f.vent > 0) f.beamCharge = 0
  }
  f.beamHeld = inp.beam
}

/** [BEAM-2] An instant piercing capsule that stops at the first pillar. `manual` adds the heat. */
function fireBeam(c: Ctx, aim: Vec3, charge: number, manual: boolean) {
  const { s, T } = c
  const f = s.frame
  const from: Vec3 = { x: f.pos.x, y: f.pos.y + T.beam.muzzleUp, z: f.pos.z }
  let ux = aim.x - from.x, uy = aim.y - from.y, uz = aim.z - from.z
  let ul = Math.hypot(ux, uy, uz)
  if (ul < EPS) { const b = fwd(f.yaw); ux = b.x; uy = 0; uz = b.z; ul = 1 }
  const d: Vec3 = { x: (ux / ul) * T.beam.range, y: (uy / ul) * T.beam.range, z: (uz / ul) * T.beam.range }
  let tWall = 1
  for (const pl of c.M.arena.pillars) {
    const t = segPillar(from, d, pl)
    if (t >= 0 && t < tWall) tWall = t
  }
  const dd = d.x * d.x + d.y * d.y + d.z * d.z
  const found: { e: Enemy; t: number }[] = []
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    const ec = enemyCentre(e)
    const t = clamp(((ec.x - from.x) * d.x + (ec.y - from.y) * d.y + (ec.z - from.z) * d.z) / dd, 0, tWall)
    const dist = Math.hypot(ec.x - (from.x + d.x * t), ec.y - (from.y + d.y * t), ec.z - (from.z + d.z * t))
    if (dist <= T.beam.radius + e.radius) found.push({ e, t })
  }
  found.sort((a, b) => a.t - b.t || a.e.id - b.e.id)
  const k = clamp((charge - T.beam.minCharge) / (T.beam.chargeMax - T.beam.minCharge), 0, 1)
  const dmg = T.beam.damageMin + (T.beam.damageMax - T.beam.damageMin) * k
  s.stats.beams++
  s.stats.beamHits += found.length
  c.ev.push({
    type: 'beam', from, to: { x: from.x + d.x * tWall, y: from.y + d.y * tWall, z: from.z + d.z * tWall },
    charge01: clamp(charge / T.beam.chargeMax, 0, 1), hits: found.map((h) => h.e.id),
  })
  for (const h of found) dealDamage(c, h.e, dmg, 'beam')
  if (manual) addHeat(c, T.beam.fireHeat)
}

// ---------------------------------------------------------------- shoulder missile grids [MSL]
function missileStage(c: Ctx, inp: PilotInput) {
  const { s, T, dt } = c
  const f = s.frame
  f.painted = f.painted.filter((id) => findEnemy(s, id)) // the dead are dropped
  if (f.vent > 0) f.painted = []
  const released = f.missilesHeld && !inp.missiles
  if (released) {
    if (f.painted.length > 0) fireMissiles(c, f.painted)
    f.painted = []
  } else if (inp.missiles) {
    if (!f.missilesHeld) f.paintIn = 0 // paints on the tick the hold begins
    const blocked = f.vent > 0 || f.melee !== null || f.skill !== null || (f.dash !== null && f.painted.length === 0) // a hold during a dash starts when it ends
    if (!blocked) {
      f.paintIn -= dt
      const cap = f.odLeft > 0 ? T.missiles.maxTargets : Math.min(T.missiles.maxTargets, f.missileAmmo)
      if (f.paintIn <= 0 && f.painted.length < cap) {
        const fc = frameCentre(c)
        const pick = lockCandidates(s, inp.camYaw, inp.camPitch, inp.aimFrom).find((id) => {
          if (f.painted.includes(id)) return false
          const e = findEnemy(s, id)
          if (!e) return false
          const ec = enemyCentre(e)
          return Math.hypot(ec.x - fc.x, ec.y - fc.y, ec.z - fc.z) <= T.missiles.range
        })
        if (pick !== undefined) { f.painted.push(pick); f.paintIn += T.missiles.paintEvery; c.ev.push({ type: 'paint', id: pick }) }
        else f.paintIn = 0
      } else if (f.paintIn < 0) f.paintIn = 0
    }
  }
  f.missilesHeld = inp.missiles
}

/** [MSL-2] One missile per target, alternating shoulders; free in Overdrive. */
function fireMissiles(c: Ctx, ids: number[]) {
  const { s, T } = c
  const f = s.frame
  const free = f.odLeft > 0
  const R = rgt(f.yaw)
  const targets: number[] = []
  for (const id of ids) {
    const t = findEnemy(s, id)
    if (!t) continue
    if (!free && f.missileAmmo < 1) break
    if (!free) f.missileAmmo--
    const side = targets.length % 2 === 0 ? 1 : -1
    const from: Vec3 = { x: f.pos.x + R.x * side * T.missiles.muzzleSide, y: f.pos.y + T.missiles.muzzleUp, z: f.pos.z + R.z * side * T.missiles.muzzleSide }
    const tc = enemyCentre(t)
    const ux = tc.x - from.x, uy = tc.y - from.y, uz = tc.z - from.z
    const ul = Math.hypot(ux, uy, uz) || 1
    // first velocity: half up, half toward the target
    let vx = 0.5 * (ux / ul), vy = 0.5 + 0.5 * (uy / ul), vz = 0.5 * (uz / ul)
    const vl = Math.hypot(vx, vy, vz) || 1
    vx = (vx / vl) * T.missiles.speed; vy = (vy / vl) * T.missiles.speed; vz = (vz / vl) * T.missiles.speed
    s.projectiles.push({
      id: s.nextId++, kind: 'missile', targetId: id, owner: 'frame', sourceId: 0, pos: from, vel: { x: vx, y: vy, z: vz },
      life: T.missiles.life, radius: T.missiles.radius, damage: T.missiles.damage,
    })
    addHeat(c, T.missiles.heat)
    targets.push(id)
  }
  capProjectiles(c)
  if (targets.length > 0) {
    s.stats.missiles += targets.length
    c.ev.push({ type: 'volley', count: targets.length, targets })
  }
}

// ---------------------------------------------------------------- drones [DRN]
function droneStage(c: Ctx, inp: PilotInput) {
  const { s, T, dt } = c
  const f = s.frame
  for (const dr of s.drones) {
    dr.cd = Math.max(0, dr.cd - dt)
    if (dr.kind !== 'pike' || dr.cd > 0) continue
    const fc = frameCentre(c)
    const pool: number[] = []
    if (f.lockId !== null) pool.push(f.lockId)
    for (const id of lockCandidates(s, inp.camYaw, inp.camPitch, inp.aimFrom)) pool.push(id)
    for (const id of pool) {
      const t = findEnemy(s, id)
      if (!t) continue
      const ec = enemyCentre(t)
      if (Math.hypot(ec.x - fc.x, ec.y - fc.y, ec.z - fc.z) > T.pike.range) continue
      firePike(c, t)
      dr.cd = T.pike.interval
      break
    }
  }
}

/** [DRN-3] A homing shot from above the frame. */
function firePike(c: Ctx, t: Enemy) {
  const { s, T } = c
  const f = s.frame
  const from: Vec3 = { x: f.pos.x, y: f.pos.y + T.drones.muzzleUp, z: f.pos.z }
  const tc = enemyCentre(t)
  const ux = tc.x - from.x, uy = tc.y - from.y, uz = tc.z - from.z
  const ul = Math.hypot(ux, uy, uz) || 1
  const id = s.nextId++
  s.projectiles.push({
    id, kind: 'pike', targetId: t.id, owner: 'frame', sourceId: 0, pos: from,
    vel: { x: (ux / ul) * T.pike.speed, y: (uy / ul) * T.pike.speed, z: (uz / ul) * T.pike.speed },
    life: T.pike.life, radius: T.pike.radius, damage: T.pike.damage,
  })
  capProjectiles(c)
  s.stats.pikeShots++
  c.ev.push({ type: 'pike', id, targetId: t.id })
}

// ---------------------------------------------------------------- hits on the frame [DASH-3, PHASE, OVD-3, DRN-4]
/** Order: dash invulnerability / Phase Step -> Overdrive auto Phase Step -> Aegis shield -> damage. `pos` is where the hit is
 *  drawn; for a bolt it is also the point the Aegis arc is measured to (a burst is measured to its attacker). */
function hitFrame(c: Ctx, source: 'burst' | 'bolt', base: number, attacker: Enemy | null, pos: Vec3) {
  const { s, T } = c
  const f = s.frame
  if (f.dash && f.dash.t <= T.phase.window && f.invuln > 0) { phaseStep(c, attacker, false); return }
  if (f.invuln > 0) { s.stats.dodges++; c.ev.push({ type: 'dodged', source }); return }
  if (f.odLeft > 0) { phaseStep(c, attacker, true); return } // [OVD-3] auto Phase Step
  const aegis = s.drones.find((d) => d.kind === 'aegis')
  if (aegis && aegis.cd <= 0) { // [DRN-4]
    const o = source === 'burst' && attacker ? attacker.pos : pos
    const dx = o.x - f.pos.x, dz = o.z - f.pos.z
    const d = Math.hypot(dx, dz)
    const F = fwd(f.yaw)
    const ang = d < EPS ? 0 : Math.acos(clamp((dx * F.x + dz * F.z) / d, -1, 1))
    if (ang <= (T.aegis.arcDeg * PI) / 360) {
      aegis.cd = T.aegis.rechargeSec
      s.stats.shielded++
      c.ev.push({ type: 'shielded', source })
      return
    }
  }
  f.hp = Math.max(0, f.hp - base)
  s.stats.damageTaken += base
  c.ev.push({ type: 'hit', target: 'frame', source, base, final: base, hpAfter: f.hp, pos: { ...pos } })
}

function phaseStep(c: Ctx, attacker: Enemy | null, auto: boolean) {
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
  if (!auto) {
    s.slowmo = T.phase.slowmoSec // restarts, does not stack [PHASE-3]
    if (f.odLeft <= 0) f.od = Math.min(T.overdrive.max, f.od + T.overdrive.perPhase) // [OVD-1]
  }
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
      id, kind: 'bolt', targetId: null, owner: 'enemy', sourceId: e.id, pos: from,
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

/** [MSL-3, DRN-3] Turn the velocity toward the target's centre at up to the kind's turn rate, keeping the speed. */
function steerHoming(c: Ctx, p: Projectile, pdt: number) {
  const t = findEnemy(c.s, p.targetId)
  if (!t) return // target gone: straight
  const speed = Math.hypot(p.vel.x, p.vel.y, p.vel.z)
  if (speed < EPS) return
  const tc = enemyCentre(t)
  let vx = tc.x - p.pos.x, vy = tc.y - p.pos.y, vz = tc.z - p.pos.z
  const vl = Math.hypot(vx, vy, vz)
  if (vl < EPS) return
  vx /= vl; vy /= vl; vz /= vl
  const cx = p.vel.x / speed, cy = p.vel.y / speed, cz = p.vel.z / speed
  const cosA = clamp(cx * vx + cy * vy + cz * vz, -1, 1)
  const ang = Math.acos(cosA)
  const maxStep = (p.kind === 'pike' ? c.T.pike.turnRate : c.T.missiles.turnRate) * pdt
  let nx = vx, ny = vy, nz = vz
  if (ang > maxStep) {
    let px = vx - cx * cosA, py = vy - cy * cosA, pz = vz - cz * cosA
    let pl = Math.hypot(px, py, pz)
    if (pl < 1e-9) { px = -cz; py = 0; pz = cx; pl = Math.hypot(px, pz); if (pl < 1e-9) { px = 1; pz = 0; pl = 1 } } // directly away
    px /= pl; py /= pl; pz /= pl
    const co = Math.cos(maxStep), si = Math.sin(maxStep)
    nx = cx * co + px * si; ny = cy * co + py * si; nz = cz * co + pz * si
  }
  p.vel.x = nx * speed; p.vel.y = ny * speed; p.vel.z = nz * speed
}

/** [MSL-3] The touched enemy takes the direct damage, every other enemy within the splash takes the splash damage. */
function explodeMissile(c: Ctx, pos: Vec3, direct: Enemy | null) {
  const { s, T } = c
  c.ev.push({ type: 'explode', pos: { ...pos } })
  for (const e of s.enemies) {
    if (e.hp <= 0) continue
    if (e === direct) { s.stats.missileHits++; dealDamage(c, e, T.missiles.damage, 'missile'); continue }
    const ec = enemyCentre(e)
    if (Math.hypot(ec.x - pos.x, ec.y - pos.y, ec.z - pos.z) - e.radius <= T.missiles.splash) {
      s.stats.missileHits++
      dealDamage(c, e, T.missiles.splashDamage, 'missile')
    }
  }
}

function projectileStage(c: Ctx) {
  const { s, T, M } = c
  const keep: Projectile[] = []
  for (const p of [...s.projectiles]) {
    const pdt = p.owner === 'frame' ? c.dt : c.wdt // enemy bolts feel slow motion [PHASE-3]; the frame's shots do not
    const homing = p.kind === 'missile' || p.kind === 'pike'
    if (homing) steerHoming(c, p, pdt)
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
      const at = (t: number): Vec3 => ({ x: p.pos.x + d.x * t, y: p.pos.y + d.y * t, z: p.pos.z + d.z * t })
      if (target && tHit <= tWall) {
        if (p.kind === 'missile') explodeMissile(c, at(tHit), target)
        else if (p.kind === 'pike') dealDamage(c, target, p.damage, 'pike')
        else { s.stats.shotHits++; dealDamage(c, target, p.damage, 'gun') }
        removed = true
      } else if (tWall <= 1) {
        if (p.kind === 'missile') explodeMissile(c, at(tWall), null)
        removed = true
      }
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
      if (p.kind === 'missile' && p.pos.y <= 0) { explodeMissile(c, { x: p.pos.x, y: 0, z: p.pos.z }, null); removed = true } // the ground
      else if (p.life <= 0 || p.pos.y < 0 || Math.hypot(p.pos.x, p.pos.z) > M.arena.radius) removed = true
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
