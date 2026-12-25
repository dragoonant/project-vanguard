// FROZEN CONTRACT (M1, widened for M2 and M2b on 2026-12-22). The engine and the client meet here. Changing a shape needs a matching edit to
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
  /** [DRN-1] Missing = ["pike", "aegis"]. */
  loadout?: Loadout
}

export type DroneKind = 'pike' | 'aegis'
export interface Loadout { drones: DroneKind[] }

/** [IN-1] One tick of pilot input. Sticks in camera space; camYaw/camPitch are the camera's facing. */
export interface PilotInput {
  moveX: number
  moveY: number
  camYaw: number
  camPitch: number
  boost: boolean
  dash: boolean
  /** [DASH-6] the dash button is down (held): after a quick boost the frame slides on at boost speed. Optional: absent = not held */
  dashHeld?: boolean
  melee: boolean
  fire: boolean
  lockCycle: boolean
  beam: boolean // held: charge the back cannons; release fires [BEAM-1, BEAM-2]
  missiles: boolean // held: paint targets; release fires [MSL-1, MSL-2]
  overdrive: boolean // press [OVD-2, OVD-5]
  skill1: boolean // press: Wing Storm [ARC-2]
  skill2: boolean // press: Blade Rush [ARC-3]
  /** [GUN-3, LOCK-1] Where the crosshair ray starts: the camera's world position. null = the frame's centre. */
  aimFrom: Vec3 | null
}

export const idleInput = (camYaw = 0): PilotInput => ({
  moveX: 0, moveY: 0, camYaw, camPitch: 0, boost: false, dash: false, melee: false, fire: false, lockCycle: false,
  beam: false, missiles: false, overdrive: false, skill1: false, skill2: false, aimFrom: null,
})

export interface DashState {
  t: number // seconds since the dash started
  dir: Vec2 // unit direction
  speed: number // m/s along dir: dash.speed, or more when it carries a lunge's speed [DASH-8]
}

/** [DASH-7..10] What a quick boost cut short, for the presentation (snap, flash, afterimage). */
export type DashCancel = 'lunge' | 'swing' | 'chain' | 'beam' | 'paint'

export interface MeleeState {
  step: 0 | 1 | 2
  t: number // seconds into this step
  queued: boolean
  struck: boolean // the hit moment of this step has happened
  targetId: number | null // lunge target [MEL-2]
  lunging: boolean // [MEL-7] flying in at the target; the step's clock waits until it arrives
  lunge: number // seconds spent lunging
}

export interface SkillState {
  kind: 'storm' | 'rush'
  t: number // seconds into the skill
  targetId: number | null // rush target [ARC-3]
  struck: boolean
}

export interface Frame {
  pos: Vec3
  vel: Vec3
  yaw: number
  hp: number
  heat: number
  heatIdle: number // seconds since the last heat gain [HEAT-2]
  vent: number // seconds of venting left; 0 = not venting [HEAT-3]
  dashChain: number // quick boosts in the current chain [DASH-1]
  dashIdle: number // seconds since the last quick boost started
  dashBuffered: boolean // a press that came before chainFrom, fired when the chain opens [DASH-2]
  dash: DashState | null
  invuln: number // seconds of invulnerability left [DASH-3, PHASE-2]
  melee: MeleeState | null
  gunCooldown: number
  firing: boolean // the rifle fired or is held and able this tick (client pose)
  aimYaw: number // the yaw the rifle is aimed along (client pose)
  boosting: boolean
  lockId: number | null
  // M2 [OVD, BEAM, MSL, ARC]
  od: number // Overdrive gauge 0..overdrive.max
  odLeft: number // seconds of Overdrive left; 0 = not running
  odT: number // seconds since Overdrive started
  odMissileIn: number // seconds to the next free volley [OVD-4]
  odBeamIn: number // seconds to the next free beam [OVD-4]
  arc: number
  skill: SkillState | null
  beamCharge: number // seconds charged
  beamCooldown: number
  beamHeld: boolean // last tick's beam input (release detection)
  missilesHeld: boolean // last tick's missiles input
  painted: number[] // enemy ids, paint order
  paintIn: number // seconds to the next paint
  missileAmmo: number
  missileReload: number // seconds toward the next round
  shieldFor: number // seconds of Break-shield invulnerability left [DRN-5] (also counted in invuln)
  // M2b movement [MOVE-5..9]
  gait: Gait
  legYaw: number // the legs' facing; `yaw` is the torso's [MOVE-8]
  spool: number // seconds of held stick on the ground toward skating [MOVE-5]
  slide: boolean // [DASH-6] a held quick boost: sliding on the ground at boost speed (gait 'skate')
  takeoff: number // seconds of takeoff squat left; 0 = none [MOVE-3]
  landLag: number // seconds of landing recovery left [MOVE-7]
  pivot: boolean // standing, the legs are stepping round under the torso [MOVE-8]
  // M2b challenge [STG]
  poise: number // stagger built up on the frame; at frame.poiseMax it staggers [STG-4]
  staggered: number // seconds of frame stagger left: no moves, guns or dashes
}

/** [MOVE-9] What the frame's legs are doing this tick (the client poses from it). */
export type Gait = 'stand' | 'walk' | 'skate' | 'brake' | 'air' | 'land' | 'dash'

export interface Drone {
  kind: DroneKind
  cd: number // pike: seconds to the next shot; aegis: seconds until the shield is back (0 = up)
}

export type EnemyKind = 'spore' | 'lancer' | 'stalker' | 'mortar' | 'bulwark' | 'weaver' | 'skimmer' | 'nest' | 'hive' | 'plate' | 'sac'
export const ENEMY_KINDS: readonly EnemyKind[] = ['spore', 'lancer', 'stalker', 'mortar', 'bulwark', 'weaver', 'skimmer', 'nest', 'hive', 'plate', 'sac']
/** emerge -> the kind's own loop. pounce: a Spore's leap; lunge: a Stalker's dash or a Skimmer's dive; recover: open after it. */
export type EnemyMode = 'emerge' | 'chase' | 'windup' | 'hold' | 'pounce' | 'lunge' | 'recover' | 'stagger'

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
  attackIn: number // seconds until the next wind-up (every kind that attacks on a timer)
  strafe: 1 | -1 // strafe / orbit direction
  // M2b [BLM]
  facing: number // yaw the body faces; the Bulwark's shield covers it [BUL-2]
  stagger: number // stagger built up; at the kind's staggerMax it staggers [STG-1]
  shield: number // Bulwark shield hp left; 0 for every other kind
  aim: Vec3 | null // where a pounce, lunge or dive is headed
  shots: number // Lancer bolts left in this burst [LAN-5]
  pouncer: boolean // a Spore that leaps [SPR-6]
  // M3 the hive boss [HIV]; absent on every other enemy
  parent?: number // a part's hive
  slot?: number // a part's place on the hive
  phase?: 1 | 2 | 3 // the hive's phase
  chargeIn?: number // the hive's seconds to its next charge (phase 2) or shockwave (phase 3)
  barrageIn?: number // the hive's seconds to its next barrage
  phaseT?: number // the hive's seconds in its current phase
}

/** [WEA-2] A patch of creep a Weaver laid: it slows the frame and stops it skating. */
export interface Creep { x: number; z: number; r: number; life: number; owner: number }

export type ProjectileKind = 'round' | 'bolt' | 'missile' | 'pike' | 'shell' | 'wave'

export interface Projectile {
  id: number
  kind: ProjectileKind
  targetId: number | null // homing target for missile / pike [MSL-3, DRN-3]
  owner: 'frame' | 'enemy'
  sourceId: number // enemy id for bolts; 0 for frame rounds
  pos: Vec3
  vel: Vec3
  life: number // seconds left
  radius: number
  damage: number
  aim?: Vec3 // a Mortar shell's landing point, shown as a ring on the ground [MOR-3]
}

export interface SurgeState {
  index: number // current surge, -1 before the first
  queue: EnemyKind[] // still to spawn in this surge
  spawnTimer: number
  delay: number // seconds until the next surge starts; < 0 when a surge is running
  spawned: number // total spawns
  packLeft: number // spawns left in the current pack [DIR-1]
  packVent: number // the vent the current pack comes from
  packs: number // packs sent this sortie; picks the pattern [DIR-2]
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
  overdrives: number
  breaks: number
  beams: number
  beamHits: number
  missiles: number
  missileHits: number
  pikeShots: number
  shielded: number
  storms: number
  rushes: number
  swings: number // melee steps started (M2b)
  cancels: number // blade steps cut short by a quick boost [DASH-7]
  staggers: number // enemies staggered (M2b)
  staggered: number // times the frame was staggered (M2b)
  nests: number // nests destroyed (M2b)
}

export type Status = 'playing' | 'won' | 'lost'

export interface GameState {
  v: 5
  setup: Setup
  tick: number
  status: Status
  rng: [number, number, number, number]
  nextId: number
  frame: Frame
  enemies: Enemy[]
  projectiles: Projectile[]
  drones: Drone[]
  creep: Creep[]
  surge: SurgeState
  slowmo: number // real seconds of Phase Step slow motion left [PHASE-3]
  stats: Stats
}

/** What hurt the frame: a Spore burst, a Lancer or Skimmer bolt, a Stalker claw, a Mortar shell, a Bulwark slam, a Skimmer dive. */
export type EnemySource = 'burst' | 'bolt' | 'claw' | 'shell' | 'slam' | 'dive' | 'charge' | 'wave'

/** [OVD-7] Damage the frame deals. */
export type FrameSource = 'gun' | 'melee' | 'beam' | 'missile' | 'pike' | 'storm' | 'rush' | 'break'

/** [EVT-1, EVT-2] */
export type GameEvent =
  | { type: 'surge'; index: number; of: number }
  | { type: 'spawn'; id: number; kind: EnemyKind; pos: Vec3 }
  | { type: 'shot'; id: number; from: Vec3; to: Vec3 }
  | { type: 'hit'; target: 'frame' | number; source: FrameSource | EnemySource; base: number; final: number; hpAfter: number; pos: Vec3 }
  | { type: 'kill'; id: number; kind: EnemyKind; source: FrameSource; pos: Vec3 }
  | { type: 'burst'; id: number; pos: Vec3 }
  | { type: 'boltFired'; id: number; from: Vec3 }
  | { type: 'dash'; dir: Vec2; cancel: DashCancel | null; chain: number }
  | { type: 'dodged'; source: EnemySource }
  | { type: 'phaseStep'; from: Vec3; to: Vec3; attackerId: number | null }
  | { type: 'slash'; step: 0 | 1 | 2; fromDash: boolean; lunge: boolean }
  | { type: 'strike'; step: 0 | 1 | 2 | 'rush'; pos: Vec3; yaw: number; hits: { id: number; pos: Vec3 }[] }
  | { type: 'overheat' }
  | { type: 'vented' }
  | { type: 'lock'; id: number | null }
  | { type: 'missionComplete' }
  | { type: 'missionFailed' }
  | { type: 'overdriveStart' }
  | { type: 'overdriveEnd'; broken: boolean }
  | { type: 'overdriveBreak'; pos: Vec3; radius: number; damage: number }
  | { type: 'beam'; from: Vec3; to: Vec3; charge01: number; hits: number[] }
  | { type: 'paint'; id: number }
  | { type: 'volley'; count: number; targets: number[] }
  | { type: 'explode'; pos: Vec3 }
  | { type: 'pike'; id: number; targetId: number }
  | { type: 'shielded'; source: EnemySource }
  | { type: 'skill'; kind: 'storm' | 'rush' }
  | { type: 'takeoff'; pos: Vec3 }
  | { type: 'land'; pos: Vec3; strength: number }
  | { type: 'telegraph'; id: number; kind: EnemyKind; attack: 'pounce' | 'lunge' | 'shell' | 'slam' | 'dive' | 'burst' | 'charge' | 'wave'; at: Vec3; sec: number }
  | { type: 'partBreak'; id: number; parentId: number; kind: 'plate' | 'sac'; pos: Vec3 }
  | { type: 'phase'; id: number; phase: 1 | 2 | 3 }
  | { type: 'bossDown'; id: number; pos: Vec3 }
  | { type: 'shellLand'; pos: Vec3; radius: number }
  | { type: 'slam'; id: number; pos: Vec3; radius: number }
  | { type: 'stagger'; id: number | 'frame'; pos: Vec3 }
  | { type: 'shieldBreak'; id: number; pos: Vec3 }
  | { type: 'blocked'; id: number; pos: Vec3 }

export interface StepResult { state: GameState; events: GameEvent[] }

/** [ARCH-4] Every number the HUD shows. */
export interface Hud {
  hp: number
  hpMax: number
  heat: number
  heatMax: number
  venting: boolean
  ventLeft: number
  dashHeatNext: number // heat the next quick boost would add [DASH-1]
  dashChain: number // quick boosts in the current chain
  dashOverheats: boolean // the next quick boost would overheat the reactor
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
  // M2
  od: number
  odMax: number
  odReady: boolean // full, not running, playing
  odActive: boolean
  odLeft: number
  breakReady: boolean
  arc: number
  arcMax: number
  stormReady: boolean
  rushReady: boolean // Arc can pay and a target is in range [ARC-3]
  beamCharge01: number // 0..1 of chargeMax
  beamArmed: boolean // charge >= minCharge: a release fires
  beamReady: boolean // a hold would charge now
  beamCooldownFrac: number // 0..1, 1 = ready
  missileAmmo: number
  missileAmmoMax: number
  painted: number[]
  missilesReady: boolean
  drones: { kind: DroneKind; ready: boolean; frac: number }[] // frac 0..1 toward ready
  shieldUp: boolean // Aegis shield ready (false without Aegis)
  // M3 [HIV-8]
  boss: { name: string; hp: number; hpMax: number; phase: 1 | 2 | 3; marks: [number, number]; plates: number; sacs: number } | null
  objective: string // [CMP-2] the top line's progress, e.g. 'NESTS 2 / 4'
}

/** [SAV-2] What Continue names. */
export interface SaveSummary {
  missionName: string
  surgeLabel: string // "Surge 2 of 3"
  kills: number
  armourPct: number
  timeSec: number
}
