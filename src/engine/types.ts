// FROZEN CONTRACT (M1). The engine and the client meet here. Changing a shape needs a matching edit to
// docs/spec/10-rules.md section 0 and both sides. Spec ids are in brackets.
// No DOM, three.js or React anywhere in src/engine/. State is plain JSON [ARCH-6].
import type tuningJson from '../data/tuning.json'
import type missionsJson from '../data/missions.json'

export type Tuning = Omit<typeof tuningJson, '$comment'>
export type MissionData = (typeof missionsJson)['missions'][number]

export interface Vec3 { x: number; y: number; z: number }
export interface Vec2 { x: number; z: number }

/** [ARCH-1] `tuning` overrides whole keys inside a group: `{ dash: { charges: 5 } }` keeps the other dash keys. */
export interface Setup {
  missionId: string
  seed: number
  tuning?: { [G in keyof Tuning]?: Tuning[G] extends object ? Partial<Tuning[G]> : Tuning[G] }
}

/** [IN-1] One tick of pilot input. Sticks in camera space; camYaw/camPitch are the camera's facing. */
export interface PilotInput {
  moveX: number
  moveY: number
  camYaw: number
  camPitch: number
  boost: boolean
  dash: boolean
  melee: boolean
  fire: boolean
  lockCycle: boolean
}

export const idleInput = (camYaw = 0): PilotInput => ({
  moveX: 0, moveY: 0, camYaw, camPitch: 0, boost: false, dash: false, melee: false, fire: false, lockCycle: false,
})

export interface DashState {
  t: number // seconds since the dash started
  dir: Vec2 // unit direction
}

export interface MeleeState {
  step: 0 | 1 | 2
  t: number // seconds into this step
  queued: boolean
  struck: boolean // the hit moment of this step has happened
  targetId: number | null // lunge target [MEL-2]
}

export interface Frame {
  pos: Vec3
  vel: Vec3
  yaw: number
  hp: number
  heat: number
  heatIdle: number // seconds since the last heat gain [HEAT-2]
  vent: number // seconds of venting left; 0 = not venting [HEAT-3]
  dashCharges: number
  dashRecharge: number // seconds accumulated toward the next charge [DASH-1]
  dash: DashState | null
  invuln: number // seconds of invulnerability left [DASH-3, PHASE-2]
  melee: MeleeState | null
  gunCooldown: number
  firing: boolean // the rifle fired or is held and able this tick (client pose)
  aimYaw: number // the yaw the rifle is aimed along (client pose)
  boosting: boolean
  lockId: number | null
}

export type EnemyKind = 'spore' | 'lancer'
export type EnemyMode = 'emerge' | 'chase' | 'windup' | 'hold'

export interface Enemy {
  id: number
  kind: EnemyKind
  pos: Vec3
  vel: Vec2 // knockback / movement velocity on the ground
  hp: number
  hpMax: number
  radius: number
  mode: EnemyMode
  t: number // seconds in the current mode
  attackIn: number // lancer: seconds until the next wind-up
  strafe: 1 | -1 // lancer strafe direction
}

export interface Projectile {
  id: number
  owner: 'frame' | 'enemy'
  sourceId: number // enemy id for bolts; 0 for frame rounds
  pos: Vec3
  vel: Vec3
  life: number // seconds left
  radius: number
  damage: number
}

export interface SurgeState {
  index: number // current surge, -1 before the first
  queue: EnemyKind[] // still to spawn in this surge
  spawnTimer: number
  delay: number // seconds until the next surge starts; < 0 when a surge is running
  spawned: number // total spawns, picks the vent [MIS-3]
}

export interface Stats {
  kills: number
  shots: number
  shotHits: number
  meleeHits: number
  dashes: number
  dodges: number
  phaseSteps: number
  overheats: number
  damageTaken: number
  damageDealt: number
}

export type Status = 'playing' | 'won' | 'lost'

export interface GameState {
  v: 1
  setup: Setup
  tick: number
  status: Status
  rng: [number, number, number, number]
  nextId: number
  frame: Frame
  enemies: Enemy[]
  projectiles: Projectile[]
  surge: SurgeState
  slowmo: number // real seconds of Phase Step slow motion left [PHASE-3]
  stats: Stats
}

/** [EVT-1] */
export type GameEvent =
  | { type: 'surge'; index: number; of: number }
  | { type: 'spawn'; id: number; kind: EnemyKind; pos: Vec3 }
  | { type: 'shot'; id: number; from: Vec3; to: Vec3 }
  | { type: 'hit'; target: 'frame' | number; source: 'gun' | 'melee' | 'burst' | 'bolt'; base: number; final: number; hpAfter: number; pos: Vec3 }
  | { type: 'kill'; id: number; kind: EnemyKind; source: 'gun' | 'melee'; pos: Vec3 }
  | { type: 'burst'; id: number; pos: Vec3 }
  | { type: 'boltFired'; id: number; from: Vec3 }
  | { type: 'dash'; dir: Vec2 }
  | { type: 'dodged'; source: 'burst' | 'bolt' }
  | { type: 'phaseStep'; from: Vec3; to: Vec3; attackerId: number | null }
  | { type: 'slash'; step: 0 | 1 | 2 }
  | { type: 'overheat' }
  | { type: 'vented' }
  | { type: 'lock'; id: number | null }
  | { type: 'missionComplete' }
  | { type: 'missionFailed' }

export interface StepResult { state: GameState; events: GameEvent[] }

/** [ARCH-4] Every number the HUD shows. */
export interface Hud {
  hp: number
  hpMax: number
  heat: number
  heatMax: number
  venting: boolean
  ventLeft: number
  dashCharges: number
  dashMax: number
  dashRechargeFrac: number // 0..1 toward the next charge
  dashReady: boolean
  gunReady: boolean
  boosting: boolean
  altitude: number
  surgeIndex: number // 0-based; -1 before the first
  surgeCount: number
  enemiesLeft: number // alive + still to spawn in this surge
  nextSurgeIn: number // seconds; 0 when a surge is running
  lockId: number | null
  lockHp: number | null
  lockHpMax: number | null
  slowmo: boolean
  timeSec: number
  status: Status
  stats: Stats
  missionName: string
}

/** [SAV-2] What Continue names. */
export interface SaveSummary {
  missionName: string
  surgeLabel: string // "Surge 2 of 3"
  kills: number
  armourPct: number
  timeSec: number
}
