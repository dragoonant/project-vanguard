// The pure game engine. Spec: docs/spec/10-rules.md sections 0-15. Every number comes from tuning.json / missions.json.
// Tick order (M2): sanitise -> frame timers (invuln, dash, heat, cooldowns, the quick-boost chain clock) -> lock
// -> Overdrive (timer, end, start, Break) -> dash -> skills (Wing Storm / Blade Rush) -> melee -> beam cannons
// -> rifle -> missile grids (paint / fire / reload) -> Overdrive arsenal (free volley + beam) -> drones (Pike, Aegis)
// -> frame movement -> enemies -> separation -> projectiles (rounds, bolts, missiles, pike shots) -> deaths
// -> surge/spawn -> win/lose -> tick++.
// Every point of damage the frame deals goes through dealDamage (Overdrive scale, damageDealt, gauge, kill source).
import type {
  Ally, DashCancel, DroneKind, Enemy, EnemyKind, EnemySource, FrameSource, GameEvent, GameState, LevelDef, MissionData, PilotInput, Projectile, Setup, StepResult, Tuning, Vec2, Vec3, WaveDef,
} from './types.ts'
import { rand, seedRng } from './rng.ts'
import { ENEMY_KINDS } from './types.ts'
import { getLevel, getMission, resolveTuning } from './tuning.ts'
import { type Nav, buildNav, clampInto, clear, depth, inside, route } from './nav.ts'
import { allyAi, newLevelState, storyStage } from './story.ts'
import { camDir, dashHeatNext, lockCandidates, rushTarget } from './query.ts'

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
  L: LevelDef | null // D30: the story level, or null in Survival
  nav: Nav | null // [LVL-2] the level's ground this tick (open links)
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
    boost: r.boost === true, dash: r.dash === true, dashHeld: r.dashHeld === true, melee: r.melee === true, fire: r.fire === true, lockCycle: r.lockCycle === true,
    beam: r.beam === true, missiles: r.missiles === true, overdrive: r.overdrive === true, skill1: r.skill1 === true, skill2: r.skill2 === true,
    aimFrom: sanitiseVec(r.aimFrom),
  }
}

/** Push a circle out of the arena wall and the pillars (shortest way out). [MOVE-4, SWM-2] */
function resolveCircle(pos: { x: number; z: number }, radius: number, c: { M: MissionData; nav: Nav | null }) {
  const M = c.M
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
    if (c.nav) { clampInto(c.nav, pos, radius); continue } // [LVL-2] the level's ground
    const lim = M.arena.radius - radius
    const d = Math.hypot(pos.x, pos.z)
    if (d > lim) { pos.x = (pos.x / d) * lim; pos.z = (pos.z / d) * lim }
  }
}

/** [LVL-2] Whether a point is off the ground: past the arena's edge, or in a story level outside every zone and open link. */
function offGround(c: Ctx, x: number, z: number): boolean {
  return c.nav ? !inside(c.nav, x, z, -0.5) : Math.hypot(x, z) > c.M.arena.radius
}

/** Whether a point is within `margin` of the ground's edge. */
function nearEdge(c: Ctx, x: number, z: number, margin: number): boolean {
  return c.nav ? depth(c.nav, x, z, 0) < margin : Math.hypot(x, z) >= c.M.arena.radius - margin
}

/** An aim point kept 2 m inside the ground. */
function aimInside(c: Ctx, p: Vec3): Vec3 {
  if (c.nav) { const q = { x: p.x, z: p.z }; clampInto(c.nav, q, 2); return { x: q.x, y: 0, z: q.z } }
  const pr = Math.hypot(p.x, p.z), lim = c.M.arena.radius - 2
  return pr > lim ? { x: (p.x / pr) * lim, y: 0, z: (p.z / pr) * lim } : { x: p.x, y: 0, z: p.z }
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
  const L = getLevel(setup.missionId)
  return {
    v: 5,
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
      dashChain: 0,
      dashIdle: T.dash.chainWindow,
      dashBuffered: false,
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
      gait: 'stand', legYaw: st.yaw, spool: 0, slide: false, takeoff: 0, landLag: 0, pivot: false,
      poise: 0, staggered: 0,
    },
    drones: (stored.loadout.drones as DroneKind[]).map((kind) => ({ kind, cd: 0 })),
    enemies: [],
    projectiles: [],
    creep: [],
    surge: { index: -1, queue: [], spawnTimer: 0, delay: T.mission.firstSurgeDelay, spawned: 0, packLeft: 0, packVent: 0, packs: 0 },
    ...(L ? { level: newLevelState(L) } : {}),
    slowmo: 0,
    stats: { kills: 0, shots: 0, shotHits: 0, meleeHits: 0, dashes: 0, dodges: 0, phaseSteps: 0, overheats: 0, damageTaken: 0, damageDealt: 0,
      overdrives: 0, breaks: 0, beams: 0, beamHits: 0, missiles: 0, missileHits: 0, pikeShots: 0, shielded: 0, storms: 0, rushes: 0, swings: 0, cancels: 0, staggers: 0, staggered: 0, nests: 0,
    },
  }
}

// ---------------------------------------------------------------- step
/** [LVL-4] What the story runner may do to the world. */
function storyApi(c: Ctx) {
  return {
    spawn: (kind: EnemyKind, at: Vec2) => { spawnEnemy(c, kind, at); return c.s.enemies[c.s.enemies.length - 1] },
    spawnHive: (at: Vec2) => { spawnHive(c, at); return c.s.enemies.find((e) => e.kind === 'hive' && e.hp > 0) as Enemy },
    queue: (def: WaveDef) => surgeQueue(def as unknown as Record<string, number>),
    hurtFrame: (base: number, pos: Vec3) => hitFrame(c, 'shell', base, null, pos),
  }
}

/** Mutating core of `step`: the caller owns `s`. Used by `advance` and the sim to avoid a clone per tick. */
export function stepInPlace(s: GameState, rawInput: unknown): GameEvent[] {
  const ev: GameEvent[] = []
  if (s.status !== 'playing') { s.tick++; return ev } // [MIS-4]
  const T = resolveTuning(s.setup)
  const L = s.level ? getLevel(s.setup.missionId) : null
  const c: Ctx = { s, T, M: getMission(s.setup.missionId), ev, dt: T.dt, wdt: s.slowmo > 0 ? T.dt * T.phase.slowScale : T.dt, killedBy: new Map(), burst: new Set(), L, nav: L && s.level ? buildNav(L, s.level.done) : null }
  const raw = sanitiseInput(rawInput)
  const f0 = s.frame
  // [STG-4] a staggered frame takes no moves, shots, dashes or blows; held weapons stay as they are
  const inp: PilotInput = f0.staggered > 0
    ? { ...raw, moveX: 0, moveY: 0, boost: false, dash: false, melee: false, fire: false, lockCycle: false, overdrive: false, skill1: false, skill2: false, beam: f0.beamHeld, missiles: f0.missilesHeld }
    : raw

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
  creepStage(c)
  separationStage(c)
  placeParts(c)
  projectileStage(c)
  deathStage(c)
  if (c.L) storyStage(c, storyApi(c)) // [LVL-4]
  else surgeStage(c)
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

/**
 * [CHK-2] Retry a story level from its last checkpoint (the state the client kept at the last zoneDone, or the level's
 * first state): full armour, a cold reactor, the retry counted and the clock kept from the failed run.
 */
export function retryFrom(checkpoint: GameState, failed: GameState): GameState {
  const s: GameState = structuredClone(checkpoint)
  const T = resolveTuning(s.setup)
  s.status = 'playing'
  const f = s.frame
  f.hp = T.frame.hpMax; f.heat = 0; f.vent = 0; f.poise = 0; f.staggered = 0; f.invuln = 0
  if (s.level && failed.level) { s.level.retries = failed.level.retries + 1; s.level.time = failed.level.time; s.level.failed = null }
  return s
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
      f.vel.x = f.dash.dir.x * f.dash.speed * T.dash.carry
      f.vel.z = f.dash.dir.z * f.dash.speed * T.dash.carry
      f.dash = null
    }
  }
  f.landLag = Math.max(0, f.landLag - dt)
  f.staggered = Math.max(0, f.staggered - dt)
  if (f.staggered <= 0) f.poise = Math.max(0, f.poise - T.stagger.framePoiseRegen * dt) // [STG-4]
  f.dashIdle = Math.min(f.dashIdle + dt, T.dash.chainWindow) // [DASH-1] the chain clock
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
  if (f.vent > 0 || f.skill) { f.dashBuffered = false; return } // [ARCH-3] ignored, emits nothing
  if (!inp.dash && !f.dashBuffered) return
  if (f.dash && f.dash.t < T.dash.chainFrom) { f.dashBuffered = true; return } // [DASH-2] held until the chain opens
  f.dashBuffered = false
  const m = f.melee
  // [DASH-7, DASH-9, DASH-10] what this boost cuts short
  const cancel: DashCancel | null = m ? (m.struck ? 'swing' : 'lunge') : f.dash ? 'chain' : f.beamCharge > 0 ? 'beam' : f.painted.length > 0 ? 'paint' : null
  const w = worldMove(inp)
  const len = Math.hypot(w.x, w.z)
  const hs = Math.hypot(f.vel.x, f.vel.z)
  let dir: Vec2
  if (len > 1e-3) dir = { x: w.x / len, z: w.z / len }
  else if (cancel === 'lunge' && hs > 1) dir = { x: f.vel.x / hs, z: f.vel.z / hs } // [DASH-8] centred: on along the lunge
  else { const b = fwd(f.yaw); dir = { x: -b.x, z: -b.z } }
  // [DASH-8] a lunge's speed carries into the boost; [DASH-9] a chained boost snaps onto its own line at dash speed
  const carried = cancel === 'lunge' ? Math.max(0, f.vel.x * dir.x + f.vel.z * dir.z) : 0
  const heat = dashHeatNext(s) // [DASH-1] dearer with each boost of a chain
  f.dashChain = (f.dashIdle < T.dash.chainWindow ? f.dashChain : 0) + 1
  f.dashIdle = 0
  f.dash = { t: 0, dir, speed: Math.max(T.dash.speed, carried) }
  f.invuln = Math.max(f.invuln, T.dash.invuln)
  f.melee = null // [DASH-4, DASH-7] no hit, no damage
  f.beamCharge = 0 // [DASH-10] a charge or a paint is dropped unfired
  f.painted = []
  f.landLag = 0 // [MOVE-7] a quick boost cancels the landing
  f.spool = T.frame.skateSpool // [MOVE-5] the boosters are lit: it comes out of the burst skating
  s.stats.dashes++
  if (cancel === 'lunge' || cancel === 'swing') s.stats.cancels++
  c.ev.push({ type: 'dash', dir: { x: dir.x, z: dir.z }, cancel, chain: f.dashChain })
  addHeat(c, heat)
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
function startMeleeStep(c: Ctx, step: 0 | 1 | 2, fromDash = false) {
  const { s, T } = c
  const f = s.frame
  const targetId = pickLungeTarget(c)
  const t = findEnemy(s, targetId)
  const lunging = !!t && Math.hypot(t.pos.x - f.pos.x, t.pos.z - f.pos.z) > lungeArrive(T, step) // [MEL-7]
  f.melee = { step, t: 0, queued: false, struck: false, targetId, lunging, lunge: 0 }
  if (step === 2) addHeat(c, T.melee.heat[2]) // [MEL-5]
  s.stats.swings++
  c.ev.push({ type: 'slash', step, fromDash, lunge: lunging })
}

/** [MEL-7] Close enough that the step's own approach brings the frame to lungeStop at the hit moment. */
function lungeArrive(T: Tuning, step: 0 | 1 | 2): number {
  return T.melee.lungeStop + T.melee.lungeSpeed * T.melee.hitAt[step]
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
    if (!f.melee) {
      if (f.skill) { /* [ARC-4] ignored */ } else if (!f.dash) startMeleeStep(c, 0)
      else if (f.dash.t > 0) { f.dash = null; f.slide = false; startMeleeStep(c, 0, true) } // [DASH-7] a boost breaks into a lunge; not on the boost's own tick
    } else if (f.melee.step < 2 && f.melee.t >= T.melee.queueFrom) f.melee.queued = true // [MEL-4]
  }
  const m = f.melee
  if (!m) return
  if (m.lunging) { // [MEL-7] the step's clock waits while the frame flies in
    m.lunge += dt
    const t = findEnemy(s, m.targetId)
    if (!t || Math.hypot(t.pos.x - f.pos.x, t.pos.z - f.pos.z) <= lungeArrive(T, m.step) || m.lunge >= T.melee.lungeMaxSec) m.lunging = false
    else return
  }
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
  const T = c.T
  const running = f.odLeft > 0
  const blade = source === 'melee' || source === 'rush' || source === 'storm'
  let base = amount
  if (blade && e.mode === 'stagger') base *= T.stagger.meleeBonus // [STG-3] the blade punishes an opening
  if (e.kind === 'nest' && (source === 'gun' || source === 'missile' || source === 'pike')) base *= T.nest.lightTake // [NST-2] a nest's hide turns light fire: push in
  else if (e.kind === 'nest' && blade) base *= T.nest.bladeMul
  if (e.kind === 'plate' && (source === 'gun' || source === 'missile' || source === 'pike')) base *= T.hive.plateLightTake // [HIV-2] plates shrug off light fire
  else if (e.kind === 'plate' && blade) base *= T.hive.plateBlade // and crack under the blade
  if (e.kind === 'hive' && source !== 'break') { // [HIV-2] a standing plate takes the blow for its quarter
    const plate = coveringPlate(c, e, f.pos)
    if (plate) {
      const through = base * T.hive.armouredTake
      dealDamage(c, plate, base - through, source)
      base = through
    } else if ((e.phase ?? 1) >= 3 && blade) base *= T.hive.coreBlade // [HIV-7] the core
  }
  if (e.kind === 'bulwark' && e.shield > 0 && source !== 'break') { // [BUL-2]
    const ang = Math.abs(wrapPi(Math.atan2(f.pos.x - e.pos.x, f.pos.z - e.pos.z) - e.facing))
    if (ang <= (T.bulwark.shieldArcDeg * PI) / 360) {
      if (blade || source === 'beam') {
        const used = Math.min(e.shield, base)
        e.shield -= used
        base -= used
        if (e.shield <= 0) { e.shield = 0; c.ev.push({ type: 'shieldBreak', id: e.id, pos: enemyCentre(e) }) }
      } else {
        base *= T.bulwark.shieldTake
        c.ev.push({ type: 'blocked', id: e.id, pos: enemyCentre(e) })
      }
    }
  }
  // [STG-1] stagger builds by source; at staggerMax the enemy is open
  const kt = kindTuning(T, e.kind)
  if (kt.staggerMax > 0 && e.mode !== 'stagger' && e.mode !== 'emerge') {
    const mul = blade ? (source === 'melee' ? T.stagger.melee : T.stagger.skill) : source === 'break' ? T.stagger.breakMul : (T.stagger as unknown as Record<string, number>)[source] ?? 0.5
    e.stagger += amount * mul
    if (e.stagger >= kt.staggerMax) {
      e.stagger = 0
      e.mode = 'stagger'; e.t = 0; e.aim = null
      c.s.stats.staggers++
      c.ev.push({ type: 'stagger', id: e.id, pos: enemyCentre(e) })
    }
  }
  const final = source !== 'break' && running ? base * T.overdrive.damageScale : base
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
  const creeping = grounded && s.creep.length > 0 && onCreep(s, f.pos.x, f.pos.z) // [WEA-2]
  if (f.vent > 0 || m || f.skill || creeping || (grounded && wl < 0.6)) f.spool = 0
  else if (grounded) f.spool = Math.min(F.skateSpool, f.spool + dt)
  // DASH-6 a held quick boost slides on: lit by a dash, kept while the button stays down and the frame is free to move
  if (!inp.dashHeld || f.vent > 0 || m || f.skill || creeping) f.slide = false
  else if (f.dash) f.slide = true
  const sliding = f.slide && !f.dash && grounded && f.landLag <= 0
  let faceYaw: number | null = null // set directly (lunge, melee)
  let wantYaw: number | null = null // turned toward at turnRate
  const hs = Math.hypot(f.vel.x, f.vel.z)
  if (f.dash) {
    f.vel.x = f.dash.dir.x * f.dash.speed // [DASH-8] dash.speed, or a lunge's speed carried on
    f.vel.z = f.dash.dir.z * f.dash.speed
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
    if (creeping) speed *= T.weaver.slow // [WEA-2]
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
    } else if (sliding) { // DASH-6 the slide: boost speed, a wide drifting turn toward the stick; centred, it runs straight on
      const D = T.dash
      const target = D.slideSpeed * (speed / F.moveSpeed)
      let h = hs > 0.5 ? Math.atan2(f.vel.x, f.vel.z) : f.legYaw
      if (moving) h = turnToward(h, Math.atan2(wish.x, wish.z), D.slideTurn * dt)
      const n = hs + (target - hs) * (1 - Math.exp(-D.slideAccel * dt))
      f.vel.x = Math.sin(h) * n
      f.vel.z = Math.cos(h) * n
      f.spool = F.skateSpool
      f.gait = 'skate'
      addHeat(c, D.slideHeatPerSec * dt)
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
  resolveCircle(f.pos, F.radius, c) // [MOVE-4]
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
function hitFrame(c: Ctx, source: EnemySource, base: number, attacker: Enemy | null, pos: Vec3, poise = 0) {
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
  if (s.level) base *= getLevel(s.setup.missionId)?.damageMul ?? 1 // [OBJ-15]
  f.hp = Math.max(0, f.hp - base)
  s.stats.damageTaken += base
  c.ev.push({ type: 'hit', target: 'frame', source, base, final: base, hpAfter: f.hp, pos: { ...pos } })
  // [STG-4] heavy blows build poise damage; at the limit the frame staggers (never in Overdrive)
  if (poise > 0 && f.odLeft <= 0 && f.staggered <= 0) {
    f.poise += poise
    if (f.poise >= T.stagger.framePoiseMax) {
      f.poise = 0
      f.staggered = T.stagger.frameStaggerSec
      f.melee = null
      f.firing = false
      s.stats.staggered++
      c.ev.push({ type: 'stagger', id: 'frame', pos: { ...f.pos } })
    }
  }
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
    resolveCircle(f.pos, T.frame.radius, c)
    f.yaw = Math.atan2(attacker.pos.x - f.pos.x, attacker.pos.z - f.pos.z)
  }
  f.dash = null
  f.vel.x = 0; f.vel.z = 0
  f.invuln = Math.max(f.invuln, T.phase.invulnSec)
  f.dashChain = 0 // [PHASE-2] the chain starts over: the next boost costs the base heat
  if (f.vent <= 0) f.heat = Math.max(0, f.heat - T.phase.heatVent)
  if (!auto) {
    s.slowmo = T.phase.slowmoSec // restarts, does not stack [PHASE-3]
    if (f.odLeft <= 0) f.od = Math.min(T.overdrive.max, f.od + T.overdrive.perPhase) // [OVD-1]
  }
  s.stats.phaseSteps++
  c.ev.push({ type: 'phaseStep', from, to: { ...f.pos }, attackerId: attacker ? attacker.id : null })
}

// ---------------------------------------------------------------- enemies [SWM, SPR, LAN, STK, MOR, BUL, WEA, SKM, NST, STG]
type KindTuning = { hp: number; radius: number; emergeSec: number; staggerMax: number }
const kindTuning = (T: Tuning, k: EnemyKind): KindTuning => T[k] as unknown as KindTuning
const ATTACKERS: readonly EnemyKind[] = ['lancer', 'stalker', 'mortar', 'bulwark', 'skimmer']
const START_MODE: Record<EnemyKind, Enemy['mode']> = { spore: 'chase', lancer: 'hold', stalker: 'chase', mortar: 'hold', bulwark: 'chase', weaver: 'chase', skimmer: 'chase', nest: 'hold', hive: 'chase', plate: 'hold', sac: 'hold' }
const attackTimer = (c: Ctx, k: EnemyKind): number => {
  const t = c.T[k] as unknown as { attackInterval?: number; attackJitter?: number; spawnEvery?: number }
  if (k === 'nest') return c.T.nest.spawnEvery
  if (k === 'sac') return c.T.hive.sacSpawnEvery
  if (k === 'hive') return c.T.hive.sweepEvery
  if (k === 'plate') return 1e9
  if (k === 'weaver') return c.T.weaver.layEvery
  return (t.attackInterval ?? 0) + rand(c.s) * (t.attackJitter ?? 0)
}

function spawnEnemy(c: Ctx, kind: EnemyKind, at?: { x: number; z: number }) {
  const { s, T, M } = c
  const sg = s.surge
  const v = at ?? M.arena.vents[sg.packVent % M.arena.vents.length]
  const jit = at ? 2.5 : T.mission.spawnJitter
  const jx = (rand(s) * 2 - 1) * jit
  const jz = (rand(s) * 2 - 1) * jit
  const kt = kindTuning(T, kind)
  const f = s.frame
  const e: Enemy = {
    id: s.nextId++, kind, pos: { x: v.x + (kind === 'nest' ? 0 : jx), y: kind === 'skimmer' ? T.skimmer.hover : 0, z: v.z + (kind === 'nest' ? 0 : jz) }, vel: { x: 0, z: 0 },
    hp: kt.hp, hpMax: kt.hp, radius: kt.radius, mode: 'emerge', t: 0, attackIn: 0, strafe: rand(s) < 0.5 ? 1 : -1,
    facing: 0, stagger: 0, shield: kind === 'bulwark' ? T.bulwark.shield : 0, aim: null,
    shots: kind === 'lancer' ? T.lancer.burst : 0, pouncer: kind === 'spore' && rand(s) < T.spore.pounceChance,
  }
  e.facing = Math.atan2(f.pos.x - e.pos.x, f.pos.z - e.pos.z)
  e.attackIn = attackTimer(c, kind)
  resolveCircle(e.pos, e.radius, c)
  s.enemies.push(e)
  s.surge.spawned++
  c.ev.push({ type: 'spawn', id: e.id, kind, pos: { ...e.pos } })
}

/** [DIR-3] Only maxAttackers non-Spore enemies wind up or strike at once; the rest wait their turn. */
function mayAttack(c: Ctx, e: Enemy): boolean {
  let n = 0
  for (const o of c.s.enemies) if (o !== e && o.hp > 0 && ATTACKERS.includes(o.kind) && (o.mode === 'windup' || o.mode === 'lunge')) n++
  if (n < c.T.director.maxAttackers) return true
  e.attackIn = c.T.director.tokenWait
  return false
}

/** Where the frame will be in `sec` seconds if it keeps its velocity (the swarm's lead) [LAN-5, MOR-2]. */
function predict(c: Ctx, sec: number, lead: number): Vec3 {
  const f = c.s.frame
  const fc = frameCentre(c)
  return { x: fc.x + f.vel.x * sec * lead, y: fc.y, z: fc.z + f.vel.z * sec * lead }
}

function telegraph(c: Ctx, e: Enemy, attack: 'pounce' | 'lunge' | 'shell' | 'slam' | 'dive' | 'burst' | 'charge' | 'wave', at: Vec3, sec: number) {
  c.ev.push({ type: 'telegraph', id: e.id, kind: e.kind, attack, at: { ...at }, sec })
}

function enemyStage(c: Ctx) {
  const { s, T, wdt } = c
  const f = s.frame
  for (const e of [...s.enemies]) {
    if (e.hp <= 0) continue // killed this tick: no burst, no shot [SPR-4]
    e.t += wdt
    const kt = kindTuning(T, e.kind)
    if (e.mode === 'emerge') { // [SWM-1]
      if (e.t >= kt.emergeSec) { e.mode = START_MODE[e.kind]; e.t = 0; if (e.kind !== 'nest' && e.kind !== 'weaver' && e.kind !== 'hive' && e.parent === undefined) e.attackIn *= T.director.firstAttack } // [DIR-3] it attacks soon after it emerges
      continue
    }
    if (e.kind !== 'nest') e.stagger = Math.max(0, e.stagger - T.stagger.decay * wdt)
    let mx = 0, mz = 0 // own movement velocity
    const dx = f.pos.x - e.pos.x, dz = f.pos.z - e.pos.z
    let d = Math.hypot(dx, dz)
    let ux = d > EPS ? dx / d : 0, uz = d > EPS ? dz / d : 0
    const rageK = e.raged ? T.story.eliteRageSpeed : 1 // [ELT-2]
    const move = (v: { x: number; z: number }) => { mx = v.x * rageK; mz = v.z * rageK }
    // [ALY-3] an enemy sent at an ally goes for it until the frame comes close
    let foe: Ally | null = null
    if (s.level && e.allyTarget !== undefined) {
      foe = s.level.allies.find((a) => a.id === e.allyTarget && a.state !== 'dead' && a.state !== 'done') ?? null
      if (!foe || d <= T.story.aggroFrame) { delete e.allyTarget; foe = null }
    }
    // [NAV-2, NAV-3] in a level, an enemy that cannot walk straight to the frame follows the zone graph and does not see it
    if (c.nav && !foe && e.parent === undefined && e.kind !== 'nest' && e.kind !== 'hive' && !clear(c.nav, e.pos.x, e.pos.z, f.pos.x, f.pos.z, e.radius)) {
      const r = route(c.nav, e.pos, f.pos, e.radius)
      if (r) { const wx = r.x - e.pos.x, wz = r.z - e.pos.z, wl = Math.hypot(wx, wz); if (wl > EPS) { ux = wx / wl; uz = wz / wl } d = Math.max(d, r.len, 60) }
    }
    if (e.mode === 'stagger') { // [STG-2] open: no moves, no attacks
      if (e.t >= T.stagger.staggerSec) { e.mode = START_MODE[e.kind]; e.t = 0; e.attackIn = attackTimer(c, e.kind); e.aim = null }
    } else if (foe) allyAi(c, e, foe, move, (kt as unknown as { speed?: number }).speed ?? 6)
    else switch (e.kind) {
      case 'spore': sporeAi(c, e, d, ux, uz, move); break
      case 'lancer': lancerAi(c, e, d, ux, uz, move); break
      case 'stalker': stalkerAi(c, e, d, ux, uz, move); break
      case 'mortar': mortarAi(c, e, d, ux, uz, move); break
      case 'bulwark': bulwarkAi(c, e, d, ux, uz, move); break
      case 'weaver': weaverAi(c, e, d, ux, uz, move); break
      case 'skimmer': skimmerAi(c, e, d, ux, uz, move); break
      case 'nest': nestAi(c, e); break
      case 'hive': hiveAi(c, e, d, ux, uz, move); break
      case 'sac': sacAi(c, e); break
      case 'plate': break
    }
    if (e.kind === 'nest' || e.parent !== undefined) { e.vel.x = 0; e.vel.z = 0; continue }
    if (e.kind === 'skimmer' && e.mode !== 'lunge' && e.mode !== 'recover') e.pos.y += clamp(T.skimmer.hover - e.pos.y, -6 * wdt, 6 * wdt) // back up to the hover height
    if (e.kind !== 'bulwark' && e.kind !== 'hive' && e.mode !== 'lunge' && e.mode !== 'pounce' && d > EPS) e.facing = turnToward(e.facing, Math.atan2(dx, dz), 8 * wdt)
    e.pos.x += (mx + e.vel.x) * wdt
    e.pos.z += (mz + e.vel.z) * wdt
    const decay = Math.exp(-T.frame.moveAccel * wdt) // knockback fades at the frame's accel rate
    e.vel.x *= decay
    e.vel.z *= decay
    if (e.kind === 'hive') { e.vel.x = 0; e.vel.z = 0 } // nothing knocks the mound back
  }
  placeParts(c)
}

const near3 = (a: Vec3, b: Vec3, r: number) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= r

function sporeAi(c: Ctx, e: Enemy, d: number, ux: number, uz: number, move: (v: { x: number; z: number }) => void) {
  const { s, T, wdt } = c
  const f = s.frame
  const S = T.spore
  if (e.mode === 'chase') {
    move({ x: ux * S.speed, z: uz * S.speed })
    if (near3(frameCentre(c), enemyCentre(e), S.triggerRange)) { e.mode = 'windup'; e.t = 0 } // [SPR-3]
    else if (e.pouncer && d >= S.pounceMin && d <= S.pounceMax) { // [SPR-6] a crouch, then a leap where the frame is going
      e.pouncer = false
      e.mode = 'pounce'; e.t = 0
      e.aim = predict(c, S.pounceWarnSec + d / S.pounceSpeed, 1)
      telegraph(c, e, 'pounce', e.aim, S.pounceWarnSec)
    }
  } else if (e.mode === 'pounce') {
    if (e.t < S.pounceWarnSec) return // the crouch: the tell
    if (e.aim) { // in the air it bends toward the frame, part of the way: a late quick boost still slips it
      const fc = frameCentre(c), k = Math.min(1, S.pounceHome * wdt * 6)
      e.aim = { x: e.aim.x + (fc.x - e.aim.x) * k, y: e.aim.y, z: e.aim.z + (fc.z - e.aim.z) * k }
    }
    const aim = e.aim ?? frameCentre(c)
    const ax = aim.x - e.pos.x, az = aim.z - e.pos.z
    const ad = Math.hypot(ax, az)
    const step = S.pounceSpeed * wdt
    if (ad > EPS) { e.facing = Math.atan2(ax, az); move({ x: (ax / ad) * Math.min(S.pounceSpeed, ad / wdt), z: (az / ad) * Math.min(S.pounceSpeed, ad / wdt) }) }
    if (near3(frameCentre(c), enemyCentre(e), S.triggerRange) || ad <= step || e.t >= S.pounceWarnSec + S.pounceMaxSec) {
      e.mode = 'windup'; e.t = S.windupSec - 0.12 // lands primed: a short fuse
    }
  } else if (e.mode === 'windup' && e.t >= S.windupSec) {
    const fc = frameCentre(c), ec = enemyCentre(e)
    const reach = near3(fc, ec, S.blastRadius)
    c.ev.push({ type: 'burst', id: e.id, pos: ec })
    e.hp = 0
    c.burst.add(e.id)
    if (reach) hitFrame(c, 'burst', S.blastDamage, e, f.pos, S.poise) // [SPR-4]
  }
}

function fireBolt(c: Ctx, e: Enemy, from: Vec3, to: Vec3, speed: number, damage: number) {
  const { s, T } = c
  const vx = to.x - from.x, vy = to.y - from.y, vz = to.z - from.z
  const len = Math.hypot(vx, vy, vz) || 1
  const id = s.nextId++
  s.projectiles.push({
    id, kind: 'bolt', targetId: null, owner: 'enemy', sourceId: e.id, pos: from,
    vel: { x: (vx / len) * speed, y: (vy / len) * speed, z: (vz / len) * speed },
    life: T.lancer.boltLife, radius: T.lancer.boltRadius, damage,
  })
  capProjectiles(c)
  c.ev.push({ type: 'boltFired', id, from: { ...from } })
}

function lancerAi(c: Ctx, e: Enemy, d: number, ux: number, uz: number, move: (v: { x: number; z: number }) => void) {
  const { s, T, wdt } = c
  const L = T.lancer
  if (e.mode === 'hold') {
    let radial = 0
    if (d > L.preferredRange + L.rangeBand) radial = L.speed
    else if (d < L.preferredRange - L.rangeBand) radial = -L.speed
    const sx = -uz * e.strafe * L.strafeSpeed, sz = ux * e.strafe * L.strafeSpeed
    move({ x: ux * radial + sx, z: uz * radial + sz })
    e.attackIn -= wdt
    if (e.attackIn <= 0 && mayAttack(c, e)) { e.mode = 'windup'; e.t = 0; e.shots = L.burst } // [LAN-3]
  } else if (e.mode === 'windup' && e.t >= L.windupSec) {
    // [LAN-5] a burst, each bolt led toward where the frame is going: a steady circle-strafe walks into it
    const from: Vec3 = { x: e.pos.x, y: e.pos.y + L.aimHeight, z: e.pos.z }
    const fc = frameCentre(c)
    const flight = Math.hypot(fc.x - from.x, fc.z - from.z) / L.boltSpeed
    fireBolt(c, e, from, predict(c, flight, L.lead), L.boltSpeed, L.boltDamage)
    e.shots--
    if (e.shots > 0) { e.t = L.windupSec - L.burstGap; return }
    e.strafe = e.strafe === 1 ? -1 : 1
    e.attackIn = attackTimer(c, 'lancer')
    e.mode = 'hold'
    e.t = 0
    void s
  }
}

/** [STK] Faster than the frame on foot: it circles at a flank, crouches, then dashes in for a claw. Open after a miss. */
function stalkerAi(c: Ctx, e: Enemy, d: number, ux: number, uz: number, move: (v: { x: number; z: number }) => void) {
  const { T, wdt } = c
  const K = T.stalker
  if (e.mode === 'chase') {
    const radial = clamp((d - K.circleRange) * 1.5, -K.speed, K.speed)
    const tang = Math.sqrt(Math.max(0, K.speed * K.speed - radial * radial)) * 0.85
    move({ x: ux * radial - uz * e.strafe * tang, z: uz * radial + ux * e.strafe * tang })
    e.attackIn -= wdt
    if (e.attackIn <= 0 && d < K.circleRange * 1.6 && mayAttack(c, e)) {
      e.mode = 'windup'; e.t = 0
      e.aim = predict(c, K.warnSec + 0.15, 0.6)
      telegraph(c, e, 'lunge', e.aim, K.warnSec)
    }
  } else if (e.mode === 'windup') {
    if (e.t >= K.warnSec) {
      e.mode = 'lunge'; e.t = 0
      const a = e.aim ?? frameCentre(c)
      e.facing = Math.atan2(a.x - e.pos.x, a.z - e.pos.z)
    }
  } else if (e.mode === 'lunge') {
    const F = fwd(e.facing)
    move({ x: F.x * K.lungeSpeed, z: F.z * K.lungeSpeed })
    const fc = frameCentre(c)
    if (Math.hypot(fc.x - e.pos.x, fc.z - e.pos.z) <= K.reach + c.T.frame.radius && c.s.frame.pos.y < 3.5) {
      hitFrame(c, 'claw', K.damage, e, c.s.frame.pos, K.poise)
      e.mode = 'recover'; e.t = 0
    } else if (e.t >= K.lungeSec) { e.mode = 'recover'; e.t = 0 }
  } else if (e.mode === 'recover') {
    if (e.t >= K.recoverSec) { e.mode = 'chase'; e.t = 0; e.attackIn = attackTimer(c, 'stalker'); e.strafe = e.strafe === 1 ? -1 : 1 }
  }
}

/** [MOR] Far back, lobs a shell to where the frame will be; the landing point shows as a ring for the whole flight. */
function mortarAi(c: Ctx, e: Enemy, d: number, ux: number, uz: number, move: (v: { x: number; z: number }) => void) {
  const { s, T, M, wdt } = c
  const R = T.mortar
  if (e.mode === 'hold') {
    let radial = 0
    if (d > R.preferredRange + R.rangeBand) radial = R.speed
    else if (d < R.preferredRange - R.rangeBand) radial = -R.speed * 1.5
    move({ x: ux * radial, z: uz * radial })
    e.attackIn -= wdt
    if (e.attackIn <= 0 && mayAttack(c, e)) { e.mode = 'windup'; e.t = 0 }
  } else if (e.mode === 'windup' && e.t >= R.windupSec) {
    const from: Vec3 = { x: e.pos.x, y: e.pos.y + R.aimHeight, z: e.pos.z }
    const p = predict(c, R.flightSec, R.lead)
    const aim: Vec3 = aimInside(c, p)
    const g = T.frame.gravity, tf = R.flightSec
    const id = s.nextId++
    s.projectiles.push({
      id, kind: 'shell', targetId: null, owner: 'enemy', sourceId: e.id, pos: from,
      vel: { x: (aim.x - from.x) / tf, y: (aim.y - from.y + 0.5 * g * tf * tf) / tf, z: (aim.z - from.z) / tf },
      life: tf + 1, radius: R.blastRadius, damage: R.damage, aim,
    })
    capProjectiles(c)
    telegraph(c, e, 'shell', aim, tf)
    e.attackIn = attackTimer(c, 'mortar')
    e.mode = 'hold'; e.t = 0
  }
}

function shellBlast(c: Ctx, p: Projectile, at: Vec3) {
  const f = c.s.frame
  c.ev.push({ type: 'shellLand', pos: { ...at }, radius: p.radius })
  if (Math.hypot(f.pos.x - at.x, f.pos.z - at.z) <= p.radius + c.T.frame.radius && f.pos.y < 6) {
    hitFrame(c, 'shell', p.damage, findEnemyAny(c.s, p.sourceId), { x: at.x, y: at.y + 1, z: at.z }, c.T.mortar.poise)
  }
}

/** [BUL] Shielded in front and slow to turn: flank it, or break the shield with the blade or the beam. Slams close. */
function bulwarkAi(c: Ctx, e: Enemy, d: number, ux: number, uz: number, move: (v: { x: number; z: number }) => void) {
  const { s, T, wdt } = c
  const B = T.bulwark
  const f = s.frame
  if (e.mode !== 'lunge' && e.mode !== 'windup') e.facing = turnToward(e.facing, Math.atan2(f.pos.x - e.pos.x, f.pos.z - e.pos.z), B.turnRate * wdt)
  if (e.mode === 'chase') {
    const F = fwd(e.facing)
    if (d > B.slamRange - 1) move({ x: (F.x * 0.6 + ux * 0.4) * B.speed, z: (F.z * 0.6 + uz * 0.4) * B.speed })
    e.attackIn -= wdt
    if (e.attackIn <= 0 && d <= B.slamRange && mayAttack(c, e)) {
      e.mode = 'windup'; e.t = 0
      const at = { x: e.pos.x + F.x * 2, y: 0, z: e.pos.z + F.z * 2 }
      e.aim = at
      telegraph(c, e, 'slam', at, B.windupSec)
    }
  } else if (e.mode === 'windup' && e.t >= B.windupSec) {
    const at = e.aim ?? e.pos
    c.ev.push({ type: 'slam', id: e.id, pos: { ...at }, radius: B.slamRadius })
    if (Math.hypot(f.pos.x - at.x, f.pos.z - at.z) <= B.slamRadius && f.pos.y < 3) hitFrame(c, 'slam', B.slamDamage, e, f.pos, B.poise)
    e.mode = 'recover'; e.t = 0
  } else if (e.mode === 'recover' && e.t >= B.recoverSec) { e.mode = 'chase'; e.t = 0; e.attackIn = attackTimer(c, 'bulwark') }
}

/** [WEA] Keeps its distance and lays creep that slows the frame and stops it skating: the open ground shrinks. */
function weaverAi(c: Ctx, e: Enemy, d: number, ux: number, uz: number, move: (v: { x: number; z: number }) => void) {
  const { s, T, wdt } = c
  const W = T.weaver
  let radial = 0
  if (d > W.keepRange + W.rangeBand) radial = W.speed
  else if (d < W.keepRange - W.rangeBand) radial = -W.speed
  const tang = W.speed * 0.8
  move({ x: ux * radial - uz * e.strafe * tang, z: uz * radial + ux * e.strafe * tang })
  e.attackIn -= wdt
  if (e.attackIn <= 0) {
    e.attackIn = W.layEvery
    s.creep.push({ x: e.pos.x, z: e.pos.z, r: W.creepRadius, life: W.creepLife, owner: e.id })
    if (s.creep.length > W.creepMax) s.creep.splice(0, s.creep.length - W.creepMax)
  }
  if (rand(s) < wdt * 0.15) e.strafe = e.strafe === 1 ? -1 : 1
}

/** [SKM] Flies: orbits and fires down; dives at a frame in the air (and every few attacks), then sits low and open. */
function skimmerAi(c: Ctx, e: Enemy, d: number, ux: number, uz: number, move: (v: { x: number; z: number }) => void) {
  const { s, T, wdt } = c
  const K = T.skimmer
  const f = s.frame
  if (e.mode === 'chase') {
    const radial = clamp((d - K.orbitRange) * 1.2, -K.speed, K.speed)
    const tang = Math.sqrt(Math.max(0, K.speed * K.speed - radial * radial))
    move({ x: ux * radial - uz * e.strafe * tang, z: uz * radial + ux * e.strafe * tang })
    e.attackIn -= wdt
    if (e.attackIn <= 0 && mayAttack(c, e)) {
      e.mode = 'windup'; e.t = 0
      const dive = f.pos.y > 3 || e.shots + 1 >= K.diveEvery
      if (dive) { e.aim = predict(c, K.warnSec + 0.3, 0.7); telegraph(c, e, 'dive', e.aim, K.warnSec) } else e.aim = null
    }
  } else if (e.mode === 'windup') {
    if (e.aim) { // a dive: hover still for the tell, then drop on the mark
      if (e.t >= K.warnSec) { e.mode = 'lunge'; e.t = 0; e.shots = 0 }
    } else if (e.t >= K.windupSec) {
      const from: Vec3 = { x: e.pos.x, y: e.pos.y, z: e.pos.z }
      const fc = frameCentre(c)
      fireBolt(c, e, from, predict(c, Math.hypot(fc.x - from.x, fc.y - from.y, fc.z - from.z) / T.lancer.boltSpeed, T.lancer.lead), T.lancer.boltSpeed, K.boltDamage)
      e.shots++
      e.mode = 'chase'; e.t = 0; e.attackIn = attackTimer(c, 'skimmer')
    }
  } else if (e.mode === 'lunge') {
    const a = e.aim ?? frameCentre(c)
    const ax = a.x - e.pos.x, ay = a.y - (e.pos.y + e.radius), az = a.z - e.pos.z
    const al = Math.hypot(ax, ay, az)
    if (al > EPS) {
      const sp = Math.min(K.diveSpeed, al / wdt)
      move({ x: (ax / al) * sp, z: (az / al) * sp })
      e.pos.y = Math.max(0.5, e.pos.y + (ay / al) * sp * wdt)
    }
    if (near3(frameCentre(c), enemyCentre(e), K.diveReach + T.frame.radius)) {
      hitFrame(c, 'dive', K.diveDamage, e, f.pos, K.poise)
      e.mode = 'recover'; e.t = 0
    } else if (e.t >= K.diveSec || al < 1) { e.mode = 'recover'; e.t = 0 }
  } else if (e.mode === 'recover') {
    e.pos.y = Math.max(0.5, e.pos.y - 8 * wdt) // sits low: the blade can reach it
    if (e.t >= K.recoverSec) { e.mode = 'chase'; e.t = 0; e.attackIn = attackTimer(c, 'skimmer') }
  }
}

/** [NST] A planted hive: spawns Spores until it is destroyed. The surge does not end while one stands. */
function nestAi(c: Ctx, e: Enemy) {
  const { s, T, wdt } = c
  e.attackIn -= wdt
  if (e.attackIn > 0) return
  e.attackIn = T.nest.spawnEvery
  const nests = s.enemies.filter((o) => o.kind === 'nest' && o.hp > 0).length
  const spores = s.enemies.filter((o) => o.kind === 'spore' && o.hp > 0).length
  if (spores < T.nest.maxChildren * nests && s.enemies.length < T.caps.enemies) {
    e.shots = (e.shots ?? 0) + 1
    // [NST-1] every stalkerEvery-th brood is a Stalker
    spawnEnemy(c, T.nest.stalkerEvery > 0 && e.shots % T.nest.stalkerEvery === 0 ? 'stalker' : 'spore', e.pos)
  }
}

// ---------------------------------------------------------------- the hive boss [HIV]
/** Slot angles (from the hive's facing) and heights: plates on the four quarters, sacs on the flanks and the tail. */
const PLATE_SLOTS = [PI / 4, -PI / 4, (3 * PI) / 4, (-3 * PI) / 4] // front-left, front-right, back-left, back-right
const SAC_SLOTS = [PI / 2, -PI / 2, PI]

function partOffset(T: Tuning, kind: 'plate' | 'sac', slot: number): { ang: number; r: number; y: number } {
  const R = T.hive.radius
  return kind === 'plate' ? { ang: PLATE_SLOTS[slot], r: R * 0.78, y: R * 0.35 } : { ang: SAC_SLOTS[slot], r: R * 1.05, y: R * 0.1 }
}

/** [HIV-1] Parts ride the hive; a part whose hive is gone dies with it. */
function placeParts(c: Ctx) {
  const { s, T } = c
  for (const e of s.enemies) {
    if (e.parent === undefined || e.hp <= 0) continue
    const h = s.enemies.find((o) => o.id === e.parent && o.hp > 0)
    if (!h) { e.hp = 0; c.burst.add(e.id); continue }
    const o = partOffset(T, e.kind as 'plate' | 'sac', e.slot ?? 0)
    const a = h.facing + o.ang
    e.pos.x = h.pos.x + Math.sin(a) * o.r
    e.pos.z = h.pos.z + Math.cos(a) * o.r
    e.pos.y = h.pos.y + o.y
    e.facing = a
    if (h.mode === 'emerge') { e.mode = 'emerge'; e.t = h.t } else if (e.mode === 'emerge') { e.mode = 'hold'; e.t = 0 }
  }
}

function spawnHive(c: Ctx, at: { x: number; z: number }) {
  const { s, T } = c
  spawnEnemy(c, 'hive', at)
  const h = s.enemies[s.enemies.length - 1]
  h.pos.x = at.x; h.pos.z = at.z
  h.phase = 1
  h.chargeIn = T.hive.chargeEvery
  h.barrageIn = T.hive.barrageEvery * 0.6
  for (let i = 0; i < PLATE_SLOTS.length; i++) { spawnEnemy(c, 'plate', at); Object.assign(s.enemies[s.enemies.length - 1], { parent: h.id, slot: i }) }
  for (let i = 0; i < SAC_SLOTS.length; i++) { spawnEnemy(c, 'sac', at); Object.assign(s.enemies[s.enemies.length - 1], { parent: h.id, slot: i }) }
  placeParts(c)
}

const partsOf = (s: GameState, h: Enemy, kind: 'plate' | 'sac') => s.enemies.filter((e) => e.parent === h.id && e.kind === kind && e.hp > 0)

/** [HIV-2] The plate covering the quarter a blow comes from, if it stands (phase 3: none). */
function coveringPlate(c: Ctx, h: Enemy, from: { x: number; z: number }): Enemy | null {
  if ((h.phase ?? 1) >= 3) return null
  const rel = wrapPi(Math.atan2(from.x - h.pos.x, from.z - h.pos.z) - h.facing)
  let best: Enemy | null = null, bd = Infinity
  for (const p of partsOf(c.s, h, 'plate')) {
    const d = Math.abs(wrapPi(rel - PLATE_SLOTS[p.slot ?? 0]))
    if (d <= PI / 4 + 1e-9 && d < bd) { bd = d; best = p }
  }
  return best
}

function hivePhase(c: Ctx, h: Enemy) {
  const T = c.T.hive
  const frac = h.hp / h.hpMax
  const plates = partsOf(c.s, h, 'plate').length
  const cur = h.phase ?? 1
  h.phaseT = (h.phaseT ?? 0) + c.wdt
  if (c.s.level && T.checkpointEvery > 0) { // [CHK-3] a story boss also saves a checkpoint at every share of its armour lost
    h.cpNext ??= 1 - T.checkpointEvery
    if (frac <= h.cpNext && frac > 0) {
      while (h.cpNext >= frac) h.cpNext -= T.checkpointEvery
      c.s.level.checkpoints++
      c.ev.push({ type: 'checkpoint', why: 'phase' })
    }
  }
  // one phase at a time; phase 2 lasts at least phase2MinSec
  const want = frac <= T.phase3At || plates === 0 ? 3 : frac <= T.phase2At || plates <= 2 ? 2 : 1
  const next = cur === 1 && want >= 2 ? 2 : cur === 2 && want === 3 && h.phaseT >= T.phase2MinSec ? 3 : cur
  if (next > cur) {
    h.phase = next as 2 | 3
    h.phaseT = 0
    const want = next
    h.chargeIn = want === 3 ? T.waveWarn + 1 : T.chargeWarn + 1.5
    c.ev.push({ type: 'phase', id: h.id, phase: h.phase })
    // the brood answers: escorts from the vents farthest from the frame
    const f = c.s.frame
    const vents = [...c.M.arena.vents].sort((a, b) => Math.hypot(b.x - f.pos.x, b.z - f.pos.z) - Math.hypot(a.x - f.pos.x, a.z - f.pos.z))
    const esc = (want === 2 ? T.escort2 : T.escort3) as EnemyKind[]
    esc.forEach((k, i) => { if (c.s.enemies.length < c.T.caps.enemies) spawnEnemy(c, k, vents[i % vents.length]) })
    if (c.s.level) { c.s.level.checkpoints++; c.ev.push({ type: 'checkpoint', why: 'phase' }) } // [CHK-3] a retry starts at this phase
  }
}

function hiveAi(c: Ctx, e: Enemy, d: number, ux: number, uz: number, move: (v: { x: number; z: number }) => void) {
  const { s, T, M, wdt } = c
  const H = T.hive
  const f = s.frame
  hivePhase(c, e)
  const ph = e.phase ?? 1
  const rage = ph >= 2 ? H.rageSpeed : 1
  const reach = d - e.radius
  if (e.mode === 'chase') {
    e.facing = turnToward(e.facing, Math.atan2(f.pos.x - e.pos.x, f.pos.z - e.pos.z), H.turnRate * rage * wdt)
    const F = fwd(e.facing)
    if (reach > H.sweepRange * 0.6) move({ x: F.x * H.speed * rage, z: F.z * H.speed * rage })
    e.attackIn -= wdt
    e.chargeIn = (e.chargeIn ?? 0) - wdt
    e.barrageIn = (e.barrageIn ?? 0) - wdt
    if ((e.barrageIn ?? 0) <= 0) { // [HIV-6] the spore mortar barrage (slower in phase 1)
      e.barrageIn = H.barrageEvery * (ph === 1 ? H.barragePhase1 : 1)
      for (let i = 0; i < H.barrageShells; i++) {
        const a = (i / H.barrageShells) * PI * 2 + rand(s) * 0.6
        const p = predict(c, H.barrageFlight, 0.8)
        const rr = i === 0 ? 0 : H.barrageSpread * (0.5 + rand(s) * 0.5)
        lobShell(c, e, { x: p.x + Math.sin(a) * rr, y: 0, z: p.z + Math.cos(a) * rr }, e.radius * 1.6)
      }
    }
    if (ph === 2 && (e.chargeIn ?? 0) <= 0 && reach > 6) { // [HIV-6] set for a charge down the lane through the frame
      e.mode = 'pounce'; e.t = 0
      e.facing = Math.atan2(f.pos.x - e.pos.x, f.pos.z - e.pos.z)
      e.aim = { x: f.pos.x, y: 0, z: f.pos.z }
      telegraph(c, e, 'charge', e.aim, H.chargeWarn)
    } else if (ph === 3 && (e.chargeIn ?? 0) <= 0) { // [HIV-7] rear for a shockwave
      e.mode = 'windup'; e.t = 0; e.aim = null
      telegraph(c, e, 'wave', { x: e.pos.x, y: 0, z: e.pos.z }, H.waveWarn)
    } else if (e.attackIn <= 0 && reach <= H.sweepRange) { // [HIV-5] the sweep
      e.mode = 'windup'; e.t = 0
      const F2 = fwd(e.facing)
      e.aim = { x: e.pos.x + F2.x * e.radius * 0.5, y: 0, z: e.pos.z + F2.z * e.radius * 0.5 } // a stamp all round, reaching farther in front
      telegraph(c, e, 'slam', e.aim, H.sweepWarn)
    }
  } else if (e.mode === 'windup') {
    if (e.aim && e.t >= H.sweepWarn) {
      const at = e.aim
      c.ev.push({ type: 'slam', id: e.id, pos: { ...at }, radius: H.sweepRadius })
      if (Math.hypot(f.pos.x - at.x, f.pos.z - at.z) <= H.sweepRadius && f.pos.y < 3.5) hitFrame(c, 'slam', H.sweepDamage, e, f.pos, H.sweepPoise)
      e.mode = 'recover'; e.t = 0; e.aim = null
    } else if (!e.aim && e.t >= H.waveWarn) {
      const id = s.nextId++
      s.projectiles.push({ id, kind: 'wave', targetId: null, owner: 'enemy', sourceId: e.id, pos: { x: e.pos.x, y: 0, z: e.pos.z }, vel: { x: 0, y: 0, z: 0 }, life: H.waveRange / H.waveSpeed, radius: e.radius, damage: H.waveDamage })
      capProjectiles(c)
      e.chargeIn = H.waveEvery
      e.shots = (e.shots ?? 0) + 1
      if (e.shots % 2 === 1) { e.t = H.waveWarn - H.waveGap; return } // a second ring follows the first
      e.mode = 'recover'; e.t = 0
    }
  } else if (e.mode === 'pounce') { // the charge's set: still, the lane shown
    if (e.t >= H.chargeWarn) { e.mode = 'lunge'; e.t = 0; e.shots = 0 }
  } else if (e.mode === 'lunge') {
    const F = fwd(e.facing)
    move({ x: F.x * H.chargeSpeed, z: F.z * H.chargeSpeed })
    if (e.shots === 0 && Math.hypot(f.pos.x - e.pos.x, f.pos.z - e.pos.z) <= e.radius + T.frame.radius && f.pos.y < e.radius * 1.4) {
      e.shots = 1
      hitFrame(c, 'charge', H.chargeDamage, e, f.pos, H.chargePoise)
    }
    const wall = nearEdge(c, e.pos.x, e.pos.z, e.radius + 6)
    if (e.t >= H.chargeSec || wall) { e.mode = 'recover'; e.t = 0; e.chargeIn = H.chargeEvery }
  } else if (e.mode === 'recover') {
    if (e.t >= H.recoverSec) { e.mode = 'chase'; e.t = 0; e.attackIn = H.sweepEvery }
  }
}

/** [HIV-3] A sac spawns a Spore beside it while there are few enough. */
function sacAi(c: Ctx, e: Enemy) {
  const { s, T, wdt } = c
  e.attackIn -= wdt
  if (e.attackIn > 0) return
  e.attackIn = T.hive.sacSpawnEvery
  const spores = s.enemies.filter((o) => o.kind === 'spore' && o.hp > 0).length
  if (spores < T.hive.sacMaxSpores && s.enemies.length < T.caps.enemies) {
    const out = fwd(e.facing)
    spawnEnemy(c, 'spore', { x: e.pos.x + out.x * 3, z: e.pos.z + out.z * 3 })
  }
}

/** A lobbed shell (MOR-3) from `e` to `aim`, launched `up` metres above it. */
function lobShell(c: Ctx, e: Enemy, aim0: Vec3, up: number) {
  const { s, T, M } = c
  const from: Vec3 = { x: e.pos.x, y: e.pos.y + up, z: e.pos.z }
  const aim: Vec3 = aimInside(c, aim0)
  const g = T.frame.gravity, tf = T.hive.barrageFlight // [HIV-6] the barrage's own flight (its warning), blast and damage
  const id = s.nextId++
  s.projectiles.push({
    id, kind: 'shell', targetId: null, owner: 'enemy', sourceId: e.id, pos: from,
    vel: { x: (aim.x - from.x) / tf, y: (aim.y - from.y + 0.5 * g * tf * tf) / tf, z: (aim.z - from.z) / tf },
    life: tf + 1, radius: T.hive.shellRadius, damage: T.hive.shellDamage, aim,
  })
  capProjectiles(c)
  telegraph(c, e, 'shell', aim, tf)
}

/** [WEA-2] Creep withers over time, and fast once its Weaver is dead. */
function creepStage(c: Ctx) {
  const { s, T, wdt } = c
  for (const k of s.creep) {
    k.life -= wdt
    if (k.owner !== 0 && !s.enemies.some((e) => e.id === k.owner && e.hp > 0)) { k.life = Math.min(k.life, T.weaver.fadeOnDeath); k.owner = 0 }
  }
  s.creep = s.creep.filter((k) => k.life > 0)
}

export function onCreep(s: GameState, x: number, z: number): boolean {
  for (const k of s.creep) if ((x - k.x) ** 2 + (z - k.z) ** 2 <= k.r * k.r) return true
  return false
}

/** [SWM-2] Enemies push apart, out of pillars and out of the frame; the frame is never pushed (except out of the hive, HIV-1). */
function separationStage(c: Ctx) {
  const { s, T, M } = c
  const f = s.frame
  const en = s.enemies
  for (let i = 0; i < en.length; i++) {
    for (let j = i + 1; j < en.length; j++) {
      const a = en[i], b = en[j]
      if (Math.abs(a.pos.y - b.pos.y) > 3) continue // a Skimmer flies over the swarm
      if (a.parent !== undefined || b.parent !== undefined) continue // parts ride the hive [HIV-1]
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
    if (e.parent !== undefined) continue // parts ride the hive [HIV-1]
    if (e.kind === 'hive') { // [HIV-1] the mound is not shoved: it shoves the frame out of itself
      const dx = f.pos.x - e.pos.x, dz = f.pos.z - e.pos.z
      const d = Math.hypot(dx, dz), min = T.frame.radius + e.radius
      if (d < min && f.pos.y < e.radius * 1.4) {
        if (d < EPS) { f.pos.x = e.pos.x + min } else { f.pos.x = e.pos.x + (dx / d) * min; f.pos.z = e.pos.z + (dz / d) * min }
        resolveCircle(f.pos, T.frame.radius, c)
      }
      resolveCircle(e.pos, e.radius, c)
      continue
    }
    if (f.pos.y <= e.pos.y + e.radius * 2) { // a hovering frame does not shove what is below it
      const dx = e.pos.x - f.pos.x, dz = e.pos.z - f.pos.z
      const d = Math.hypot(dx, dz), min = T.frame.radius + e.radius
      if (d < min) {
        if (d < EPS) { e.pos.x = f.pos.x + min; e.pos.z = f.pos.z } else { e.pos.x = f.pos.x + (dx / d) * min; e.pos.z = f.pos.z + (dz / d) * min }
      }
    }
    resolveCircle(e.pos, e.radius, c)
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
    if (p.kind === 'wave') { // [HIV-7] a ring along the ground; a frame in the air clears it
      p.radius += T.hive.waveSpeed * pdt
      p.life -= pdt
      const f = s.frame
      const d = Math.hypot(f.pos.x - p.pos.x, f.pos.z - p.pos.z)
      if (p.targetId === null && Math.abs(d - p.radius) <= T.hive.waveWidth + T.frame.radius * 0.5 && f.pos.y < T.hive.waveClear) {
        p.targetId = 0 // it hits once
        hitFrame(c, 'wave', p.damage, findEnemyAny(s, p.sourceId), { ...f.pos }, T.hive.wavePoise)
      }
      if (p.life > 0) keep.push(p)
      continue
    }
    if (p.kind === 'shell') { // [MOR-3] a lobbed shell: over the pillars, bursts where it lands
      p.vel.y -= T.frame.gravity * pdt
      p.pos.x += p.vel.x * pdt; p.pos.y += p.vel.y * pdt; p.pos.z += p.vel.z * pdt
      p.life -= pdt
      if (p.pos.y <= 0 || p.life <= 0) shellBlast(c, p, { x: p.pos.x, y: 0, z: p.pos.z })
      else keep.push(p)
      continue
    }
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
        else { // [GUN-6] the rifle is a close-range weapon: damage falls off past falloffStart
          s.stats.shotHits++
          const G = T.gun, fd = Math.hypot(target.pos.x - s.frame.pos.x, target.pos.z - s.frame.pos.z)
          const k = fd <= G.falloffStart ? 1 : Math.max(G.falloffMin, 1 - (1 - G.falloffMin) * (fd - G.falloffStart) / (G.falloffEnd - G.falloffStart))
          dealDamage(c, target, p.damage * k, 'gun')
        }
        removed = true
      } else if (tWall <= 1) {
        if (p.kind === 'missile') explodeMissile(c, at(tWall), null)
        removed = true
      }
    } else {
      const t = segSphere(p.pos, d, frameCentre(c), T.frame.hitRadius + p.radius)
      if (t >= 0 && t <= tWall) {
        hitFrame(c, 'bolt', p.damage, findEnemyAny(s, p.sourceId), p.pos, T.lancer.poise)
        removed = true
      } else if (tWall <= 1) removed = true
    }
    if (!removed) {
      p.pos.x += d.x; p.pos.y += d.y; p.pos.z += d.z
      p.life -= pdt
      if (p.kind === 'missile' && p.pos.y <= 0) { explodeMissile(c, { x: p.pos.x, y: 0, z: p.pos.z }, null); removed = true } // the ground
      else if (p.life <= 0 || p.pos.y < 0 || offGround(c, p.pos.x, p.pos.z)) removed = true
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
  let hiveDown: Enemy | null = null
  for (const e of s.enemies) {
    if (e.hp > 0) { alive.push(e); continue }
    if (!c.burst.has(e.id)) {
      s.stats.kills++
      if (e.kind === 'nest') s.stats.nests++
      const by = c.killedBy.get(e.id) ?? 'gun'
      const close = Math.hypot(e.pos.x - s.frame.pos.x, e.pos.z - s.frame.pos.z) <= c.T.director.closeKill
      if ((close || by === 'melee' || by === 'rush' || by === 'storm') && s.frame.odLeft <= 0) s.frame.od = Math.min(c.T.overdrive.max, s.frame.od + c.T.director.closeKillOd) // [DIR-4]
      c.ev.push({ type: 'kill', id: e.id, kind: e.kind, source: c.killedBy.get(e.id) ?? 'gun', pos: enemyCentre(e) })
    }
    if (s.frame.lockId === e.id) { s.frame.lockId = null; c.ev.push({ type: 'lock', id: null }) } // [LOCK-2]
    if (e.parent !== undefined && !c.burst.has(e.id)) c.ev.push({ type: 'partBreak', id: e.id, parentId: e.parent, kind: e.kind as 'plate' | 'sac', pos: enemyCentre(e) })
    if (e.kind === 'hive') hiveDown = e
  }
  s.enemies = alive
  if (hiveDown) { // [HIV-8] the swarm collapses with its mother hive
    c.ev.push({ type: 'bossDown', id: hiveDown.id, pos: enemyCentre(hiveDown) })
    for (const e of s.enemies) c.ev.push({ type: 'burst', id: e.id, pos: enemyCentre(e) })
    s.enemies = []
    s.surge.queue = []
    s.projectiles = s.projectiles.filter((p) => p.owner === 'frame')
  }
}

// ---------------------------------------------------------------- surges [MIS, DIR]
const SURGE_KEYS: Record<Exclude<EnemyKind, 'nest' | 'hive' | 'plate' | 'sac'>, string> = { spore: 'spores', lancer: 'lancers', stalker: 'stalkers', mortar: 'mortars', bulwark: 'bulwarks', weaver: 'weavers', skimmer: 'skimmers' }

/** [DIR-1] The surge's enemies in the order they come: kinds dealt round-robin so every pack is mixed. */
function surgeQueue(def: Record<string, number>): EnemyKind[] {
  const left = new Map<EnemyKind, number>()
  for (const k of ENEMY_KINDS) if (k in SURGE_KEYS) left.set(k, Math.max(0, Math.floor(def[SURGE_KEYS[k as keyof typeof SURGE_KEYS]] ?? 0)))
  const out: EnemyKind[] = []
  for (;;) {
    let any = false
    for (const k of ENEMY_KINDS) {
      const n = left.get(k) ?? 0
      if (n <= 0) continue
      const take = k === 'spore' ? Math.min(n, 3) : 1 // Spores come three at a time between the others
      for (let i = 0; i < take; i++) out.push(k)
      left.set(k, n - take)
      any = true
    }
    if (!any) return out
  }
}

/** [DIR-2] Which vent the next pack comes from: ahead of the frame, then behind it, then a pincer from both flanks. */
function pickVent(c: Ctx, pattern: number): number {
  const { s, M } = c
  const f = s.frame
  const F = fwd(f.yaw)
  const R = rgt(f.yaw)
  const pt = pattern === 0 ? { x: f.pos.x + F.x * 40, z: f.pos.z + F.z * 40 } : pattern === 1 ? { x: f.pos.x - F.x * 40, z: f.pos.z - F.z * 40 } : { x: f.pos.x + R.x * 40, z: f.pos.z + R.z * 40 }
  let best = 0, bd = Infinity
  M.arena.vents.forEach((v, i) => { const d = Math.hypot(v.x - pt.x, v.z - pt.z); if (d < bd) { bd = d; best = i } })
  return best
}

function farthestVent(c: Ctx, from: number): number {
  const vs = c.M.arena.vents
  let best = from, bd = -1
  vs.forEach((v, i) => { const d = Math.hypot(v.x - vs[from].x, v.z - vs[from].z); if (d > bd) { bd = d; best = i } })
  return best
}

function surgeStage(c: Ctx) {
  const { s, T, M, wdt } = c
  const sg = s.surge
  const D = T.director
  const last = M.surges.length - 1
  if (sg.delay >= 0) {
    sg.delay -= wdt
    if (sg.delay > 0 || sg.index >= last) return
    sg.index++
    const def = M.surges[sg.index] as unknown as Record<string, number>
    sg.queue = surgeQueue(def)
    sg.spawnTimer = 0
    sg.packLeft = 0
    sg.delay = -1
    c.ev.push({ type: 'surge', index: sg.index, of: M.surges.length })
    // [NST-1] nests are planted at the vents farthest from the frame, at once
    const nests = Math.max(0, Math.floor(def.nests ?? 0))
    const f = s.frame
    const order = M.arena.vents.map((v, i) => ({ i, d: Math.hypot(v.x - f.pos.x, v.z - f.pos.z) })).sort((a, b) => b.d - a.d)
    for (let n = 0; n < nests && n < order.length; n++) spawnEnemy(c, 'nest', M.arena.vents[order[n].i])
    if ((def.boss ?? 0) > 0) spawnHive(c, M.arena.vents[order[0].i]) // [HIV-8] the hive rises at the vent farthest from the frame
  }
  if (sg.queue.length > 0) {
    sg.spawnTimer -= wdt
    while (sg.queue.length > 0 && sg.spawnTimer <= 0 && s.enemies.length < T.caps.enemies) {
      if (sg.packLeft <= 0) { // a new pack
        sg.packLeft = D.packMin + Math.floor(rand(s) * (D.packMax - D.packMin + 1))
        sg.packVent = pickVent(c, sg.packs % 3)
        sg.packs++
      }
      const pincer = (sg.packs - 1) % 3 === 2
      const base = sg.packVent
      if (pincer && sg.packLeft % 2 === 0) sg.packVent = farthestVent(c, base) // [DIR-2] alternate flanks
      spawnEnemy(c, sg.queue.shift() as EnemyKind)
      sg.packVent = base
      sg.packLeft--
      sg.spawnTimer += sg.packLeft > 0 ? T.mission.spawnInterval : D.packGap
    }
    if (sg.queue.length > 0 && sg.spawnTimer < 0) sg.spawnTimer = 0 // spawning waits at the cap
  } else if (s.enemies.length === 0 && sg.index < last) {
    sg.delay = T.mission.surgeDelay // [MIS-2]
  }
}

function outcomeStage(c: Ctx) {
  const { s, M } = c
  if (s.status !== 'playing') return
  if (s.frame.hp <= 0) { s.frame.hp = 0; s.status = 'lost'; c.ev.push({ type: 'missionFailed' }); return }
  if (c.L) return // [LVL-5] a story level is won or lost by its runner
  const sg = s.surge
  // [CMP-2] a nest sortie is won when the last surge is out and every nest is dead: the rest of the swarm bursts
  if (M.objective === 'nests' && sg.index === M.surges.length - 1 && sg.delay < 0 && sg.queue.length === 0 && s.stats.nests > 0 && !s.enemies.some((e) => e.kind === 'nest')) {
    for (const e of s.enemies) c.ev.push({ type: 'burst', id: e.id, pos: enemyCentre(e) })
    s.enemies = []
    s.projectiles = s.projectiles.filter((p) => p.owner === 'frame')
  }
  if (sg.index === M.surges.length - 1 && sg.delay < 0 && sg.queue.length === 0 && s.enemies.length === 0) {
    s.status = 'won'
    c.ev.push({ type: 'missionComplete' })
  }
}
