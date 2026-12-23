// The Bloom stand-ins (docs/figures.md section 5): wet pearl chitin over dark iron ribs with cyan cores.
// One mesh group per living enemy id, created on first sight and removed when the enemy leaves the state.
import * as THREE from 'three'
import type { Enemy } from '../engine/types.ts'
import tuning from '../data/tuning.json' with { type: 'json' }
import { COLORS } from './world.ts'

const chitin = new THREE.MeshStandardMaterial({ color: COLORS.chitin, roughness: 0.28, metalness: 0.15 })
const iron = new THREE.MeshStandardMaterial({ color: COLORS.iron, roughness: 0.55, metalness: 0.7 })

interface EnemyView {
  group: THREE.Group
  body: THREE.Group
  core: THREE.Mesh
  coreMat: THREE.MeshStandardMaterial
  legs: THREE.Object3D[]
  flash: number
  lastHp: number
  phase: number
  flashMat?: THREE.MeshBasicMaterial // per-enemy white-hot overlay on the chitin, lit on every hit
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
  return { group, body, core, coreMat, legs, flash: 0, lastHp: -1, phase: Math.random() * 6 }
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
  return { group, body, core, coreMat, legs, flash: 0, lastHp: -1, phase: Math.random() * 6 }
}

export class BloomViews {
  private views = new Map<number, EnemyView>()
  constructor(private parent: THREE.Object3D) {}

  clear(): void {
    for (const v of this.views.values()) { this.parent.remove(v.group); v.flashMat?.dispose() }
    this.views.clear()
  }

  sync(enemies: Enemy[], framePos: { x: number; z: number }, dt: number, time: number): void {
    const seen = new Set<number>()
    for (const e of enemies) {
      seen.add(e.id)
      let v = this.views.get(e.id)
      if (!v) {
        v = e.kind === 'spore' ? makeSpore() : makeLancer()
        addHitFlash(v)
        this.views.set(e.id, v)
        this.parent.add(v.group)
      }
      v.group.position.set(e.pos.x, e.pos.y, e.pos.z)
      // face the frame
      const yaw = Math.atan2(framePos.x - e.pos.x, framePos.z - e.pos.z)
      v.group.rotation.y = yaw
      // emerge: rise out of the ground
      const def = e.kind === 'spore' ? tuning.spore : tuning.lancer
      const emerge = e.mode === 'emerge' ? Math.min(1, e.t / def.emergeSec) : 1
      v.group.position.y = e.pos.y - (1 - emerge) * 3.5
      v.group.scale.setScalar(0.6 + 0.4 * emerge)
      // gait
      const speed = Math.hypot(e.vel.x, e.vel.z)
      v.phase += dt * (e.kind === 'spore' ? 14 : 5) * Math.min(1.5, 0.3 + speed / 6)
      v.legs.forEach((l, i) => {
        const base = e.kind === 'spore' ? (i < 3 ? -0.6 : 0.6) : 0
        if (e.kind === 'spore') l.rotation.z = base + Math.sin(v!.phase + i * 2.1) * 0.35
        else l.rotation.x = Math.sin(v!.phase + i * 1.6) * 0.25
      })
      // wind-up glow and swell
      let glow = e.kind === 'spore' ? 1.6 : 1.4
      let swell = 1
      if (e.mode === 'windup') {
        const p = Math.min(1, e.t / def.windupSec)
        glow = 2 + p * 10 + Math.sin(time * 50) * p * 2
        swell = 1 + p * (e.kind === 'spore' ? 0.35 : 0.15)
        v.body.position.x = (Math.random() - 0.5) * p * 0.25
      } else v.body.position.x = 0
      if (v.lastHp >= 0 && e.hp < v.lastHp) v.flash = 1
      v.lastHp = e.hp
      v.flash = Math.max(0, v.flash - dt * 7)
      // a hit reads three ways: the chitin flashes white-hot, the body jolts back, and it squashes for a moment
      v.body.scale.set(swell * (1 + v.flash * 0.12), swell * (1 - v.flash * 0.1), swell * (1 + v.flash * 0.12))
      v.body.position.z = -v.flash * 0.45
      if (v.flashMat) v.flashMat.opacity = v.flash * v.flash * 0.85
      v.coreMat.emissiveIntensity = glow + v.flash * 4
      chitin.emissive.setRGB(0, 0, 0)
    }
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        this.parent.remove(v.group)
        v.flashMat?.dispose()
        this.views.delete(id)
      }
    }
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
