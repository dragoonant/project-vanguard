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
  cpNext?: number // [CHK-3] the armour fraction of the boss's next in-fight checkpoint (hive.checkpointEvery)
  // D30 story mode; absent in Survival
  tag?: string // [OBJ-5] a destroy target's name ('tower', 'pump', 'node', ...); the client dresses it by this
  elite?: string // [ELT-1] a named elite's name
  raged?: boolean // [ELT-2] it has passed half health: faster, and it has called its pack
  allyTarget?: number // [ALY-3] the ally this enemy goes for instead of the frame
  side?: string // [OBJ-9] the side objective this enemy belongs to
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

// ---------------------------------------------------------------- story mode (D30) [LVL, OBJ, ALY, NAV, CHK, RNK]
export type ZoneShape = { kind: 'circle'; x: number; z: number; r: number } | { kind: 'rect'; x: number; z: number; w: number; d: number }
export interface PillarDef { x: number; z: number; r: number; h: number }
/** A wave: how many of each kind (the Survival surge keys), when the next wave may start, and an optional elite. */
export type WaveDef = { [k in 'spores' | 'lancers' | 'stalkers' | 'mortars' | 'bulwarks' | 'weavers' | 'skimmers']?: number } & {
  /** seconds after this wave starts that the next may start even if this one is still alive (default: when it is cleared) */
  next?: number
  elite?: { kind: EnemyKind; name: string }
  /** a share of this wave's ground kinds that go for the step's ally instead of the frame [ALY-3] */
  allyShare?: number
}
export type AllyKind = 'relay' | 'carrier' | 'shelter' | 'lifter' | 'walker' | 'bore'
export interface AllyDef { kind: AllyKind; name: string; x: number; z: number; hp: number; radius?: number; speed?: number }
export interface TargetDef { tag: string; x: number; z: number; kind?: 'nest' }
/** [OBJ-11] Any step may have a time limit; past it the level is lost with failText. */
export interface StepLimit { limit?: number; failText?: string; checkpoint?: boolean } // checkpoint: [CHK-3] a checkpoint as the step starts
export type StepDef = StepLimit & (
  | { do: 'reach'; text: string; x: number; z: number; r: number; waves?: WaveDef[] }
  | { do: 'clear'; text: string; waves: WaveDef[] }
  | { do: 'destroy'; text: string; targets: TargetDef[]; waves?: WaveDef[] }
  | { do: 'defend'; text: string; ally: AllyDef; sec: number; waves: WaveDef[] }
  | { do: 'escort'; text: string; ally: AllyDef; path: Vec2[]; waves: WaveDef[] }
  | { do: 'rescue'; text: string; x: number; z: number; r: number; holdSec: number; ally: AllyDef; waves: WaveDef[] }
  | { do: 'sabotage'; text: string; charges: Vec2[]; plantSec: number; fuseSec: number; exit: { x: number; z: number; r: number }; waves?: WaveDef[] }
  | { do: 'boss'; text: string; boss: 'hive'; x: number; z: number; name?: string; hpMul?: number }
)
export interface ZoneDef { id: string; name: string; shape: ZoneShape; pillars: PillarDef[]; vents: Vec2[]; steps: StepDef[]; radio?: string }
/** A corridor between two zones; `gate` names the zone whose steps must be done before it opens [LVL-3]. */
export interface LinkDef { a: string; b: string; from: Vec2; to: Vec2; w: number; gate?: string }
export type SideDef =
  | { id: string; text: string; do: 'destroy'; zone: string; targets: TargetDef[]; reward: Reward }
  | { id: string; text: string; do: 'rescue'; zone: string; x: number; z: number; r: number; holdSec: number; reward: Reward }
  | { id: string; text: string; do: 'collect'; items: Vec2[]; reward: Reward }
  | { id: string; text: string; do: 'par'; sec: number; reward: Reward }
  | { id: string; text: string; do: 'armour'; frac: number; reward: Reward }
  | { id: string; text: string; do: 'allies'; frac: number; reward: Reward }
  | { id: string; text: string; do: 'noRetry'; reward: Reward }
export interface Reward { salvage: number; part?: string; skill?: number }
export interface LevelDef {
  id: string
  num: number
  name: string
  theme: string
  brief: string
  threats: string
  par: number // seconds for rank S time [RNK-1]
  waveMul?: number // [OBJ-2] this level's own scale on story.countMul (missing = 1), set by the sim (SIM-3)
  damageMul?: number // [OBJ-15] every hit on the frame is scaled by it (missing = 1): the on-ramp levels
  tuning?: Record<string, Record<string, unknown>> // [OBJ-16] this level's own tuning, group by group, under the setup's
  start: { x: number; z: number; yaw: number }
  zones: ZoneDef[]
  links: LinkDef[]
  sides: SideDef[]
}

export interface Ally {
  id: number
  kind: AllyKind
  name: string
  pos: Vec3
  hp: number
  hpMax: number
  radius: number
  speed: number
  path: Vec2[]
  pathI: number
  state: 'idle' | 'moving' | 'blocked' | 'done' | 'dead'
  minFrac: number // lowest armour fraction it reached [OBJ-9 'allies']
}

export interface WaveRun { list: WaveDef[]; index: number; queue: EnemyKind[]; timer: number; spawnTimer: number; ids: number[] }

export interface LevelState {
  zone: number // the zone whose steps run [LVL-4]
  entered: boolean // the frame has entered it, so its steps run
  /** [OBJ-14] false until the pilot moves or fires; absent (older saves) = awake */
  awake?: boolean
  step: number
  stepT: number
  done: string[] // zones finished (their gates are open)
  waves: WaveRun
  targets: number[] // the step's destroy targets still standing
  allies: Ally[]
  ally: number // the step's ally id, or -1
  reached: boolean // rescue: the frame has reached the site
  charges: { x: number; z: number; t: number; planted: boolean }[]
  fuse: number // sabotage: seconds left, or -1
  hold: number // rescue / defend seconds held
  sides: { id: string; state: 'open' | 'done' | 'failed'; got: number; ids: number[]; started: boolean }[]
  retries: number
  time: number
  failed: string | null
  checkpoints: number
}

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
  /** D30 story mode only: the level's progress [LVL]. Absent in Survival. */
  level?: LevelState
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
  | { type: 'step'; zone: number; step: number; text: string } // [OBJ-1] a new objective step starts
  | { type: 'zoneDone'; zone: number; id: string } // [CHK-1] a checkpoint: the client saves here
  | { type: 'checkpoint'; why: 'phase' | 'step' } // [CHK-3] a checkpoint inside a zone: a boss phase, or a marked step
  | { type: 'gate'; link: number } // [LVL-3] a gated link opens
  | { type: 'sideDone'; id: string } // [OBJ-9]
  | { type: 'sideFailed'; id: string }
  | { type: 'allyHit'; id: number; hpAfter: number; pos: Vec3 } // [ALY-2]
  | { type: 'allyDown'; id: number; pos: Vec3 }
  | { type: 'planted'; index: number; pos: Vec3 } // [OBJ-7]
  | { type: 'blast'; pos: Vec3; radius: number }
  | { type: 'elite'; id: number; name: string; kind: EnemyKind } // [ELT-1]
  | { type: 'eliteRage'; id: number; name: string; pos: Vec3 } // [ELT-2]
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
  | { type: 'wake' } // [OBJ-14] a story level's swarm stirs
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

/** [OBJ-10] The story level's line, marker, allies and sides. */
export interface StoryHud {
  level: string
  zone: string
  zoneIndex: number
  zones: number
  text: string
  progress: string
  marker: Vec2 | null
  allies: { id: number; kind: AllyKind; name: string; hp: number; hpMax: number; x: number; z: number; state: Ally['state'] }[]
  sides: { id: string; text: string; state: 'open' | 'done' | 'failed'; got: number }[]
  charges: { x: number; z: number; t: number; planted: boolean }[]
  time: number
  par: number
  failed: string | null
}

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
  story: StoryHud | null // D30 [OBJ-10]
}

/** [SAV-2] What Continue names. */
export interface SaveSummary {
  missionName: string
  surgeLabel: string // "Surge 2 of 3"
  kills: number
  armourPct: number
  timeSec: number
}
