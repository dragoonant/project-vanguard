// The VANGUARD frame view (docs/figures.md section 3). The rigged model `public/models/vanguard.glb` (A3 re-posed in
// Gemini, Hunyuan3D shape and paint, rigged by tools/rig/rig_machine.py) plays its clips from the engine's Frame each
// drawn frame. The primitive stand-in below, in the reference colours, shows only if the model fails to load (rule 26);
// nothing shows while it loads. The stand-in's effect pieces (rifle muzzle, thrusters, drawn blade) are moved onto the
// model's bones, so one set of effects serves both.
import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { SKIRMISHER_FX } from './skirmisher-fx.ts'
import type { Frame } from '../engine/types.ts'
import tuning from '../data/tuning.json' with { type: 'json' }
import { COLORS } from './world.ts'

const mat = (color: number, rough = 0.62, metal = 0.45) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })

export type KitId = 'vanguard' | 'skirmisher'
export const FRAME_GLB = `${import.meta.env.BASE_URL}models/vanguard.glb`
const FPS = 24 // the clips' keys are exported at 24 frames a second (the rig script's scene rate); it was read as 30 before DASH-11, so every hand-timed key landed a fifth early

type P3 = [number, number, number]
/** Each kit's rigged model and where its effect pieces sit, in its rig's body frame (Blender axes: machine left +x,
 *  back +y, up +z; the whole mesh 1.0 tall; tools/rig/rigs.json). headTop is the rig's `head_top` z. [HNG-4, D15] */
export interface FrameFxShape { url: string; height: number; headTop: number; muzzle: P3; blade: P3; back: [P3, P3]; tips: [P3, P3]; cells: [P3, P3]; vents: [P3, P3]; qbBack: [P3, P3]; qbFront: [P3, P3]; qbL: P3; qbR: P3; heelL: P3; heelR: P3; cannonMounts?: [P3, P3] }
export const FRAME_FX: Record<KitId, FrameFxShape> = {
  vanguard: {
    url: FRAME_GLB, height: 6.2, headTop: 0.945,
    // measured on the rigid-parts build (D21): the back cannons stand upright behind the head
    muzzle: [-0.242, -0.018, 1.0], blade: [0.29, -0.03, 0.42], back: [[-0.076, 0.15, 0.625], [0.218, 0.15, 0.625]],
    tips: [[0.015, 0.18, 0.99], [0.125, 0.18, 0.99]], cells: [[-0.103, -0.125, 0.833], [0.232, -0.125, 0.833]], vents: [[-0.016, -0.175, 0.735], [0.133, -0.175, 0.735]],
    qbBack: [[-0.03, 0.2, 0.66], [0.15, 0.2, 0.66]], qbFront: [[0.0, -0.1, 0.5], [0.12, -0.1, 0.5]], qbL: [0.33, 0.0, 0.72], qbR: [-0.21, 0.0, 0.72],
    heelL: [0.211, 0.07, 0.07], heelR: [-0.089, 0.07, 0.07],
    // the two back cannons ride their own bones (R, L) from these mounts and fold forward onto the pods to fire
    cannonMounts: [[0.015, 0.185, 0.84], [0.125, 0.185, 0.84]],
  },
  skirmisher: SKIRMISHER_FX,
}

const loading = new Map<KitId, Promise<GLTF>>()
/** Start loading a kit's frame model once; every caller shares the same promise (rule 26: preload before the sortie). */
export function preloadFrame(kit: KitId = 'vanguard'): Promise<GLTF> {
  let p = loading.get(kit)
  if (!p) {
    const loader = new GLTFLoader()
    loader.setMeshoptDecoder(MeshoptDecoder) // without it a meshopt GLB fails and the stand-in shows (KB gotcha)
    p = loader.loadAsync(FRAME_FX[kit].url)
    loading.set(kit, p)
  }
  return p
}
const glowMat = (color: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })

/** Clips the frame plays, and whether the view drives their time by hand (true) or lets the mixer run them (false). */
const CLIPS = {
  idle: false, walk: false, fly: false, dash: false, guard: false, jump: false, hit: false, melee: true, shoot: true, overdrive: true, destroyed: true,
  // M2b movement set (MOVE-5..9)
  skate: false, brake: false, takeoff: false, pivot: false, land: true, brace: true,
  // [DASH-11] quick boosts, one move for each of eight directions: dip (3), snap (5), hold (8), touchdown (10), skid (12),
  // settle (14); timed by hand from the burst. The held boost's low hover-glide loops (DASH-6).
  qb_f: true, qb_fl: true, qb_l: true, qb_bl: true, qb_b: true, qb_br: true, qb_r: true, qb_fr: true, glide: false,
  // blade moves: keyed ready, wind-up, strike (7), follow-through, recovered; timed by hand so key 7 lands on the strike
  slash_dd: true, slash_ru: true, slash_fh: true, slash_bh: true, slash_oh: true, slash_th: true,
} as const
/** The six blade moves and the four combos built from them (FRM-7). The engine's hit area is the same for all. */
export type SlashMove = 'dd' | 'ru' | 'fh' | 'bh' | 'oh' | 'th'
const COMBOS: Record<'ground' | 'ground2' | 'moving' | 'air', [SlashMove, SlashMove, SlashMove]> = {
  ground: ['dd', 'ru', 'fh'], // diagonal down, rising cut, a spinning sweep
  ground2: ['fh', 'bh', 'oh'], // forehand, backhand, overhead slam
  moving: ['th', 'bh', 'oh'], // out of a skate: the lunge, a backhand, the slam
  air: ['dd', 'fh', 'oh'], // in the air: a cut, a sweep, the slam down
}
/** How the slash arc is drawn: the plane's tilt about the facing, the sweep direction, or a thrust or a full ring. */
export interface SlashStyle { kind: 'flat' | 'vertical' | 'thrust' | 'ring'; tilt: number; sweep: 'LR' | 'RL' }
const STYLES: Record<SlashMove, SlashStyle> = {
  dd: { kind: 'flat', tilt: 0.65, sweep: 'LR' }, // high on the blade side down to low across
  ru: { kind: 'flat', tilt: 0.9, sweep: 'RL' }, // low across up to high on the blade side
  fh: { kind: 'flat', tilt: 0.08, sweep: 'LR' },
  bh: { kind: 'flat', tilt: -0.08, sweep: 'RL' },
  oh: { kind: 'vertical', tilt: 0, sweep: 'LR' },
  th: { kind: 'thrust', tilt: 0, sweep: 'LR' },
}
const QB_SEC = tuning.dash.time + 0.24 // the quick-boost move: the burst, then the touchdown, skid and settle
/** [DASH-11] the eight boost moves by direction in the legs' frame, counter-clockwise from forward (x machine left, y forward). */
const QB_TAGS = ['f', 'fl', 'l', 'bl', 'b', 'br', 'r', 'fr'] as const
/** The boost move's key frame at `t` seconds into it: a 0.04 s dip, the snap, the hold across the burst, then the recovery. */
export function qbKey(t: number, burst: number, chained: boolean): number {
  if (chained) t += 0.08 // a chained boost skips the dip: the hips whip straight into the new line
  if (t < 0.04) return 1 + (t / 0.04) * 2
  if (t < 0.08) return 3 + ((t - 0.04) / 0.04) * 2
  if (t < burst) return 5 + ((t - 0.08) / Math.max(0.01, burst - 0.08)) * 3
  return Math.min(14, 8 + ((t - burst) / 0.24) * 6)
}
const QB_LEAN = 0.27 // radians the springs add into the burst, on top of the clip's lean
const LAND_SEC = 0.45 // how long the stomp clip plays after a land event
const BRACE_SEC = 0.6 // how long the heavy-fire brace plays after a beam
const AIM_BONES = ['upperarm_R', 'forearm_R', 'hand_R'] // the rifle arm: aimed on top of whatever the legs do
const wrap = (a: number) => THREE.MathUtils.euclideanModulo(a + Math.PI, Math.PI * 2) - Math.PI

/** A damped spring for the body's inertia: underdamped, so a hard stop overshoots and settles. */
class Spring {
  x = 0
  v = 0
  constructor(private k: number, private c: number) {}
  step(target: number, dt: number): number {
    this.v += (this.k * (target - this.x) - this.c * this.v) * dt
    this.x += this.v * dt
    return this.x
  }
}

/** One thruster jet: an additive cone whose base sits on the nozzle and whose tip points along the exhaust. */
function jet(radius: number, length: number, color = 0xffa040): THREE.Mesh {
  const g = new THREE.ConeGeometry(radius, length, 10, 1, true).translate(0, length / 2, 0) // the wide base on the nozzle, the tip out along +y
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.6), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide }))
  m.visible = false
  m.frustumCulled = false
  return m
}
export type ClipName = keyof typeof CLIPS
export type ModelStatus = 'loading' | 'rigged' | 'standin'

export class VanguardModel {
  root = new THREE.Group()
  private body = new THREE.Group()
  private hips = new THREE.Group()
  private torso = new THREE.Group()
  private head = new THREE.Group()
  private legL = { hip: new THREE.Group(), knee: new THREE.Group() }
  private legR = { hip: new THREE.Group(), knee: new THREE.Group() }
  private armL = { shoulder: new THREE.Group(), elbow: new THREE.Group() }
  private armR = { shoulder: new THREE.Group(), elbow: new THREE.Group() }
  private rifle = new THREE.Group()
  private sword = new THREE.Group()
  private wing = new THREE.Group()
  private flames: THREE.Mesh[] = []
  private glowMats: THREE.MeshStandardMaterial[] = []
  private paintMats: THREE.MeshStandardMaterial[] = []
  private muzzle: THREE.Mesh
  private stride = 0
  private lastPos = new THREE.Vector3()
  private hitFlash = 0
  private recoil = 0
  private lean = new THREE.Vector2()
  private slideS = 0 // [DASH-6] eased 0..1 while the held quick boost slides: a deeper forward lean and a harder bank
  private prevHp = -1
  private cannons: THREE.Group[] = []
  private cannonGlow = new THREE.MeshStandardMaterial({ color: 0x1a0d00, emissive: new THREE.Color(0xffb060), emissiveIntensity: 0, roughness: 0.4 })
  private cellMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.4, metalness: 0.6, emissive: new THREE.Color(0xff9a3a), emissiveIntensity: 0 })
  private cannonLift = 0
  /** The rig's back cannons: their bones, bind pose, and the fold path in the chest's frame (FRM-8). */
  private cannonRig: { bone: THREE.Object3D; pos0: THREE.Vector3; q0: THREE.Quaternion; axis: THREE.Vector3; lift: THREE.Vector3; seat: THREE.Vector3 }[] = []
  /** 0 carried upright behind the head .. 1 seated on the pods pointing forward; plays the fold in order both ways. */
  private cannonFold = 0
  private tipHolders: THREE.Group[] = []
  private cannonHold = 0
  /** Test and gallery hook: hold the fold at this value (null gives it back to the frame). */
  foldOverride: number | null = null
  // the rigged model
  status: ModelStatus = 'loading'
  clip: ClipName = 'idle'
  private rig = new THREE.Group()
  private mixer: THREE.AnimationMixer | null = null
  private actions = new Map<ClipName, THREE.AnimationAction>()
  private weights = new Map<ClipName, number>()
  private rigMats: THREE.MeshStandardMaterial[] = []
  private chestBone: THREE.Object3D | null = null
  private cellGlow = glowMat(0xff9a3a)
  private tipGlow = glowMat(0xffc080)
  private ventGlow = glowMat(0xff8a2a)
  private surge = 0 // seconds left of the Overdrive surge clip
  private wasOd = false
  private deadT = 0
  private forced: ClipName | null = null // the gallery's pick
  // M2b: inertia, aim layer, jets
  private bones = new Map<string, THREE.Object3D>()
  private aimQ = new Map<string, THREE.Quaternion>()
  private aimW = 0
  private pitch = new Spring(90, 8.5)
  private roll = new Spring(90, 8.5)
  private drop = new Spring(160, 13)
  private push = new Spring(120, 11)
  private velS = new THREE.Vector2()
  private velPrev = new THREE.Vector2()
  private landT = 9
  private landS = 0
  private braceT = 9
  private jets: { mesh: THREE.Mesh; dir: THREE.Vector3; kind: 'qb' | 'foot'; rest: THREE.Quaternion }[] = []
  private qbWorld = new THREE.Vector2(0, 1) // the current quick boost's travel, world x/z
  private qbDir = new THREE.Vector2() // the current quick boost, in the legs' frame (x machine left, y forward)
  private qbT = 9
  private qbClip: ClipName = 'qb_f'
  private qbChain = 0 // boosts chained inside 0.7 s of each other
  private qbChained = false // this boost cut in on the last one (a double dash): no dip, and the hips whip round
  private yawS = new Spring(70, 7)
  private hipS = new Spring(300, 16) // [DASH-11] the lower body's yaw about the hips: under-damped, so a whip overshoots and settles
  private pelvisBone: THREE.Object3D | null = null
  private chestRest = new THREE.Quaternion() // the chest's bind rotation against the root, for the test hook's chest facing
  private headingPrev: number | null = null
  private turnRate = 0 // rad/s, the travel heading's smoothed rate of turn (left positive)
  private combo: [SlashMove, SlashMove, SlashMove] = COMBOS.ground
  private comboFlip = false
  private slashMove: SlashMove = 'dd'
  private finisherSpin = false
  // D28 cancels: the next pose snaps with no blend; afterimages trail the frame [DASH-7..10]
  private snapNext = false
  private ghosts: { root: THREE.Object3D; bones: THREE.Object3D[]; mat: THREE.MeshBasicMaterial; t: number }[] = []
  private ghostSrc: THREE.Object3D | null = null
  private ghostBones: THREE.Object3D[] = []
  private ghostDue: number[] = [] // seconds until the next afterimages of a trail
  ghostLayer: THREE.Object3D | null = null // where the afterimages live (the scene)
  /** Test hook: afterimages spawned so far. */
  ghostCount = 0

  constructor() {
    const slate = mat(COLORS.slate)
    const slateDark = mat(COLORS.slateDark)
    const ivory = mat(COLORS.ivory, 0.7, 0.2)
    const amber = mat(COLORS.amber, 0.5, 0.5)
    const gun = mat(COLORS.gunmetal, 0.45, 0.75)
    const joint = mat(0x2b2f35, 0.5, 0.8)
    this.paintMats.push(slate, slateDark, ivory, amber)
    const glow = new THREE.MeshStandardMaterial({ color: 0x331a00, emissive: new THREE.Color(COLORS.glowAmber), emissiveIntensity: 2.2, roughness: 0.4 })
    const vent = new THREE.MeshStandardMaterial({ color: 0x221100, emissive: new THREE.Color(0xff8a2a), emissiveIntensity: 0.2, roughness: 0.5 })
    this.glowMats.push(vent)

    const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = this.body) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m)
      mesh.position.set(x, y, z)
      mesh.castShadow = true
      parent.add(mesh)
      return mesh
    }
    const cyl = (r: number, h: number, m: THREE.Material, parent: THREE.Object3D, seg = 10) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m)
      mesh.castShadow = true
      parent.add(mesh)
      return mesh
    }

    this.root.add(this.body)
    // hips at 3.2 m
    this.hips.position.y = 3.2
    this.body.add(this.hips)
    box(1.7, 0.55, 1.0, slateDark, 0, 0, 0, this.hips)
    box(0.7, 0.75, 0.25, ivory, -0.42, -0.35, 0.55, this.hips) // front skirt plates
    box(0.7, 0.75, 0.25, ivory, 0.42, -0.35, 0.55, this.hips)
    box(0.25, 0.12, 0.27, amber, 0, -0.1, 0.62, this.hips)

    // legs
    for (const [leg, side] of [[this.legL, 1], [this.legR, -1]] as const) {
      leg.hip.position.set(side * 0.62, -0.15, 0)
      this.hips.add(leg.hip)
      box(0.72, 1.35, 0.85, slate, 0, -0.7, 0, leg.hip) // thigh
      box(0.5, 0.9, 0.2, ivory, side * 0.05, -0.65, 0.45, leg.hip)
      leg.knee.position.set(0, -1.35, 0)
      leg.hip.add(leg.knee)
      const kneeCap = cyl(0.34, 0.8, joint, leg.knee)
      kneeCap.rotation.z = Math.PI / 2
      box(0.9, 1.5, 1.05, slate, 0, -0.85, 0.02, leg.knee) // shin
      box(0.62, 0.7, 0.18, ivory, 0, -0.55, 0.58, leg.knee)
      box(0.3, 0.3, 0.12, amber, 0, -1.2, 0.58, leg.knee)
      box(1.0, 0.42, 1.65, ivory, 0, -1.75, 0.22, leg.knee) // foot
      box(0.8, 0.2, 0.5, slateDark, 0, -1.6, -0.55, leg.knee)
    }

    // torso, chest at 4.3 m (relative to hips +1.1)
    this.torso.position.y = 0.35
    this.hips.add(this.torso)
    box(1.3, 0.7, 0.9, joint, 0, 0.3, 0, this.torso) // waist
    box(2.15, 1.45, 1.4, slate, 0, 1.25, 0, this.torso) // chest
    box(1.5, 0.75, 0.25, ivory, 0, 1.05, 0.72, this.torso)
    const core = box(0.42, 0.3, 0.1, glow, 0, 1.6, 0.76, this.torso)
    core.castShadow = false
    for (const s of [-1, 1]) {
      const v = box(0.5, 0.16, 0.08, vent, s * 0.55, 1.62, 0.74, this.torso)
      v.castShadow = false
      box(0.12, 0.6, 0.12, amber, s * 0.95, 1.2, 0.72, this.torso)
    }
    box(1.9, 1.1, 0.5, slateDark, 0, 1.3, -0.85, this.torso) // backpack
    // thrusters on the backpack
    for (const s of [-1, 1]) {
      const noz = cyl(0.26, 0.5, joint, this.torso)
      noz.position.set(s * 0.55, 0.75, -1.15)
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.28, 2.2, 10, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
      )
      flame.rotation.x = Math.PI
      flame.position.set(s * 0.55, -0.6, -1.15)
      flame.visible = false
      this.torso.add(flame)
      this.flames.push(flame)
    }

    // back beam cannons, over the shoulders, pointing forward and up
    for (const s of [-1, 1]) {
      const mount = new THREE.Group()
      mount.position.set(s * 0.6, 1.95, -0.95)
      mount.rotation.x = -0.55
      this.torso.add(mount)
      const barrel = cyl(0.2, 3.6, gun, mount)
      barrel.rotation.x = Math.PI / 2
      barrel.position.z = 1.1
      const housing = box(0.55, 0.55, 1.4, slateDark, 0, 0, -0.2, mount)
      housing.castShadow = true
      const tip = cyl(0.26, 0.35, this.cannonGlow, mount)
      tip.rotation.x = Math.PI / 2
      tip.position.z = 2.9
      this.cannons.push(mount)
    }

    // head at 5.55 m
    this.head.position.y = 2.15
    this.torso.add(this.head)
    box(0.7, 0.62, 0.78, slate, 0, 0.22, 0, this.head)
    box(0.74, 0.16, 0.2, ivory, 0, 0.48, 0.18, this.head)
    const visor = box(0.66, 0.13, 0.12, glow, 0, 0.2, 0.38, this.head)
    visor.castShadow = false
    for (const s of [-1, 1]) {
      const pod = cyl(0.14, 0.32, ivory, this.head)
      pod.rotation.z = Math.PI / 2
      pod.position.set(s * 0.45, 0.2, 0.05)
    }

    // shoulders with 3x4 missile grids
    const cellGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.06, 8)
    const cellMat = this.cellMat
    for (const [arm, s] of [[this.armL, 1], [this.armR, -1]] as const) {
      arm.shoulder.position.set(s * 1.32, 1.75, 0)
      this.torso.add(arm.shoulder)
      const block = new THREE.Group()
      block.position.set(s * 0.25, 0.25, 0)
      arm.shoulder.add(block)
      box(1.1, 1.0, 1.3, slate, 0, 0, 0, block)
      box(1.14, 0.18, 1.34, amber, 0, 0.5, 0, block)
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 4; c++) {
          const cell = new THREE.Mesh(cellGeo, cellMat)
          cell.rotation.x = Math.PI / 2
          cell.position.set((c - 1.5) * 0.24, (1 - r) * 0.26 - 0.03, 0.66)
          block.add(cell)
        }
      box(0.55, 1.05, 0.6, slateDark, 0, -0.75, 0, arm.shoulder) // upper arm
      arm.elbow.position.set(0, -1.3, 0)
      arm.shoulder.add(arm.elbow)
      box(0.68, 1.15, 0.72, ivory, 0, -0.5, 0, arm.elbow) // forearm
      box(0.45, 0.4, 0.5, joint, 0, -1.2, 0.05, arm.elbow) // fist
    }
    // left forearm gatling binder
    {
      const binder = new THREE.Group()
      binder.position.set(0.45, -0.55, 0.1)
      this.armL.elbow.add(binder)
      box(0.3, 1.2, 0.55, slateDark, 0, 0, 0, binder)
      for (let i = 0; i < 4; i++) {
        const b = cyl(0.06, 1.6, gun, binder, 6)
        b.position.set(0.12, -0.55, (i - 1.5) * 0.1)
      }
    }
    // rail rifle in the right hand, pointing forward
    this.rifle.position.set(0.05, -1.25, 0.3)
    this.armR.elbow.add(this.rifle)
    box(0.26, 0.42, 1.4, gun, 0, 0, 0.3, this.rifle)
    box(0.18, 0.22, 2.4, joint, 0, 0.08, 1.9, this.rifle)
    box(0.12, 0.5, 0.3, gun, 0, -0.35, 0.1, this.rifle)
    box(0.16, 0.12, 0.6, amber, 0, 0.27, 0.6, this.rifle)
    this.muzzle = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd080, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    )
    this.muzzle.position.set(0, 0.08, 3.2)
    this.rifle.add(this.muzzle)

    // wing blade on the back (and its drawn copy as the sword)
    const bladeMat = mat(0xb8b4aa, 0.3, 0.85)
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0x664422, emissive: new THREE.Color(COLORS.glowAmber), emissiveIntensity: 0.6 })
    const makeBlade = (g: THREE.Group) => {
      box(0.12, 3.6, 0.55, bladeMat, 0, 1.8, 0, g)
      const e = box(0.05, 3.4, 0.08, edgeMat, 0, 1.8, 0.3, g)
      e.castShadow = false
      box(0.3, 0.55, 0.7, slateDark, 0, -0.1, 0, g)
    }
    makeBlade(this.wing)
    this.wing.position.set(0.85, 1.0, -1.05)
    this.wing.rotation.set(-0.25, 0, -0.45)
    this.torso.add(this.wing)
    makeBlade(this.sword)
    this.sword.position.set(0, -1.25, 0.1)
    this.sword.rotation.x = Math.PI / 2
    this.sword.visible = false
    this.armR.elbow.add(this.sword)

    this.body.visible = false // nothing while the model loads (rule 26)
    this.root.add(this.rig)
    preloadFrame('vanguard').then((g) => { if (this.kit === 'vanguard') this.attachRig(g, 'vanguard') }, () => {
      if (this.kit !== 'vanguard') return
      this.status = 'standin'
      this.body.visible = true
    })
  }

  private kit: KitId = 'vanguard'
  private shown: KitId | null = null // the kit whose model is on the rig
  private model: THREE.Object3D | null = null
  /** [HNG-4] Show the kit's own rigged model (the SKIRMISHER is its own Hunyuan model from the A2 concept, D15). The same
   *  17-bone skeleton and clip names, so every clip and effect works on either; the points come from FRAME_FX. */
  setKit(kit: KitId): void {
    this.kit = kit
    if (this.shown === kit) return
    preloadFrame(kit).then((g) => { if (this.kit === kit && this.shown !== kit) this.attachRig(g, kit) }, () => { /* keeps the model it has */ })
  }
  get kitShown(): KitId | null { return this.shown }

  /** Swap the stand-in (or the other kit's model) for this kit's rigged model and move the effect pieces onto its bones. */
  private attachRig(gltf: GLTF, kit: KitId): void {
    const fx: FrameFxShape = FRAME_FX[kit]
    const bodyPoint = (p: P3) => new THREE.Vector3(p[0], p[2], -p[1]).multiplyScalar(fx.height / fx.headTop)
    if (this.model) { // take the other kit's model off: its effect holders ride its bones and go with it
      this.rig.remove(this.model)
      this.mixer?.stopAllAction()
      this.actions.clear()
      this.weights.clear()
      this.rigMats.length = 0
      this.jets.length = 0
      this.bones.clear()
      this.aimQ.clear()
    }
    // a clone, so the cached scene can be put back on the rig later
    const model = skeletonClone(gltf.scene)
    this.model = model
    this.shown = kit
    model.scale.setScalar(fx.height)
    model.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      m.castShadow = true
      m.receiveShadow = true
      m.frustumCulled = false // skinned: the bind-pose bounds do not follow the clips
      const src = m.material as THREE.MeshStandardMaterial
      const own = src.clone()
      own.emissive = new THREE.Color(0, 0, 0)
      // the paint stage bakes its own light into the texture: dim it and keep it matte, or the ivory blooms white
      own.color.setScalar(0.72)
      own.roughness = 0.72
      own.metalness = 0.28
      m.material = own
      this.rigMats.push(own)
    })
    this.rig.add(model)
    this.mixer = new THREE.AnimationMixer(model)
    for (const a of gltf.animations) {
      if (!(a.name in CLIPS)) continue
      const act = this.mixer.clipAction(a)
      const name = a.name as ClipName
      if (CLIPS[name]) act.paused = true
      act.setEffectiveWeight(name === 'idle' ? 1 : 0)
      act.play()
      this.actions.set(name, act)
      this.weights.set(name, name === 'idle' ? 1 : 0)
    }
    this.chestBone = model.getObjectByName('chest') ?? null
    this.pelvisBone = model.getObjectByName('pelvis') ?? null

    // effect pieces, placed at their body-frame points in the bind pose and carried by a bone from then on
    this.root.updateMatrixWorld(true)
    if (this.chestBone) this.chestRest.copy(this.root.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(this.chestBone.getWorldQuaternion(new THREE.Quaternion())))
    const holder = (bone: string, p: P3): THREE.Group => {
      const b = model.getObjectByName(bone) ?? model
      const h = new THREE.Group()
      const wp = this.root.localToWorld(bodyPoint(p))
      b.add(h)
      h.position.copy(b.worldToLocal(wp))
      const want = this.root.getWorldQuaternion(new THREE.Quaternion())
      h.quaternion.copy(b.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(want))
      const bs = b.getWorldScale(new THREE.Vector3())
      h.scale.set(1 / bs.x, 1 / bs.y, 1 / bs.z)
      return h
    }
    // the rail rifle's muzzle, at the top of the upright rifle
    const muzzle = holder('weapon_R', fx.muzzle)
    this.muzzle.position.set(0, 0, 0)
    muzzle.add(this.muzzle)
    // the drawn blade comes out of the left forearm binder and points down the arm
    const blade = holder('hand_L', fx.blade)
    this.sword.position.set(0, 0, 0)
    this.sword.rotation.set(Math.PI, 0, 0)
    blade.add(this.sword)
    // thrusters under the back pack
    const back = fx.back.map((p) => holder('chest', p))
    this.flames.forEach((fl, i) => { fl.position.set(0, -1.1, 0); back[i].add(fl) })
    // beam cannon muzzles (the VANGUARD's stand upright behind the head), the missile grids and the chest vents
    // the back cannons fold forward on their own bones (FRM-8): lift out of the pack, swing level, slide out onto the pods
    this.cannonRig = []
    fx.cannonMounts?.forEach((m, i) => {
      const b = model.getObjectByName(i === 0 ? 'cannon_R' : 'cannon_L')
      const par = b?.parent
      if (!b || !par) return
      const side = i === 0 ? -1 : 1
      const local = (d: P3) => par.worldToLocal(this.root.localToWorld(bodyPoint([m[0] + d[0], m[1] + d[1], m[2] + d[2]]))).sub(par.worldToLocal(this.root.localToWorld(bodyPoint(m))))
      const axisWorld = this.root.localToWorld(bodyPoint([1, 0, 0])).sub(this.root.localToWorld(bodyPoint([0, 0, 0]))).normalize()
      const axis = axisWorld.applyQuaternion(b.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize()
      this.cannonRig.push({ bone: b, pos0: b.position.clone(), q0: b.quaternion.clone(), axis, lift: local([0, 0, 0.14]), seat: local([side * 0.045, -0.13, 0.1]) })
    })
    this.tipHolders = fx.tips.map((p, i) => { const h = holder(this.cannonRig[i] ? (i === 0 ? 'cannon_R' : 'cannon_L') : 'chest', p); h.add(new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), this.tipGlow)); return h })
    for (const p of fx.cells) holder('chest', p).add(new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.75), this.cellGlow))
    for (const p of fx.vents) holder('chest', p).add(new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.22), this.ventGlow))
    // quick-boost jets (model axes: +x machine left, +y up, +z forward): back, front, both sides; leg boosters at the heels
    const addJet = (bone: string, p: P3, dir: [number, number, number], r: number, len: number, kind: 'qb' | 'foot') => {
      const m = jet(r, len)
      const d = new THREE.Vector3(...dir).normalize()
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d)
      holder(bone, p).add(m)
      this.jets.push({ mesh: m, dir: d, kind, rest: m.quaternion.clone() })
    }
    for (const p of fx.qbBack) addJet('chest', p, [0, 0, -1], 0.34, 3.4, 'qb')
    for (const p of fx.qbFront) addJet('pelvis', p, [0, -0.2, 1], 0.26, 2.4, 'qb')
    addJet('chest', fx.qbL, [1, -0.1, 0], 0.3, 2.8, 'qb')
    addJet('chest', fx.qbR, [-1, -0.1, 0], 0.3, 2.8, 'qb')
    addJet('foot_L', fx.heelL, [0, -0.35, -1], 0.16, 1.4, 'foot')
    addJet('foot_R', fx.heelR, [0, -0.35, -1], 0.16, 1.4, 'foot')
    model.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones.set(o.name, o) })
    // the aim pose: the shoot clip's aim key (7), read once, then laid over every gait while firing
    const shoot = this.actions.get('shoot')
    if (shoot) {
      for (const [n, a] of this.actions) a.setEffectiveWeight(n === 'shoot' ? 1 : 0)
      shoot.time = 7 / FPS
      this.mixer.update(0)
      for (const n of AIM_BONES) { const b = this.bones.get(n); if (b) this.aimQ.set(n, b.quaternion.clone()) }
      for (const [n, a] of this.actions) a.setEffectiveWeight(n === 'idle' ? 1 : 0)
    }
    this.body.visible = false
    this.status = 'rigged'
  }

  private poseCannons(t: number): void {
    const ease = (x: number) => { const c = THREE.MathUtils.clamp(x, 0, 1); return c * c * (3 - 2 * c) }
    const up = ease(t / 0.35) // lift clear of the head
    const swing = ease((t - 0.3) / 0.4) // swing level, pointing forward
    const seat = ease((t - 0.65) / 0.35) // slide out and forward onto the pods
    for (const c of this.cannonRig) {
      c.bone.position.copy(c.pos0).addScaledVector(c.lift, up * (1 - seat)).addScaledVector(c.seat, seat)
      c.bone.quaternion.copy(c.q0).multiply(new THREE.Quaternion().setFromAxisAngle(c.axis, swing * Math.PI / 2))
    }
  }

  /** Where the walk cycle is (0..1, foot plants near 0 and 0.5), or null when the walk is not the main clip. */
  walkPhase(): number | null {
    const a = this.actions.get('walk')
    if (!a || (this.weights.get('walk') ?? 0) < 0.5) return null
    const d = a.getClip().duration
    return d > 0 ? (a.time % d) / d : null
  }

  /** Each cannon's tip in the frame's own space (+z forward, +y up), for tests. */
  cannonTips(): { x: number; y: number; z: number }[] {
    this.root.updateMatrixWorld(true)
    return this.tipHolders.map((h) => { const v = this.root.worldToLocal(h.getWorldPosition(new THREE.Vector3())); return { x: +v.x.toFixed(3), y: +v.y.toFixed(3), z: +v.z.toFixed(3) } })
  }

  /** How far the back cannons are folded out (0 upright .. 1 seated forward), for tests. */
  get cannonsOut(): number { return this.foldOverride ?? this.cannonFold }

  /** The gallery's clip pick (null gives the frame back to the engine). */
  force(clip: ClipName | null): void {
    this.forced = clip
    this.deadT = 0
    this.surge = 0
  }

  /** Bone names and clip names, for the gallery check. */
  describe(): { status: ModelStatus; clips: string[]; bones: string[] } {
    const bones: string[] = []
    this.rig.traverse((o) => { if ((o as THREE.Bone).isBone) bones.push(o.name) })
    return { status: this.status, clips: [...this.actions.keys()], bones }
  }

  /** Muzzle position in world space, for tracers and flashes. */
  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzle.getWorldPosition(out)
  }

  flashMuzzle(): void {
    this.recoil = 1
  }

  /** [MOVE-7] The stomp: the stomp clip from the start, and a dip in the body spring. */
  onLand(strength: number): void {
    this.landT = 0
    this.landS = strength
    this.drop.v -= 3 + strength * 5
  }

  /** [DASH-11] For the tests: the boost move's state, the hips' turn, the whole-frame tilt, the chest's world facing, lit leg jets. */
  boostInfo(): { key: number; hip: number; pitch: number; roll: number; chestYaw: number | null; legJets: number } {
    const chestYaw = this.chestYaw()
    return {
      key: qbKey(this.qbT, tuning.dash.time, this.qbChained), hip: this.hipS.x, pitch: this.rig.rotation.x, roll: this.rig.rotation.z,
      chestYaw, legJets: this.jets.filter((j) => j.kind === 'foot' && j.mesh.visible).length,
    }
  }

  /** The chest's facing in the world (radians, like the frame's yaw), or null before the model loads. */
  private chestYaw(): number | null {
    if (!this.chestBone) return null
    this.chestBone.updateWorldMatrix(true, false)
    const q = this.chestBone.getWorldQuaternion(new THREE.Quaternion()).multiply(this.chestRest.clone().invert())
    const fw = new THREE.Vector3(0, 0, 1).applyQuaternion(q)
    return Math.atan2(fw.x, fw.z)
  }

  /** [DASH-11] 0..1 while a grounded boost's touchdown skids: the feet throw sparks. */
  skidding(): number {
    const b = tuning.dash.time
    return this.qbT >= b && this.qbT < b + 0.18 ? 1 - (this.qbT - b) / 0.18 : 0
  }

  /**
   * [DASH-2, DASH-11] A quick boost: which of the eight moves, and which way it throws the frame for the lean and the jets.
   * The legs hold their facing through a boost, so the move is picked from the travel in the legs' frame. A chained boost
   * (a double dash) skips the dip and whips the hips round from the old line with an overshoot; the upper body stays on
   * the target throughout (it is turned back by the same amount).
   */
  onDash(dir: { x: number; z: number }, legYaw: number): void {
    const c = Math.cos(legYaw), s = Math.sin(legYaw)
    const prev = this.qbT < QB_SEC ? Math.atan2(this.qbDir.x, this.qbDir.y) : null
    this.qbDir.set(dir.x * c - dir.z * s, dir.x * s + dir.z * c) // x: machine left, y: forward
    this.qbWorld.set(dir.x, dir.z)
    this.qbChain = this.qbT < 0.7 ? this.qbChain + 1 : 0
    this.qbChained = prev !== null && this.qbT < tuning.dash.chainWindow
    this.qbT = 0
    const ang = Math.atan2(this.qbDir.x, this.qbDir.y) // 0 forward, +pi/2 the machine's left
    this.qbClip = `qb_${QB_TAGS[THREE.MathUtils.euclideanModulo(Math.round(ang / (Math.PI / 4)), 8)]}` as ClipName
    if (this.qbChained && prev !== null) {
      // the hips start turned back toward the old line and swing through the new one: one overshoot, then settled
      const d = wrap(ang - prev)
      this.hipS.x = THREE.MathUtils.clamp(-d * 0.45, -0.75, 0.75)
      this.hipS.v = 0
      this.snapNext = true
    }
    // the body is flung into the burst: lean kicks toward the way it goes
    this.pitch.v += this.qbDir.y * 2
    this.roll.v -= this.qbDir.x * 2
  }

  /**
   * [DASH-7..10] A cancel: the pose cuts straight to the new move (no blend), and a short afterimage trail is left
   * behind. A double dash also whips the whole body round harder into the new line.
   */
  onCancel(kind: 'lunge' | 'swing' | 'chain' | 'beam' | 'paint' | 'boost'): void {
    this.snapNext = true
    if (kind === 'beam' || kind === 'paint') return
    this.spawnGhost() // the pose it had before the cut, where it was
    this.ghostDue.push(0.045, 0.09)
    if (kind === 'chain') this.roll.v -= this.qbDir.x * 3 // the second line throws the frame over harder (the hips whip in onDash)
  }

  /** Copy the live rig's pose into the next afterimage and light it. */
  private spawnGhost(): void {
    const src = this.model
    if (!src || this.status !== 'rigged' || !this.ghostLayer) return
    if (this.ghostSrc !== src) { // build (or rebuild for a new kit) the pool: clones sharing the rig's geometry
      for (const g of this.ghosts) g.root.removeFromParent()
      this.ghosts = []
      this.ghostBones = []
      src.traverse((o) => { if ((o as THREE.Bone).isBone) this.ghostBones.push(o) })
      for (let i = 0; i < 4; i++) {
        const root = skeletonClone(src)
        const mat = new THREE.MeshBasicMaterial({ color: 0x3f9fc8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true, fog: false, toneMapped: false })
        const bones: THREE.Object3D[] = []
        root.traverse((o) => {
          if ((o as THREE.Bone).isBone) bones.push(o)
          const m = o as THREE.Mesh
          if (m.isMesh) { m.material = mat; m.castShadow = false; m.receiveShadow = false }
        })
        root.matrixAutoUpdate = false
        root.visible = false
        this.ghostLayer.add(root)
        this.ghosts.push({ root, bones, mat, t: 9 })
      }
      this.ghostSrc = src
    }
    const g = this.ghosts.reduce((a, b) => (b.t > a.t ? b : a)) // the oldest
    src.updateWorldMatrix(true, true)
    g.root.matrix.copy(src.matrixWorld)
    g.root.matrixWorldNeedsUpdate = true
    for (let i = 0; i < g.bones.length && i < this.ghostBones.length; i++) {
      const a = this.ghostBones[i], b = g.bones[i]
      b.position.copy(a.position); b.quaternion.copy(a.quaternion); b.scale.copy(a.scale)
    }
    g.t = 0
    g.root.visible = true
    this.ghostCount++
  }

  private ghostStep(dt: number): void {
    for (let i = this.ghostDue.length - 1; i >= 0; i--) {
      this.ghostDue[i] -= dt
      if (this.ghostDue[i] <= 0) { this.ghostDue.splice(i, 1); this.spawnGhost() }
    }
    for (const g of this.ghosts) {
      if (!g.root.visible) continue
      g.t += dt
      const life = 0.3
      if (g.t >= life) { g.root.visible = false; continue }
      g.mat.opacity = 0.16 * (1 - g.t / life) ** 1.5 // faint: the parts overlap and add up
    }
  }

  /** [BEAM-2] Heavy fire: brace, and the recoil shoves the whole frame back. */
  onBeam(charge01: number): void {
    this.braceT = 0
    this.cannonHold = 0.7 // the cannons stay out a moment after the shot
    this.push.v -= 5 + charge01 * 6
    this.pitch.v -= 1.5 + charge01 * 2
  }

  /** [MSL-2] A salvo leaving the shoulder grids rocks the chest. */
  onVolley(): void {
    this.pitch.v -= 1.2
  }

  /** [MEL-1] A combo step starts: the first step picks the combo from what the frame is doing (FRM-7). */
  onSlash(step: 0 | 1 | 2, f: Frame): void {
    if (step === 0) {
      const fast = f.gait === 'skate' || f.gait === 'dash' || Math.hypot(f.vel.x, f.vel.z) > tuning.frame.walkSpeed + 1
      if (f.pos.y > 0.5) this.combo = COMBOS.air
      else if (fast) this.combo = COMBOS.moving
      else { this.combo = this.comboFlip ? COMBOS.ground2 : COMBOS.ground; this.comboFlip = !this.comboFlip }
    }
    this.slashMove = this.combo[step]
    this.finisherSpin = step === 2 && this.combo === COMBOS.ground
  }

  /** How to draw the arc of the strike that just landed. */
  slashStyle(step: 0 | 1 | 2 | 'rush'): SlashStyle {
    if (step === 'rush') return STYLES.th
    if (step === 2 && this.finisherSpin) return { kind: 'ring', tilt: 0, sweep: 'LR' }
    return STYLES[this.slashMove]
  }

  /** The drawn blade's base and tip in world space, for its trail; false when it is sheathed. */
  bladeEnds(base: THREE.Vector3, tip: THREE.Vector3): boolean {
    if (!this.sword.visible) return false
    this.sword.localToWorld(base.set(0, 0.5, 0))
    this.sword.localToWorld(tip.set(0, 3.7, 0))
    return true
  }

  /** World positions of the two feet (for sparks and grit). */
  feet(a: THREE.Vector3, b: THREE.Vector3): void {
    const l = this.bones.get('foot_L'), r = this.bones.get('foot_R')
    if (l && r) { l.getWorldPosition(a); r.getWorldPosition(b); return }
    this.legL.knee.getWorldPosition(a)
    this.legR.knee.getWorldPosition(b)
  }

  update(f: Frame, dt: number, time: number): void {
    const pos = new THREE.Vector3(f.pos.x, f.pos.y, f.pos.z)
    this.root.position.copy(pos)
    this.root.rotation.y = f.legYaw ?? f.yaw // [MOVE-8] the legs' facing; the torso twists from it
    const moved = Math.hypot(pos.x - this.lastPos.x, pos.z - this.lastPos.z)
    this.lastPos.copy(pos)
    const grounded = f.pos.y < 0.05
    const speed = Math.hypot(f.vel.x, f.vel.z)
    if (grounded && !f.dash) this.stride += moved * 0.42 // stride phase from distance, so feet do not skate
    const amp = grounded ? Math.min(1, speed / tuning.frame.moveSpeed) : 0.15

    // lean into the local velocity
    const c = Math.cos(f.yaw), s = Math.sin(f.yaw)
    const fwd = f.vel.x * s + f.vel.z * c
    const side = f.vel.x * c - f.vel.z * s
    const k = 1 - Math.exp(-10 * dt)
    this.lean.x += (THREE.MathUtils.clamp(fwd / 40, -0.35, 0.45) - this.lean.x) * k
    this.lean.y += (THREE.MathUtils.clamp(-side / 50, -0.3, 0.3) - this.lean.y) * k
    this.body.rotation.x = this.lean.x * 0.5
    this.body.rotation.z = this.lean.y
    this.torso.rotation.y = this.twist(f)
    // inertia: the body lags what the legs do; a hard stop pitches it forward, a burst throws it back, and it settles
    const ly = f.legYaw ?? f.yaw
    const cl = Math.cos(ly), sl = Math.sin(ly)
    const sdt = Math.min(dt, 1 / 30)
    const kv = 1 - Math.exp(-25 * sdt)
    this.velPrev.copy(this.velS)
    this.velS.x += (f.vel.x - this.velS.x) * kv
    this.velS.y += (f.vel.z - this.velS.y) * kv
    const ax = sdt > 0 ? (this.velS.x - this.velPrev.x) / sdt : 0, az = sdt > 0 ? (this.velS.y - this.velPrev.y) / sdt : 0
    const aLeft = ax * cl - az * sl, aFwd = ax * sl + az * cl
    // in the burst the body leans hard into it; after, it lags the acceleration (a hard stop pitches it forward)
    const inBurst = this.qbT < tuning.dash.time
    const lunging = !!f.melee?.lunging // [MEL-7] a hard forward lean while the lunge flies in
    this.slideS += ((f.slide && grounded ? 1 : 0) - this.slideS) * (1 - Math.exp(-6 * dt))
    // [DASH-11] the travel's rate of turn, for the glide's bank and leg sway
    if (speed > 2) {
      const hd = Math.atan2(f.vel.x, f.vel.z)
      const w = this.headingPrev === null || dt <= 0 ? 0 : wrap(hd - this.headingPrev) / dt
      this.turnRate += (THREE.MathUtils.clamp(w, -6, 6) - this.turnRate) * (1 - Math.exp(-8 * dt))
      this.headingPrev = hd
    } else { this.headingPrev = null; this.turnRate *= Math.exp(-8 * dt) }
    // the glide leans 10-15 degrees toward its travel in the legs' frame and banks into its turns with the turn rate
    const tF = speed > 1 ? (f.vel.x * sl + f.vel.z * cl) / speed : 0, tL = speed > 1 ? (f.vel.x * cl - f.vel.z * sl) / speed : 0
    const glideP = (0.22 * tF) * this.slideS
    const glideR = (-0.22 * tL - THREE.MathUtils.clamp(this.turnRate * 0.16, -0.38, 0.38)) * this.slideS
    const lag = 1 - this.slideS // the inertia lean fades out as the glide takes over
    const p = this.pitch.step(lunging ? QB_LEAN * 1.5 : inBurst ? this.qbDir.y * QB_LEAN : THREE.MathUtils.clamp(-aFwd * 0.0045, -0.2, 0.24) * lag + glideP, sdt)
    const r = this.roll.step(lunging ? 0 : inBurst ? -this.qbDir.x * QB_LEAN : THREE.MathUtils.clamp(aLeft * 0.0045, -0.2, 0.2) * lag + glideR, sdt)
    this.yawS.step(0, sdt)
    // the hips: a chained boost's whip settles to square; in the glide the legs swing out of the turn, so a change of direction sways them
    this.hipS.step(-THREE.MathUtils.clamp(this.turnRate * 0.07, -0.22, 0.22) * this.slideS, sdt)
    this.rig.rotation.x = p
    this.rig.rotation.z = r
    this.rig.position.y = this.drop.step(0, sdt)
    this.rig.position.z = this.push.step(0, sdt)
    this.landT += dt
    this.braceT += dt
    this.qbT += dt
    if (this.status === 'rigged') this.poseRig(f, dt)
    else this.poseStandIn(f, time, k, grounded, amp)
    this.ghostStep(dt)
    this.effects(f, dt, time)
  }

  private poseStandIn(f: Frame, time: number, k: number, grounded: boolean, amp: number): void {

    const ph = this.stride
    const sw = Math.sin(ph) * 0.75 * amp
    this.legL.hip.rotation.x = -sw
    this.legR.hip.rotation.x = sw
    this.legL.knee.rotation.x = Math.max(0, Math.sin(ph + 1.2)) * 0.9 * amp
    this.legR.knee.rotation.x = Math.max(0, Math.sin(ph + 1.2 + Math.PI)) * 0.9 * amp
    this.hips.position.y = 3.2 + Math.abs(Math.cos(ph)) * 0.12 * amp - (f.vent > 0 ? 0.25 : 0)
    if (!grounded) {
      // airborne: knees tucked
      this.legL.hip.rotation.x = -0.35
      this.legR.hip.rotation.x = 0.15
      this.legL.knee.rotation.x = 0.7
      this.legR.knee.rotation.x = 0.45
    }

    // arms: idle sway, aim when firing, swing on melee
    const breathe = Math.sin(time * 1.6) * 0.03
    this.armL.shoulder.rotation.set(-sw * 0.4 + breathe, 0, -0.12)
    this.armL.elbow.rotation.x = -0.35
    const melee = f.melee
    const skill = f.skill
    if (skill) {
      this.rifle.visible = false
      this.sword.visible = true
      this.wing.visible = false
      if (skill.kind === 'storm') {
        const p = Math.min(1, skill.t / tuning.arc.stormTime)
        this.torso.rotation.y = p * Math.PI * 2
        this.armR.shoulder.rotation.set(-1.5, 0, -0.6)
      } else {
        this.torso.rotation.y = 0
        this.armR.shoulder.rotation.set(skill.struck ? -0.4 : -2.6, 0, 0.1)
      }
      this.armR.elbow.rotation.x = -0.2
      this.sword.rotation.set(Math.PI / 2, 0, 0)
    }
    if (!skill) this.rifle.visible = !melee
    if (!skill) { this.sword.visible = !!melee; this.wing.visible = !melee }
    const aimLocal = THREE.MathUtils.euclideanModulo(f.aimYaw - f.yaw + Math.PI, Math.PI * 2) - Math.PI
    if (skill) {
      // posed above
    } else if (melee) {
      const st = tuning.melee.stepTime[melee.step]
      const p = Math.min(1, melee.t / st)
      const e = 1 - Math.pow(1 - p, 3)
      if (melee.step === 0) { this.armR.shoulder.rotation.set(-1.4, 0, 0); this.torso.rotation.y = 0.9 - e * 1.8; this.armR.elbow.rotation.x = -0.4 }
      else if (melee.step === 1) { this.armR.shoulder.rotation.set(-1.3, 0, 0); this.torso.rotation.y = -0.9 + e * 1.8; this.armR.elbow.rotation.x = -0.3 }
      else { this.armR.shoulder.rotation.set(-2.8 + e * 2.6, 0, 0.1); this.torso.rotation.y = 0; this.armR.elbow.rotation.x = -0.2 }
      this.sword.rotation.set(Math.PI / 2, 0, 0)
    } else if (f.firing) {
      this.torso.rotation.y += (THREE.MathUtils.clamp(aimLocal, -0.9, 0.9) - this.torso.rotation.y) * k
      this.armR.shoulder.rotation.set(-1.45 + this.recoil * 0.12, 0, 0.05)
      this.armR.elbow.rotation.x = -0.12
      this.armL.shoulder.rotation.set(-0.9, 0, 0.25)
      this.armL.elbow.rotation.x = -0.6
    } else {
      this.torso.rotation.y += (0 - this.torso.rotation.y) * k
      this.armR.shoulder.rotation.set(sw * 0.4 - breathe - 0.15, 0, 0.12)
      this.armR.elbow.rotation.x = -0.5
    }
    // keep the rifle level in the world when aiming, muzzle a little down when carried
    const armSum = this.armR.shoulder.rotation.x + this.armR.elbow.rotation.x
    this.rifle.rotation.x = -armSum + (f.firing ? 0 : 0.45)
  }

  /** Which clip the frame plays now, and its time when the view drives it by hand. */
  private choose(f: Frame, dt: number): { clip: ClipName; t?: number; scale?: number } {
    if (this.forced) {
      const a = this.actions.get(this.forced)
      if (!a || !CLIPS[this.forced]) return { clip: this.forced }
      this.deadT = (this.deadT + dt) % a.getClip().duration
      return { clip: this.forced, t: this.deadT }
    }
    const od = f.odLeft > 0
    if (od && !this.wasOd) this.surge = 0.8
    this.wasOd = od
    if (f.hp <= 0) { this.deadT += dt; return { clip: 'destroyed', t: Math.min(this.deadT, 35 / FPS) } }
    this.deadT = 0
    if (this.surge > 0) { this.surge = Math.max(0, this.surge - dt); return { clip: 'overdrive', t: (0.8 - this.surge) } }
    const burst = tuning.dash.time
    const qbMove = (hold: boolean) => ({ clip: this.qbClip, t: Math.min(hold ? 8 : 14, qbKey(this.qbT, burst, this.qbChained)) / FPS })
    if (f.dash) return qbMove(true)
    if (f.skill) {
      // Storm spins the whole frame with the blade held out in the sweep; Rush drives in with the thrust
      if (f.skill.kind === 'storm') return { clip: 'slash_fh', t: 7 / FPS }
      return { clip: 'slash_th', t: (f.skill.struck ? 9 : 4) / FPS }
    }
    if (f.melee?.lunging) return { clip: 'slash_th', t: 3 / FPS } // [MEL-7] flying in: the blade held drawn back
    if (f.melee) {
      // wind-up to the strike key (7) by the engine's hit moment, then the follow-through over the rest of the step
      const st = f.melee.step, hit = tuning.melee.hitAt[st], len = tuning.melee.stepTime[st]
      const t = f.melee.t < hit ? 1 + (f.melee.t / hit) * 6 : 7 + Math.min(1, (f.melee.t - hit) / (len - hit)) * 7
      return { clip: `slash_${this.slashMove}` as ClipName, t: t / FPS }
    }
    const grounded = f.pos.y < 0.3
    // a jump, a burst that ends in the air, or the held boost going on into the glide all skip the touchdown
    if (f.takeoff > 0 || !grounded || f.slide) this.qbT = Math.max(this.qbT, QB_SEC) // (the burst itself is over: f.dash is null)
    if (this.qbT < QB_SEC) return qbMove(false) // the touchdown, skid and settle
    if (grounded && f.slide) return { clip: 'glide' } // [DASH-6, DASH-11] the held boost: a low hover-glide
    if (grounded && this.landT < LAND_SEC) return { clip: 'land', t: Math.min(14, 1 + this.landT * FPS * (1.25 - this.landS * 0.35)) / FPS }
    if (grounded && this.braceT < BRACE_SEC && f.gait !== 'skate' && f.gait !== 'brake') return { clip: 'brace', t: Math.min(17, 1 + this.braceT * FPS) / FPS } // skating, the shove is enough
    if (!grounded) return { clip: 'fly' }
    if (f.takeoff > 0) return { clip: 'takeoff' }
    const speed = Math.hypot(f.vel.x, f.vel.z)
    switch (f.gait) {
      case 'brake': return { clip: 'brake' }
      case 'land': return { clip: 'brake' }
      case 'skate': return { clip: 'skate', scale: 0.7 + (0.6 * speed) / tuning.frame.moveSpeed }
      case 'walk': return f.vent > 0 ? { clip: 'walk', scale: 0.5 } : { clip: 'walk', scale: 0.55 + (0.75 * speed) / tuning.frame.walkSpeed }
      default:
        if (f.vent > 0) return { clip: 'guard' } // venting heat: hunkered down, arms across
        if (f.pivot) return { clip: 'pivot' }
        return { clip: 'idle' }
    }
  }

  private poseRig(f: Frame, dt: number): void {
    const pick = this.choose(f, dt)
    this.clip = pick.clip
    const fade = this.snapNext ? 1 : 1 - Math.exp(-(pick.clip.startsWith('qb_') || pick.clip.startsWith('slash_') ? 40 : 18) * dt) // boosts and blows snap in; a cancel cuts
    this.snapNext = false
    for (const [name, act] of this.actions) {
      const w0 = this.weights.get(name) ?? 0
      const w = name === pick.clip ? w0 + (1 - w0) * fade : w0 * (1 - fade)
      this.weights.set(name, w < 0.002 ? 0 : w)
      act.setEffectiveWeight(w < 0.002 ? 0 : w)
      if (name === pick.clip) {
        if (pick.t !== undefined) act.time = pick.t
        act.timeScale = pick.scale ?? 1
      }
    }
    this.mixer!.update(dt)
    // Storm: the whole frame turns with the blade
    const storm = f.skill?.kind === 'storm' ? Math.min(1, f.skill.t / tuning.arc.stormTime) * Math.PI * 2 : 0
    // the spinning finisher turns the whole frame once through the sweep, the way the blade travels
    const m = f.melee
    const fin = m && m.step === 2 && this.finisherSpin ? Math.min(1, m.t / tuning.melee.stepTime[2]) : 0
    const finSpin = -Math.PI * 2 * (fin * fin * (3 - 2 * fin))
    this.rig.rotation.y = storm + finSpin + this.yawS.x
    // [MOVE-8] the torso turns from the legs (and on to the aim while firing), about the body's up axis
    const free = !f.melee && !f.skill && this.forced === null && f.hp > 0
    if (this.chestBone && f.skill?.kind !== 'storm' && this.forced === null) {
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.rig.getWorldQuaternion(new THREE.Quaternion()))
      // [DASH-11] the lower body: the hips' whip and sway turn the pelvis (legs and all); the chest is turned back by the
      // same amount, so the upper body stays on the target whatever the legs do
      const hip = this.hipS.x
      if (this.pelvisBone && Math.abs(hip) > 1e-4) this.turnBone(this.pelvisBone, up, hip)
      if (this.clip.startsWith('qb_') || this.clip === 'glide') {
        // boosts and the glide: the chest is turned to face the torso's heading exactly, whatever the clip's hips did
        const want = (f.legYaw ?? f.yaw) + this.rig.rotation.y + this.twist(f)
        const cur = this.chestYaw()
        this.turnBone(this.chestBone, up, cur === null ? this.twist(f) - hip : wrap(want - cur))
      } else this.turnBone(this.chestBone, up, this.twist(f) - hip)
    }
    // the rifle arm: the aim pose over whatever the legs do, kicked up by each shot
    this.aimW += ((f.firing && free ? 1 : 0) - this.aimW) * (1 - Math.exp(-14 * dt))
    if (this.aimW > 0.01) {
      for (const n of AIM_BONES) {
        const b = this.bones.get(n), q = this.aimQ.get(n)
        if (b && q) b.quaternion.slerp(q, this.aimW)
      }
      const arm = this.bones.get('upperarm_R')
      if (arm && this.recoil > 0) {
        const right = new THREE.Vector3(Math.cos(f.aimYaw), 0, -Math.sin(f.aimYaw))
        this.turnBone(arm, right, -this.recoil * 0.3 * this.aimW)
      }
    }
    this.sword.visible = !!f.melee || !!f.skill || this.forced === 'melee'
  }

  /** Torso twist from the legs: to the torso's facing, and on toward the aim while firing; never past 110 degrees. */
  private twist(f: Frame): number {
    if (this.forced !== null || f.hp <= 0) return 0
    let t = wrap(f.yaw - (f.legYaw ?? f.yaw))
    if (f.firing && !f.melee && !f.skill) t += THREE.MathUtils.clamp(wrap(f.aimYaw - f.yaw), -0.9, 0.9)
    return THREE.MathUtils.clamp(t, -1.92, 1.92)
  }

  /** Turn a bone about a world-space axis through its own pivot. */
  private turnBone(b: THREE.Object3D, axis: THREE.Vector3, angle: number): void {
    b.parent!.updateWorldMatrix(true, false)
    const pq = b.parent!.getWorldQuaternion(new THREE.Quaternion())
    const r = new THREE.Quaternion().setFromAxisAngle(axis, angle)
    b.quaternion.premultiply(pq.clone().invert().multiply(r).multiply(pq))
  }

  private effects(f: Frame, dt: number, time: number): void {
    this.recoil = Math.max(0, this.recoil - dt * 14)
    ;(this.muzzle.material as THREE.MeshBasicMaterial).opacity = this.recoil * 0.95
    this.muzzle.scale.setScalar(0.6 + this.recoil)

    // the climb thrusters fire down on boost and takeoff
    const thrust = f.boosting ? 1 : f.takeoff > 0 ? 0.5 : 0
    for (const fl of this.flames) {
      fl.visible = thrust > 0
      fl.scale.set(1, thrust * (0.8 + Math.random() * 0.4), 1)
    }
    // quick-boost jets blast out the side away from the burst, full at the start and fading; heel boosters while skating
    const qb = f.dash ? 1 : Math.max(0, 1 - (this.qbT - 0.22) / 0.18)
    const ex = new THREE.Vector3(-this.qbDir.x, 0, -this.qbDir.y) // the exhaust, in model axes
    const speed01 = Math.min(1, Math.hypot(f.vel.x, f.vel.z) / tuning.frame.moveSpeed)
    const foot = f.pos.y < 0.3 && (f.gait === 'skate' || f.gait === 'brake') ? (f.gait === 'brake' ? 0.5 : 0.45 + speed01 * 0.55) : 0
    // [DASH-11] the leg boosters fire through a boost and hold a steady glow under the glide, aimed away from the travel
    const glide = f.slide && f.pos.y < 0.3
    const legW = Math.max(foot, glide ? 1 : 0, this.qbT < QB_SEC ? qb : 0)
    const away = glide && Math.hypot(f.vel.x, f.vel.z) > 1
      ? new THREE.Vector3(-f.vel.x, 0, -f.vel.z).normalize()
      : this.qbT < QB_SEC ? new THREE.Vector3(-this.qbWorld.x, 0, -this.qbWorld.y) : null
    for (const j of this.jets) {
      const w = j.kind === 'qb' ? (this.qbT < 0.4 ? qb * Math.max(0, j.dir.x * ex.x + j.dir.z * ex.z) : 0) : legW
      if (j.kind === 'foot') {
        if (away && j.mesh.parent) {
          const want = away.clone().multiplyScalar(0.8).add(new THREE.Vector3(0, -0.6, 0)).normalize()
          const pq = j.mesh.parent.getWorldQuaternion(new THREE.Quaternion())
          j.mesh.quaternion.copy(pq.invert().multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), want)))
        } else j.mesh.quaternion.copy(j.rest)
      }
      j.mesh.visible = w > 0.05
      if (j.mesh.visible) {
        const fl = 0.8 + Math.random() * 0.4
        j.mesh.scale.set(0.7 + w * 0.5, w * fl * (j.kind === 'qb' ? 1.4 : 1), 0.7 + w * 0.5)
      }
    }

    // heavies: the back cannons drop from carry to level while charging or in Overdrive; tips glow with the charge
    const od = f.odLeft > 0
    const charge = f.beamCharge / tuning.beam.chargeMax
    const lift = charge > 0 || od ? 1 : 0
    this.cannonLift += (lift - this.cannonLift) * (1 - Math.exp(-12 * dt))
    for (const m of this.cannons) m.rotation.x = -0.55 + this.cannonLift * 0.5
    // the rig's cannons: out while charging, in Overdrive and a moment after a shot; about half a second each way
    this.cannonHold = Math.max(0, this.cannonHold - dt)
    const foldWant = lift > 0 || this.cannonHold > 0 ? 1 : 0
    this.cannonFold = THREE.MathUtils.clamp(this.cannonFold + Math.sign(foldWant - this.cannonFold) * dt * 1.9, 0, 1)
    this.poseCannons(this.foldOverride ?? this.cannonFold)
    this.cannonGlow.emissiveIntensity = charge > 0 ? 1 + charge * 5 + Math.sin(time * 40) * charge : od ? 2.2 : 0
    // missile cells light while painting and through Overdrive
    this.cellMat.emissiveIntensity = f.painted.length > 0 ? 1.2 + Math.sin(time * 20) * 0.6 : od ? 1.6 : 0
    this.cellGlow.opacity = this.cellMat.emissiveIntensity * 0.4
    this.tipGlow.opacity = Math.min(1, this.cannonGlow.emissiveIntensity * 0.22)

    // heat glow, vent and hit flash; Overdrive runs every vent white-hot
    const heatFrac = f.heat / tuning.heat.max
    this.glowMats[0].emissiveIntensity = od ? 4 + Math.sin(time * 12) * 1.2 : f.vent > 0 ? 3 + Math.sin(time * 30) * 1 : 0.2 + heatFrac * heatFrac * 3
    this.ventGlow.opacity = Math.min(1, Math.max(0, this.glowMats[0].emissiveIntensity - 0.3) * 0.25)
    if (this.prevHp >= 0 && f.hp < this.prevHp) this.hitFlash = 1
    this.prevHp = f.hp
    this.hitFlash = Math.max(0, this.hitFlash - dt * 6)
    const invuln = f.invuln > 0 && !f.dash
    for (const m of this.status === 'rigged' ? this.rigMats : this.paintMats) {
      const o = od ? 0.035 + Math.sin(time * 6) * 0.012 : 0 // a faint amber heat in the paint; the vents carry the glow
      m.emissive.setRGB(this.hitFlash * 0.9 + o, this.hitFlash * 0.2 + (invuln ? 0.12 : 0) + o * 0.6, (invuln ? 0.1 : 0) + o * 0.25)
    }
  }
}
