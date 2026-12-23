// Effects. Additive materials keep fog off (KB gotcha); explosions darken toward deep red and keep the flash sphere
// small so stacked bursts do not white out under bloom (Virtually Off lesson). Lights come from a fixed pool so the
// light count never changes and no shader recompiles mid-fight.
import * as THREE from 'three'
import type { Projectile, Vec3 } from '../engine/types.ts'

const MAX_PARTICLES = 3000

class Particles {
  points: THREE.Points
  private pos = new Float32Array(MAX_PARTICLES * 3)
  private col = new Float32Array(MAX_PARTICLES * 4)
  private size = new Float32Array(MAX_PARTICLES)
  private vel = new Float32Array(MAX_PARTICLES * 3)
  private life = new Float32Array(MAX_PARTICLES)
  private maxLife = new Float32Array(MAX_PARTICLES)
  private base = new Float32Array(MAX_PARTICLES * 4) // r g b size0
  private drag = new Float32Array(MAX_PARTICLES)
  private grav = new Float32Array(MAX_PARTICLES)
  private grow = new Float32Array(MAX_PARTICLES)
  private next = 0

  constructor(additive: boolean) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage))
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: false,
      vertexShader: `attribute float size; attribute vec4 color; varying vec4 vc;
        void main(){ vc = color; vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_PointSize = size * (520.0 / -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec4 vc; void main(){ vec2 p = gl_PointCoord - 0.5; float d = dot(p,p);
          if (d > 0.25) discard; float a = smoothstep(0.25, 0.0, d); gl_FragColor = vec4(vc.rgb, vc.a * a); }`,
    })
    this.points = new THREE.Points(g, m)
    this.points.frustumCulled = false
    this.size.fill(0)
  }

  emit(p: THREE.Vector3, v: THREE.Vector3, life: number, r: number, g: number, b: number, size: number, opts: { drag?: number; grav?: number; grow?: number } = {}): void {
    const i = this.next
    this.next = (this.next + 1) % MAX_PARTICLES
    this.pos.set([p.x, p.y, p.z], i * 3)
    this.vel.set([v.x, v.y, v.z], i * 3)
    this.life[i] = life
    this.maxLife[i] = life
    this.base.set([r, g, b, size], i * 4)
    this.drag[i] = opts.drag ?? 1.5
    this.grav[i] = opts.grav ?? 0
    this.grow[i] = opts.grow ?? 0
  }

  update(dt: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.life[i] <= 0) { if (this.size[i] !== 0) { this.size[i] = 0; this.col[i * 4 + 3] = 0 } continue }
      this.life[i] -= dt
      const k = Math.exp(-this.drag[i] * dt)
      this.vel[i * 3] *= k
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.grav[i] * dt
      this.vel[i * 3 + 2] *= k
      this.pos[i * 3] += this.vel[i * 3] * dt
      this.pos[i * 3 + 1] = Math.max(0.05, this.pos[i * 3 + 1] + this.vel[i * 3 + 1] * dt)
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt
      const t = Math.max(0, this.life[i] / this.maxLife[i])
      this.col[i * 4] = this.base[i * 4]
      this.col[i * 4 + 1] = this.base[i * 4 + 1] * (0.4 + 0.6 * t)
      this.col[i * 4 + 2] = this.base[i * 4 + 2] * t
      this.col[i * 4 + 3] = t
      this.size[i] = this.base[i * 4 + 3] * (1 + this.grow[i] * (1 - t))
    }
    const g = this.points.geometry
    g.attributes.position.needsUpdate = true
    g.attributes.color.needsUpdate = true
    g.attributes.size.needsUpdate = true
  }
}

interface Transient { mesh: THREE.Object3D; t: number; life: number; update: (p: number) => void }

export class Fx {
  root = new THREE.Group()
  private glow = new Particles(true)
  private smoke = new Particles(false)
  private tracers: THREE.InstancedMesh
  private bolts: THREE.InstancedMesh
  private lights: { l: THREE.PointLight; t: number; life: number; peak: number }[] = []
  private transients: Transient[] = []
  shake = 0
  flash = 0 // screen flash 0..1 (Phase Step)
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private v = new THREE.Vector3()
  private s = new THREE.Vector3()
  private up = new THREE.Vector3(0, 0, 1)

  constructor(scene: THREE.Scene) {
    scene.add(this.root)
    this.root.add(this.glow.points, this.smoke.points)
    this.tracers = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.16, 0.16, 1),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc070).multiplyScalar(2.2), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }),
      400,
    )
    this.tracers.frustumCulled = false
    this.bolts = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9cff5a).multiplyScalar(1.8), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }),
      200,
    )
    this.bolts.frustumCulled = false
    this.root.add(this.tracers, this.bolts)
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xff8840, 0, 30, 2)
      this.root.add(l)
      this.lights.push({ l, t: 0, life: 0, peak: 0 })
    }
  }

  private light(p: THREE.Vector3, color: number, peak: number, life: number, range: number): void {
    let best = this.lights[0]
    for (const x of this.lights) if (x.t >= x.life) { best = x; break } else if (x.life - x.t < best.life - best.t) best = x
    best.l.position.copy(p)
    best.l.color.setHex(color)
    best.l.distance = range
    best.t = 0
    best.life = life
    best.peak = peak
  }

  private transient(mesh: THREE.Object3D, life: number, update: (p: number) => void): void {
    this.root.add(mesh)
    this.transients.push({ mesh, t: 0, life, update })
  }

  muzzle(p: THREE.Vector3): void {
    for (let i = 0; i < 3; i++) this.glow.emit(p, new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.2) * 4, (Math.random() - 0.5) * 6), 0.09, 1, 0.75, 0.35, 1.1)
  }

  spark(p: Vec3, cyan = false): void {
    const c = new THREE.Vector3(p.x, p.y, p.z)
    for (let i = 0; i < 7; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(22)
      if (cyan) this.glow.emit(c, v, 0.25, 0.4, 1, 0.9, 0.45, { drag: 3, grav: 20 })
      else this.glow.emit(c, v, 0.22, 1, 0.8, 0.4, 0.4, { drag: 3, grav: 20 })
    }
  }

  /** A Bloom body coming apart: ichor and chitin flecks. */
  kill(p: Vec3, big: boolean): void {
    const c = new THREE.Vector3(p.x, p.y + (big ? 2.5 : 1.1), p.z)
    const n = big ? 50 : 26
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 + 0.2, Math.random() - 0.5).multiplyScalar(big ? 24 : 16)
      this.glow.emit(c, v, 0.5 + Math.random() * 0.4, 0.25, 1, 0.85, 0.7, { drag: 2, grav: 25 })
      if (i % 3 === 0) this.smoke.emit(c, v.multiplyScalar(0.3), 0.5 + Math.random() * 0.4, 0.32, 0.3, 0.28, 0.8, { drag: 3, grav: 14 })
    }
    this.light(c, 0x5ff3e0, 40, 0.3, 18)
    this.shake = Math.max(this.shake, big ? 0.35 : 0.15)
  }

  /** A Spore bursting: deep red fire, a small flash sphere, smoke. */
  burst(p: Vec3, radius: number): void {
    const c = new THREE.Vector3(p.x, p.y + 1, p.z)
    for (let i = 0; i < 60; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.7, Math.random() - 0.5).normalize().multiplyScalar(8 + Math.random() * 18)
      this.glow.emit(c, v, 0.35 + Math.random() * 0.35, 0.9, 0.45, 0.25, 1.6 + Math.random() * 1.4, { drag: 4, grow: 1 })
      if (i % 2 === 0) this.smoke.emit(c, v.clone().multiplyScalar(0.35), 1.2 + Math.random() * 0.8, 0.16, 0.15, 0.15, 2.4, { drag: 2.5, grav: -2, grow: 2 })
    }
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(1, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xff9a50, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    )
    sphere.position.copy(c)
    this.transient(sphere, 0.22, (t) => {
      sphere.scale.setScalar(radius * 0.65 * (0.4 + t))
      ;(sphere.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.8
    })
    this.light(c, 0xff6a30, 90, 0.35, radius * 14 > 60 ? 60 : radius * 14)
    this.shake = Math.max(this.shake, 0.5)
  }

  /** The wing blade's arc for one combo step, in front of the frame. */
  slash(pos: Vec3, yaw: number, step: 0 | 1 | 2, range: number): void {
    const arc = step === 2 ? Math.PI * 0.9 : Math.PI * 0.85
    const geo = new THREE.RingGeometry(range * 0.35, range, 32, 1, -arc / 2, arc)
    const m = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc070).multiplyScalar(1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
    )
    const g = new THREE.Group()
    g.position.set(pos.x, pos.y + (step === 2 ? 3.5 : 3.0), pos.z)
    g.rotation.y = yaw
    m.rotation.x = step === 2 ? 0 : -Math.PI / 2
    if (step === 2) m.rotation.y = Math.PI / 2
    m.rotation.z = Math.PI / 2 + (step === 1 ? Math.PI : 0)
    g.add(m)
    this.transient(g, 0.2, (t) => {
      ;(m.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.9
      m.scale.setScalar(0.85 + t * 0.25)
    })
  }

  dash(pos: Vec3): void {
    const c = new THREE.Vector3(pos.x, pos.y + 2.5, pos.z)
    for (let i = 0; i < 16; i++) this.smoke.emit(c, new THREE.Vector3((Math.random() - 0.5) * 6, Math.random() * 2, (Math.random() - 0.5) * 6), 0.5, 0.5, 0.5, 0.52, 1.6, { drag: 3, grow: 1.5 })
  }

  phase(from: Vec3, to: Vec3): void {
    // afterimage where the frame was, a thread of light to where it arrives
    const ghost = new THREE.Mesh(
      new THREE.CapsuleGeometry(1.6, 3.4, 4, 10),
      new THREE.MeshBasicMaterial({ color: 0xbff8ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    )
    ghost.position.set(from.x, from.y + 3.2, from.z)
    this.transient(ghost, 0.5, (t) => {
      ;(ghost.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.55
      ghost.scale.setScalar(1 + t * 0.5)
    })
    const a = new THREE.Vector3(from.x, from.y + 3, from.z)
    const b = new THREE.Vector3(to.x, to.y + 3, to.z)
    const n = Math.max(4, Math.floor(a.distanceTo(b)))
    for (let i = 0; i <= n; i++) {
      const p = a.clone().lerp(b, i / n)
      this.glow.emit(p, new THREE.Vector3(0, 0.5, 0), 0.4, 0.75, 0.95, 1, 0.8, { drag: 1 })
    }
    this.flash = 1
  }

  vent(pos: Vec3): void {
    const c = new THREE.Vector3(pos.x, pos.y + 4, pos.z)
    for (let i = 0; i < 30; i++) this.smoke.emit(c, new THREE.Vector3((Math.random() - 0.5) * 8, 4 + Math.random() * 6, (Math.random() - 0.5) * 8), 1.2, 0.78, 0.76, 0.74, 1.6, { drag: 1.5, grow: 2.5 })
  }

  /** Spawn plume at a vent. */
  emerge(pos: Vec3): void {
    const c = new THREE.Vector3(pos.x, 0.5, pos.z)
    for (let i = 0; i < 14; i++) this.glow.emit(c, new THREE.Vector3((Math.random() - 0.5) * 6, 6 + Math.random() * 8, (Math.random() - 0.5) * 6), 0.6, 0.3, 1, 0.85, 0.9, { drag: 2, grav: 10 })
  }

  /** Draw the live projectiles from the state. */
  projectiles(list: Projectile[]): void {
    let nt = 0
    let nb = 0
    for (const p of list) {
      if (p.owner === 'frame') {
        if (nt >= 400) continue
        this.v.set(p.vel.x, p.vel.y, p.vel.z)
        const sp = this.v.length() || 1
        this.q.setFromUnitVectors(this.up, this.v.divideScalar(sp))
        const len = 6
        this.s.set(1, 1, len)
        // centre the streak behind the round's head
        const c = new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z).addScaledVector(this.v, -len / 2)
        this.m.compose(c, this.q, this.s)
        this.tracers.setMatrixAt(nt++, this.m)
      } else {
        if (nb >= 200) continue
        this.q.identity()
        this.s.setScalar(p.radius * (1.1 + Math.sin(performance.now() / 40 + p.id) * 0.15))
        this.m.compose(new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z), this.q, this.s)
        this.bolts.setMatrixAt(nb++, this.m)
        if (Math.random() < 0.5) this.glow.emit(new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z), new THREE.Vector3(0, 0, 0), 0.25, 0.5, 1, 0.3, 0.6, { drag: 1 })
      }
    }
    this.tracers.count = nt
    this.bolts.count = nb
    this.tracers.instanceMatrix.needsUpdate = true
    this.bolts.instanceMatrix.needsUpdate = true
  }

  update(dt: number): void {
    this.glow.update(dt)
    this.smoke.update(dt)
    for (const x of this.lights) {
      if (x.t < x.life) {
        x.t += dt
        x.l.intensity = x.peak * Math.max(0, 1 - x.t / x.life)
      } else x.l.intensity = 0
    }
    this.transients = this.transients.filter((tr) => {
      tr.t += dt
      const p = Math.min(1, tr.t / tr.life)
      tr.update(p)
      if (p >= 1) {
        this.root.remove(tr.mesh)
        tr.mesh.traverse((o) => {
          const mesh = o as THREE.Mesh
          if (mesh.isMesh) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose() }
        })
        return false
      }
      return true
    })
    this.shake = Math.max(0, this.shake - dt * 2.2)
    this.flash = Math.max(0, this.flash - dt * 3)
  }

  clear(): void {
    for (const tr of this.transients) this.root.remove(tr.mesh)
    this.transients = []
    this.shake = 0
    this.flash = 0
  }
}
