// Effects. Additive materials keep fog off (KB gotcha); explosions darken toward deep red and keep the flash sphere
// small so stacked bursts do not white out under bloom (Virtually Off lesson). Lights come from a fixed pool so the
// light count never changes and no shader recompiles mid-fight.
import * as THREE from 'three'
import type { Projectile, Vec3 } from '../engine/types.ts'
import type { SlashStyle } from './vanguard.ts'
import { Decals, Gibs, Streaks, flareTexture, puffTexture } from './fxkit.ts'

const MAX_PARTICLES = 3000
const TRAIL_N = 32 // blade trail samples
const TRAIL_LIFE = 0.14 // seconds a trail sample lasts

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
  private seed = new Float32Array(MAX_PARTICLES)
  private amul = new Float32Array(MAX_PARTICLES)
  private next = 0

  /** `tex`: draw each particle as a rotated cloud puff from the 2 x 2 atlas instead of a round dot.
   *  `cool`: keep the colour as it fades (smoke, mist) instead of cooling white-yellow to red (fire, sparks). */
  constructor(additive: boolean, tex: THREE.Texture | null = null, private cool = false) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('seed', new THREE.BufferAttribute(this.seed, 1).setUsage(THREE.DynamicDrawUsage))
    const m = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: false,
      vertexShader: `attribute float size; attribute vec4 color; attribute float seed; varying vec4 vc; varying float vs;
        void main(){ vc = color; vs = seed; vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_PointSize = size * (520.0 / -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: tex
        ? `uniform sampler2D map; varying vec4 vc; varying float vs;
          void main(){ vec2 p = gl_PointCoord - 0.5; float a = vs * 6.2831; float c = cos(a), s = sin(a);
            p = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + 0.5;
            if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) discard;
            float k = floor(fract(vs * 7.0) * 4.0); vec2 tile = vec2(mod(k, 2.0), floor(k / 2.0)) * 0.5;
            float t = texture2D(map, tile + p * 0.5).a;
            gl_FragColor = vec4(vc.rgb, vc.a * min(1.0, t * 1.7)); }`
        : `varying vec4 vc; void main(){ vec2 p = gl_PointCoord - 0.5; float d = dot(p,p);
          if (d > 0.25) discard; float a = smoothstep(0.25, 0.0, d); gl_FragColor = vec4(vc.rgb, vc.a * a); }`,
    })
    this.points = new THREE.Points(g, m)
    this.points.frustumCulled = false
    this.size.fill(0)
  }

  emit(p: THREE.Vector3, v: THREE.Vector3, life: number, r: number, g: number, b: number, size: number, opts: { drag?: number; grav?: number; grow?: number; alpha?: number } = {}): void {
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
    this.seed[i] = Math.random()
    this.amul[i] = opts.alpha ?? 1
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
      this.col[i * 4 + 1] = this.base[i * 4 + 1] * (this.cool ? 1 : 0.4 + 0.6 * t)
      this.col[i * 4 + 2] = this.base[i * 4 + 2] * (this.cool ? 1 : t)
      this.col[i * 4 + 3] = (this.cool ? Math.min(1, t * 1.5) * Math.min(1, (1 - t) * 8 + 0.2) : t) * this.amul[i]
      this.size[i] = this.base[i * 4 + 3] * (1 + this.grow[i] * (1 - t))
    }
    const g = this.points.geometry
    g.attributes.position.needsUpdate = true
    g.attributes.color.needsUpdate = true
    g.attributes.size.needsUpdate = true
    g.attributes.seed.needsUpdate = true
  }
  clear(): void { this.life.fill(0) }
}

interface Transient { mesh: THREE.Object3D; t: number; life: number; update: (p: number) => void }

export class Fx {
  root = new THREE.Group()
  private glow = new Particles(true)
  private smoke = new Particles(false, puffTexture(), true) // cloud puffs, not dots
  private fire = new Particles(true, puffTexture()) // fireballs: puffs that cool from white-yellow to red
  private mist = new Particles(true, puffTexture(), true) // the Bloom's glowing ichor mist
  private streaks = new Streaks() // sparks as scratches of light [VFX-1]
  private gibs = new Gibs() // chunks that tumble, bounce and sink [VFX-3]
  private decals = new Decals() // ichor splats and scorch marks on the ground [VFX-4]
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
  private clock = 0
  private blade: { base: THREE.Vector3; tip: THREE.Vector3; t: number }[] = []
  private trailGeo = new THREE.BufferGeometry()
  private trailMesh: THREE.Mesh

  constructor(scene: THREE.Scene) {
    scene.add(this.root)
    this.root.add(this.glow.points, this.smoke.points, this.fire.points, this.mist.points, this.streaks.mesh, this.gibs.mesh, this.decals.root)
    this.gibs.onTrail = (p) => this.ichor.emit(p, new THREE.Vector3((Math.random() - 0.5) * 2, -1, (Math.random() - 0.5) * 2), 0.5, 0.25, 1, 0.85, 0.22, { drag: 1, grav: 18 })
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
    // the blade trail: a strip of quads between successive (base, tip) samples
    this.trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage))
    this.trailGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage))
    const idx: number[] = []
    for (let i = 0; i < TRAIL_N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2) }
    this.trailGeo.setIndex(idx)
    this.trailMesh = new THREE.Mesh(this.trailGeo, new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }))
    this.trailMesh.frustumCulled = false
    this.trailMesh.visible = false
    this.root.add(this.trailMesh)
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

  /** A glancing hit: a short fan of spark scratches (amber off plate, cyan off a Bloom shield). */
  spark(p: Vec3, cyan = false): void {
    const c = new THREE.Vector3(p.x, p.y, p.z)
    const up = new THREE.Vector3(0, 0.6, 0)
    if (cyan) this.streaks.fan(c, up, 8, 20, 1, 0.4, 1, 0.9, 0.06, 0.25)
    else this.streaks.fan(c, up, 8, 20, 1, 1, 0.75, 0.4, 0.06, 0.25)
  }

  /** A billboard flare: the white-hot star of a hit, `size` metres across at its widest. Drawn over everything. */
  private flare(p: THREE.Vector3, size: number, color: number, life: number, k = 1.6): void {
    const m = new THREE.SpriteMaterial({ map: flareTexture(), color: new THREE.Color(color).multiplyScalar(k), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false, fog: false })
    m.rotation = Math.random() * Math.PI
    const sp = new THREE.Sprite(m)
    sp.position.copy(p)
    sp.renderOrder = 5
    this.transient(sp, life, (t) => { sp.scale.setScalar(size * (0.55 + t * 0.7)); m.opacity = (1 - t) * (1 - t) })
  }

  private away(p: Vec3, from: Vec3): THREE.Vector3 {
    const a = new THREE.Vector3(p.x - from.x, 0, p.z - from.z)
    if (a.lengthSq() < 1e-6) a.set(0, 0, 1)
    return a.normalize()
  }
  /** Yaw for a ground mark whose spray (the atlas tile's +x) points along `dir`. */
  private yawTo(dir: THREE.Vector3): number { return Math.atan2(-dir.z, dir.x) }

  /**
   * [VFX-5] A Bloom body coming apart where it was killed: a flare, a spray of cyan ichor and its glowing mist,
   * spark scratches, chunks of shell that tumble away from the blow trailing ichor, and a splat on the ground that
   * glows and dulls. `size`: small (Spore, Stalker, Skimmer), big (the rest), huge (the hive).
   */
  kill(p: Vec3, size: 'small' | 'big' | 'huge', from: Vec3): void {
    const k = size === 'huge' ? 2.6 : size === 'big' ? 1.6 : 1
    const c = new THREE.Vector3(p.x, p.y, p.z)
    const away = this.away(p, from)
    this.flare(c, 5 * k, 0xd8fff8, 0.16)
    const n = Math.round(26 * k)
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 + 0.2, Math.random() - 0.5).multiplyScalar(16 * Math.sqrt(k)).addScaledVector(away, 5)
      this.ichor.emit(c, v, 0.55 + Math.random() * 0.45, 0.25, 1, 0.85, 0.35 + Math.random() * 0.35, { drag: 1, grav: 24 })
    }
    for (let i = 0; i < 6 * k; i++) this.mist.emit(c, new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 2, (Math.random() - 0.5) * 4).addScaledVector(away, 2), 0.8 + Math.random() * 0.5, 0.1, 0.45, 0.4, 1.6 * k, { drag: 2.5, grow: 1.8 })
    for (let i = 0; i < 3 * k; i++) this.smoke.emit(c, new THREE.Vector3((Math.random() - 0.5) * 3, 1 + Math.random() * 2, (Math.random() - 0.5) * 3), 1.2 + Math.random() * 0.6, 0.12, 0.13, 0.13, 1.8 * k, { drag: 2, grav: -1.5, grow: 2 })
    this.streaks.fan(c, away.clone().setY(0.5), Math.round(14 * k), 26, 0.8, 0.5, 1, 0.92, 0.07, 0.34)
    this.gibs.burst(c, away, Math.round(size === 'huge' ? 36 : size === 'big' ? 14 : 7), 12 + 4 * k, 0.24 * k, [0xd4cec2, 0x9a958a, 0x3b726c, 0x5c5850], size === 'small' ? 3 : 6)
    this.decals.ichor(p.x + away.x * 1.2 * k, p.z + away.z * 1.2 * k, 4 * k, this.yawTo(away))
    this.decals.ichor(p.x + away.x * 3 * k, p.z + away.z * 3 * k, 5 * k, this.yawTo(away), 'drops')
    this.light(c, 0x5ff3e0, 40 * k, 0.32, 18 * Math.sqrt(k))
    this.shake = Math.max(this.shake, size === 'huge' ? 0.9 : size === 'big' ? 0.35 : 0.16)
  }

  /** [STG] An enemy staggers: an amber crack of light and sparks; the frame staggering is a harder, redder jolt. */
  stagger(p: Vec3, frame: boolean): void {
    const c = new THREE.Vector3(p.x, p.y + (frame ? 3 : 2), p.z)
    for (let i = 0; i < (frame ? 30 : 22); i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(10 + Math.random() * 10)
      this.glow.emit(c, v, 0.3 + Math.random() * 0.2, 1, frame ? 0.35 : 0.7, frame ? 0.25 : 0.25, 0.5, { drag: 3, grav: 20 })
    }
    this.light(c, frame ? 0xff3a20 : 0xffb347, frame ? 30 : 18, 0.25, 16)
    this.shake = Math.max(this.shake, frame ? 0.7 : 0.18)
    if (frame) this.flash = Math.max(this.flash, 0.35)
  }

  /** [BUL-2] The Bulwark's shield breaks: a shower of pale chitin shards and a cyan flash. */
  shatter(p: Vec3): void {
    const c = new THREE.Vector3(p.x, p.y + 1, p.z)
    for (let i = 0; i < 50; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9, Math.random() - 0.5).normalize().multiplyScalar(8 + Math.random() * 16)
      if (i % 2) this.glow.emit(c, v, 0.4 + Math.random() * 0.3, 0.4, 1, 0.9, 0.4, { drag: 2, grav: 18 })
      else this.smoke.emit(c, v.multiplyScalar(0.8), 0.9 + Math.random() * 0.4, 0.78, 0.75, 0.7, 0.5, { drag: 1.5, grav: 22 })
    }
    this.light(c, 0x5ff3e0, 40, 0.3, 22)
    this.shake = Math.max(this.shake, 0.4)
  }

  /** A shell bursting where it lands: a column of fire, a ring of dust. */
  shellLand(p: Vec3, radius: number): void {
    this.burst(p, radius)
    this.land({ x: p.x, y: 0, z: p.z }, 1)
  }

  /** A Spore bursting (and every shell): a flare, a rolling fireball, spark scratches, a shock ring along the
   *  ground the size of the blast, a column of smoke and a scorch left behind. The faint sphere shows the reach. */
  burst(p: Vec3, radius: number): void {
    const c = new THREE.Vector3(p.x, p.y + 1, p.z)
    this.flare(c, radius * 2.4, 0xffd8a0, 0.2)
    for (let i = 0; i < 20; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(4 + Math.random() * 9)
      this.fire.emit(c, v, 0.4 + Math.random() * 0.35, 1, 0.62, 0.3, radius * (0.45 + Math.random() * 0.5), { drag: 4, grow: 1.4, alpha: 0.5 })
    }
    for (let i = 0; i < 16; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, 0.6 + Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(3 + Math.random() * 3)
      this.smoke.emit(c, v, 1.8 + Math.random() * 1.2, 0.11, 0.1, 0.1, radius * (0.6 + Math.random() * 0.4), { drag: 1.5, grav: -2.5, grow: 2.2 })
    }
    this.streaks.fan(c, new THREE.Vector3(0, 0.7, 0), 30, 30, 1, 1, 0.7, 0.35, 0.08, 0.45)
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(1, 20, 14),
      new THREE.MeshBasicMaterial({ color: 0xff9a50, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    )
    sphere.position.copy(c)
    this.transient(sphere, 0.2, (t) => {
      sphere.scale.setScalar(radius * 0.7 * (0.4 + t))
      ;(sphere.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.32
    })
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 56),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb070).multiplyScalar(1.8), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }))
    ring.rotation.x = -Math.PI / 2
    ring.position.set(p.x, 0.25, p.z)
    this.transient(ring, 0.42, (t) => { ring.scale.setScalar(radius * (0.25 + Math.sqrt(t) * 1.05)); (ring.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.9 })
    if (p.y < 2.5) this.decals.scorch(p.x, p.z, radius * 1.7)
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

  /**
   * [DASH-7..10] A cancel: a sharp white-blue thruster flash at the back, a hard spike of sparks straight out of the
   * boosters and a ring of fine streaks around the body, over in a tenth of a second. `dir` is where the frame now goes.
   */
  cancel(pos: Vec3, dir: { x: number; z: number }): void {
    const c = new THREE.Vector3(pos.x, pos.y + 3.8, pos.z)
    const back = new THREE.Vector3(-dir.x, 0, -dir.z)
    const side = new THREE.Vector3(-dir.z, 0, dir.x)
    for (let i = 0; i < 18; i++) { // the spike: tight and fast
      const v = back.clone().multiplyScalar(40 + Math.random() * 30).addScaledVector(side, (Math.random() - 0.5) * 6).add(new THREE.Vector3(0, (Math.random() - 0.4) * 5, 0))
      this.glow.emit(c.clone().addScaledVector(back, 1.4), v, 0.1 + Math.random() * 0.06, 0.8, 0.95, 1, 1.2, { drag: 7 })
    }
    for (let i = 0; i < 16; i++) { // the ring
      const a = (i / 16) * Math.PI * 2
      const v = side.clone().multiplyScalar(Math.cos(a) * 22).add(new THREE.Vector3(0, Math.sin(a) * 22, 0))
      this.glow.emit(c, v, 0.12, 0.7, 0.9, 1, 0.7, { drag: 9 })
    }
    this.light(c.clone().addScaledVector(back, 1.5), 0xbfe6ff, 5, 0.08, 16)
    this.shake = Math.max(this.shake, 0.12)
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

  /** Spawn plume at a vent: a cyan breath, clods of ground thrown up and a ring of dust. */
  emerge(pos: Vec3): void {
    const c = new THREE.Vector3(pos.x, 0.5, pos.z)
    for (let i = 0; i < 14; i++) this.glow.emit(c, new THREE.Vector3((Math.random() - 0.5) * 6, 6 + Math.random() * 8, (Math.random() - 0.5) * 6), 0.6, 0.3, 1, 0.85, 0.9, { drag: 2, grav: 10 })
    for (let i = 0; i < 4; i++) this.mist.emit(c, new THREE.Vector3((Math.random() - 0.5) * 2, 3 + Math.random() * 3, (Math.random() - 0.5) * 2), 0.9, 0.08, 0.4, 0.36, 2.2, { drag: 2, grow: 1.5 })
    this.gibs.burst(c, new THREE.Vector3(0, 0, 0), 5, 9, 0.28, [0x4a4640, 0x2e2b28, 0x3b726c], 0)
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2
      this.smoke.emit(new THREE.Vector3(pos.x + Math.sin(a), 0.4, pos.z + Math.cos(a)), new THREE.Vector3(Math.sin(a) * 6, 0.8, Math.cos(a) * 6), 0.9, 0.42, 0.4, 0.37, 1.6, { drag: 3, grow: 2 })
    }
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
        for (let k = 0; k < 2; k++) this.smoke.emit(tail.clone().addScaledVector(this.v, -k * 0.35), new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5), 0.9, 0.66, 0.64, 0.62, 1.1, { drag: 2, grow: 2.4, alpha: 0.32 })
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
        const shell = p.kind === 'shell' // [MOR-3] a lobbed shell: a heavy ember with a smoke trail
        const r = (shell ? 0.9 : p.radius) * (1.1 + Math.sin(performance.now() / 40 + p.id) * 0.15)
        orient(p) // [VFX-2] an acid bolt is a glob drawn out along its flight, not a ball
        this.s.set(r * 0.8, r * 0.8, r * (shell ? 1.3 : 2.4))
        this.m.compose(new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z), this.q, this.s)
        this.bolts.setMatrixAt(nb++, this.m)
        const at = new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z)
        if (shell) {
          this.glow.emit(at, new THREE.Vector3(0, 0, 0), 0.3, 1, 0.5, 0.2, 1.4, { drag: 1 })
          if (Math.random() < 0.8) this.smoke.emit(at, new THREE.Vector3(Math.random() - 0.5, 0.5, Math.random() - 0.5), 1.1, 0.25, 0.22, 0.2, 1.2, { drag: 1.5, grow: 2 })
        } else if (Math.random() < 0.5) this.glow.emit(at, new THREE.Vector3(0, 0, 0), 0.25, 0.5, 1, 0.3, 0.6, { drag: 1 })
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
  strike(pos: Vec3, yaw: number, step: 0 | 1 | 2 | 'rush', range: number, arcDeg: number, style: SlashStyle = { kind: step === 2 ? 'vertical' : 'flat', tilt: 0, sweep: step === 1 ? 'RL' : 'LR' }): void {
    const heavy = step === 2 || step === 'rush'
    let arc = (arcDeg * Math.PI) / 180
    let r0 = range * 0.45, r1 = range
    if (style.kind === 'thrust') { arc = 0.42; r0 = range * 0.25; r1 = range * 1.35 }
    if (style.kind === 'ring') arc = Math.PI * 2
    const g = new THREE.Group()
    g.position.set(pos.x, pos.y, pos.z)
    g.rotation.y = yaw
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc070).multiplyScalar(heavy ? 1.9 : 1.7), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })
    const edge = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff6e8).multiplyScalar(heavy ? 2.8 : 2.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })
    // RingGeometry lies in the XY plane with theta measured from +x. Rotating it -90 deg about x lays it flat with
    // theta measured from +x toward -z; centring theta on -90 deg (i.e. -pi/2) points the arc at local +z, the facing.
    // Its first triangles are on the model's right (-x), its last on the left (+x).
    const band = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 48, 1, -Math.PI / 2 - arc / 2, arc), mat)
    const rim = new THREE.Mesh(new THREE.RingGeometry(r1 * 0.93, r1 * 1.03, 48, 1, -Math.PI / 2 - arc / 2, arc), edge)
    const holder = new THREE.Group()
    holder.add(band, rim)
    const tilt = new THREE.Group() // tilts the slash plane about the facing (+x end up for a positive tilt)
    tilt.add(holder)
    if (style.kind === 'vertical') {
      // a cut in the vertical plane through the facing: theta from +z (forward) up over the top
      holder.rotation.set(0, -Math.PI / 2, 0) // XY plane -> ZY plane, +x -> +z
      band.geometry.dispose(); rim.geometry.dispose()
      band.geometry = new THREE.RingGeometry(r0, r1, 48, 1, -0.35, Math.PI * 0.75)
      rim.geometry = new THREE.RingGeometry(r1 * 0.93, r1 * 1.03, 48, 1, -0.35, Math.PI * 0.75)
      tilt.position.y = 1.2
    } else {
      holder.rotation.x = -Math.PI / 2
      tilt.rotation.z = style.tilt
      tilt.position.y = style.kind === 'thrust' ? 3.4 : step === 'rush' ? 2.6 : 3.1
    }
    g.add(tilt)
    // sweep: reveal the arc from one end to the other (fast, the way the blade went), then fade
    const fromEnd = style.kind === 'vertical' ? true : style.sweep === 'LR' // LR starts on the left: the geometry's end
    const life = heavy ? 0.32 : 0.26
    this.transient(g, life, (t) => {
      const reveal = Math.min(1, t / 0.3)
      for (const m of [band, rim]) {
        const geo = m.geometry as THREE.BufferGeometry
        const tris = (geo.index ? geo.index.count : geo.attributes.position.count)
        const n = Math.max(3, Math.floor((tris * reveal) / 3) * 3)
        geo.setDrawRange(fromEnd ? tris - n : 0, n)
      }
      mat.opacity = (1 - t) * (style.kind === 'ring' || style.kind === 'vertical' ? 0.5 : 0.7) // the big arcs would white out the view
      edge.opacity = 1 - t * t
      holder.scale.setScalar(0.9 + t * 0.16)
    })
    // a white-hot glint along the swing and a hard light, so every blow reads even when it hits nothing
    const glint = new THREE.Vector3(pos.x + Math.sin(yaw) * range * 0.7, pos.y + 3.2, pos.z + Math.cos(yaw) * range * 0.7)
    for (let i = 0; i < (heavy ? 18 : 10); i++) this.glow.emit(glint, new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.3) * 8, (Math.random() - 0.5) * 14), 0.14, 1, 0.85, 0.55, 0.9, { drag: 4 })
    this.light(glint, 0xffd090, heavy ? 3.5 : 2.5, 0.1, 20)
    this.shake = Math.max(this.shake, heavy ? 0.3 : 0.12)
  }

  /**
   * [FRM-7] The drawn blade's trail: a ribbon swept between its base and tip over the last ~0.14 s, white-hot at the
   * blade and fading to amber, so every swing leaves its shape in the air. `on` false lets the ribbon die out.
   */
  bladeTrail(base: THREE.Vector3, tip: THREE.Vector3, on: boolean): void {
    const now = this.clock
    if (on) {
      const last = this.blade[this.blade.length - 1]
      if (!last || last.tip.distanceToSquared(tip) > 0.01) this.blade.push({ base: base.clone(), tip: tip.clone(), t: now })
    }
    while (this.blade.length && (now - this.blade[0].t > TRAIL_LIFE || this.blade.length > TRAIL_N)) this.blade.shift()
    const n = this.blade.length
    const pos = this.trailGeo.attributes.position as THREE.BufferAttribute
    const col = this.trailGeo.attributes.color as THREE.BufferAttribute
    for (let i = 0; i < n; i++) {
      const s = this.blade[i]
      const k = 1 - (now - s.t) / TRAIL_LIFE // 1 new, 0 old
      pos.setXYZ(i * 2, s.base.x, s.base.y, s.base.z)
      pos.setXYZ(i * 2 + 1, s.tip.x, s.tip.y, s.tip.z)
      const w = Math.max(0, k)
      col.setXYZ(i * 2, w * 0.6, w * 0.35, w * 0.12)
      col.setXYZ(i * 2 + 1, w * 1.6, w * (0.9 + w * 0.6), w * (0.4 + w * 0.8))
    }
    pos.needsUpdate = true
    col.needsUpdate = true
    this.trailGeo.setDrawRange(0, Math.max(0, n - 1) * 6)
    this.trailMesh.visible = n > 1
  }

  /**
   * One blow landing on a Bloom body: a white-hot flash at the contact point, sparks thrown along the swing,
   * a spray of the swarm's luminous cyan ichor that arcs and falls, and dark chitin chips. `heavy` for the finisher,
   * Rush, beams and the Break.
   */
  impact(p: Vec3, from: Vec3, heavy: boolean): void {
    const c = new THREE.Vector3(p.x, p.y, p.z)
    const away = this.away(p, from)
    const k = heavy ? 1.7 : 1
    this.flare(c, heavy ? 6 : 3.6, 0xfff2e0, heavy ? 0.14 : 0.1)
    // the cut itself: a white line of light across the body, square to the blow
    const side = new THREE.Vector3(-away.z, 0, away.x)
    for (const sgn of [-1, 1]) this.streaks.emit(c, side.clone().multiplyScalar(sgn * (heavy ? 60 : 44)), 0.09, 1, 0.95, 0.85, heavy ? 0.2 : 0.14, { grav: 0, drag: 14, stretch: 0.05 })
    // sparks along the blow
    this.streaks.fan(c, away.clone().setY(0.3), Math.round(16 * k), 30, 0.55, 1, 0.82, 0.5, 0.075, 0.3)
    // ichor: bright cyan droplets that arc out and fall
    for (let i = 0; i < 26 * k; i++) {
      const v = away.clone().multiplyScalar(4 + Math.random() * 9).add(new THREE.Vector3((Math.random() - 0.5) * 7, 3 + Math.random() * 7, (Math.random() - 0.5) * 7))
      this.ichor.emit(c, v, 0.55 + Math.random() * 0.45, 0.25, 1, 0.85, 0.32 + Math.random() * 0.3, { drag: 0.8, grav: 22 })
    }
    // a spray of ichor as scratches, thrown off the blade's edge
    this.streaks.fan(c, away.clone().setY(0.45), Math.round(10 * k), 16, 0.5, 0.25, 1, 0.85, 0.06, 0.4)
    // a lingering glowing mist of it
    for (let i = 0; i < 4 * k; i++) this.mist.emit(c, away.clone().multiplyScalar(2 + Math.random() * 3).setY(Math.random()), 0.6, 0.1, 0.45, 0.4, 1.4 * k, { drag: 3, grow: 2 })
    // chips of shell, a few of them chunks that bounce
    for (let i = 0; i < 8 * k; i++) {
      const v = away.clone().multiplyScalar(5 + Math.random() * 8).add(new THREE.Vector3((Math.random() - 0.5) * 8, 4 + Math.random() * 6, (Math.random() - 0.5) * 8))
      this.shards.emit(c, v, 0.8 + Math.random() * 0.5, 0.75, 0.72, 0.66, 0.3, { drag: 0.6, grav: 26 })
    }
    this.gibs.burst(c, away, heavy ? 4 : 2, 10, heavy ? 0.22 : 0.16, [0xd4cec2, 0x3b726c], heavy ? 2 : 1)
    this.decals.ichor(p.x + away.x * 2, p.z + away.z * 2, heavy ? 4.2 : 2.8, this.yawTo(away), heavy ? 'splat' : 'drops')
    this.light(c, 0x8ff8ff, heavy ? 60 : 30, 0.16, 14)
    this.shake = Math.max(this.shake, heavy ? 0.55 : 0.3)
  }

  /** A rifle round finding its mark: a small flare, sparks kicked back toward the gun, a puff and drops of ichor. */
  bulletHit(p: Vec3, dir: { x: number; y: number; z: number }): void {
    const c = new THREE.Vector3(p.x, p.y, p.z)
    const back = new THREE.Vector3(-dir.x, -dir.y, -dir.z)
    this.flare(c, 1.7, 0xfff0d8, 0.07)
    this.streaks.fan(c, back.clone().setY(back.y + 0.3), 5, 22, 0.7, 1, 0.8, 0.45, 0.05, 0.2)
    for (let i = 0; i < 7; i++) {
      const v = back.clone().multiplyScalar(2 + Math.random() * 5).add(new THREE.Vector3((Math.random() - 0.5) * 6, Math.random() * 5, (Math.random() - 0.5) * 6))
      this.ichor.emit(c, v, 0.4 + Math.random() * 0.3, 0.25, 1, 0.85, 0.25, { drag: 1, grav: 20 })
    }
    this.mist.emit(c, back.clone().multiplyScalar(1.5), 0.35, 0.1, 0.45, 0.4, 0.9, { drag: 3, grow: 1.5 })
    if (Math.random() < 0.2) this.gibs.emit(c, back.clone().multiplyScalar(5).setY(5), 0.1, 0xb8b2a6, 3)
    if (Math.random() < 0.15) this.decals.ichor(p.x + dir.x, p.z + dir.z, 1.6, Math.random() * 6.28, 'drops')
  }

  /** [VFX-6] The frame taking a hit: sparks and bits of plate off the armour on the side the blow came from. */
  frameHit(framePos: Vec3, at: Vec3, heavy: boolean): void {
    const out = new THREE.Vector3(at.x - framePos.x, 0, at.z - framePos.z)
    if (out.lengthSq() < 1e-6) out.set(0, 0, 1)
    out.normalize()
    const c = new THREE.Vector3(framePos.x + out.x * 1.6, framePos.y + 3.6, framePos.z + out.z * 1.6)
    this.flare(c, heavy ? 4 : 2.6, 0xffc890, 0.1)
    this.streaks.fan(c, out.clone().setY(0.5), heavy ? 22 : 12, 26, 0.7, 1, 0.66, 0.3, 0.07, 0.35)
    this.gibs.burst(c, out, heavy ? 4 : 2, 9, 0.14, [0x5a6068, 0x3c4148, 0xc9c3b4], 0)
    for (let i = 0; i < (heavy ? 5 : 2); i++) this.smoke.emit(c, out.clone().multiplyScalar(2).setY(1.5), 1 + Math.random() * 0.5, 0.16, 0.15, 0.15, 1.4, { drag: 2, grav: -2, grow: 2 })
    this.light(c, 0xff9a50, heavy ? 40 : 20, 0.14, 14)
  }

  /** [HUB-3] A welding torch on the frame in the hangar: a blue-white flare, a shower of sparks falling off it. */
  weld(p: THREE.Vector3): void {
    this.flare(p, 1.4, 0xbfe8ff, 0.12, 2.2)
    this.streaks.fan(p, new THREE.Vector3(0, -0.3, 0), 18, 9, 1.1, 1, 0.85, 0.55, 0.035, 0.7)
    this.light(p, 0x9fd8ff, 14, 0.12, 10)
  }

  /** [VFX-6] Low armour: smoke from the back pack and now and then a spark, more as the armour falls. `k` 0..1. */
  damaged(pos: Vec3, k: number, dt: number): void {
    if (Math.random() < dt * 10 * k) {
      const c = new THREE.Vector3(pos.x + (Math.random() - 0.5) * 1.6, pos.y + 4.6 + Math.random(), pos.z + (Math.random() - 0.5) * 1.6)
      this.smoke.emit(c, new THREE.Vector3((Math.random() - 0.5) * 1.5, 2.5 + Math.random() * 2, (Math.random() - 0.5) * 1.5), 1.4 + Math.random(), 0.1, 0.1, 0.1, 1.2 + k, { drag: 1, grav: -1.5, grow: 2.4 })
    }
    if (Math.random() < dt * 3 * k) this.streaks.fan(new THREE.Vector3(pos.x, pos.y + 3.5 + Math.random() * 2, pos.z), new THREE.Vector3(0, 0.6, 0), 4, 12, 1, 1, 0.7, 0.35, 0.05, 0.3)
  }

  /** [VFX-5] A badly wounded Bloom bleeds: drops of glowing ichor fall from it and now and then mark the ground. */
  drip(pos: Vec3, height: number, k: number, dt: number): void {
    if (Math.random() < dt * 7 * k) {
      const c = new THREE.Vector3(pos.x + (Math.random() - 0.5) * 1.2, pos.y + height * (0.4 + Math.random() * 0.5), pos.z + (Math.random() - 0.5) * 1.2)
      this.ichor.emit(c, new THREE.Vector3((Math.random() - 0.5) * 1.5, -1, (Math.random() - 0.5) * 1.5), 0.6, 0.25, 1, 0.85, 0.24, { drag: 0.5, grav: 16 })
    }
    if (Math.random() < dt * 0.7 * k) this.decals.ichor(pos.x, pos.z, 1.3, Math.random() * 6.28, 'drops')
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

  /** A missile going off [MSL-3]: a flare, a small fireball, sparks, smoke and a scorch where it hit low. */
  explode(p: Vec3): void {
    const c = new THREE.Vector3(p.x, p.y, p.z)
    this.flare(c, 4.2, 0xffd0a0, 0.12)
    for (let i = 0; i < 10; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).normalize().multiplyScalar(3 + Math.random() * 6)
      this.fire.emit(c, v, 0.28 + Math.random() * 0.2, 1, 0.62, 0.3, 1.5 + Math.random(), { drag: 4, grow: 1.3, alpha: 0.6 })
    }
    for (let i = 0; i < 5; i++) this.smoke.emit(c, new THREE.Vector3((Math.random() - 0.5) * 3, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 3), 1.2 + Math.random() * 0.6, 0.12, 0.11, 0.11, 2, { drag: 2, grav: -2, grow: 2 })
    this.streaks.fan(c, new THREE.Vector3(0, 0.4, 0), 14, 24, 1, 1, 0.7, 0.35, 0.06, 0.3)
    if (p.y < 2) this.decals.scorch(p.x, p.z, 3)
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
    this.streaks.fan(c, new THREE.Vector3(0, 0.2, 0), 48, 34, 1, 1, 0.82, 0.5, 0.1, 0.5) // a starburst of light
    this.light(c, 0xffd090, 60, 0.5, 40)
    this.flash = 0.4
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

  /** Live counts of the pools, for the checks [VFX-7]. */
  counts(): { streaks: number; gibs: number } { return { streaks: this.streaks.live, gibs: this.gibs.live } }

  update(dt: number): void {
    this.clock += dt
    this.glow.update(dt)
    this.smoke.update(dt)
    this.ichor.update(dt)
    this.shards.update(dt)
    this.fire.update(dt)
    this.mist.update(dt)
    this.streaks.update(dt)
    this.gibs.update(dt)
    this.decals.update(dt)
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
          else if ((o as THREE.Sprite).isSprite) (o as THREE.Sprite).material.dispose() // the sprite geometry is shared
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
    for (const p of [this.glow, this.smoke, this.fire, this.mist, this.ichor, this.shards]) p.clear()
    this.streaks.clear()
    this.gibs.clear()
    this.decals.clear()
    this.shake = 0
    this.flash = 0
  }
}
