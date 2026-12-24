// [VFX] The building blocks behind every hit (spec section 22): spark streaks stretched along their flight, chunks that
// tumble, bounce and sink, ground splats and scorch marks that fade, and the textures for flares and cloud puffs.
// Each pool is one draw call with a fixed size, so a busy fight never adds draw calls or recompiles a shader.
import * as THREE from 'three'

// ---------------------------------------------------------------- textures (drawn once, on a canvas)
const cache = new Map<string, THREE.Texture>()
function canvasTex(key: string, size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): THREE.Texture {
  const hit = cache.get(key)
  if (hit) return hit
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  draw(g, size)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  cache.set(key, t)
  return t
}
const rnd = (() => { let s = 1234567; return () => ((s = (s * 16807) % 2147483647) / 2147483647) })()

/** A white-hot impact flare: a bright core, a soft halo and six thin spikes. */
export const flareTexture = () => canvasTex('flare', 128, (g, s) => {
  const h = s / 2
  const halo = g.createRadialGradient(h, h, 0, h, h, h)
  halo.addColorStop(0, 'rgba(255,255,255,1)')
  halo.addColorStop(0.12, 'rgba(255,250,235,0.95)')
  halo.addColorStop(0.35, 'rgba(255,220,170,0.28)')
  halo.addColorStop(1, 'rgba(255,200,140,0)')
  g.fillStyle = halo
  g.fillRect(0, 0, s, s)
  g.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3
    const len = h * (i % 2 ? 0.62 : 0.98)
    g.save()
    g.translate(h, h)
    g.rotate(a)
    const sp = g.createLinearGradient(0, 0, len, 0)
    sp.addColorStop(0, 'rgba(255,255,255,0.9)')
    sp.addColorStop(1, 'rgba(255,230,190,0)')
    g.fillStyle = sp
    g.beginPath()
    g.moveTo(0, -s * 0.018)
    g.lineTo(len, 0)
    g.lineTo(0, s * 0.018)
    g.closePath()
    g.fill()
    g.restore()
  }
})

/** Four lumpy cloud puffs in a 2 x 2 atlas: overlapping soft blobs with ragged edges, white so a tint colours them. */
export const puffTexture = () => canvasTex('puff', 256, (g, s) => {
  const q = s / 2
  for (let k = 0; k < 4; k++) {
    const ox = (k % 2) * q, oy = Math.floor(k / 2) * q
    g.save()
    g.beginPath()
    g.rect(ox, oy, q, q)
    g.clip()
    for (let i = 0; i < 16; i++) {
      const a = rnd() * Math.PI * 2, d = rnd() * q * 0.22
      const x = ox + q / 2 + Math.cos(a) * d, y = oy + q / 2 + Math.sin(a) * d
      const r = q * (0.16 + rnd() * 0.2)
      const gr = g.createRadialGradient(x, y, 0, x, y, r)
      gr.addColorStop(0, `rgba(255,255,255,${0.34 + rnd() * 0.2})`)
      gr.addColorStop(0.6, 'rgba(255,255,255,0.12)')
      gr.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = gr
      g.beginPath()
      g.arc(x, y, r, 0, Math.PI * 2)
      g.fill()
    }
    g.restore()
  }
})

/** The ground marks in a 2 x 2 atlas: an ichor splat, a scorch, a spray of droplets and a burnt crater ring. */
export const decalTexture = () => canvasTex('decals', 512, (g, s) => {
  const q = s / 2
  const blot = (x: number, y: number, r: number, a: number) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r)
    gr.addColorStop(0, `rgba(255,255,255,${a})`)
    gr.addColorStop(0.7, `rgba(255,255,255,${a * 0.8})`)
    gr.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gr
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.fill()
  }
  // 0: splat: a pool with a spray thrown to one side (+x)
  blot(q * 0.45, q * 0.5, q * 0.2, 0.95)
  for (let i = 0; i < 22; i++) {
    const a = (rnd() - 0.5) * 1.6, d = q * (0.12 + rnd() * 0.32)
    blot(q * 0.45 + Math.cos(a) * d, q * 0.5 + Math.sin(a) * d, q * (0.015 + rnd() * 0.05), 0.9)
  }
  for (let i = 0; i < 8; i++) { const a = rnd() * 6.28; blot(q * 0.45 + Math.cos(a) * q * 0.17, q * 0.5 + Math.sin(a) * q * 0.17, q * 0.08, 0.8) }
  // 1: scorch: a dark soft star
  for (let i = 0; i < 30; i++) {
    const a = rnd() * 6.28, d = rnd() * q * 0.25
    blot(q * 1.5 + Math.cos(a) * d, q * 0.5 + Math.sin(a) * d, q * (0.08 + rnd() * 0.12), 0.35)
  }
  for (let i = 0; i < 12; i++) {
    const a = rnd() * 6.28
    g.save(); g.translate(q * 1.5, q * 0.5); g.rotate(a)
    const sp = g.createLinearGradient(0, 0, q * 0.46, 0)
    sp.addColorStop(0, 'rgba(255,255,255,0.55)'); sp.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = sp; g.beginPath(); g.moveTo(0, -q * 0.03); g.lineTo(q * 0.46, 0); g.lineTo(0, q * 0.03); g.fill(); g.restore()
  }
  // 2: droplets: a scatter of small spots
  for (let i = 0; i < 40; i++) blot(q * 0.5 + (rnd() - 0.5) * q * 0.8, q * 1.5 + (rnd() - 0.5) * q * 0.8, q * (0.01 + rnd() * 0.035), 0.9)
  // 3: crater ring: a burnt rim round a lighter centre
  g.save(); g.beginPath(); g.rect(q, q, q, q); g.clip()
  const ring = g.createRadialGradient(q * 1.5, q * 1.5, q * 0.05, q * 1.5, q * 1.5, q * 0.48)
  ring.addColorStop(0, 'rgba(255,255,255,0.45)'); ring.addColorStop(0.55, 'rgba(255,255,255,0.95)'); ring.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = ring; g.fillRect(q, q, q, q)
  g.restore()
})

// ---------------------------------------------------------------- streaks
const STREAKS = 1600
/**
 * Sparks drawn as thin ribbons from where a spark is to where it was a moment ago, turned to face the camera, so a
 * fast spark reads as a scratch of light rather than a dot. Hot white at the head, the given colour along the tail.
 */
export class Streaks {
  mesh: THREE.Mesh
  private head: THREE.InstancedBufferAttribute
  private tail: THREE.InstancedBufferAttribute
  private colour: THREE.InstancedBufferAttribute
  private width: THREE.InstancedBufferAttribute
  private geo: THREE.InstancedBufferGeometry
  private p = new Float32Array(STREAKS * 3)
  private v = new Float32Array(STREAKS * 3)
  private c = new Float32Array(STREAKS * 3)
  private w = new Float32Array(STREAKS)
  private life = new Float32Array(STREAKS)
  private max = new Float32Array(STREAKS)
  private grav = new Float32Array(STREAKS)
  private drag = new Float32Array(STREAKS)
  private stretch = new Float32Array(STREAKS)
  private next = 0

  constructor() {
    const g = new THREE.InstancedBufferGeometry()
    // corner.x: 0 head .. 1 tail; corner.y: -1 .. 1 across
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0], 3))
    g.setIndex([0, 2, 1, 1, 2, 3])
    this.head = new THREE.InstancedBufferAttribute(new Float32Array(STREAKS * 3), 3).setUsage(THREE.DynamicDrawUsage)
    this.tail = new THREE.InstancedBufferAttribute(new Float32Array(STREAKS * 3), 3).setUsage(THREE.DynamicDrawUsage)
    this.colour = new THREE.InstancedBufferAttribute(new Float32Array(STREAKS * 4), 4).setUsage(THREE.DynamicDrawUsage)
    this.width = new THREE.InstancedBufferAttribute(new Float32Array(STREAKS), 1).setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('iHead', this.head)
    g.setAttribute('iTail', this.tail)
    g.setAttribute('iColor', this.colour)
    g.setAttribute('iWidth', this.width)
    g.instanceCount = 0
    this.geo = g
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: `attribute vec3 iHead; attribute vec3 iTail; attribute vec4 iColor; attribute float iWidth;
        varying vec4 vc; varying vec2 vq;
        void main(){
          vec3 p = mix(iHead, iTail, position.x);
          vec3 d = iTail - iHead + vec3(0.0, 1e-4, 0.0);
          vec3 toCam = normalize(cameraPosition - p);
          vec3 side = normalize(cross(d, toCam));
          p += side * position.y * iWidth * (1.0 - position.x * 0.75);
          vc = iColor; vq = position.xy;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `varying vec4 vc; varying vec2 vq;
        void main(){
          float across = 1.0 - abs(vq.y);
          float hot = 1.0 - vq.x;
          vec3 col = mix(vc.rgb, vec3(1.6, 1.5, 1.35), hot * hot * 0.7);
          gl_FragColor = vec4(col, vc.a * across * across * (0.35 + 0.65 * hot));
        }`,
    })
    this.mesh = new THREE.Mesh(g, m)
    this.mesh.frustumCulled = false
  }

  /** One spark at `p` flying at `v` m/s. `stretch` is the seconds of flight the tail shows. */
  emit(p: THREE.Vector3, v: THREE.Vector3, life: number, r: number, g: number, b: number, width: number, opts: { grav?: number; drag?: number; stretch?: number } = {}): void {
    const i = this.next
    this.next = (this.next + 1) % STREAKS
    this.p[i * 3] = p.x; this.p[i * 3 + 1] = p.y; this.p[i * 3 + 2] = p.z
    this.v[i * 3] = v.x; this.v[i * 3 + 1] = v.y; this.v[i * 3 + 2] = v.z
    this.c[i * 3] = r; this.c[i * 3 + 1] = g; this.c[i * 3 + 2] = b
    this.w[i] = width
    this.life[i] = this.max[i] = life
    this.grav[i] = opts.grav ?? 24
    this.drag[i] = opts.drag ?? 2.2
    this.stretch[i] = opts.stretch ?? 0.035
  }

  /** A fan of sparks thrown along `dir` (unit), `spread` 0 tight .. 1 wide. */
  fan(at: THREE.Vector3, dir: THREE.Vector3, n: number, speed: number, spread: number, r: number, g: number, b: number, width = 0.07, life = 0.32): void {
    const v = new THREE.Vector3()
    for (let i = 0; i < n; i++) {
      v.set(Math.random() - 0.5, Math.random() - 0.35, Math.random() - 0.5).multiplyScalar(2 * spread).add(dir).normalize()
      v.multiplyScalar(speed * (0.45 + Math.random() * 0.8))
      this.emit(at, v, life * (0.6 + Math.random() * 0.7), r, g, b, width * (0.6 + Math.random() * 0.8))
    }
  }

  update(dt: number): void {
    let n = 0
    const H = this.head.array as Float32Array, T = this.tail.array as Float32Array
    const C = this.colour.array as Float32Array, W = this.width.array as Float32Array
    for (let i = 0; i < STREAKS; i++) {
      if (this.life[i] <= 0) continue
      this.life[i] -= dt
      if (this.life[i] <= 0) continue
      const k = Math.exp(-this.drag[i] * dt)
      const o = i * 3
      this.v[o] *= k
      this.v[o + 1] = this.v[o + 1] * k - this.grav[i] * dt
      this.v[o + 2] *= k
      this.p[o] += this.v[o] * dt
      this.p[o + 1] += this.v[o + 1] * dt
      this.p[o + 2] += this.v[o + 2] * dt
      if (this.p[o + 1] < 0.05) { this.p[o + 1] = 0.05; this.v[o + 1] *= -0.3; this.v[o] *= 0.6; this.v[o + 2] *= 0.6 } // skips off the ground
      const s = this.stretch[i]
      H[n * 3] = this.p[o]; H[n * 3 + 1] = this.p[o + 1]; H[n * 3 + 2] = this.p[o + 2]
      T[n * 3] = this.p[o] - this.v[o] * s; T[n * 3 + 1] = this.p[o + 1] - this.v[o + 1] * s; T[n * 3 + 2] = this.p[o + 2] - this.v[o + 2] * s
      const t = this.life[i] / this.max[i]
      C[n * 4] = this.c[o]; C[n * 4 + 1] = this.c[o + 1] * (0.5 + 0.5 * t); C[n * 4 + 2] = this.c[o + 2] * t; C[n * 4 + 3] = Math.min(1, t * 1.6)
      W[n] = this.w[i]
      n++
    }
    this.geo.instanceCount = n
    this.head.needsUpdate = this.tail.needsUpdate = this.colour.needsUpdate = this.width.needsUpdate = true
    this.head.addUpdateRange(0, n * 3); this.tail.addUpdateRange(0, n * 3); this.colour.addUpdateRange(0, n * 4); this.width.addUpdateRange(0, n)
  }

  get live(): number { return this.geo.instanceCount }
  clear(): void { this.life.fill(0); this.geo.instanceCount = 0 }
}

// ---------------------------------------------------------------- gibs
const GIBS = 260
/**
 * Chunks of chitin or plate that tumble out of a kill, bounce twice, lie still for a few seconds and sink away.
 * One instanced mesh; each chunk carries its own tint so cyan-veined chitin, pale shell and dark iron mix.
 */
export class Gibs {
  mesh: THREE.InstancedMesh
  private p = new Float32Array(GIBS * 3)
  private v = new Float32Array(GIBS * 3)
  private s = new Float32Array(GIBS * 3)
  private axis = new Float32Array(GIBS * 3)
  private spin = new Float32Array(GIBS)
  private ang = new Float32Array(GIBS)
  private life = new Float32Array(GIBS)
  private max = new Float32Array(GIBS)
  private trail = new Uint8Array(GIBS)
  private next = 0
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private ax = new THREE.Vector3()
  private pos = new THREE.Vector3()
  private sc = new THREE.Vector3()
  private col = new THREE.Color()
  /** Called for chunks still flying with a trail, so the owner can drip ichor behind them. */
  onTrail: ((p: THREE.Vector3) => void) | null = null

  constructor() {
    const geo = new THREE.DodecahedronGeometry(1, 0)
    geo.scale(1, 0.55, 0.8)
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0.2, emissive: 0x0b2a27, emissiveIntensity: 1 })
    this.mesh = new THREE.InstancedMesh(geo, mat, GIBS)
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.count = 0
    this.mesh.castShadow = true
    this.mesh.frustumCulled = false
    for (let i = 0; i < GIBS; i++) this.mesh.setColorAt(i, this.col.setRGB(1, 1, 1))
  }

  emit(at: THREE.Vector3, v: THREE.Vector3, size: number, colour: number, life = 4.5, trail = false): void {
    const i = this.next
    this.next = (this.next + 1) % GIBS
    this.p.set([at.x, at.y, at.z], i * 3)
    this.v.set([v.x, v.y, v.z], i * 3)
    this.s.set([size * (0.7 + Math.random() * 0.6), size * (0.7 + Math.random() * 0.6), size * (0.7 + Math.random() * 0.6)], i * 3)
    this.ax.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize()
    this.axis.set([this.ax.x, this.ax.y, this.ax.z], i * 3)
    this.spin[i] = (Math.random() < 0.5 ? -1 : 1) * (6 + Math.random() * 14)
    this.ang[i] = Math.random() * 6.28
    this.life[i] = this.max[i] = life * (0.8 + Math.random() * 0.4)
    this.trail[i] = trail ? 1 : 0
    this.col.setHex(colour)
    this.mesh.setColorAt(i, this.col)
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }

  /** A shower of `n` chunks out of `at`, thrown away from `from` and up. */
  burst(at: THREE.Vector3, away: THREE.Vector3, n: number, speed: number, size: number, colours: number[], trail: number): void {
    const v = new THREE.Vector3()
    for (let i = 0; i < n; i++) {
      v.set(Math.random() - 0.5, 0, Math.random() - 0.5).multiplyScalar(1.4).addScaledVector(away, 0.9)
      v.y = 0.6 + Math.random() * 1.1
      v.normalize().multiplyScalar(speed * (0.5 + Math.random() * 0.8))
      this.emit(at, v, size * (0.5 + Math.random() * 0.9), colours[i % colours.length], 4.5, i < trail)
    }
  }

  update(dt: number): void {
    let top = 0
    for (let i = 0; i < GIBS; i++) {
      if (this.life[i] <= 0) { this.m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this.m); continue }
      top = i + 1
      this.life[i] -= dt
      const o = i * 3
      const r = this.s[o + 1] * 0.55
      const flying = this.p[o + 1] > r + 0.02 || Math.abs(this.v[o + 1]) > 0.5
      if (flying) {
        this.v[o + 1] -= 30 * dt
        this.p[o] += this.v[o] * dt; this.p[o + 1] += this.v[o + 1] * dt; this.p[o + 2] += this.v[o + 2] * dt
        this.ang[i] += this.spin[i] * dt
        if (this.p[o + 1] < r) { // bounce: lose most of the drop and some of the run
          this.p[o + 1] = r
          this.v[o + 1] = Math.abs(this.v[o + 1]) > 3 ? -this.v[o + 1] * 0.32 : 0
          this.v[o] *= 0.55; this.v[o + 2] *= 0.55
          this.spin[i] *= 0.5
        }
        if (this.trail[i] && this.onTrail && Math.random() < 0.45) { this.pos.set(this.p[o], this.p[o + 1], this.p[o + 2]); this.onTrail(this.pos) }
      } else {
        this.v[o] *= Math.exp(-8 * dt); this.v[o + 2] *= Math.exp(-8 * dt)
        this.p[o] += this.v[o] * dt; this.p[o + 2] += this.v[o + 2] * dt
      }
      const sink = this.life[i] < 1.2 ? (1.2 - this.life[i]) / 1.2 : 0 // the last second it settles into the ground
      this.pos.set(this.p[o], this.p[o + 1] - sink * r * 2.2, this.p[o + 2])
      this.ax.set(this.axis[o], this.axis[o + 1], this.axis[o + 2])
      this.q.setFromAxisAngle(this.ax, this.ang[i])
      this.sc.set(this.s[o], this.s[o + 1], this.s[o + 2])
      this.m.compose(this.pos, this.q, this.sc)
      this.mesh.setMatrixAt(i, this.m)
    }
    this.mesh.count = top
    this.mesh.instanceMatrix.needsUpdate = true
  }

  get live(): number { let n = 0; for (let i = 0; i < GIBS; i++) if (this.life[i] > 0) n++; return n }
  clear(): void { this.life.fill(0); this.mesh.count = 0 }
}

// ---------------------------------------------------------------- decals
export type DecalKind = 'splat' | 'scorch' | 'drops' | 'crater'
const TILE: Record<DecalKind, [number, number]> = { splat: [0, 0.5], scorch: [0.5, 0.5], drops: [0, 0], crater: [0.5, 0] }
/**
 * Marks on the ground, in two pools: dark ones drawn over the floor (scorches, craters, the dried ichor) and glowing
 * ones added on top (fresh ichor that glows cyan, then dulls). Each lasts `life` seconds and fades out over its last
 * quarter; when a pool is full the oldest mark goes first.
 */
class DecalPool {
  mesh: THREE.InstancedMesh
  private alpha: THREE.InstancedBufferAttribute
  private tile: THREE.InstancedBufferAttribute
  private life: Float32Array
  private max: Float32Array
  private peak: Float32Array
  private glowFor: Float32Array
  private next = 0
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private up = new THREE.Vector3(0, 1, 0)
  constructor(private n: number, additive: boolean, colour: number, private y: number) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    this.alpha = new THREE.InstancedBufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage)
    this.tile = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2)
    geo.setAttribute('iAlpha', this.alpha)
    geo.setAttribute('iTile', this.tile)
    const mat = new THREE.MeshBasicMaterial({
      color: colour, map: decalTexture(), transparent: true, depthWrite: false, fog: !additive,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    })
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float iAlpha; attribute vec2 iTile; varying float vIA;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vMapUv * 0.5 + iTile; vIA = iAlpha;')
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vIA;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vIA;')
    }
    this.mesh = new THREE.InstancedMesh(geo, mat, n)
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2
    this.mesh.count = 0
    this.life = new Float32Array(n)
    this.max = new Float32Array(n)
    this.peak = new Float32Array(n)
    this.glowFor = new Float32Array(n)
  }
  add(x: number, z: number, size: number, yaw: number, kind: DecalKind, peak: number, life: number, glowFor = 0): void {
    const i = this.next
    this.next = (this.next + 1) % this.n
    this.q.setFromAxisAngle(this.up, yaw)
    this.m.compose(new THREE.Vector3(x, this.y + i * 0.0004, z), this.q, new THREE.Vector3(size, 1, size))
    this.mesh.setMatrixAt(i, this.m)
    this.mesh.instanceMatrix.needsUpdate = true
    const [u, v] = TILE[kind]
    this.tile.setXY(i, u, v)
    this.tile.needsUpdate = true
    this.life[i] = this.max[i] = life
    this.peak[i] = peak
    this.glowFor[i] = glowFor
    this.mesh.count = Math.max(this.mesh.count, i + 1)
  }
  update(dt: number): void {
    const A = this.alpha.array as Float32Array
    for (let i = 0; i < this.mesh.count; i++) {
      if (this.life[i] <= 0) { A[i] = 0; continue }
      this.life[i] -= dt
      const age = this.max[i] - this.life[i]
      const fade = Math.min(1, this.life[i] / (this.max[i] * 0.25))
      const glow = this.glowFor[i] > 0 ? 0.25 + 0.75 * Math.max(0, 1 - age / this.glowFor[i]) : 1 // fresh ichor glows, then dulls
      const grow = Math.min(1, 0.55 + age * 6) // a splat spreads in its first moments
      A[i] = Math.max(0, this.peak[i] * fade * glow * grow)
    }
    this.alpha.needsUpdate = true
  }
  clear(): void { this.life.fill(0); (this.alpha.array as Float32Array).fill(0); this.alpha.needsUpdate = true; this.mesh.count = 0 }
}

export class Decals {
  root = new THREE.Group()
  private dark = new DecalPool(90, false, 0x0b0a0a, 0.045)
  private glow = new DecalPool(110, true, 0x3ff0dc, 0.05)
  constructor() { this.root.add(this.dark.mesh, this.glow.mesh) }
  /** Bloom ichor on the ground: a dark stain under a cyan glow that fades over ~4 s. */
  ichor(x: number, z: number, size: number, yaw: number, kind: 'splat' | 'drops' = 'splat'): void {
    this.dark.add(x, z, size, yaw, kind, 0.55, 22)
    this.glow.add(x, z, size * 0.96, yaw, kind, 0.9, 16, 4)
  }
  /** A blast mark: soot and a crater ring. */
  scorch(x: number, z: number, size: number): void {
    const yaw = Math.random() * 6.28
    this.dark.add(x, z, size, yaw, 'scorch', 0.82, 26)
    if (size > 3) this.dark.add(x, z, size * 0.55, yaw + 1, 'crater', 0.5, 26)
  }
  update(dt: number): void { this.dark.update(dt); this.glow.update(dt) }
  clear(): void { this.dark.clear(); this.glow.clear() }
}
