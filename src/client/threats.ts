// [MOR-3, WEA-1, BUL-1, client] Ground warnings: the ring where each Mortar shell will land (it fills as the shell falls),
// the creep the Weavers lay, and the slam ring a Bulwark rears up for. Pooled meshes, rebuilt from the state each frame.
import * as THREE from 'three'
import type { GameState } from '../engine/types.ts'
import tuning from '../data/tuning.json' with { type: 'json' }

const ringMat = () => new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff6a2a).multiplyScalar(1.8), transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })
const fillMat = () => new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff4a1a).multiplyScalar(1.2), transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })

interface Ring { group: THREE.Group; edge: THREE.Mesh; fill: THREE.Mesh }

export class Threats {
  private rings: Ring[] = []
  private creep: THREE.InstancedMesh
  private creepGlow: THREE.InstancedMesh
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
  private v = new THREE.Vector3()
  private s = new THREE.Vector3()
  private slams: { x: number; z: number; r: number; t: number; sec: number; ring: Ring }[] = []
  private lane: THREE.Mesh // [HIV-6] the hive's charge lane while it sets itself
  private waves: THREE.Mesh[] = [] // [HIV-7] the shockwave rings

  constructor(private root: THREE.Object3D) {
    const n = tuning.weaver.creepMax * 4
    this.creep = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 28), new THREE.MeshStandardMaterial({ color: 0x2a1438, roughness: 0.35, metalness: 0.1, transparent: true, opacity: 0.82, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), n)
    this.creepGlow = new THREE.InstancedMesh(new THREE.RingGeometry(0.82, 1, 28), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xb46bff).multiplyScalar(1.4), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }), n)
    for (const im of [this.creep, this.creepGlow]) { im.count = 0; im.frustumCulled = false; root.add(im) }
    const laneGeo = new THREE.PlaneGeometry(1, 1)
    laneGeo.translate(0, 0.5, 0) // the lane runs from the hive forward
    this.lane = new THREE.Mesh(laneGeo, fillMat())
    this.lane.rotation.order = 'YXZ'
    this.lane.visible = false
    root.add(this.lane)
  }

  private wave(i: number): THREE.Mesh {
    while (this.waves.length <= i) {
      const m = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 6, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x6ff6ff).multiplyScalar(2), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))
      m.rotation.x = Math.PI / 2
      this.root.add(m)
      this.waves.push(m)
    }
    return this.waves[i]
  }

  private ring(i: number): Ring {
    while (this.rings.length <= i) {
      const group = new THREE.Group()
      const edge = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 48), ringMat())
      const fill = new THREE.Mesh(new THREE.CircleGeometry(1, 48), fillMat())
      edge.rotation.x = fill.rotation.x = -Math.PI / 2
      group.add(edge, fill)
      group.visible = false
      this.root.add(group)
      this.rings.push({ group, edge, fill })
    }
    return this.rings[i]
  }

  /** A Bulwark's slam tell: a ring that fills over the wind-up. */
  slam(at: { x: number; z: number }, radius: number, sec: number): void {
    const ring = new THREE.Group()
    const edge = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 48), ringMat())
    const fill = new THREE.Mesh(new THREE.CircleGeometry(1, 48), fillMat())
    edge.rotation.x = fill.rotation.x = -Math.PI / 2
    ring.add(edge, fill)
    this.root.add(ring)
    this.slams.push({ x: at.x, z: at.z, r: radius, t: 0, sec, ring: { group: ring, edge, fill } })
  }

  update(s: GameState, dt: number, time: number): void {
    // shells: the ring at the aim point, the fill grows as the shell comes down
    let n = 0
    for (const p of s.projectiles) {
      if (p.kind !== 'shell' || !p.aim) continue
      const r = this.ring(n++)
      r.group.visible = true
      r.group.position.set(p.aim.x, 0.08, p.aim.z)
      r.group.scale.setScalar(p.radius)
      const left = Math.max(0, p.life - 1) // life = flight + 1
      const k = 1 - Math.min(1, left / tuning.mortar.flightSec)
      r.fill.scale.setScalar(Math.max(0.02, k))
      ;(r.edge.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.45 * Math.abs(Math.sin(time * (6 + k * 14)))
      ;(r.fill.material as THREE.MeshBasicMaterial).opacity = 0.18 + k * 0.3
    }
    for (let i = n; i < this.rings.length; i++) this.rings[i].group.visible = false
    // slam tells
    for (const sl of this.slams) {
      sl.t += dt
      const k = Math.min(1, sl.t / sl.sec)
      sl.ring.group.position.set(sl.x, 0.09, sl.z)
      sl.ring.group.scale.setScalar(sl.r)
      sl.ring.fill.scale.setScalar(Math.max(0.02, k))
      ;(sl.ring.edge.material as THREE.MeshBasicMaterial).opacity = 0.9
    }
    for (const sl of this.slams.filter((x) => x.t >= x.sec + 0.05)) { this.root.remove(sl.ring.group); sl.ring.edge.geometry.dispose(); sl.ring.fill.geometry.dispose() }
    this.slams = this.slams.filter((x) => x.t < x.sec + 0.05)
    // [HIV-6] the charge lane: from the hive to the wall, as wide as the hive, brightening as it sets
    const hive = s.enemies.find((e) => e.kind === 'hive' && e.mode === 'pounce')
    this.lane.visible = !!hive
    if (hive) {
      const k = Math.min(1, hive.t / tuning.hive.chargeWarn)
      this.lane.position.set(hive.pos.x, 0.1, hive.pos.z)
      this.lane.rotation.set(-Math.PI / 2, hive.facing, 0)
      this.lane.scale.set(hive.radius * 2, tuning.hive.chargeSpeed * tuning.hive.chargeSec, 1)
      ;(this.lane.material as THREE.MeshBasicMaterial).opacity = 0.15 + k * 0.4 + Math.abs(Math.sin(time * (8 + k * 16))) * 0.15
    }
    // [HIV-7] shockwave rings: a bright band low on the ground, fading as they spread
    let w = 0
    for (const p of s.projectiles) {
      if (p.kind !== 'wave') continue
      const m = this.wave(w++)
      m.visible = true
      m.position.set(p.pos.x, 0.6, p.pos.z)
      m.scale.set(p.radius, p.radius, tuning.hive.waveWidth * 22)
      ;(m.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.6 * Math.min(1, p.life / 0.6)
    }
    for (let i = w; i < this.waves.length; i++) this.waves[i].visible = false
    // creep
    let c = 0
    for (const k of s.creep) {
      if (c >= this.creep.instanceMatrix.count) break
      const grow = Math.min(1, (tuning.weaver.creepLife - k.life) * 3 + 0.2) * Math.min(1, k.life / 1.2)
      this.v.set(k.x, 0.04 + (c % 7) * 0.004, k.z)
      this.s.setScalar(k.r * Math.max(0.05, grow))
      this.m.compose(this.v, this.q, this.s)
      this.creep.setMatrixAt(c, this.m)
      this.creepGlow.setMatrixAt(c, this.m)
      c++
    }
    this.creep.count = c
    this.creepGlow.count = c
    this.creep.instanceMatrix.needsUpdate = true
    this.creepGlow.instanceMatrix.needsUpdate = true
  }

  clear(): void {
    for (const r of this.rings) r.group.visible = false
    for (const sl of this.slams) this.root.remove(sl.ring.group)
    this.slams = []
    this.creep.count = 0
    this.creepGlow.count = 0
    this.lane.visible = false
    for (const m of this.waves) m.visible = false
  }
}
