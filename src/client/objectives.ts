// D30 story mode: what the objectives look like in the world [LVL-9]. Allies (relay mast, evac convoy, a downed crew,
// the rescue lifter, the engineer walker, the siege bore), charge pads with their plant progress, beacons over a place
// to reach, the exit ring, side-objective items and crews. Every position comes from the engine state; nothing here
// decides anything.
import * as THREE from 'three'
import type { Ally, AllyKind, GameState, LevelDef, StepDef } from '../engine/types.ts'
import { curStep } from '../engine/story.ts'

const M = {
  hull: new THREE.MeshStandardMaterial({ color: 0x7c8590, roughness: 0.55, metalness: 0.45 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x2c3036, roughness: 0.7, metalness: 0.4 }),
  olive: new THREE.MeshStandardMaterial({ color: 0x5d6448, roughness: 0.7, metalness: 0.25 }),
  white: new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.5, metalness: 0.2 }),
  amber: new THREE.MeshStandardMaterial({ color: 0xc8862c, roughness: 0.5, metalness: 0.3 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x223040, roughness: 0.15, metalness: 0.6, emissive: 0x406080, emissiveIntensity: 0.4 }),
  lamp: new THREE.MeshBasicMaterial({ color: 0xffd8a0 }),
  red: new THREE.MeshBasicMaterial({ color: 0xff4a3a }),
  tread: new THREE.MeshStandardMaterial({ color: 0x1c1e20, roughness: 0.9, metalness: 0.3 }),
}
const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; return o }
const cyl = (r0: number, r1: number, h: number, m: THREE.Material, x = 0, y = 0, z = 0, seg = 12) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, seg), m); o.position.set(x, y, z); o.castShadow = true; return o }

interface AllyView { kind: AllyKind; group: THREE.Group; spin: THREE.Object3D[]; blink: THREE.Object3D[]; last: THREE.Vector3; heading: number; gone: number; hurt: number }

function relay(): AllyView {
  const g = new THREE.Group()
  g.add(box(3.4, 1.6, 3.4, M.dark, 0, 0.8, 0), box(2.4, 1.2, 1.6, M.olive, 0, 2.2, 0))
  const blink: THREE.Object3D[] = []
  for (let i = 0; i < 4; i++) { // the lattice mast
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4
    const leg = cyl(0.12, 0.18, 16, M.hull, Math.cos(a) * 0.9, 9, Math.sin(a) * 0.9, 6)
    leg.rotation.z = Math.cos(a) * 0.05; leg.rotation.x = -Math.sin(a) * 0.05
    g.add(leg)
  }
  for (let y = 3; y < 17; y += 2.2) g.add(box(1.9 - y * 0.05, 0.12, 1.9 - y * 0.05, M.hull, 0, y, 0))
  const dish = new THREE.Mesh(new THREE.SphereGeometry(1.6, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.35), M.white)
  dish.position.set(0, 15.5, 0.6); dish.rotation.x = -1.1
  g.add(dish)
  const spin = new THREE.Group(); spin.position.y = 17.2
  spin.add(box(3.6, 0.15, 0.3, M.hull))
  g.add(spin)
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), M.red); top.position.y = 17.8; g.add(top); blink.push(top)
  return { kind: 'relay', group: g, spin: [spin], blink, last: new THREE.Vector3(), heading: 0, gone: 0, hurt: 0 }
}

function carrier(): AllyView {
  const g = new THREE.Group()
  const spin: THREE.Object3D[] = []
  g.add(box(3, 1.2, 9.4, M.dark, 0, 1.0, 0)) // chassis
  g.add(box(2.9, 2.0, 2.6, M.olive, 0, 2.4, 3.2)) // cab
  g.add(box(2.6, 0.9, 0.08, M.glass, 0, 2.9, 4.52))
  g.add(box(3.1, 2.9, 6.2, M.olive, 0, 3.0, -1.4)) // the passenger box
  for (let i = 0; i < 6; i++) g.add(box(0.06, 0.5, 0.9, M.glass, i < 3 ? 1.56 : -1.56, 3.3, -3.6 + (i % 3) * 2.2))
  g.add(box(3.2, 0.25, 6.4, M.amber, 0, 4.55, -1.4)) // evac stripe on the roof
  for (const s of [-1, 1]) for (const zz of [-3.4, -0.8, 3.1]) {
    const w = cyl(0.8, 0.8, 0.6, M.tread, s * 1.55, 0.8, zz, 14); w.rotation.z = Math.PI / 2; g.add(w); spin.push(w)
  }
  for (const s of [-1, 1]) g.add(box(0.45, 0.3, 0.1, M.lamp, s * 1.0, 1.9, 4.75))
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), M.lamp); beacon.position.set(0, 3.65, 3.2); g.add(beacon)
  return { kind: 'carrier', group: g, spin, blink: [beacon], last: new THREE.Vector3(), heading: 0, gone: 0, hurt: 0 }
}

function shelter(): AllyView { // a downed dropship, nose in the dirt, its crew dug in round it
  const g = new THREE.Group()
  const hull = new THREE.Group()
  hull.add(box(3.4, 2.6, 10, M.white, 0, 1.4, 0), box(2.6, 1.6, 2.4, M.glass, 0, 2.2, 4.6))
  for (const s of [-1, 1]) { const w = box(5.5, 0.3, 3, M.white, s * 4, 1.6, -1); w.rotation.z = s * 0.25; hull.add(w) }
  hull.add(box(3.5, 0.4, 2, M.amber, 0, 2.8, -2))
  hull.rotation.set(0.12, 0.4, 0.18)
  g.add(hull)
  for (let i = 0; i < 5; i++) { // the crew
    const a = -0.6 + i * 0.5
    const p = new THREE.Group()
    p.add(cyl(0.28, 0.3, 1.2, M.olive, 0, 0.6, 0, 8))
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), M.white); head.position.y = 1.4; p.add(head)
    p.position.set(Math.cos(a) * 5.2, 0, Math.sin(a) * 5.2 + 2)
    g.add(p)
  }
  const flare = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), M.red); flare.position.set(-3, 0.3, 4); g.add(flare)
  return { kind: 'shelter', group: g, spin: [], blink: [flare], last: new THREE.Vector3(), heading: 0, gone: 0, hurt: 0 }
}

function lifter(): AllyView {
  const g = new THREE.Group()
  const spin: THREE.Object3D[] = []
  g.add(box(4, 2.6, 7, M.hull, 0, 2.6, 0), box(3, 1.4, 1.6, M.glass, 0, 3.2, 3.6))
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const pod = cyl(0.9, 0.9, 1.4, M.dark, sx * 3.2, 2.4, sz * 2.4, 12)
    g.add(pod)
    const fan = box(1.5, 0.08, 0.2, M.hull, sx * 3.2, 3.2, sz * 2.4); g.add(fan); spin.push(fan)
  }
  for (const s of [-1, 1]) g.add(box(0.3, 1.3, 0.3, M.dark, s * 1.4, 0.65, 2), box(0.3, 1.3, 0.3, M.dark, s * 1.4, 0.65, -2))
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), M.red); lamp.position.set(0, 4.1, -2); g.add(lamp)
  return { kind: 'lifter', group: g, spin, blink: [lamp], last: new THREE.Vector3(), heading: 0, gone: 0, hurt: 0 }
}

function walker(): AllyView {
  const g = new THREE.Group()
  const spin: THREE.Object3D[] = []
  const body = new THREE.Group(); body.position.y = 3.4
  body.add(box(3.2, 1.6, 4.2, M.amber), box(2.2, 1.0, 1.4, M.glass, 0, 0.5, 1.9))
  const arm = new THREE.Group(); arm.position.set(1.2, 0.8, -1)
  const boom = box(0.4, 0.4, 5, M.dark, 0, 0, 2.2); boom.rotation.x = -0.5; arm.add(boom)
  body.add(arm)
  g.add(body)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(sx * 1.6, 3.2, sz * 1.8)
    const up = box(0.5, 2.2, 0.5, M.dark, sx * 0.6, -0.6, 0); up.rotation.z = sx * 0.7; leg.add(up)
    const lo = box(0.4, 2.6, 0.4, M.hull, sx * 1.5, -2.1, 0); leg.add(lo)
    g.add(leg); spin.push(leg)
  }
  return { kind: 'walker', group: g, spin, blink: [], last: new THREE.Vector3(), heading: 0, gone: 0, hurt: 0 }
}

function bore(): AllyView {
  const g = new THREE.Group()
  g.add(box(4.2, 2.2, 8, M.olive, 0, 1.8, -0.5))
  for (const s of [-1, 1]) g.add(box(1.1, 1.4, 8.6, M.tread, s * 2.4, 0.7, -0.5))
  g.add(box(3.4, 1.4, 2, M.dark, 0, 3.4, -2.6))
  const drill = new THREE.Group(); drill.position.set(0, 2.2, 4)
  const cone = new THREE.Mesh(new THREE.ConeGeometry(2.0, 4.5, 14), M.hull); cone.rotation.x = Math.PI / 2; cone.position.z = 2.2; cone.castShadow = true
  drill.add(cone)
  for (let i = 0; i < 5; i++) { const f = box(0.2, 0.5, 4, M.amber, Math.cos(i * 1.256) * 1.2, Math.sin(i * 1.256) * 1.2, 1.8); f.rotation.z = i * 1.256; drill.add(f) }
  g.add(drill)
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), M.lamp); lamp.position.set(0, 4.3, -2.6); g.add(lamp)
  return { kind: 'bore', group: g, spin: [drill], blink: [lamp], last: new THREE.Vector3(), heading: 0, gone: 0, hurt: 0 }
}

const MAKE: Record<AllyKind, () => AllyView> = { relay, carrier, shelter, lifter, walker, bore }

function ring(r: number, w: number, colour: number, opacity = 0.75): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.RingGeometry(r - w, r, 64), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: true }))
  m.rotation.x = -Math.PI / 2
  m.position.y = 0.06
  m.renderOrder = 2
  return m
}

/** A column of light over a place to reach, with its ring on the ground. */
function beacon(r: number, colour: number): THREE.Group {
  const g = new THREE.Group()
  g.add(ring(r, 0.35, colour))
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.2, 60, 16, 1, true), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }))
  col.position.y = 30
  g.add(col)
  return g
}

interface ChargeView { g: THREE.Group; arc: THREE.Mesh; lamp: THREE.Mesh; planted: boolean }

export class StoryViews {
  readonly root = new THREE.Group()
  private allies = new Map<number, AllyView>()
  private charges: ChargeView[] = []
  private reach: THREE.Group | null = null
  private exit: THREE.Group | null = null
  private items: THREE.Group[] = []
  private sideRings: THREE.Group[] = []
  private stepKey = ''
  private L: LevelDef | null = null
  private time = 0
  /** a rescue lifter that comes down over the crew while the hold runs [OBJ-6] */
  private rescueLifter: AllyView | null = null

  constructor(scene: THREE.Scene) { this.root.name = 'story-views'; scene.add(this.root) }

  /** A new level: drop everything and lay out the side items and side crews. */
  setLevel(L: LevelDef | null): void {
    this.clear()
    this.L = L
    if (!L) return
    for (const sd of L.sides) {
      if (sd.do === 'collect') for (const it of sd.items) {
        const g = new THREE.Group()
        const crate = box(1.1, 0.8, 0.8, M.amber, 0, 0.6, 0); g.add(crate)
        const glow = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffc860 })); glow.position.y = 1.25; g.add(glow)
        g.add(ring(1.8, 0.2, 0xffc860, 0.6))
        g.position.set(it.x, 0, it.z)
        g.userData.side = sd.id
        this.items.push(g); this.root.add(g)
      }
      if (sd.do === 'rescue') {
        const g = beacon(sd.r, 0xffd27a)
        const s = shelter(); s.group.scale.setScalar(0.55); g.add(s.group)
        g.position.set(sd.x, 0, sd.z)
        g.userData.side = sd.id
        this.sideRings.push(g); this.root.add(g)
      }
    }
  }

  clear(): void {
    for (const c of [...this.root.children]) this.root.remove(c)
    this.allies.clear(); this.charges = []; this.reach = null; this.exit = null; this.items = []; this.sideRings = []; this.stepKey = ''; this.rescueLifter = null
  }

  /** How many ally views stand in the world (tests). */
  allyCount(): number { return [...this.allies.values()].filter((v) => v.group.visible).length }

  sync(s: GameState, dt: number): void {
    this.time += dt
    const lv = s.level, L = this.L
    if (!lv || !L) return
    // allies
    for (const a of lv.allies) {
      let v = this.allies.get(a.id)
      if (!v) { v = MAKE[a.kind](); v.group.position.set(a.pos.x, 0, a.pos.z); v.last.set(a.pos.x, 0, a.pos.z); v.heading = a.path.length > 1 ? Math.atan2(a.path[1].x - a.path[0].x, a.path[1].z - a.path[0].z) : 0; this.allies.set(a.id, v); this.root.add(v.group) }
      this.animateAlly(v, a, dt)
    }
    // the step's own views
    const st = lv.entered ? curStep(L, lv) : null
    const key = `${lv.zone}:${lv.step}:${lv.entered}`
    if (key !== this.stepKey) { this.stepKey = key; this.layStep(st) }
    if (st?.do === 'sabotage') this.lc(lv.charges, st.plantSec)
    if (this.reach && st && (st.do === 'rescue' && lv.reached)) this.reach.visible = false
    if (this.exit) this.exit.visible = lv.fuse >= 0
    if (st?.do === 'rescue' && lv.reached) this.lifterDescends(st, lv.hold / st.holdSec)
    // side items picked up, side crews saved
    lv.sides.forEach((sd, i) => {
      const def = L.sides[i]
      if (def.do === 'collect') this.items.filter((g) => g.userData.side === def.id).forEach((g, k) => { g.visible = !sd.ids.includes(k) })
      if (def.do === 'rescue') this.sideRings.filter((g) => g.userData.side === def.id).forEach((g) => { g.visible = sd.state === 'open' })
    })
    for (const g of this.items) { g.children[0].rotation.y += dt; g.children[1].position.y = 1.25 + Math.sin(this.time * 3) * 0.12 }
    for (const v of [this.reach, this.exit, ...this.sideRings]) if (v) { const c = v.children[1] as THREE.Mesh | undefined; if (c) (c.material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.06 * Math.sin(this.time * 2.4) }
  }

  private layStep(st: StepDef | null): void {
    for (const c of this.charges) this.root.remove(c.g)
    this.charges = []
    if (this.reach) this.root.remove(this.reach)
    if (this.exit) this.root.remove(this.exit)
    this.reach = null; this.exit = null
    if (this.rescueLifter) { this.root.remove(this.rescueLifter.group); this.rescueLifter = null }
    if (!st) return
    if (st.do === 'reach' || st.do === 'rescue') {
      this.reach = beacon(st.r, st.do === 'reach' ? 0x9fe8ff : 0xffd27a)
      this.reach.position.set(st.x, 0, st.z)
      this.root.add(this.reach)
    }
    if (st.do === 'sabotage') {
      for (const c of st.charges) {
        const g = new THREE.Group()
        g.add(ring(3.5, 0.25, 0xff9a40, 0.7))
        const arc = new THREE.Mesh(new THREE.RingGeometry(2.6, 3.2, 48, 1, 0, 0.001), new THREE.MeshBasicMaterial({ color: 0xffd080, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }))
        arc.rotation.x = -Math.PI / 2; arc.position.y = 0.07
        g.add(arc)
        g.add(box(0.9, 0.5, 0.9, M.dark, 0, 0.25, 0))
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial({ color: 0x553322 }))
        lamp.position.y = 0.7
        g.add(lamp)
        g.position.set(c.x, 0, c.z)
        this.root.add(g)
        this.charges.push({ g, arc, lamp, planted: false })
      }
      this.exit = beacon(st.exit.r, 0x7aff9a)
      this.exit.position.set(st.exit.x, 0, st.exit.z)
      this.exit.visible = false
      this.root.add(this.exit)
    }
  }

  /** [OBJ-7] each pad's arc fills as the charge goes in; a planted charge blinks red. */
  private lc(charges: { t: number; planted: boolean }[], plantSec: number): void {
    charges.forEach((c, i) => {
      const v = this.charges[i]
      if (!v) return
      const frac = c.planted ? 1 : Math.min(1, c.t / plantSec)
      v.arc.geometry.dispose()
      v.arc.geometry = new THREE.RingGeometry(2.6, 3.2, 48, 1, Math.PI / 2, Math.max(0.001, frac * Math.PI * 2))
      ;(v.lamp.material as THREE.MeshBasicMaterial).color.set(c.planted ? (Math.sin(this.time * 12) > 0 ? 0xff3020 : 0x401008) : 0x553322)
    })
  }

  private lifterDescends(st: Extract<StepDef, { do: 'rescue' }>, u: number): void {
    if (!this.rescueLifter) { this.rescueLifter = lifter(); this.root.add(this.rescueLifter.group) }
    const v = this.rescueLifter
    const k = Math.min(1, u)
    const y = 60 * Math.pow(1 - k, 1.6)
    v.group.position.set(st.x + 7, y, st.z - 4)
    v.group.rotation.y = 0.6
    for (const f of v.spin) f.rotation.y += 0.9
  }

  private animateAlly(v: AllyView, a: Ally, dt: number): void {
    const g = v.group
    const p = new THREE.Vector3(a.pos.x, 0, a.pos.z)
    const moved = p.distanceTo(v.last)
    if (moved > 0.01) v.heading = Math.atan2(p.x - v.last.x, p.z - v.last.z)
    v.last.copy(p)
    g.position.x = p.x; g.position.z = p.z
    let d = v.heading - g.rotation.y
    d = Math.atan2(Math.sin(d), Math.cos(d))
    g.rotation.y += d * (1 - Math.exp(-4 * dt))
    const t = this.time
    if (v.kind === 'carrier') for (const w of v.spin) w.rotation.x += moved * 1.2
    else if (v.kind === 'relay') v.spin[0].rotation.y += dt * 1.4
    else if (v.kind === 'walker') v.spin.forEach((l, i) => { l.rotation.x = Math.sin(t * 5 + i * 1.6) * Math.min(1, moved * 20) * 0.35 })
    else if (v.kind === 'bore') v.spin[0].rotation.z += dt * (a.state === 'moving' ? 4 : 9)
    else if (v.kind === 'lifter') for (const f of v.spin) f.rotation.y += dt * 30
    for (const b of v.blink) b.visible = Math.sin(t * 5 + a.id) > 0
    // lifted out: the crew and its shelter fade; destroyed: a dark wreck that sinks a little
    if (a.state === 'done' && (v.kind === 'shelter' || v.kind === 'relay')) { v.gone += dt; g.visible = v.kind === 'relay' || v.gone < 2 }
    if (a.state === 'done' && (v.kind === 'carrier' || v.kind === 'walker' || v.kind === 'bore')) { v.gone += dt; g.visible = v.gone < 4 }
    if (a.state === 'dead') { g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.material = M.tread }); g.rotation.z = 0.15; g.position.y = -0.4 }
    v.hurt = Math.max(0, v.hurt - dt)
  }
}
