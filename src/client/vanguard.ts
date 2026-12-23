// The VANGUARD stand-in (docs/figures.md section 3): the A3 walking arsenal built from primitives in the reference
// colours, about 6.5 m tall, posed procedurally from the engine's Frame each drawn frame.
import * as THREE from 'three'
import type { Frame } from '../engine/types.ts'
import tuning from '../data/tuning.json' with { type: 'json' }
import { COLORS } from './world.ts'

const mat = (color: number, rough = 0.62, metal = 0.45) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })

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
  private prevHp = -1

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
      const tip = cyl(0.26, 0.35, joint, mount)
      tip.rotation.x = Math.PI / 2
      tip.position.z = 2.9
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
    const cellMat = mat(0x15171a, 0.4, 0.6)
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
  }

  /** Muzzle position in world space, for tracers and flashes. */
  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzle.getWorldPosition(out)
  }

  flashMuzzle(): void {
    this.recoil = 1
  }

  update(f: Frame, dt: number, time: number): void {
    const pos = new THREE.Vector3(f.pos.x, f.pos.y, f.pos.z)
    this.root.position.copy(pos)
    this.root.rotation.y = f.yaw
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
    this.rifle.visible = !melee
    this.sword.visible = !!melee
    this.wing.visible = !melee
    const aimLocal = THREE.MathUtils.euclideanModulo(f.aimYaw - f.yaw + Math.PI, Math.PI * 2) - Math.PI
    if (melee) {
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
    this.recoil = Math.max(0, this.recoil - dt * 14)
    ;(this.muzzle.material as THREE.MeshBasicMaterial).opacity = this.recoil * 0.95
    this.muzzle.scale.setScalar(0.6 + this.recoil)

    // thrusters on boost or dash
    const thrust = f.dash ? 1.6 : f.boosting ? 1 : 0
    for (const fl of this.flames) {
      fl.visible = thrust > 0
      fl.scale.set(1, thrust * (0.8 + Math.random() * 0.4), 1)
    }

    // heat glow, vent and hit flash
    const heatFrac = f.heat / tuning.heat.max
    this.glowMats[0].emissiveIntensity = f.vent > 0 ? 3 + Math.sin(time * 30) * 1 : 0.2 + heatFrac * heatFrac * 3
    if (this.prevHp >= 0 && f.hp < this.prevHp) this.hitFlash = 1
    this.prevHp = f.hp
    this.hitFlash = Math.max(0, this.hitFlash - dt * 6)
    const invuln = f.invuln > 0 && !f.dash
    for (const m of this.paintMats) {
      m.emissive.setRGB(this.hitFlash * 0.9, this.hitFlash * 0.2 + (invuln ? 0.12 : 0), invuln ? 0.1 : 0)
    }
  }
}
