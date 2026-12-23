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
  private missiles: THREE.InstancedMesh
  private pikes: THREE.InstancedMesh
  private ichor = new Particles(true) // the Bloom's bioluminescent blood
  private shards = new Particles(false) // chitin chips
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
    this.root.add(this.ichor.points, this.shards.points)
    // M2: shoulder-grid missiles (gunmetal body, hot tail) and Pike drone darts (cold white-cyan) [MSL-3, DRN-3]
    const mg = new THREE.CylinderGeometry(0.16, 0.22, 1.3, 8).rotateX(Math.PI / 2)
    this.missiles = new THREE.InstancedMesh(mg, new THREE.MeshStandardMaterial({ color: 0x4a5058, metalness: 0.6, roughness: 0.45, emissive: 0x2a1405 }), 200)
    this.missiles.frustumCulled = false
    this.pikes = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.22, 0.22, 2.4),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xbff8ff).multiplyScalar(2.4), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }),
      100,
    )
    this.pikes.frustumCulled = false
    this.root.add(this.missiles, this.pikes)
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

  /** [DASH-2] A quick boost: a hot blast out the far side of the burst, a dust wake on the ground, a light and a kick. */
  dash(pos: Vec3, dir: { x: number; z: number } = { x: 0, z: 1 }): void {
    const c = new THREE.Vector3(pos.x, pos.y + 3.6, pos.z)
    const back = new THREE.Vector3(-dir.x, 0, -dir.z)
    for (let i = 0; i < 26; i++) {
      const v = back.clone().multiplyScalar(18 + Math.random() * 22).add(new THREE.Vector3((Math.random() - 0.5) * 5, (Math.random() - 0.3) * 4, (Math.random() - 0.5) * 5))
      this.glow.emit(c.clone().addScaledVector(back, 1.2), v, 0.16 + Math.random() * 0.12, 1, 0.62 + Math.random() * 0.2, 0.3, 1.3, { drag: 5 })
    }
    if (pos.y < 1) {
      const g = new THREE.Vector3(pos.x, 0.4, pos.z)
      for (let i = 0; i < 22; i++) {
        const v = back.clone().multiplyScalar(6 + Math.random() * 10).add(new THREE.Vector3((Math.random() - 0.5) * 9, Math.random() * 2.5, (Math.random() - 0.5) * 9))
        this.smoke.emit(g, v, 0.7 + Math.random() * 0.4, 0.55, 0.52, 0.48, 1.8, { drag: 3, grow: 2.2 })
      }
    }
    this.light(c.clone().addScaledVector(back, 2), 0xffa050, 7, 0.18, 26)
    this.shake = Math.max(this.shake, 0.18)
  }

  /** [MOVE-5] Leg-booster sparks and grit from a foot skating (intensity 0..1) or skidding (dust). */
  skid(foot: THREE.Vector3, vel: { x: number; z: number }, intensity: number, dust: boolean, dt: number): void {
    const n = Math.random() < intensity * dt * 60 ? 1 + Math.floor(intensity * 2.5) : 0
    const at = new THREE.Vector3(foot.x, 0.15, foot.z)
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(-vel.x * (0.3 + Math.random() * 0.5) + (Math.random() - 0.5) * 6, 1.5 + Math.random() * 4, -vel.z * (0.3 + Math.random() * 0.5) + (Math.random() - 0.5) * 6)
      this.glow.emit(at, v, 0.2 + Math.random() * 0.25, 1, 0.75, 0.4, 0.45, { drag: 1.5, grav: 22 })
    }
    if (dust && Math.random() < dt * 30) {
      const v = new THREE.Vector3(-vel.x * 0.15 + (Math.random() - 0.5) * 3, 1 + Math.random() * 1.5, -vel.z * 0.15 + (Math.random() - 0.5) * 3)
      this.smoke.emit(at, v, 0.9 + Math.random() * 0.4, 0.5, 0.48, 0.44, 1.5, { drag: 2, grow: 2.5 })
    }
  }

  /** [MOVE-7] The stomp: a ring of dust thrown out along the ground and a thump in the camera. */
  land(pos: Vec3, strength: number): void {
    const n = Math.round(18 + strength * 30)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.2
      const sp = 7 + strength * 12 + Math.random() * 4
      this.smoke.emit(new THREE.Vector3(pos.x + Math.sin(a) * 1.4, 0.3, pos.z + Math.cos(a) * 1.4), new THREE.Vector3(Math.sin(a) * sp, 0.6 + Math.random() * 1.5, Math.cos(a) * sp), 0.8 + Math.random() * 0.5, 0.56, 0.53, 0.48, 1.7, { drag: 3.2, grow: 2.4 })
    }
    for (let i = 0; i < 8 * strength; i++) this.shards.emit(new THREE.Vector3(pos.x, 0.3, pos.z), new THREE.Vector3((Math.random() - 0.5) * 14, 4 + Math.random() * 6, (Math.random() - 0.5) * 14), 0.7, 0.4, 0.38, 0.34, 0.5, { grav: 30 })
    this.shake = Math.max(this.shake, 0.15 + strength * 0.45)
  }

  /** [MOVE-3] The climb: the back thrusters blast the ground under the frame. */
  takeoff(pos: Vec3): void {
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2, sp = 5 + Math.random() * 7
      this.smoke.emit(new THREE.Vector3(pos.x, 0.3, pos.z), new THREE.Vector3(Math.sin(a) * sp, 0.4 + Math.random(), Math.cos(a) * sp), 0.7 + Math.random() * 0.3, 0.55, 0.52, 0.48, 1.5, { drag: 3, grow: 2 })
    }
    this.shake = Math.max(this.shake, 0.1)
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
    let nt = 0, nb = 0, nm = 0, np = 0
    const orient = (p: Projectile) => {
      this.v.set(p.vel.x, p.vel.y, p.vel.z)
      const sp = this.v.length() || 1
      this.q.setFromUnitVectors(this.up, this.v.divideScalar(sp))
    }
    for (const p of list) {
      if (p.kind === 'round') {
        if (nt >= 400) continue
        orient(p)
        const len = 6
        this.s.set(1, 1, len)
        // centre the streak behind the round's head
        const c = new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z).addScaledVector(this.v, -len / 2)
        this.m.compose(c, this.q, this.s)
        this.tracers.setMatrixAt(nt++, this.m)
      } else if (p.kind === 'missile') {
        if (nm >= 200) continue
        orient(p)
        const c = new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z)
        this.s.setScalar(1)
        this.m.compose(c, this.q, this.s)
        this.missiles.setMatrixAt(nm++, this.m)
        const tail = c.clone().addScaledVector(this.v, -0.8)
        this.glow.emit(tail, new THREE.Vector3(0, 0, 0), 0.12, 1, 0.62, 0.28, 0.7, { drag: 1 })
        if (Math.random() < 0.7) this.smoke.emit(tail, new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5), 0.7, 0.62, 0.6, 0.58, 0.6, { drag: 2, grow: 2.2 })
      } else if (p.kind === 'pike') {
        if (np >= 100) continue
        orient(p)
        const c = new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z).addScaledVector(this.v, -1.2)
        this.s.setScalar(1)
        this.m.compose(c, this.q, this.s)
        this.pikes.setMatrixAt(np++, this.m)
        if (Math.random() < 0.6) this.glow.emit(c, new THREE.Vector3(0, 0, 0), 0.18, 0.6, 0.95, 1, 0.45, { drag: 1 })
      } else {
        if (nb >= 200) continue
        this.q.identity()
        this.s.setScalar(p.radius * (1.1 + Math.sin(performance.now() / 40 + p.id) * 0.15))
        this.m.compose(new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z), this.q, this.s)
        this.bolts.setMatrixAt(nb++, this.m)
        if (Math.random() < 0.5) this.glow.emit(new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z), new THREE.Vector3(0, 0, 0), 0.25, 0.5, 1, 0.3, 0.6, { drag: 1 })
      }
    }
    for (const [mesh, n] of [[this.tracers, nt], [this.bolts, nb], [this.missiles, nm], [this.pikes, np]] as const) {
      mesh.count = n
      mesh.instanceMatrix.needsUpdate = true
    }
  }

  /**
   * The blade arc of one swing, drawn where the swing actually landed (the `strike` event, MEL-3): a horizontal
   * sweep in front of the frame for steps 0 and 1 (left to right, then back), a rising vertical cut for the finisher,
   * a wide flat ring for Blade Rush. The arc covers the real hit area: `range` out and `arcDeg` wide.
   */
  strike(pos: Vec3, yaw: number, step: 0 | 1 | 2 | 'rush', range: number, arcDeg: number): void {
    const arc = (arcDeg * Math.PI) / 180
    const g = new THREE.Group()
    g.position.set(pos.x, pos.y, pos.z)
    g.rotation.y = yaw
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd08a).multiplyScalar(2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })
    const edge = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff6e8).multiplyScalar(3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })
    // RingGeometry lies in the XY plane with theta measured from +x. Rotating it -90 deg about x lays it flat with
    // theta measured from +x toward -z; centring theta on -90 deg (i.e. -pi/2) points the arc at local +z, the facing.
    const band = new THREE.Mesh(new THREE.RingGeometry(range * 0.45, range, 40, 1, -Math.PI / 2 - arc / 2, arc), mat)
    const rim = new THREE.Mesh(new THREE.RingGeometry(range * 0.93, range * 1.02, 40, 1, -Math.PI / 2 - arc / 2, arc), edge)
    const holder = new THREE.Group()
    holder.add(band, rim)
    if (step === 2) {
      // a rising cut in the vertical plane through the facing: theta from +z (forward) up over the top
      holder.rotation.set(0, -Math.PI / 2, 0) // XY plane -> ZY plane, +x -> +z
      band.geometry.dispose(); rim.geometry.dispose()
      band.geometry = new THREE.RingGeometry(range * 0.45, range, 40, 1, -0.35, Math.PI * 0.75)
      rim.geometry = new THREE.RingGeometry(range * 0.93, range * 1.02, 40, 1, -0.35, Math.PI * 0.75)
      holder.position.y = 1.2
    } else {
      holder.rotation.x = -Math.PI / 2
      holder.position.y = step === 'rush' ? 2.6 : 3.1
      if (step === 1) holder.rotation.z = 0.12
      if (step === 0) holder.rotation.z = -0.12
    }
    g.add(holder)
    // sweep: reveal the arc from one end to the other, then fade
    const dir = step === 1 ? 1 : -1 // step 0 sweeps the model's left to right, step 1 back (vanguard.ts torso swing)
    this.transient(g, 0.24, (t) => {
      const reveal = Math.min(1, t / 0.35)
      for (const m of [band, rim]) {
        const geo = m.geometry as THREE.BufferGeometry
        const tris = (geo.index ? geo.index.count : geo.attributes.position.count)
        const n = Math.max(3, Math.floor((tris * reveal) / 3) * 3)
        geo.setDrawRange(dir > 0 ? 0 : tris - n, n)
      }
      mat.opacity = (1 - t) * 0.75
      edge.opacity = (1 - t)
      holder.scale.setScalar(0.92 + t * 0.12)
    })
  }

  /**
   * One blow landing on a Bloom body: a white-hot flash at the contact point, sparks thrown along the swing,
   * a spray of the swarm's luminous cyan ichor that arcs and falls, and dark chitin chips. `heavy` for the finisher,
   * Rush, beams and the Break.
   */
  impact(p: Vec3, from: Vec3, heavy: boolean): void {
    const c = new THREE.Vector3(p.x, p.y, p.z)
    const away = new THREE.Vector3(p.x - from.x, 0, p.z - from.z)
    if (away.lengthSq() < 1e-6) away.set(0, 0, 1)
    away.normalize()
    const k = heavy ? 1.7 : 1
    // flash
    const flash = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff6e8).multiplyScalar(2.5), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))
    flash.position.copy(c)
    this.transient(flash, 0.12, (t) => { flash.scale.setScalar((0.6 + t * 1.4) * k); (flash.material as THREE.MeshBasicMaterial).opacity = 1 - t })
    // sparks along the blow
    for (let i = 0; i < 14 * k; i++) {
      const v = away.clone().multiplyScalar(10 + Math.random() * 16).add(new THREE.Vector3((Math.random() - 0.5) * 12, Math.random() * 8, (Math.random() - 0.5) * 12))
      this.glow.emit(c, v, 0.15 + Math.random() * 0.15, 1, 0.85, 0.55, 0.45, { drag: 5 })
    }
    // ichor: bright cyan droplets that arc out and fall
    for (let i = 0; i < 26 * k; i++) {
      const v = away.clone().multiplyScalar(4 + Math.random() * 9).add(new THREE.Vector3((Math.random() - 0.5) * 7, 3 + Math.random() * 7, (Math.random() - 0.5) * 7))
      this.ichor.emit(c, v, 0.55 + Math.random() * 0.45, 0.25, 1, 0.85, 0.32 + Math.random() * 0.3, { drag: 0.8, grav: 22 })
    }
    // a lingering mist of it
    for (let i = 0; i < 6 * k; i++) this.ichor.emit(c, away.clone().multiplyScalar(2 + Math.random() * 3), 0.5, 0.12, 0.55, 0.48, 1.3, { drag: 3, grow: 2 })
    // chitin chips
    for (let i = 0; i < 8 * k; i++) {
      const v = away.clone().multiplyScalar(5 + Math.random() * 8).add(new THREE.Vector3((Math.random() - 0.5) * 8, 4 + Math.random() * 6, (Math.random() - 0.5) * 8))
      this.shards.emit(c, v, 0.8 + Math.random() * 0.5, 0.75, 0.72, 0.66, 0.3, { drag: 0.6, grav: 26 })
    }
    this.light(c, 0x8ff8ff, heavy ? 60 : 30, 0.16, 14)
    this.shake = Math.max(this.shake, heavy ? 0.55 : 0.3)
  }

  /** A rifle round finding its mark: a small flash and a puff of ichor (lighter than a blade hit). */
  bulletHit(p: Vec3, dir: { x: number; y: number; z: number }): void {
    const c = new THREE.Vector3(p.x, p.y, p.z)
    for (let i = 0; i < 6; i++) {
      const v = new THREE.Vector3(dir.x, dir.y, dir.z).multiplyScalar(-(2 + Math.random() * 5)).add(new THREE.Vector3((Math.random() - 0.5) * 6, Math.random() * 5, (Math.random() - 0.5) * 6))
      this.ichor.emit(c, v, 0.4 + Math.random() * 0.3, 0.25, 1, 0.85, 0.25, { drag: 1, grav: 20 })
    }
    for (let i = 0; i < 4; i++) this.glow.emit(c, new THREE.Vector3((Math.random() - 0.5) * 10, Math.random() * 6, (Math.random() - 0.5) * 10), 0.1, 1, 0.8, 0.5, 0.5, { drag: 6 })
  }

  /** The back cannons' beam: a hot core inside a wider amber sheath, fading over a third of a second [BEAM-2]. */
  beam(from: Vec3, to: Vec3, charge01: number): void {
    const a = new THREE.Vector3(from.x, from.y, from.z)
    const b = new THREE.Vector3(to.x, to.y, to.z)
    const len = a.distanceTo(b)
    if (len < 0.1) return
    const g = new THREE.Group()
    const w = 0.5 + charge01 * 0.9
    const core = new THREE.Mesh(new THREE.CylinderGeometry(w * 0.35, w * 0.35, len, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff2d8).multiplyScalar(3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))
    const sheath = new THREE.Mesh(new THREE.CylinderGeometry(w, w, len, 14, 1, true),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a3a).multiplyScalar(1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }))
    g.add(core, sheath)
    g.position.copy(a).lerp(b, 0.5)
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())
    this.transient(g, 0.38, (t) => {
      ;(core.material as THREE.MeshBasicMaterial).opacity = 1 - t
      ;(sheath.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.55
      const k = 1 + t * 0.6
      sheath.scale.set(k, 1, k)
      core.scale.set(1 - t * 0.7, 1, 1 - t * 0.7)
    })
    const n = Math.min(40, Math.floor(len / 2.5))
    for (let i = 0; i < n; i++) {
      const p = a.clone().lerp(b, Math.random())
      this.glow.emit(p, new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 3, (Math.random() - 0.5) * 4), 0.35, 1, 0.7, 0.35, 1.1, { drag: 2 })
    }
    this.light(a, 0xffb060, 70, 0.3, 30)
    this.light(b, 0xff8030, 60, 0.35, 26)
    this.shake = Math.max(this.shake, 0.3 + charge01 * 0.35)
  }

  /** A missile going off [MSL-3]. */
  explode(p: Vec3): void {
    const c = new THREE.Vector3(p.x, p.y, p.z)
    for (let i = 0; i < 16; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).normalize().multiplyScalar(5 + Math.random() * 9)
      this.glow.emit(c, v, 0.25 + Math.random() * 0.2, 1, 0.6, 0.28, 1.2, { drag: 4, grow: 1 })
      if (i % 3 === 0) this.smoke.emit(c, v.clone().multiplyScalar(0.3), 0.9, 0.2, 0.19, 0.18, 1.6, { drag: 2.5, grav: -2, grow: 2 })
    }
    this.light(c, 0xff8a40, 40, 0.22, 16)
  }

  /** Overdrive comes on: a ring of white-amber light out along the ground and a flash. */
  overdriveStart(pos: Vec3): void {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.2, 48),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe0a0).multiplyScalar(2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }))
    ring.rotation.x = -Math.PI / 2
    ring.position.set(pos.x, 0.3, pos.z)
    this.transient(ring, 0.6, (t) => { ring.scale.setScalar(1 + t * 22); (ring.material as THREE.MeshBasicMaterial).opacity = 1 - t })
    const c = new THREE.Vector3(pos.x, pos.y + 4, pos.z)
    for (let i = 0; i < 50; i++) this.glow.emit(c, new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(10 + Math.random() * 14), 0.5, 1, 0.82, 0.5, 1.2, { drag: 3 })
    this.light(c, 0xffd090, 120, 0.6, 50)
    this.flash = 0.8
    this.shake = Math.max(this.shake, 0.6)
  }

  /** Overdrive Break: a sphere of light the size of its reach, with a ground ring [OVD-5]. */
  breakBlast(pos: Vec3, radius: number): void {
    const c = new THREE.Vector3(pos.x, pos.y, pos.z)
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd8a0).multiplyScalar(1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))
    sphere.position.copy(c)
    this.transient(sphere, 0.55, (t) => { sphere.scale.setScalar(radius * (0.2 + t * 0.9)); (sphere.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.7 })
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff9a3a).multiplyScalar(2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }))
    ring.rotation.x = -Math.PI / 2
    ring.position.set(pos.x, 0.25, pos.z)
    this.transient(ring, 0.8, (t) => { ring.scale.setScalar(radius * (0.3 + t * 1.1)); (ring.material as THREE.MeshBasicMaterial).opacity = 1 - t })
    for (let i = 0; i < 90; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.6, Math.random() - 0.5).normalize().multiplyScalar(14 + Math.random() * 24)
      this.glow.emit(c, v, 0.5 + Math.random() * 0.4, 1, 0.7, 0.4, 2, { drag: 3, grow: 1 })
      if (i % 3 === 0) this.smoke.emit(c, v.clone().multiplyScalar(0.3), 1.4, 0.2, 0.19, 0.18, 3, { drag: 2, grav: -2, grow: 2.5 })
    }
    this.light(c, 0xffb060, 160, 0.7, 70)
    this.flash = 1
    this.shake = Math.max(this.shake, 1.2)
  }

  /** The Aegis drone's shield taking a hit: a curved lattice of cold light in front of the frame [DRN-4]. */
  shield(pos: Vec3, yaw: number): void {
    // three's SphereGeometry starts phi at -x and sweeps toward +z, so phi in [pi/2 - w, pi/2 + w] faces +z
    const w = Math.PI * 0.39
    const m = new THREE.Mesh(new THREE.SphereGeometry(4.2, 24, 12, Math.PI / 2 - w, w * 2, Math.PI * 0.18, Math.PI * 0.6),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9ff6ff).multiplyScalar(1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, wireframe: true, fog: false }))
    const g = new THREE.Group()
    g.position.set(pos.x, pos.y + 3.4, pos.z)
    g.rotation.y = yaw
    g.add(m)
    this.transient(g, 0.45, (t) => { (m.material as THREE.MeshBasicMaterial).opacity = 1 - t; m.scale.setScalar(1 + t * 0.15) })
    this.light(new THREE.Vector3(pos.x, pos.y + 3.4, pos.z), 0x9ff6ff, 50, 0.3, 20)
  }

  /** Wing Storm: a full spinning ring of blade light around the frame [ARC-2]. */
  storm(pos: Vec3, radius: number): void {
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.3, radius, 48),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc070).multiplyScalar(1.5), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }))
    ring.rotation.x = -Math.PI / 2
    ring.position.set(pos.x, pos.y + 3, pos.z)
    this.transient(ring, 0.45, (t) => { ring.rotation.z = t * Math.PI * 2; (ring.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85; ring.scale.setScalar(0.7 + t * 0.4) })
    this.shake = Math.max(this.shake, 0.4)
  }

  /** A short thread of light behind a rushing frame. */
  trail(pos: Vec3): void {
    const c = new THREE.Vector3(pos.x, pos.y + 3.2, pos.z)
    for (let i = 0; i < 3; i++) this.glow.emit(c, new THREE.Vector3((Math.random() - 0.5) * 2, Math.random(), (Math.random() - 0.5) * 2), 0.3, 1, 0.78, 0.45, 1.0, { drag: 2 })
  }

  update(dt: number): void {
    this.glow.update(dt)
    this.smoke.update(dt)
    this.ichor.update(dt)
    this.shards.update(dt)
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
