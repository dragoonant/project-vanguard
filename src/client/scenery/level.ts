// D30 story mode: the scenery of a level, built from its zones and links [LVL-6..9]. The walkable ground's edge is
// walled with the theme's own pieces (container stacks, shed walls, chitin spires), the space between the zones is
// filled with the city the Bloom took, a gated corridor is shut by a glowing membrane until its zone is done, and the
// whole floor shares one contact-shadow bake. Pillars and vents are dressed as in the arenas.
import * as THREE from 'three'
import type { LevelDef } from '../../engine/types.ts'
import { buildNav, depth, inner, type Nav } from '../../engine/nav.ts'
import { bakeContact, shadeFloor } from './contact.ts'
import { at, BOX, Batcher, materials, rng } from './kit.ts'
import { container, CONTAINER_COLOURS, floodMast, pipeRack, roots, rubble, shedWall, smelter, spire, tWall, pod, horn } from './pieces.ts'
import {
  type Arena, type ArenaWorld, type Theme, THEMES, applyLight, dressPillars, dressVents, ground, groundDecals, makeMotes, makeSmoke,
  skyDome, skyline, skylineMats, ventLights,
} from './arena.ts'

const PHONE = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false)

/** [LVL-6] Each level theme is one of the three arena dressings, lit and fogged for its place. */
export function levelTheme(theme: string): Theme {
  const y = THEMES.yard, f = THEMES.foundry, h = THEMES.hive
  switch (theme) {
    case 'foundry': return f
    case 'hive': return h
    case 'highway': return { ...y, fog: 0x584650, sun: 0xffc48a, sunIntensity: 3.0, hemiSky: 0xa0a8c8, fogDensity: 0.0068 }
    case 'spaceport': return { ...y, fog: 0x3c4654, fogDensity: 0.0062, sun: 0xd8e4ff, sunIntensity: 2.5, hemiSky: 0x90a8d0, hemiGround: 0x3a3a40, planet: true, shadowTint: 0xb8c8e8, hiTint: 0xf0f4ff, windows: 0.2 }
    case 'pumps': return { ...f, fog: 0x34403e, sun: 0xd8c0a0, hemiSky: 0x8aa8a4, hemiGround: 0x22302c, motes: 'spores', shadowTint: 0xc0d4d0 }
    case 'ridge': return { ...y, fog: 0x6a5864, fogDensity: 0.0056, sun: 0xffa870, sunIntensity: 3.1, hemiSky: 0xa8a0c0, windows: 0.06 }
    case 'mines': return { ...f, fog: 0x1c1816, fogDensity: 0.0098, sunIntensity: 1.3, hemiIntensity: 1.0, exposure: 1.22, motes: 'ash', windows: 0.02 }
    case 'scar': return { ...h, fog: 0x2a2232, sun: 0xd8b0e8, hemiSky: 0x9a88b0, shadowTint: 0xd0c0e0, hiTint: 0xfff0ff }
    case 'heart': return { ...h, fog: 0x10222a, fogDensity: 0.0092, sunIntensity: 1.6, bloom: 0.95, exposure: 1.24 }
    default: return y
  }
}

export interface LevelArena extends Arena {
  userData: Arena['userData'] & {
    level: string
    gates: Map<number, THREE.Object3D>
    openGate(link: number): void
    nav: Nav
    walls: number
  }
}

/** [LVL-7] Points along the edge of the walkable ground (all links open), each with its outward normal. */
export function edgePoints(n: Nav, step = 4.6): { x: number; z: number; nx: number; nz: number }[] {
  const out: { x: number; z: number; nx: number; nz: number }[] = []
  const keep = (x: number, z: number, nx: number, nz: number) => { if (depth(n, x + nx * 0.8, z + nz * 0.8, 0) < 0) out.push({ x, z, nx, nz }) }
  for (const pc of n.pieces) {
    if (pc.kind === 'circle') {
      const k = Math.max(12, Math.ceil((2 * Math.PI * pc.r) / step))
      for (let i = 0; i < k; i++) { const a = (i / k) * Math.PI * 2; keep(pc.x + Math.cos(a) * pc.r, pc.z + Math.sin(a) * pc.r, Math.cos(a), Math.sin(a)) }
    } else {
      const ux = pc.ux, uz = pc.uz, vx = -uz, vz = ux
      for (const [sa, sb, len, ax, az, nx, nz] of [
        [pc.hl, 0, pc.hw, vx, vz, ux, uz], [-pc.hl, 0, pc.hw, vx, vz, -ux, -uz],
        [0, pc.hw, pc.hl, ux, uz, vx, vz], [0, -pc.hw, pc.hl, ux, uz, -vx, -vz],
      ] as const) {
        const cx = pc.x + ux * sa + vx * sb, cz = pc.z + uz * sa + vz * sb
        const k = Math.max(1, Math.ceil((2 * len) / step))
        for (let i = 0; i <= k; i++) { const t = -len + (2 * len * i) / k; keep(cx + ax * t, cz + az * t, nx, nz) }
      }
    }
  }
  return out
}

/** [LVL-6] Builds a story level's scenery into the scene, sets its light, and returns its root. */
export function buildLevel(world: ArenaWorld, L: LevelDef): LevelArena {
  const T = levelTheme(L.theme)
  const root = new THREE.Group() as LevelArena
  const seed = [...L.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0
  const rnd = rng(seed)
  applyLight(world, T)
  const all = buildNav(L, L.zones.map((z) => z.id)) // the finished layout: every link open
  // the level's extent
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  for (const pc of all.pieces) {
    const r = pc.kind === 'circle' ? pc.r : Math.hypot(pc.hl, pc.hw)
    x0 = Math.min(x0, pc.x - r); x1 = Math.max(x1, pc.x + r); z0 = Math.min(z0, pc.z - r); z1 = Math.max(z1, pc.z + r)
  }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2
  const Rb = Math.hypot(x1 - x0, z1 - z0) / 2
  const size = Math.max(x1 - x0, z1 - z0) + 40

  const mats = materials(T.windows * 9)
  const near = new Batcher(true)
  root.add(skyDome(T))
  const floor = ground(T, Rb + 60)
  floor.position.set(cx, 0, cz)
  const vents = L.zones.flatMap((z) => z.vents)
  const pillars = L.zones.flatMap((z) => z.pillars)
  const decals = groundDecals(T, { cx, cz, size, R: Rb }, vents, seed)
  root.add(floor, decals)
  dressPillars(near, T, pillars, seed, rnd)
  dressVents(near, vents, seed, rnd)
  const pts = edgePoints(all)
  levelEdge(near, T, pts, rnd)
  filler(near, T, all, { x0: x0 - 50, x1: x1 + 50, z0: z0 - 50, z1: z1 + 50 }, rnd)
  levelScatter(near, T, L, all, rnd)
  const farBuilt = new Batcher()
  skyline(farBuilt, T, Rb + 30, rnd)

  const contacts = near.contact!.length
  const bake0 = performance.now()
  const contact = bakeContact(world.renderer, near.contact!, new THREE.Vector2(cx, cz), size, PHONE ? 1024 : 2048)
  const bakeMs = performance.now() - bake0
  shadeFloor(floor.material as THREE.Material, contact)
  shadeFloor(decals.material as THREE.Material, contact)
  const nearG = near.build(mats)
  const farG = farBuilt.build(skylineMats(mats, T), false)
  farG.position.set(cx, 0, cz)
  root.add(nearG, farG)
  const lights = ventLights(vents)
  root.add(lights)
  const motes = makeMotes(T)
  root.add(motes.points)
  const smoke = T.id === 'foundry' ? makeSmoke(Rb, seed) : null
  if (smoke) { smoke.group.position.set(cx, 0, cz); root.add(smoke.group) }

  // [LVL-8] the gates: a membrane across each gated corridor, where it leaves its zone
  const gates = new Map<number, THREE.Object3D>()
  const opening: { g: THREE.Object3D; t: number }[] = []
  L.links.forEach((k, i) => {
    if (!k.gate) return
    const m = gateMembrane(k.w + 3)
    const zi = L.zones.findIndex((z) => z.id === k.gate)
    const zp = all.pieces.find((pc) => pc.zone === zi)!
    let t = 0
    for (; t < 1; t += 0.02) if (inner(zp, k.from.x + (k.to.x - k.from.x) * t, k.from.z + (k.to.z - k.from.z) * t, 0) < 0) break
    const gx = k.from.x + (k.to.x - k.from.x) * t, gz = k.from.z + (k.to.z - k.from.z) * t
    m.position.set(gx, 0, gz)
    m.rotation.y = Math.atan2(k.to.x - k.from.x, k.to.z - k.from.z)
    m.name = `gate-${i}`
    root.add(m)
    gates.set(i, m)
  })

  let time = 0
  root.userData = {
    tris: near.tris + farBuilt.tris,
    theme: T.id,
    contacts,
    bakeMs,
    level: L.id,
    gates,
    nav: all,
    walls: pts.length,
    openGate(link: number) {
      const g = gates.get(link)
      if (g && !opening.some((o) => o.g === g)) opening.push({ g, t: 0 })
    },
    update(dt: number, camPos: THREE.Vector3) {
      time += dt
      motes.update(time, camPos)
      smoke?.update(time)
      const pulse = 0.85 + 0.15 * Math.sin(time * 2.1)
      for (const l of lights.children) (l as THREE.PointLight).intensity = 34 * pulse
      for (const g of gates.values()) {
        const mem = g.children[0] as THREE.Mesh
        ;(mem.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.1 + 0.4 * Math.sin(time * 3 + g.position.x)
      }
      for (let i = opening.length - 1; i >= 0; i--) { // the membrane withers and sinks into the floor
        const o = opening[i]
        o.t += dt
        const u = Math.min(1, o.t / 1.4)
        o.g.scale.set(1 + u * 0.15, Math.max(0.001, 1 - u * u), 1)
        if (u >= 1) { o.g.visible = false; opening.splice(i, 1) }
      }
    },
  }
  world.scene.add(root)
  return root
}

/** A gate: a living membrane stretched between two chitin posts, veins glowing cyan. */
function gateMembrane(w: number): THREE.Group {
  const g = new THREE.Group()
  const c = document.createElement('canvas'); c.width = 256; c.height = 128
  const x = c.getContext('2d')!
  x.fillStyle = '#000'; x.fillRect(0, 0, 256, 128)
  const rnd = rng(9)
  x.strokeStyle = 'rgba(95,243,224,0.9)'
  for (let r = 0; r < 22; r++) {
    let px = rnd() * 256, py = 128, h = -Math.PI / 2 + (rnd() - 0.5)
    x.lineWidth = 1 + rnd() * 2.5
    x.beginPath(); x.moveTo(px, py)
    for (let s = 0; s < 30; s++) { h += (rnd() - 0.5) * 0.6; px += Math.cos(h) * 5; py += Math.sin(h) * 5; x.lineTo(px, py) }
    x.stroke()
  }
  const em = new THREE.CanvasTexture(c); em.colorSpace = THREE.SRGBColorSpace
  const mat = new THREE.MeshStandardMaterial({ color: 0x1a2a2a, emissive: 0x5ff3e0, emissiveMap: em, emissiveIntensity: 1.2, roughness: 0.4, metalness: 0.1, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
  const h = 9
  const geo = new THREE.PlaneGeometry(w, h, 24, 8)
  const pos = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) { const u = pos.getX(i) / w, v = pos.getY(i) / h; pos.setZ(i, Math.sin(u * 9 + v * 4) * 0.35 + (1 - 4 * u * u) * 0.8) }
  geo.computeVertexNormals()
  geo.translate(0, h / 2, 0)
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'membrane'
  g.add(mesh)
  const post = new THREE.MeshStandardMaterial({ color: 0xc9c2b4, roughness: 0.55 })
  for (const s of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.1, h + 2, 8), post)
    p.position.set((s * w) / 2, (h + 2) / 2, 0)
    g.add(p)
  }
  return g
}

/** [LVL-7] The wall along the ground's edge, in the theme's pieces, standing just outside it. */
function levelEdge(b: Batcher, T: Theme, pts: { x: number; z: number; nx: number; nz: number }[], rnd: () => number): void {
  pts.forEach((p, i) => {
    const yaw = Math.atan2(p.nx, p.nz) // facing outward
    const tan = yaw + Math.PI / 2
    const o = (d: number) => ({ x: p.x + p.nx * d, z: p.z + p.nz * d })
    if (T.id === 'yard') {
      const q = o(3.4 + rnd() * 1.2)
      const layers = 1 + Math.floor(rnd() * 3)
      for (let k = 0; k < layers; k++) container(b, at(q.x + (rnd() - 0.5) * 0.5, k * 2.59, q.z + (rnd() - 0.5) * 0.5, tan + (rnd() - 0.5) * 0.08), CONTAINER_COLOURS[Math.floor(rnd() * CONTAINER_COLOURS.length)], true)
      if (rnd() < 0.18) { const w = o(1.4); tWall(b, at(w.x, 0, w.z, tan)) }
      if (i % 11 === 0) { const m = o(2); floodMast(b, m.x, m.z, 16 + rnd() * 4, yaw + Math.PI) }
      if (i % 3 === 0) { const s = o(22 + rnd() * 8); const w = 18 + rnd() * 10, h = 9 + rnd() * 7; const m = at(s.x, 0, s.z, tan); shedWall(b, m, w, h, 0x8a857a, rnd() < 0.4); b.add('container', BOX, m.clone().multiply(at(0, h / 2, -8, 0, w, h, 16)), 0x6e6a62) }
    } else if (T.id === 'foundry') {
      const q = o(5.2)
      const h = 13 + Math.floor(rnd() * 3) * 3
      const m = at(q.x, 0, q.z, yaw + Math.PI)
      shedWall(b, m, 5.4, h, [0x6d6a64, 0x5a5650, 0x7a6e62][i % 3], rnd() < 0.15)
      b.add('container', BOX, m.clone().multiply(at(0, h / 2, -9, 0, 5.4, h, 18)), 0x4e4a46)
      if (i % 5 === 0) { const r = o(2.2); pipeRack(b, at(r.x, 0, r.z, tan), 14, 5 + (i % 2) * 2) }
      if (i % 14 === 0) { const s = o(30); smelter(b, s.x, s.z, 4, 40 + rnd() * 14, 900 + i) }
    } else {
      const q = o(4.2 + rnd() * 4)
      if (i % 2 === 0) spire(b, q.x, q.z, 0, 9 + rnd() * 20, 2.1 + rnd() * 2, 700 + i)
      else b.add('concrete', BOX, at(q.x, 2 + rnd() * 2, q.z, yaw + rnd(), 4 + rnd() * 3, 4 + rnd() * 5, 3 + rnd() * 2), 0x3a3e3c) // swallowed rubble between them
      if (rnd() < 0.3) { const r = o(2); roots(b, r.x, r.z, 2.5, 2.5, 3, 760 + i) }
      if (i % 9 === 0) {
        const a = o(6), c2 = o(-3)
        const pts3 = [new THREE.Vector3(a.x, 0, a.z), new THREE.Vector3((a.x + c2.x) / 2 + p.nz * 2, 14 + rnd() * 8, (a.z + c2.z) / 2 - p.nx * 2), new THREE.Vector3(c2.x - p.nz * 6, 0, c2.z + p.nx * 6)]
        horn(b, new THREE.CatmullRomCurve3(pts3), 1.4)
      }
    }
  })
}

/** [LVL-7] The city between the zones: warehouses, stacks or swallowed blocks, kept back from the walls. */
function filler(b: Batcher, T: Theme, n: Nav, box: { x0: number; x1: number; z0: number; z1: number }, rnd: () => number): void {
  let placed = 0
  const max = (PHONE ? 70 : 140) * (T.id === 'hive' ? 0.45 : 1) // the hive's spires are the heaviest pieces
  for (let tries = 0; tries < 2000 && placed < max; tries++) {
    const x = box.x0 + rnd() * (box.x1 - box.x0), z = box.z0 + rnd() * (box.z1 - box.z0)
    const d = depth(n, x, z, 0)
    if (d > -16) continue // too near the ground's edge (or on it)
    const yaw = rnd() * Math.PI
    const w = 14 + rnd() * 16, h = 10 + rnd() * (T.id === 'hive' ? 22 : 16)
    if (T.id === 'hive') {
      if (rnd() < 0.5) spire(b, x, z, 0, h * 1.4, 3 + rnd() * 3, 2200 + placed, true)
      else { b.add('concrete', BOX, at(x, h / 2, z, yaw, w, h, w * 0.8), 0x8a8478); roots(b, x, z, w * 0.5, h * 0.8, 4, 2300 + placed) }
    } else if (T.id === 'foundry') {
      if (rnd() < 0.25) smelter(b, x, z, 3.5 + rnd() * 2, 30 + rnd() * 20, 2400 + placed)
      else b.add('container', BOX, at(x, h / 2, z, yaw, w, h, w * 0.7), [0x5a5650, 0x6d6a64, 0x4e4a46][placed % 3])
    } else {
      b.add('container', BOX, at(x, h / 2, z, yaw, w, h, w * 0.7), [0x8a857a, 0x7a766e, 0x948e82][placed % 3])
      if (rnd() < 0.4) b.add('container', BOX, at(x, h + 1.2, z, yaw, w * 0.4, 2.4, w * 0.3), 0x6e6a62)
    }
    placed++
  }
}

/** Rubble and pods on the ground, more toward the walls, clear of the start, the pillars, the vents and the objectives. */
function levelScatter(b: Batcher, T: Theme, L: LevelDef, n: Nav, rnd: () => number): void {
  const keepClear: { x: number; z: number; r: number }[] = [{ x: L.start.x, z: L.start.z, r: 10 }]
  for (const z of L.zones) {
    for (const p of z.pillars) keepClear.push({ x: p.x, z: p.z, r: p.r + 1.5 })
    for (const v of z.vents) keepClear.push({ x: v.x, z: v.z, r: 8 })
    for (const st of z.steps) {
      if ('x' in st) keepClear.push({ x: st.x, z: st.z, r: 8 })
      if ('targets' in st) for (const t of st.targets) keepClear.push({ x: t.x, z: t.z, r: 5 })
      if ('charges' in st) for (const c of st.charges) keepClear.push({ x: c.x, z: c.z, r: 4 })
      if ('ally' in st) keepClear.push({ x: st.ally.x, z: st.ally.z, r: 6 })
      if ('path' in st) for (let i = 0; i + 1 < st.path.length; i++) for (let t = 0; t <= 1; t += 0.1) keepClear.push({ x: st.path[i].x + (st.path[i + 1].x - st.path[i].x) * t, z: st.path[i].z + (st.path[i + 1].z - st.path[i].z) * t, r: 6 })
    }
  }
  let placed = 0
  for (const pc of n.pieces) {
    const area = pc.kind === 'circle' ? Math.PI * pc.r * pc.r : 4 * pc.hl * pc.hw
    const want = Math.min(40, Math.round(area / 90))
    for (let tries = 0; tries < want * 8 && placed < 260; tries++) {
      let x: number, z: number
      if (pc.kind === 'circle') { const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * pc.r; x = pc.x + Math.cos(a) * d; z = pc.z + Math.sin(a) * d }
      else { const a = (rnd() * 2 - 1) * pc.hl, c = (rnd() * 2 - 1) * pc.hw; x = pc.x + pc.ux * a - pc.uz * c; z = pc.z + pc.uz * a + pc.ux * c }
      const dEdge = depth(n, x, z, 0)
      if (dEdge < 1 || rnd() > 0.3 + 0.7 / (1 + dEdge / 6)) continue
      if (keepClear.some((k) => Math.hypot(x - k.x, z - k.z) < k.r)) continue
      const k = rnd()
      if (T.id === 'hive' && k < 0.45) pod(b, x, 0, z, 0.5 + rnd() * 0.7, 3000 + placed)
      else if (k < 0.75) rubble(b, x, z, 0.4 + rnd() * 1.1, 3000 + placed, 'concrete', T.id === 'yard' ? 0x9a9284 : T.id === 'foundry' ? 0x5a504a : 0x6a6e6a)
      else rubble(b, x, z, 0.6 + rnd() * 0.8, 3000 + placed, T.id === 'foundry' ? 'rust' : 'metal')
      placed++
    }
  }
}
