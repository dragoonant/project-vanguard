// The Bloom stand-ins (docs/figures.md section 5): wet pearl chitin over dark iron ribs with cyan cores.
// One mesh group per living enemy id, created on first sight and removed when the enemy leaves the state.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { Enemy } from '../engine/types.ts'
import bloomModels from '../data/bloom-models.json' with { type: 'json' }
import tuning from '../data/tuning.json' with { type: 'json' }
import { COLORS } from './world.ts'

const chitin = new THREE.MeshStandardMaterial({ color: COLORS.chitin, roughness: 0.28, metalness: 0.15 })
const iron = new THREE.MeshStandardMaterial({ color: COLORS.iron, roughness: 0.55, metalness: 0.7 })

interface EnemyView {
  kind: Enemy['kind']
  group: THREE.Group
  body: THREE.Group
  core: THREE.Mesh
  coreMat: THREE.MeshStandardMaterial
  legs: THREE.Object3D[]
  flash: number
  lastHp: number
  phase: number
  flashMat?: THREE.MeshBasicMaterial // per-enemy white-hot overlay on the chitin, lit on every hit
  extra?: THREE.Object3D // the kind's moving part: Bulwark shield, Mortar tube, Skimmer wings, nest sacs
  extra2?: THREE.Object3D
  /** [ELT-2] a named elite: drawn at its larger size with a burning crest and a hotter glow */
  elite?: string
  size?: number
  mark: THREE.Mesh // [STG-2] the open ring over a staggered or recovering enemy
  model?: THREE.Object3D // the Hunyuan model (D15), once loaded; the procedural shapes hide
  modelMats?: THREE.MeshStandardMaterial[] // its per-enemy materials: their glow mask pulses with the tells
  flashMeshes?: THREE.Mesh[] // the additive overlays, shown only while a hit flashes
  knock: THREE.Vector3 // [VFX-8] world-space shove from the last hits; springs back
  lean: { pitch: number; bank: number; yaw: number } // [VFX-8] leaning into speed and turns
  dying?: { dir: THREE.Vector3; heavy: boolean } // [VFX-9] killed: falls instead of vanishing
}

interface Corpse { v: EnemyView; t: number; dur: number; dir: THREE.Vector3; heavy: boolean; y0: number; yaw: number }
const SMALL = new Set<Enemy['kind']>(['spore', 'stalker'])
const UP = new THREE.Vector3(0, 1, 0)
const easeOutBounce = (x: number): number => {
  const n = 7.5625, d = 2.75
  if (x < 1 / d) return n * x * x
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375
  return n * (x -= 2.625 / d) * x + 0.984375
}

// ---- the Hunyuan models of the Bloom (docs/figures.md section 5, D15) ----
// Static meshes (KB rule 15): the tells move the whole body (crouch, rear, jolt, squash) and a glow mask taken from the
// texture's saturated, bright pixels (the cyan, acid-green and amber organs) pulses with them. A view made before its model
// loaded upgrades on the next frame. A failed load keeps the procedural stand-in.
type ModelKind = keyof typeof bloomModels.models
const TEMPLATES = new Map<string, THREE.Object3D>()
let bloomLoading: Promise<void> | null = null
const glowMask = (map: THREE.Texture): THREE.Texture | null => {
  const img = map.image as CanvasImageSource & { width: number; height: number }
  if (!img || !img.width) return null
  const c = document.createElement('canvas')
  c.width = img.width
  c.height = img.height
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return null
  g.drawImage(img, 0, 0)
  const d = g.getImageData(0, 0, c.width, c.height)
  const px = d.data
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], gg = px[i + 1], b = px[i + 2]
    const hi = Math.max(r, gg, b), lo = Math.min(r, gg, b)
    const k = hi > 110 && hi - lo > 70 ? Math.min(1, (hi - lo - 70) / 60) : 0 // only the saturated, bright organs glow
    px[i] = r * k; px[i + 1] = gg * k; px[i + 2] = b * k
  }
  g.putImageData(d, 0, 0)
  const t = new THREE.CanvasTexture(c)
  t.flipY = map.flipY
  t.colorSpace = THREE.SRGBColorSpace
  return t
}
/** Start loading every Bloom model once (rule 26: preload while the title shows). */
export function preloadBloom(): Promise<void> {
  if (!bloomLoading) {
    const loader = new GLTFLoader()
    loader.setMeshoptDecoder(MeshoptDecoder)
    bloomLoading = Promise.all((Object.keys(bloomModels.models) as ModelKind[]).map((k) =>
      loader.loadAsync(`${import.meta.env.BASE_URL}models/bloom_${k}.glb`).then((gltf) => {
        const root = gltf.scene
        root.traverse((o) => {
          const m = o as THREE.Mesh
          if (!m.isMesh) return
          m.castShadow = true
          const mat = m.material as THREE.MeshStandardMaterial
          mat.roughness = 0.42
          mat.metalness = 0.18
          const mask = mat.map ? glowMask(mat.map) : null
          if (mask) { mat.emissiveMap = mask; mat.emissive = new THREE.Color(1, 1, 1); mat.emissiveIntensity = 0.9 }
        })
        TEMPLATES.set(k, root)
      }, () => { /* the stand-in stays */ }))).then(() => {})
  }
  return bloomLoading
}
export const bloomModelsLoaded = () => TEMPLATES.size

/** Put the kind's model in the view and hide the procedural shapes it replaces (the Bulwark's shield and the nest's
 *  sacs stay: they are gameplay readouts). */
function attachModel(v: EnemyView): void {
  const t = TEMPLATES.get(v.kind)
  if (!t) return
  const m = t.clone(true)
  const mats: THREE.MeshStandardMaterial[] = []
  m.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh) return
    const own = (mesh.material as THREE.MeshStandardMaterial).clone()
    mesh.material = own
    mats.push(own)
  })
  const keep = new Set<THREE.Object3D>([v.mark])
  if (v.kind === 'bulwark' && v.extra) keep.add(v.extra)
  if (v.kind === 'nest' && v.extra) keep.add(v.extra)
  if (v.kind === 'nest' && v.extra) v.extra.scale.setScalar(0.5) // smaller pods in the model's own vents
  for (const c of [...v.body.children]) if (!keep.has(c)) c.visible = false
  for (const l of v.legs) l.visible = false
  m.position.y = -v.body.position.y // the model stands on the ground; the body's origin stays where the squash pivots
  v.body.add(m)
  v.model = m
  v.modelMats = mats
  // hit flash: one additive overlay per model mesh, shown only while lit
  const flash = v.flashMat ?? new THREE.MeshBasicMaterial({ color: 0xfff4e0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
  v.flashMat = flash
  v.flashMeshes = []
  m.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || mesh.userData.flash) return
    const over = new THREE.Mesh(mesh.geometry, flash)
    over.userData.flash = true
    over.scale.setScalar(1.015)
    over.visible = false
    mesh.add(over)
    v.flashMeshes!.push(over)
  })
}

const glowMat = (hex: number, k = 1.6) => new THREE.MeshStandardMaterial({ color: 0x061a18, emissive: new THREE.Color(hex), emissiveIntensity: k, roughness: 0.3 })
const markMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb347).multiplyScalar(2.2), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })
function mark(r: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.09, 6, 28), markMat)
  m.rotation.x = Math.PI / 2
  m.visible = false
  return m
}
function legsRing(group: THREE.Group, n: number, r: number, len: number, y: number, thick = 0.14): THREE.Object3D[] {
  const legs: THREE.Object3D[] = []
  for (let i = 0; i < n; i++) {
    const pivot = new THREE.Group()
    const a = (i / n) * Math.PI * 2 + Math.PI / n
    pivot.position.set(Math.cos(a) * r, y, Math.sin(a) * r)
    pivot.rotation.y = -a
    const leg = new THREE.Mesh(new THREE.ConeGeometry(thick, len, 5), iron)
    leg.rotation.z = Math.PI / 2 + 0.95
    leg.position.set(len * 0.38, -len * 0.3, 0)
    pivot.add(leg)
    group.add(pivot)
    legs.push(pivot)
  }
  return legs
}
const view = (kind: Enemy['kind'], group: THREE.Group, body: THREE.Group, core: THREE.Mesh, coreMat: THREE.MeshStandardMaterial, legs: THREE.Object3D[], r: number, extra?: THREE.Object3D, extra2?: THREE.Object3D): EnemyView => {
  const m = mark(r * 1.25)
  group.add(m)
  return { kind, group, body, core, coreMat, legs, flash: 0, lastHp: -1, phase: Math.random() * 6, extra, extra2, mark: m, knock: new THREE.Vector3(), lean: { pitch: 0, bank: 0, yaw: NaN } }
}

/** Stalker: a long, low hunter on four blade legs, a slit of cyan along its head. */
function makeStalker(): EnemyView {
  const group = new THREE.Group(), body = new THREE.Group()
  group.add(body)
  const r = tuning.stalker.radius
  body.position.y = 1.3
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.55, r * 2.2, 4, 10), chitin)
  torso.rotation.x = Math.PI / 2
  torso.castShadow = true
  body.add(torso)
  for (let i = 0; i < 4; i++) {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(r * 1.1, 0.12, r * 0.5), iron)
    plate.position.set(0, r * 0.5, -r * 0.9 + i * r * 0.55)
    plate.rotation.x = -0.15
    body.add(plate)
  }
  const head = new THREE.Mesh(new THREE.ConeGeometry(r * 0.5, r * 1.4, 8), chitin)
  head.rotation.x = Math.PI / 2
  head.position.z = r * 1.9
  body.add(head)
  const coreMat = glowMat(COLORS.bloomCyan, 2)
  const core = new THREE.Mesh(new THREE.BoxGeometry(r * 0.7, 0.12, 0.5), coreMat)
  core.position.set(0, r * 0.18, r * 1.75)
  body.add(core)
  const claws = new THREE.Group()
  for (const sd of [-1, 1]) {
    const claw = new THREE.Mesh(new THREE.ConeGeometry(0.12, 2.4, 4), iron)
    claw.position.set(sd * r * 0.7, -0.2, r * 1.6)
    claw.rotation.set(Math.PI / 2 - 0.3, 0, sd * 0.25)
    claws.add(claw)
  }
  body.add(claws)
  return view('stalker', group, body, core, coreMat, legsRing(group, 4, r * 0.5, 2.6, 1.1, 0.12), r, claws)
}

/** Mortar: a squat shell on six legs carrying a tall, ribbed launch tube that kicks on every shot. */
function makeMortar(): EnemyView {
  const group = new THREE.Group(), body = new THREE.Group()
  group.add(body)
  const r = tuning.mortar.radius
  body.position.y = r * 0.9
  const shell = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), chitin)
  shell.scale.set(1.15, 0.7, 1.2)
  shell.castShadow = true
  body.add(shell)
  const tube = new THREE.Group()
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.32, r * 0.45, r * 2.4, 10, 1, true), iron)
  barrel.position.y = r * 1.1
  tube.add(barrel)
  for (let i = 0; i < 4; i++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(r * 0.42 - i * 0.03, 0.07, 5, 14), chitin)
    rib.rotation.x = Math.PI / 2
    rib.position.y = r * (0.2 + i * 0.55)
    tube.add(rib)
  }
  tube.position.set(0, r * 0.4, -r * 0.3)
  tube.rotation.x = -0.35
  body.add(tube)
  const coreMat = glowMat(0xffa040, 1.8)
  const core = new THREE.Mesh(new THREE.CircleGeometry(r * 0.3, 14), coreMat)
  core.position.set(0, r * 2.3, 0)
  core.rotation.x = -Math.PI / 2
  tube.add(core)
  return view('mortar', group, body, core, coreMat, legsRing(group, 6, r * 0.7, 2.4, 1.2), r, tube)
}

/** Bulwark: a heavy crab body behind a curved chitin shield whose rim glows while it holds. */
function makeBulwark(): EnemyView {
  const group = new THREE.Group(), body = new THREE.Group()
  group.add(body)
  const r = tuning.bulwark.radius
  body.position.y = r * 0.85
  const hull = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 12), chitin)
  hull.scale.set(1.2, 0.75, 1)
  hull.castShadow = true
  body.add(hull)
  for (let i = 0; i < 6; i++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(r * 1.02, 0.1, 5, 18, Math.PI), iron)
    rib.rotation.set(0, (i / 6) * Math.PI, 0)
    rib.scale.set(1.2, 0.75, 1)
    body.add(rib)
  }
  const shield = new THREE.Group()
  const plate = new THREE.Mesh(new THREE.SphereGeometry(r * 1.55, 20, 10, -Math.PI * 0.36, Math.PI * 0.72, Math.PI * 0.18, Math.PI * 0.55), new THREE.MeshStandardMaterial({ color: 0xb8b0a2, roughness: 0.22, metalness: 0.25, side: THREE.DoubleSide }))
  plate.rotation.y = Math.PI / 2
  plate.castShadow = true
  shield.add(plate)
  const rimMat = glowMat(COLORS.bloomCyan, 2.4)
  const rim = new THREE.Mesh(new THREE.TorusGeometry(r * 1.5, 0.08, 6, 30, Math.PI * 0.72), rimMat)
  rim.rotation.set(0, 0, Math.PI * 0.14)
  rim.position.z = r * 0.35
  shield.add(rim)
  shield.position.set(0, 0, r * 0.15)
  body.add(shield)
  const coreMat = glowMat(COLORS.bloomCyan, 1.4)
  const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.3, 10, 8), coreMat)
  core.position.set(0, r * 0.55, -r * 0.6)
  body.add(core)
  return view('bulwark', group, body, core, coreMat, legsRing(group, 6, r * 0.75, 3.2, 1.3, 0.2), r, shield, rim)
}

/** Weaver: a spindly body high on long legs, a glowing spinneret under it dripping creep. */
function makeWeaver(): EnemyView {
  const group = new THREE.Group(), body = new THREE.Group()
  group.add(body)
  const r = tuning.weaver.radius
  body.position.y = 3.1
  const abdomen = new THREE.Mesh(new THREE.SphereGeometry(r * 0.85, 14, 10), chitin)
  abdomen.scale.set(0.9, 0.8, 1.4)
  abdomen.position.z = -r * 0.6
  abdomen.castShadow = true
  body.add(abdomen)
  const thorax = new THREE.Mesh(new THREE.SphereGeometry(r * 0.5, 12, 8), chitin)
  thorax.position.z = r * 0.6
  body.add(thorax)
  const coreMat = glowMat(0xb46bff, 2.2)
  const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.32, 10, 8), coreMat)
  core.position.set(0, -r * 0.6, -r * 0.9)
  body.add(core)
  const legs: THREE.Object3D[] = []
  for (let i = 0; i < 8; i++) {
    const sd = i < 4 ? -1 : 1
    const pivot = new THREE.Group()
    pivot.position.set(sd * r * 0.3, 3.0, ((i % 4) - 1.5) * r * 0.45)
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 4.2, 5), iron)
    leg.position.set(sd * 1.5, -1.3, 0)
    leg.rotation.z = sd * 1.05
    pivot.add(leg)
    group.add(pivot)
    legs.push(pivot)
  }
  return view('weaver', group, body, core, coreMat, legs, r)
}

/** Skimmer: a flat, wide flier with beating membrane wings and a hanging cyan sting. */
function makeSkimmer(): EnemyView {
  const group = new THREE.Group(), body = new THREE.Group()
  group.add(body)
  const r = tuning.skimmer.radius
  body.position.y = r
  const hull = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 8), chitin)
  hull.scale.set(0.8, 0.45, 1.5)
  hull.castShadow = true
  body.add(hull)
  const wingMat = new THREE.MeshStandardMaterial({ color: 0xd9d2c4, roughness: 0.4, metalness: 0.1, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
  const wings: THREE.Object3D[] = []
  for (const sd of [-1, 1]) {
    const pivot = new THREE.Group()
    pivot.position.set(sd * r * 0.5, r * 0.1, 0)
    const wing = new THREE.Mesh(new THREE.PlaneGeometry(r * 3.2, r * 1.8, 4, 2), wingMat)
    wing.rotation.x = -Math.PI / 2
    wing.position.x = sd * r * 1.6
    pivot.add(wing)
    const spar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, r * 3.2, 5), iron)
    spar.rotation.z = Math.PI / 2
    spar.position.set(sd * r * 1.6, 0.02, r * 0.85)
    pivot.add(spar)
    body.add(pivot)
    wings.push(pivot)
  }
  const coreMat = glowMat(COLORS.bloomCyan, 2)
  const core = new THREE.Mesh(new THREE.ConeGeometry(r * 0.25, r * 1.2, 6), coreMat)
  core.position.set(0, -r * 0.5, -r * 0.4)
  core.rotation.x = Math.PI
  body.add(core)
  return view('skimmer', group, body, core, coreMat, wings, r)
}

/** Nest: a mound of ribbed chitin with pulsing egg sacs; a Spore climbs out of one every few seconds. */
function makeNest(): EnemyView {
  const group = new THREE.Group(), body = new THREE.Group()
  group.add(body)
  const r = tuning.nest.radius
  const mound = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55), chitin)
  mound.scale.set(1.25, 1.1, 1.25)
  mound.castShadow = true
  body.add(mound)
  for (let i = 0; i < 9; i++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(r * 1.2, 0.12, 5, 20, Math.PI * 0.55), iron)
    rib.rotation.set(Math.PI / 2, 0, (i / 9) * Math.PI * 2)
    rib.rotation.order = 'ZXY'
    body.add(rib)
  }
  const coreMat = glowMat(COLORS.bloomCyan, 1.8)
  const sacs = new THREE.Group()
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    const sac = new THREE.Mesh(new THREE.SphereGeometry(r * 0.32, 10, 8), coreMat)
    sac.position.set(Math.cos(a) * r * 0.95, r * 0.45, Math.sin(a) * r * 0.95)
    sacs.add(sac)
  }
  body.add(sacs)
  const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.45, 12, 10), coreMat)
  core.position.y = r * 1.05
  body.add(core)
  return view('nest', group, body, core, coreMat, [], r * 1.2, sacs)
}

/** [HIV] The Brood Mound: a domed hive the size of a building on six piled iron legs, a crushing claw in front and a
 *  slit down the dome over its core. Its plates and sacs are their own enemies, placed by the engine (HIV-1). */
function makeHive(): EnemyView {
  const group = new THREE.Group(), body = new THREE.Group()
  group.add(body)
  const r = tuning.hive.radius
  const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.6), chitin)
  dome.scale.set(1.0, 0.9, 1.35)
  dome.position.y = r * 0.35
  dome.castShadow = true
  body.add(dome)
  for (let i = 0; i < 7; i++) { // iron ribs over the dome, front to back
    const rib = new THREE.Mesh(new THREE.TorusGeometry(r * 1.02, 0.28, 6, 28, Math.PI), iron)
    rib.position.set(0, r * 0.35, (i / 6 - 0.5) * r * 2.1)
    rib.scale.set(1, 0.9, 1)
    body.add(rib)
  }
  const coreMat = glowMat(COLORS.bloomCyan, 1.4)
  const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.42, 16, 12), coreMat)
  core.position.set(0, r * 0.95, 0)
  body.add(core)
  const slit = new THREE.Mesh(new THREE.BoxGeometry(r * 0.22, r * 0.55, r * 1.6), coreMat) // the seam over the core
  slit.position.set(0, r * 1.18, 0)
  body.add(slit)
  // the crushing claw: two jaws in front
  const claw = new THREE.Group()
  for (const side of [-1, 1]) {
    const jaw = new THREE.Mesh(new THREE.ConeGeometry(r * 0.28, r * 1.3, 6), iron)
    jaw.rotation.set(Math.PI / 2 + 0.25, 0, side * 0.35)
    jaw.position.set(side * r * 0.38, r * 0.25, r * 1.55)
    claw.add(jaw)
  }
  body.add(claw)
  const legs: THREE.Object3D[] = []
  for (let i = 0; i < 6; i++) { // three a side, piled thick
    const side = i < 3 ? -1 : 1, k = i % 3
    const pivot = new THREE.Group()
    pivot.position.set(side * r * 0.85, r * 0.45, (k - 1) * r * 0.85)
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.75, r * 0.9, 7), iron)
    upper.rotation.z = side * -1.0
    upper.position.set(side * r * 0.35, r * 0.1, 0)
    const lower = new THREE.Mesh(new THREE.ConeGeometry(0.7, r * 0.95, 7), chitin)
    lower.rotation.z = Math.PI
    lower.position.set(side * r * 0.72, -r * 0.3, 0)
    pivot.add(upper, lower)
    body.add(pivot)
    legs.push(pivot)
  }
  return view('hive', group, body, core, coreMat, legs, r * 1.3, claw, slit)
}

/** [HIV-2] An armour plate: a cracked curved slab, cyan seams, facing out from its quarter (+z). */
function makePlate(): EnemyView {
  const group = new THREE.Group(), body = new THREE.Group()
  group.add(body)
  const r = tuning.hive.plateRadius
  const slab = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.5, r * 1.5, r * 1.5, 16, 1, true, -0.55, 1.1), iron)
  slab.material = new THREE.MeshStandardMaterial({ color: COLORS.iron, roughness: 0.6, metalness: 0.6, side: THREE.DoubleSide })
  slab.position.z = -r * 1.1
  slab.rotation.y = 0
  slab.castShadow = true
  body.add(slab)
  const coreMat = glowMat(COLORS.bloomCyan, 1.2)
  for (let i = -1; i <= 1; i++) { // the seams
    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.12, r * 1.3, 0.12), coreMat)
    seam.position.set(i * r * 0.5, 0, r * 0.38 - Math.abs(i) * 0.12)
    seam.rotation.z = i * 0.25
    body.add(seam)
  }
  const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.16, 8, 6), coreMat)
  core.position.z = r * 0.4
  body.add(core)
  return view('plate', group, body, core, coreMat, [], r)
}

/** [HIV-3] An egg sac: a swollen translucent sack lit from inside, with dark shapes curled in it. */
function makeSac(): EnemyView {
  const group = new THREE.Group(), body = new THREE.Group()
  group.add(body)
  const r = tuning.hive.sacRadius
  const coreMat = glowMat(COLORS.bloomCyan, 1.6)
  const skin = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 14), new THREE.MeshStandardMaterial({ color: 0x9fe8e0, transparent: true, opacity: 0.55, roughness: 0.15, emissive: new THREE.Color(COLORS.bloomCyan), emissiveIntensity: 0.35 }))
  skin.scale.set(1, 1.2, 1)
  body.add(skin)
  const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.55, 12, 10), coreMat)
  body.add(core)
  for (let i = 0; i < 3; i++) {
    const curl = new THREE.Mesh(new THREE.TorusGeometry(r * 0.32, r * 0.1, 5, 10, Math.PI * 1.4), iron)
    curl.position.set(Math.cos(i * 2.1) * r * 0.4, (i - 1) * r * 0.35, Math.sin(i * 2.1) * r * 0.4)
    curl.rotation.set(i, i * 1.7, 0)
    body.add(curl)
  }
  return view('sac', group, body, core, coreMat, [], r)
}

const MAKERS: Record<Enemy['kind'], () => EnemyView> = {
  spore: () => makeSpore(), lancer: () => makeLancer(), stalker: makeStalker, mortar: makeMortar, bulwark: makeBulwark, weaver: makeWeaver, skimmer: makeSkimmer, nest: makeNest,
  hive: makeHive, plate: makePlate, sac: makeSac,
}

/** [ELT-2] A named elite is drawn at its own (larger) radius, with a ring of burning spines over its back and its glow
 * turned hot: amber for the field elites, violet-white for the Bloom Sovereign. */
function dressElite(v: EnemyView, e: Enemy): void {
  v.elite = e.elite
  const base = ((tuning as unknown as Record<string, { radius?: number }>)[e.kind]?.radius ?? e.radius) || 1
  v.size = e.kind === 'hive' ? 1.18 : Math.max(1, e.radius / base)
  const sovereign = e.kind === 'hive'
  const hot = new THREE.Color(sovereign ? 0xd8a0ff : 0xffa040)
  v.coreMat.emissive.copy(hot)
  v.coreMat.emissiveIntensity *= 1.4
  const crest = new THREE.Group()
  const spineMat = new THREE.MeshStandardMaterial({ color: 0x1a1010, emissive: hot, emissiveIntensity: 1.6, roughness: 0.35 })
  const r = (e.kind === 'hive' ? tuning.hive.radius : base) * 0.55
  const n = sovereign ? 9 : 5
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    const sp = new THREE.Mesh(new THREE.ConeGeometry(r * 0.12, r * (sovereign ? 1.1 : 0.8), 5), spineMat)
    sp.position.set(Math.cos(a) * r * 0.5, r * (sovereign ? 2.1 : 1.6), Math.sin(a) * r * 0.5)
    sp.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5)
    sp.castShadow = true
    crest.add(sp)
  }
  crest.name = 'elite-crest'
  v.body.add(crest)
  tintElite(v)
}
function tintElite(v: EnemyView): void {
  for (const m of v.modelMats ?? []) { m.emissive.copy(v.coreMat.emissive); m.emissiveIntensity = Math.max(m.emissiveIntensity, 1.2) }
}

/** Overlay every chitin mesh with an additive copy so one enemy can flash on a hit without touching the shared material. */
function addHitFlash(v: EnemyView): void {
  const mat = new THREE.MeshBasicMaterial({ color: 0xfff4e0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
  const shells: THREE.Mesh[] = []
  v.body.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.material === chitin) shells.push(m) })
  for (const m of shells) {
    const o = new THREE.Mesh(m.geometry, mat)
    o.scale.setScalar(1.04)
    m.add(o)
  }
  v.flashMat = mat
}

function makeSpore(): EnemyView {
  const group = new THREE.Group()
  const body = new THREE.Group()
  group.add(body)
  const r = tuning.spore.radius
  body.position.y = r * 1.05
  const shell = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), chitin)
  shell.scale.set(1, 0.82, 1.15)
  shell.castShadow = true
  body.add(shell)
  for (let i = 0; i < 5; i++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(r * 0.98, 0.07, 5, 16, Math.PI), iron)
    rib.rotation.set(0, (i / 5) * Math.PI, 0)
    rib.scale.set(1, 0.82, 1)
    body.add(rib)
  }
  const coreMat = new THREE.MeshStandardMaterial({ color: 0x062a26, emissive: new THREE.Color(COLORS.bloomCyan), emissiveIntensity: 1.6, roughness: 0.3 })
  const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.42, 10, 8), coreMat)
  core.position.set(0, r * 0.25, r * 0.78)
  body.add(core)
  const legs: THREE.Object3D[] = []
  for (let i = 0; i < 6; i++) {
    const side = i < 3 ? -1 : 1
    const leg = new THREE.Mesh(new THREE.ConeGeometry(0.12, r * 1.4, 5), iron)
    const pivot = new THREE.Group()
    pivot.position.set(side * r * 0.7, r * 0.75, ((i % 3) - 1) * r * 0.6)
    leg.position.y = -r * 0.6
    leg.rotation.z = Math.PI
    pivot.add(leg)
    pivot.rotation.z = side * 0.6
    group.add(pivot)
    legs.push(pivot)
  }
  return view('spore', group, body, core, coreMat, legs, r)
}

function makeLancer(): EnemyView {
  const group = new THREE.Group()
  const body = new THREE.Group()
  group.add(body)
  const r = tuning.lancer.radius
  const stalk = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.35, r * 0.6, 3.4, 8), chitin)
  stalk.position.y = 1.7
  stalk.castShadow = true
  body.add(stalk)
  for (let i = 0; i < 4; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 0.5 - i * 0.05, 0.08, 5, 14), iron)
    ring.rotation.x = Math.PI / 2
    ring.position.y = 0.6 + i * 0.8
    body.add(ring)
  }
  const head = new THREE.Mesh(new THREE.SphereGeometry(r * 0.75, 12, 10), chitin)
  head.scale.set(1, 1.3, 0.9)
  head.position.y = 3.9
  head.castShadow = true
  body.add(head)
  const coreMat = new THREE.MeshStandardMaterial({ color: 0x0a2d10, emissive: new THREE.Color(0x9cff5a), emissiveIntensity: 1.4, roughness: 0.3 })
  const core = new THREE.Mesh(new THREE.SphereGeometry(r * 0.45, 10, 8), coreMat)
  core.position.set(0, 3.7, r * 0.55)
  body.add(core)
  const legs: THREE.Object3D[] = []
  for (let i = 0; i < 4; i++) {
    const pivot = new THREE.Group()
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4
    pivot.position.set(Math.cos(a) * r * 0.4, 0.9, Math.sin(a) * r * 0.4)
    pivot.rotation.y = -a
    const leg = new THREE.Mesh(new THREE.ConeGeometry(0.16, 2.2, 5), iron)
    leg.rotation.z = Math.PI / 2 + 0.9
    leg.position.x = 0.8
    leg.position.y = -0.4
    pivot.add(leg)
    group.add(pivot)
    legs.push(pivot)
  }
  return view('lancer', group, body, core, coreMat, legs, r)
}

export class BloomViews {
  private views = new Map<number, EnemyView>()
  private corpses: Corpse[] = []
  private tmpQ = new THREE.Quaternion()
  private tmpQ2 = new THREE.Quaternion()
  private axis = new THREE.Vector3()
  constructor(private parent: THREE.Object3D) {}

  private drop(v: EnemyView): void {
    this.parent.remove(v.group)
    v.flashMat?.dispose()
    for (const m of v.modelMats ?? []) m.dispose()
  }

  clear(): void {
    for (const v of this.views.values()) this.drop(v)
    this.views.clear()
    for (const c of this.corpses) this.drop(c.v)
    this.corpses = []
  }

  /** [ART-11] Each Bloom body's blob shadow: centre, radius (with its emerge scale), height of its underside. Hive parts
   * ride on the hive and add none; falling bodies keep theirs while they lie. */
  shadows(fn: (x: number, z: number, r: number, h: number) => void): void {
    const one = (v: EnemyView) => {
      if (v.kind === 'plate' || v.kind === 'sac' || !v.group.visible) return
      const base = ((tuning as unknown as Record<string, { radius?: number }>)[v.kind]?.radius ?? 1) * (v.kind === 'hive' ? 1.05 : v.kind === 'nest' ? 1.1 : 1.25)
      fn(v.group.position.x, v.group.position.z, base * v.group.scale.x, Math.max(0, v.group.position.y))
    }
    for (const v of this.views.values()) one(v)
    for (const c of this.corpses) one(c.v)
  }

  /** [VFX-8] A blow from `from` lands: the body is shoved away from it and tips back, harder for a heavy blow. */
  hit(id: number, from: { x: number; z: number }, heavy: boolean): void {
    const v = this.views.get(id)
    if (!v) return
    const d = new THREE.Vector3(v.group.position.x - from.x, 0, v.group.position.z - from.z)
    if (d.lengthSq() < 1e-6) return
    const big = v.kind === 'hive' || v.kind === 'nest' || v.kind === 'plate' || v.kind === 'sac'
    v.knock.addScaledVector(d.normalize(), (heavy ? 0.9 : 0.35) * (big ? 0.25 : 1))
    if (v.knock.length() > 1.4) v.knock.setLength(1.4)
    v.flash = 1
  }

  /** [VFX-9] It died from a blow from `from`: when it leaves the state it falls instead of vanishing. */
  kill(id: number, from: { x: number; z: number }, heavy: boolean): void {
    const v = this.views.get(id)
    if (!v || v.kind === 'plate' || v.kind === 'sac') return
    const d = new THREE.Vector3(v.group.position.x - from.x, 0, v.group.position.z - from.z)
    if (d.lengthSq() < 1e-6) d.set(0, 0, 1)
    v.dying = { dir: d.normalize(), heavy }
  }

  /** Bodies still falling, for the checks. */
  get falling(): number { return this.corpses.length }

  /**
   * [VFX-9] The death of each kind: a white burst, then the Spore and Stalker flip over and curl, the Skimmer drops
   * out of the air spinning, the tall kinds topple away from the killing blow and bounce, the nest slumps, the hive
   * sags and settles. Its glow gutters out, the shell darkens, and it sinks into the ground.
   */
  private fall(c: Corpse, dt: number, time: number): boolean {
    c.t += dt
    const v = c.v
    const p = Math.min(1, c.t / c.dur)
    const g = v.group
    let angle = 0, lift = 0, squash = 1, sinkH = 2.5
    if (v.kind === 'skimmer') {
      const ft = Math.min(c.t, Math.sqrt((2 * Math.max(0, c.y0)) / 26))
      lift = Math.max(0, c.y0 - 13 * ft * ft) - c.y0
      g.position.addScaledVector(c.dir, dt * 7 * Math.max(0, 1 - c.t))
      angle = Math.min(1.9, c.t * 5)
      sinkH = 1.5
    } else if (SMALL.has(v.kind)) {
      const a = Math.min(1, c.t / 0.38)
      lift = Math.sin(a * Math.PI) * (c.heavy ? 1.3 : 0.7)
      angle = (1 - Math.pow(1 - a, 3)) * Math.PI * 0.92 // flips onto its back
      g.position.addScaledVector(c.dir, dt * (c.heavy ? 9 : 5) * Math.max(0, 1 - c.t * 2.5))
      sinkH = 1.6
    } else if (v.kind === 'nest') {
      squash = 1 - 0.55 * (1 - Math.pow(1 - Math.min(1, c.t / 0.8), 3))
      sinkH = 3
    } else if (v.kind === 'hive') {
      const a = Math.min(1, c.t / 2.6)
      squash = 1 - 0.45 * a * a
      angle = 0.32 * easeOutBounce(a)
      sinkH = 7
    } else { // lancer, bulwark, mortar, weaver: topple away from the blow
      angle = (v.kind === 'lancer' ? 1.5 : 1.25) * easeOutBounce(Math.min(1, c.t / (c.heavy ? 0.7 : 0.95)))
      g.position.addScaledVector(c.dir, dt * (c.heavy ? 5 : 2) * Math.max(0, 1 - c.t * 2))
      sinkH = v.kind === 'lancer' ? 2 : 3
    }
    const sink = p > 0.62 ? Math.pow((p - 0.62) / 0.38, 2) : 0
    g.position.y = Math.max(-sinkH, c.y0 + lift - sink * sinkH)
    // the fall: rotate about the ground line square to the blow, so the top goes the way it was hit
    this.axis.set(c.dir.z, 0, -c.dir.x)
    this.tmpQ.setFromAxisAngle(this.axis, angle)
    this.tmpQ2.setFromAxisAngle(UP, c.yaw)
    g.quaternion.multiplyQuaternions(this.tmpQ, this.tmpQ2)
    v.body.scale.set(1 + (1 - squash) * 0.3, squash, 1 + (1 - squash) * 0.3)
    v.body.position.x = v.body.position.z = 0
    // the white burst, the glow guttering out, the shell going dark
    const burst = Math.max(0, 1 - c.t * 5)
    if (v.flashMat) v.flashMat.opacity = burst * 0.9
    for (const o of v.flashMeshes ?? []) o.visible = burst > 0.02
    const gutter = Math.pow(Math.max(0, 1 - p * 1.6), 2) * (0.6 + 0.4 * Math.sin(time * 40 + v.phase))
    v.coreMat.emissiveIntensity = 0.2 + 5 * gutter
    const dark = 1 - 0.62 * Math.min(1, p * 2)
    for (const m of v.modelMats ?? []) { m.emissiveIntensity = 0.1 + 2 * gutter + burst * 2; m.color.setScalar(dark) }
    return c.t < c.dur
  }

  sync(enemies: Enemy[], framePos: { x: number; z: number }, dt: number, time: number): void {
    const seen = new Set<number>()
    for (const e of enemies) {
      seen.add(e.id)
      let v = this.views.get(e.id)
      if (!v) {
        v = MAKERS[e.kind]()
        addHitFlash(v)
        this.views.set(e.id, v)
        this.parent.add(v.group)
      }
      if (e.elite && v.elite !== e.elite) dressElite(v, e)
      if (!v.model && TEMPLATES.has(v.kind)) { attachModel(v); if (v.elite) tintElite(v) }
      v.group.position.set(e.pos.x, e.pos.y, e.pos.z)
      const toFrame = Math.atan2(framePos.x - e.pos.x, framePos.z - e.pos.z)
      v.group.rotation.y = e.kind === 'spore' || e.kind === 'lancer' ? toFrame : e.kind === 'nest' ? 0 : e.facing
      const def = (e.kind === 'plate' || e.kind === 'sac' ? tuning.hive : tuning[e.kind]) as unknown as { emergeSec: number; windupSec?: number; warnSec?: number; pounceWarnSec?: number }
      const emerge = e.mode === 'emerge' ? Math.min(1, e.t / def.emergeSec) : 1
      if (e.kind !== 'skimmer') v.group.position.y = e.pos.y - (1 - emerge) * 3.5
      v.group.scale.setScalar((0.6 + 0.4 * emerge) * (v.size ?? 1))
      // gait
      const speed = Math.hypot(e.vel.x, e.vel.z)
      const rate = e.kind === 'hive' ? 2.4 : e.kind === 'spore' ? 14 : e.kind === 'stalker' ? 16 : e.kind === 'skimmer' ? 18 : e.kind === 'weaver' ? 9 : 5
      v.phase += dt * rate * Math.min(1.5, 0.3 + speed / 6) * (e.kind === 'skimmer' ? 1.6 : 1)
      v.legs.forEach((l, i) => {
        if (e.kind === 'spore') l.rotation.z = (i < 3 ? -0.6 : 0.6) + Math.sin(v!.phase + i * 2.1) * 0.35
        else if (e.kind === 'skimmer') l.rotation.z = (i === 0 ? 1 : -1) * Math.sin(v!.phase) * (e.mode === 'lunge' ? 0.1 : 0.55)
        else if (e.kind === 'weaver') l.rotation.x = Math.sin(v!.phase + i * 1.3) * 0.18
        else if (e.kind === 'hive') l.rotation.x = Math.sin(v!.phase + i * 2.1) * (e.mode === 'lunge' ? 0.5 : 0.22)
        else l.rotation.x = Math.sin(v!.phase + i * 1.6) * (e.kind === 'stalker' ? 0.45 : 0.25)
      })
      // wind-ups, tells and blows
      let glow = 1.6
      let sx = 1, sy = 1, sz = 1
      v.body.position.x = 0
      v.body.rotation.x = 0
      const tell = e.kind === 'hive' ? (e.phase === 3 ? tuning.hive.waveWarn : tuning.hive.sweepWarn) : def.warnSec ?? def.pounceWarnSec ?? def.windupSec ?? 0.5
      if (e.mode === 'windup' || (e.mode === 'pounce' && e.t < (def.pounceWarnSec ?? 0))) {
        const p = Math.min(1, e.t / (e.mode === 'pounce' ? (def.pounceWarnSec ?? 0.4) : e.kind === 'stalker' || e.kind === 'skimmer' ? tell : (def.windupSec ?? tell)))
        glow = 2 + p * 10 + Math.sin(time * 50) * p * 2
        v.body.position.x = (Math.random() - 0.5) * p * 0.25
        if (e.kind === 'spore' && e.mode === 'windup') { sx = sz = sy = 1 + p * 0.35 }
        else if (e.kind === 'spore' || e.kind === 'stalker') { sy = 1 - p * 0.35; sx = sz = 1 + p * 0.12 } // the crouch before a leap
        else if (e.kind === 'bulwark') { v.body.rotation.x = -p * 0.45; sy = 1 + p * 0.1 } // rears up to slam
        else if (e.kind === 'hive') { v.body.rotation.x = -p * 0.22; sy = 1 + p * 0.08; v.body.position.x *= 3 } // rears
        else if (e.kind === 'mortar' && v.extra) v.extra.rotation.x = -0.35 - p * 0.25
        else if (e.kind === 'lancer') sx = sy = sz = 1 + p * 0.15
      } else if (e.kind === 'hive' && e.mode === 'pounce') { // [HIV-6] setting for the charge: low, shaking, the claw open
        const p = Math.min(1, e.t / tuning.hive.chargeWarn)
        v.body.rotation.x = p * 0.18; sy = 1 - p * 0.12; glow = 3 + p * 8
        v.body.position.x = (Math.random() - 0.5) * p * 0.8
      } else if (e.kind === 'hive' && e.mode === 'lunge') { v.body.rotation.x = 0.2; glow = 10 }
      else if (e.mode === 'pounce' || e.mode === 'lunge') { sz = 1.35; sy = 0.8; glow = 9 } // stretched out in the leap
      else if (e.kind === 'bulwark' && e.mode === 'recover') v.body.rotation.x = 0.25 * Math.max(0, 1 - e.t * 3) // the slam's follow-through
      if (e.kind === 'mortar' && v.extra && e.mode === 'hold') v.extra.rotation.x += (-0.35 - v.extra.rotation.x) * Math.min(1, dt * 6)
      if (e.kind === 'bulwark' && v.extra) { v.extra.visible = e.shield > 0; if (v.extra2) (v.extra2 as THREE.Mesh).scale.setScalar(0.96 + Math.sin(time * 6) * 0.04) }
      if (e.kind === 'hive' && e.phase === 3) { glow = Math.max(glow, 6 + Math.sin(time * 7) * 2.5); if (v.extra2) v.extra2.scale.set(2.2, 1.3, 1.1) } // [HIV-7] the core laid open
      if (e.kind === 'sac') v.body.scale.setScalar(1 + Math.sin(time * 4 + e.id) * 0.06 + Math.max(0, 1 - e.attackIn) * 0.25)
      if (e.kind === 'nest' && v.extra) v.extra.children.forEach((c, i) => c.scale.setScalar(1 + Math.sin(time * 3 + i) * 0.12 + Math.max(0, 1 - e.attackIn) * 0.35))
      // [STG-2] staggered: it sags and a slow amber ring turns over it; recovering after a lunge or slam: the ring too
      const open = e.mode === 'stagger' || e.mode === 'recover'
      v.mark.visible = open
      if (open) {
        v.mark.position.y = (e.kind === 'hive' ? 14 : e.kind === 'weaver' ? 5 : e.kind === 'nest' ? 5 : 4.2) + Math.sin(time * 5) * 0.15
        v.mark.rotation.z = time * 3
        markMat.opacity = e.mode === 'stagger' ? 0.95 : 0.45
        if (e.mode === 'stagger') { v.body.rotation.z = Math.sin(time * 9) * 0.12; sy *= 0.88; glow = 0.6 }
      } else v.body.rotation.z = 0
      if (v.lastHp >= 0 && e.hp < v.lastHp) v.flash = 1
      v.lastHp = e.hp
      v.flash = Math.max(0, v.flash - dt * 7)
      // a hit reads three ways: the chitin flashes white-hot, the body is shoved away from the blow and tips back
      // (VFX-8), and it squashes for a moment
      const breathe = 1 + Math.sin(time * 2.2 + v.phase * 0.37) * 0.025 * Math.max(0, 1 - speed / 3) // [VFX-8] a slow breath at rest
      v.body.scale.set(sx * (1 + v.flash * 0.12) / Math.sqrt(breathe), sy * (1 - v.flash * 0.1) * breathe, sz * (1 + v.flash * 0.12) / Math.sqrt(breathe))
      const ry = v.group.rotation.y, cy = Math.cos(ry), syaw = Math.sin(ry)
      const kx = v.knock.x * cy - v.knock.z * syaw, kz = v.knock.x * syaw + v.knock.z * cy // world shove in the body's frame
      v.body.position.x += kx * 0.8
      v.body.position.z = kz * 0.8 - v.flash * 0.2
      v.body.rotation.x += kz * 0.32
      v.body.rotation.z -= kx * 0.32
      v.knock.multiplyScalar(Math.exp(-dt * 8))
      // lean forward with speed and bank into turns (VFX-8): the ground kinds only
      if (e.kind !== 'nest' && e.kind !== 'hive' && e.kind !== 'plate' && e.kind !== 'sac') {
        const prev = v.lean.yaw
        v.lean.yaw = ry
        const turn = Number.isNaN(prev) || dt <= 0 ? 0 : Math.atan2(Math.sin(ry - prev), Math.cos(ry - prev)) / dt
        const along = e.vel.x * Math.sin(ry) + e.vel.z * Math.cos(ry)
        const k = Math.min(1, dt * 8)
        v.lean.pitch += (Math.max(-0.12, Math.min(0.2, along * 0.016)) - v.lean.pitch) * k
        v.lean.bank += (Math.max(-0.3, Math.min(0.3, -turn * 0.07 * Math.min(1, speed / 4))) - v.lean.bank) * k
        v.body.rotation.x += v.lean.pitch
        v.body.rotation.z += v.lean.bank
      }
      if (v.flashMat) v.flashMat.opacity = v.flash * v.flash * 0.85
      v.coreMat.emissiveIntensity = glow + v.flash * 4
      if (v.model) {
        for (const m of v.modelMats!) m.emissiveIntensity = 0.5 + glow * 0.32 + v.flash * 1.5
        for (const o of v.flashMeshes!) o.visible = v.flash > 0.02
        // the static model keeps a gait: a bob in step and a slight roll; the flier banks and rises with its wingbeat
        const bob = e.kind === 'skimmer' ? Math.sin(v.phase) * 0.35 : e.kind === 'hive' || e.kind === 'nest' ? 0 : Math.abs(Math.sin(v.phase)) * Math.min(1, speed / 5) * 0.12
        v.model.position.y = -v.body.position.y + bob
        v.model.rotation.z = e.kind === 'skimmer' ? Math.sin(v.phase * 0.5) * 0.18 : Math.sin(v.phase) * Math.min(1, speed / 6) * 0.04
        if (e.kind === 'mortar' && e.mode === 'windup') v.model.rotation.x = -Math.min(1, e.t / (def.windupSec ?? 0.8)) * 0.12
        else v.model.rotation.x = 0
      }
      chitin.emissive.setRGB(0, 0, 0)
    }
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        this.views.delete(id)
        if (v.dying) {
          v.mark.visible = false
          const dur = v.kind === 'hive' ? 5 : v.kind === 'nest' ? 2.6 : SMALL.has(v.kind) || v.kind === 'skimmer' ? 1.9 : 2.6
          this.corpses.push({ v, t: 0, dur, dir: v.dying.dir, heavy: v.dying.heavy, y0: v.group.position.y, yaw: v.group.rotation.y })
          while (this.corpses.length > 36) this.drop(this.corpses.shift()!.v)
        } else this.drop(v)
      }
    }
    this.corpses = this.corpses.filter((c) => {
      if (this.fall(c, dt, time)) return true
      this.drop(c.v)
      return false
    })
  }

  /** World position of an enemy's centre for the lock bracket. */
  centre(id: number, out: THREE.Vector3): THREE.Vector3 | null {
    const v = this.views.get(id)
    if (!v) return null
    v.group.getWorldPosition(out)
    out.y += v.group.scale.y * 2
    return out
  }
}
