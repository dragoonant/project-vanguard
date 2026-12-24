// Scenery pieces, each written into a Batcher at a world transform: shipping containers and their stacks, tanks, a
// control tower, smelter stacks, sheds, pipe racks, barriers, floodlight masts, gantry cranes, and the Bloom's growth
// (twisted chitin spires, roots, ribbed pods, hive mouths). Sizes are real metres; the VANGUARD stands 6.2 m. [ART-2..4]
import * as THREE from 'three'
import { at, BOX, CYL, mul, rng, type Batcher } from './kit.ts'

export const CONTAINER_COLOURS = [0x8a3b26, 0x2f4a63, 0xa07a2c, 0x5b6b6e, 0x3e5a3a, 0xb8b2a4, 0x6e2f2a, 0x2c3a4a]
const C20 = { l: 6.06, h: 2.59, w: 2.44 }
const C40 = { l: 12.19, h: 2.59, w: 2.44 }

const cyl16 = CYL(16)
const cyl24 = CYL(24)
const cyl8 = CYL(8)
const cylOpen = CYL(20, true)
const DODECA = new THREE.DodecahedronGeometry(1, 0)
/** Chitin reads as bone and old pearl, not white: the texture's glow carries the colour. */
const CHITIN = 0x9c968c
const CHITIN_DARK = 0x6e6a64

/** One shipping container with its corner posts, rails and door bars; the base centre at the matrix origin. */
export function container(b: Batcher, m: THREE.Matrix4, colour: number, long = false): void {
  const d = long ? C40 : C20
  b.add('container', BOX, mul(m, at(0, d.h / 2, 0, 0, d.l - 0.1, d.h - 0.12, d.w - 0.1)), colour)
  const frame = new THREE.Color(colour).multiplyScalar(0.55)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add('metal', BOX, mul(m, at(sx * (d.l / 2 - 0.09), d.h / 2, sz * (d.w / 2 - 0.09), 0, 0.18, d.h, 0.18)), frame)
  for (const y of [0.07, d.h - 0.07]) for (const sz of [-1, 1]) b.add('metal', BOX, mul(m, at(0, y, sz * (d.w / 2 - 0.08), 0, d.l, 0.14, 0.16)), frame)
  // door end: two leaves of locking bars
  for (const z of [-0.75, -0.35, 0.35, 0.75]) b.add('metal', BOX, mul(m, at(d.l / 2 + 0.02, d.h / 2, z, 0, 0.06, d.h - 0.3, 0.06)), frame)
}

/** Containers stacked in a column inside radius r, up to height h; returns the stack's top. */
export function containerStack(b: Batcher, x: number, z: number, r: number, h: number, seed: number): number {
  const rnd = rng(seed)
  const twin = r >= 3.9
  const layers = Math.max(1, Math.min(Math.round(h / C20.h), 5))
  let y = 0
  const base = rnd() * Math.PI
  for (let i = 0; i < layers; i++) {
    const yaw = base + (rnd() < 0.3 ? Math.PI / 2 : 0) + (rnd() - 0.5) * 0.12
    const m = at(x + (rnd() - 0.5) * 0.4, y, z + (rnd() - 0.5) * 0.4, yaw)
    if (twin) {
      container(b, mul(m, at(0, 0, -C20.w / 2 - 0.02, 0)), CONTAINER_COLOURS[Math.floor(rnd() * CONTAINER_COLOURS.length)])
      if (i < layers - 1 || rnd() < 0.7) container(b, mul(m, at(0, 0, C20.w / 2 + 0.02, Math.PI)), CONTAINER_COLOURS[Math.floor(rnd() * CONTAINER_COLOURS.length)])
    } else container(b, m, CONTAINER_COLOURS[Math.floor(rnd() * CONTAINER_COLOURS.length)])
    y += C20.h
  }
  return y
}

/** A storage tank: banded shell, domed roof, ladder cage, a pipe off the foot. */
export function tank(b: Batcher, x: number, z: number, r: number, h: number, seed: number, paint = 0xd6d0c2): void {
  const rnd = rng(seed)
  const hs = h * 0.86
  b.add('container', cyl24, at(x, hs / 2, z, 0, r, hs, r), paint, [2 * Math.PI * r, hs])
  for (let y = 2.2; y < hs; y += 3.1) b.add('metal', cyl24, at(x, y, z, 0, r + 0.08, 0.22, r + 0.08), new THREE.Color(paint).multiplyScalar(0.7), [2 * Math.PI * r, 0.2])
  const dome = new THREE.SphereGeometry(1, 24, 6, 0, Math.PI * 2, 0, Math.PI / 2)
  b.add('container', dome, at(x, hs, z, 0, r, h - hs, r), new THREE.Color(paint).multiplyScalar(0.8), [2 * Math.PI * r, r])
  dome.dispose()
  const a = rnd() * Math.PI * 2
  const lx = x + Math.cos(a) * (r + 0.45), lz = z + Math.sin(a) * (r + 0.45)
  for (const s of [-0.35, 0.35]) b.add('metal', BOX, at(lx - Math.sin(a) * s, hs / 2, lz + Math.cos(a) * s, -a, 0.08, hs, 0.08), 0x3a3d40)
  for (let y = 0.4; y < hs; y += 0.5) b.add('metal', BOX, at(lx, y, lz, -a + Math.PI / 2, 0.75, 0.05, 0.05), 0x3a3d40)
  const pa = a + 1.6
  b.add('rust', cyl16, at(x + Math.cos(pa) * (r + 1.5), 0.9, z + Math.sin(pa) * (r + 1.5), -pa, 0.45, 3.2, 0.45, 0, Math.PI / 2), 0x8a6a50, [2.8, 3.2])
}

/** A yard control tower: an octagonal concrete shaft, a lit cab, a railed platform, a mast. */
export function controlTower(b: Batcher, x: number, z: number, r: number, h: number): void {
  const cabH = 3.4
  const shaftH = h - cabH - 3
  b.add('concrete', cyl8, at(x, shaftH / 2, z, Math.PI / 8, r * 0.78, shaftH, r * 0.78), 0xc9c2b6, [2 * Math.PI * r, shaftH])
  for (let y = 4; y < shaftH; y += 5) b.add('soot', cyl8, at(x, y, z, Math.PI / 8, r * 0.8, 0.25, r * 0.8), 0xffffff, [2 * Math.PI * r, 0.3])
  b.add('metal', cyl8, at(x, shaftH + 0.2, z, Math.PI / 8, r * 1.15, 0.4, r * 1.15), 0x4a4e52, [8, 1])
  b.add('dark', cyl8, at(x, shaftH + 0.4 + cabH / 2, z, Math.PI / 8, r * 1.02, cabH, r * 1.02), 0xffffff, [8, cabH])
  b.add('lamp', cyl8, at(x, shaftH + 0.4 + cabH * 0.55, z, Math.PI / 8, r * 1.04, cabH * 0.42, r * 1.04), 0xffc98a, [1, 1])
  b.add('metal', cyl8, at(x, shaftH + 0.4 + cabH + 0.3, z, Math.PI / 8, r * 1.2, 0.6, r * 1.2), 0x3a3d40, [8, 1])
  b.add('metal', cyl8, at(x, shaftH + cabH + 2, z, 0, 0.12, 4, 0.12), 0x3a3d40, [1, 4])
  b.add('glow', BOX, at(x, h - 0.2, z, 0, 0.35, 0.35, 0.35), 0xff3a2a)
}

/** A smelter stack: a tapered soot-stained chimney with steel bands, a furnace block at its foot with a glowing mouth. */
export function smelter(b: Batcher, x: number, z: number, r: number, h: number, seed: number): void {
  const rnd = rng(seed)
  const g = new THREE.CylinderGeometry(r * 0.55, r * 0.8, 1, 20, 1, false)
  b.add('concrete', g, at(x, h / 2, z, rnd() * 6, 1, h, 1), 0x8f857a, [2 * Math.PI * r * 0.7, h])
  g.dispose()
  for (let y = 5; y < h - 1; y += 4.5) {
    const rr = r * (0.8 - (0.25 * y) / h) + 0.06
    b.add('metal', cyl24, at(x, y, z, 0, rr, 0.35, rr), 0x2e2f32, [6, 0.3])
  }
  b.add('soot', cyl24, at(x, h - 0.8, z, 0, r * 0.6, 1.6, r * 0.6), 0xffffff, [6, 1.6])
  const a = rnd() * Math.PI * 2
  const fx = x + Math.cos(a) * r * 0.55, fz = z + Math.sin(a) * r * 0.55
  b.add('metal', BOX, at(fx, 2.6, fz, -a, r * 1.4, 5.2, r * 1.2), 0x4a4644)
  b.add('warm', BOX, at(fx + Math.cos(a) * r * 0.7, 1.7, fz + Math.sin(a) * r * 0.7, -a, 0.2, 1.8, r * 0.6), 0xffffff)
  for (const s of [-1, 1]) {
    const pa = a + s * 1.2
    b.add('rust', cyl16, at(x + Math.cos(pa) * r * 0.75, h * 0.35, z + Math.sin(pa) * r * 0.75, 0, 0.5, h * 0.7, 0.5), 0x7a5a44, [3, h * 0.7])
  }
}

/** A blast furnace for the widest foundry pillars: a fat banded shell, a cone, a crown of pipes. */
export function blastFurnace(b: Batcher, x: number, z: number, r: number, h: number, seed: number): void {
  const rnd = rng(seed)
  const body = h * 0.62
  b.add('rust', cyl24, at(x, body / 2, z, 0, r, body, r), 0x6c5a4c, [2 * Math.PI * r, body])
  for (let y = 1.5; y < body; y += 2.4) b.add('metal', cyl24, at(x, y, z, 0, r + 0.1, 0.3, r + 0.1), 0x2b2b2e, [8, 0.3])
  const cone = new THREE.CylinderGeometry(r * 0.35, r, h * 0.16, 24, 1)
  b.add('rust', cone, at(x, body + h * 0.08, z), 0x5a4a40, [2 * Math.PI * r, h * 0.16])
  cone.dispose()
  b.add('metal', cyl16, at(x, body + h * 0.16 + (h * 0.22) / 2, z, 0, r * 0.3, h * 0.22, r * 0.3), 0x3a3a3c, [4, h * 0.22])
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rnd()
    const px = x + Math.cos(a) * r * 0.55, pz = z + Math.sin(a) * r * 0.55
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(px, h * 0.8, pz),
      new THREE.Vector3(px + Math.cos(a) * r * 0.55, h * 0.86, pz + Math.sin(a) * r * 0.55),
      new THREE.Vector3(px + Math.cos(a) * r * 0.95, h * 0.8, pz + Math.sin(a) * r * 0.95),
      new THREE.Vector3(px + Math.cos(a) * r * 1.08, h * 0.6, pz + Math.sin(a) * r * 1.08),
      new THREE.Vector3(px + Math.cos(a) * r * 1.1, 0, pz + Math.sin(a) * r * 1.1),
    ])
    const tube = new THREE.TubeGeometry(curve, 28, 0.75, 10)
    b.add('rust', tube, at(0, 0, 0), 0x6a5444, [h, 4.7])
    tube.dispose()
    for (const u of [0.3, 0.55, 0.75, 0.9]) {
      const p = curve.getPointAt(u), tg = curve.getTangentAt(u)
      const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), tg, new THREE.Vector3(0, 1, 0.001)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
      m.setPosition(p)
      b.add('metal', cyl16, m.multiply(at(0, 0, 0, 0, 0.95, 0.25, 0.95)), 0x2e2c2a, [6, 0.3])
    }
  }
  b.add('warm', BOX, at(x + r * 0.98, 1.2, z, 0, 0.2, 1.6, 1.8), 0xffffff)
}

/** A T-wall blast barrier segment, its foot at the origin, facing +z. */
export function tWall(b: Batcher, m: THREE.Matrix4, colour = 0xbdb6a8): void {
  b.add('concrete', BOX, mul(m, at(0, 2.2, 0, 0, 2.4, 4.4, 0.32)), colour)
  b.add('concrete', BOX, mul(m, at(0, 0.3, 0, 0, 2.4, 0.6, 1.5)), colour)
  b.add('concrete', BOX, mul(m, at(0, 0.8, -0.45, 0, 2.4, 0.5, 0.5, -0.5)), colour)
}

/** A floodlight mast: a pole, a lamp bar of four heads aimed in toward the centre. */
export function floodMast(b: Batcher, x: number, z: number, h: number, faceYaw: number): void {
  b.add('metal', cyl8, at(x, h / 2, z, 0, 0.22, h, 0.22), 0x3c3f43, [1.4, h])
  b.add('metal', BOX, at(x, h, z, faceYaw, 3.2, 0.25, 0.25), 0x3c3f43)
  for (const s of [-1.2, -0.4, 0.4, 1.2]) {
    const m = mul(at(x, h, z, faceYaw), at(s, -0.25, 0.25, 0, 1, 1, 1, -0.5))
    b.add('metal', BOX, mul(m, at(0, 0, 0, 0, 0.6, 0.45, 0.3)), 0x2a2c2f)
    b.add('lamp', BOX, mul(m, at(0, 0, 0.16, 0, 0.5, 0.36, 0.02)), 0xffffff)
  }
}

/** A gantry crane: two A-frame leg pairs, a box girder across, a trolley; spans `span` m along its local x. */
export function gantry(b: Batcher, m: THREE.Matrix4, span: number, h: number, colour = 0xc8862c): void {
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) b.add('metal', BOX, mul(m, at(sx * span / 2, h / 2, sz * 4, 0, 1, h, 1, sz * -0.1)), colour)
    b.add('metal', BOX, mul(m, at(sx * span / 2, 1, 0, 0, 1.4, 2, 9.5)), new THREE.Color(colour).multiplyScalar(0.6))
    b.add('metal', BOX, mul(m, at(sx * span / 2, h * 0.55, 0, 0, 0.6, 0.6, 7.5)), colour)
  }
  b.add('metal', BOX, mul(m, at(0, h + 1, 0, 0, span + 3, 2, 2.2)), colour)
  b.add('metal', BOX, mul(m, at(span * 0.15, h - 0.6, 0, 0, 4, 1.6, 3)), 0x3a3d40)
  b.add('metal', BOX, mul(m, at(span * 0.15, h - 4, 0, 0, 0.08, 6, 0.08)), 0x222222)
  b.add('lamp', BOX, mul(m, at(-span / 2, h + 2.1, 0, 0, 0.3, 0.2, 0.3)), 0xff4a2a)
}

/** A corrugated shed wall section with a roof edge and a dark doorway; foot at the origin, facing +z. */
export function shedWall(b: Batcher, m: THREE.Matrix4, w: number, h: number, colour = 0x7d7a72, door = false): void {
  if (door) {
    b.add('container', BOX, mul(m, at(-w * 0.35, h / 2, 0, 0, w * 0.3, h, 0.3)), colour)
    b.add('container', BOX, mul(m, at(w * 0.35, h / 2, 0, 0, w * 0.3, h, 0.3)), colour)
    b.add('container', BOX, mul(m, at(0, h * 0.8, 0, 0, w * 0.4, h * 0.4, 0.3)), colour)
    b.add('dark', BOX, mul(m, at(0, h * 0.3, -0.6, 0, w * 0.4, h * 0.6, 0.2)), 0x111111)
  } else b.add('container', BOX, mul(m, at(0, h / 2, 0, 0, w, h, 0.3)), colour)
  b.add('metal', BOX, mul(m, at(0, h + 0.3, 0.4, 0, w, 0.6, 1.2)), 0x3a3836)
  const bays = Math.max(1, Math.round(w / 6))
  for (let i = 0; i <= bays; i++) b.add('metal', BOX, mul(m, at(-w / 2 + (i * w) / bays, h / 2, 0.3, 0, 0.45, h, 0.45)), 0x3a3836)
  for (let i = 0; i < bays; i++) {
    const cx = -w / 2 + ((i + 0.5) * w) / bays
    b.add('dark', BOX, mul(m, at(cx, h - 1.6, 0.17, 0, (w / bays) * 0.7, 1.1, 0.05)), 0x101012)
    if ((i * 7 + Math.round(w)) % 3 !== 0) b.add('lamp', BOX, mul(m, at(cx, h - 1.6, 0.2, 0, (w / bays) * 0.66, 0.9, 0.02)), 0x8a5a2a)
    if (i % 2 === 1 && !door) b.add('metal', BOX, mul(m, at(cx, h * 0.35, 0.22, 0, 1.6, 1.6, 0.12)), 0x2a2a2c)
  }
}

/** A pipe rack along local x: trestles every 6 m, three pipes. */
export function pipeRack(b: Batcher, m: THREE.Matrix4, len: number, h: number): void {
  for (let x = -len / 2; x <= len / 2 + 0.01; x += 6) {
    for (const sz of [-1.2, 1.2]) b.add('metal', BOX, mul(m, at(x, h / 2, sz, 0, 0.35, h, 0.35)), 0x3d3f42)
    b.add('metal', BOX, mul(m, at(x, h, 0, 0, 0.4, 0.4, 3)), 0x3d3f42)
  }
  const tint = [0x7a5a44, 0x8a8478, 0x5a6a70]
  ;[-0.8, 0, 0.8].forEach((z, i) => b.add('rust', cyl16, mul(m, at(0, h + 0.55 + (i % 2) * 0.1, z, 0, 0.38 + i * 0.06, len, 0.38 + i * 0.06, 0, Math.PI / 2)), tint[i], [2.4, len]))
}

// ---------------------------------------------------------------- the Bloom's growth

/**
 * A twisted chitin spire from y0 to y1: a ribbed lathe that tapers, bulges, bends and twists, with a glowing crown.
 * The lathe's vertices are pushed in code, so no two spires match.
 */
export function spire(b: Batcher, x: number, z: number, y0: number, y1: number, r0: number, seed: number, far = false): void {
  const rnd = rng(seed)
  const h = y1 - y0
  const rows = far ? 14 : Math.min(36, Math.max(14, Math.round(h * 0.9)))
  const pts: THREE.Vector2[] = []
  const phase = rnd() * 6
  for (let i = 0; i <= rows; i++) {
    const t = i / rows
    const taper = Math.pow(1 - t, 0.85)
    const bulge = 1 + 0.18 * Math.sin(t * Math.PI * 3.2 + phase) + 0.1 * Math.sin(t * Math.PI * 9 + phase * 2)
    pts.push(new THREE.Vector2(Math.max(0.05, r0 * taper * bulge + (t > 0.97 ? 0 : 0.12)), t))
  }
  const geo = new THREE.LatheGeometry(pts, far ? 9 : 16)
  const pos = geo.attributes.position as THREE.BufferAttribute
  const bend = (rnd() - 0.5) * h * 0.12, bendA = rnd() * Math.PI * 2
  const twist = (0.6 + rnd() * 0.8) * (rnd() < 0.5 ? -1 : 1)
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i)
    let px = pos.getX(i), pz = pos.getZ(i)
    const ang = Math.atan2(pz, px)
    const rib = 1 + 0.09 * Math.sin(ang * 7 + t * 10 * twist)
    px *= rib; pz *= rib
    const tw = t * twist * 2
    const cx = px * Math.cos(tw) - pz * Math.sin(tw), cz = px * Math.sin(tw) + pz * Math.cos(tw)
    const off = bend * t * t
    pos.setXYZ(i, cx + Math.cos(bendA) * off, y0 + t * h, cz + Math.sin(bendA) * off)
  }
  geo.computeVertexNormals()
  b.add('chitin', geo, at(x, 0, z), CHITIN, [2 * Math.PI * r0, h])
  geo.dispose()
  // a crown of three horns, lit at the tips
  const top = new THREE.Vector3(x + Math.cos(bendA) * bend, y1, z + Math.sin(bendA) * bend)
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + phase
    const curve = new THREE.CatmullRomCurve3([
      top.clone().add(new THREE.Vector3(0, -h * 0.08, 0)),
      top.clone().add(new THREE.Vector3(Math.cos(a) * r0 * 0.7, h * 0.03, Math.sin(a) * r0 * 0.7)),
      top.clone().add(new THREE.Vector3(Math.cos(a) * r0 * 1.1, h * 0.1, Math.sin(a) * r0 * 1.1)),
    ])
    horn(b, curve, r0 * 0.22)
    const tip = curve.getPoint(1)
    b.add('glow', BOX, at(tip.x, tip.y, tip.z, a, 0.25, 0.25, 0.25), 0xffffff)
  }
}

/** A tapering horn or root along a curve (radius falls to a point). */
export function horn(b: Batcher, curve: THREE.Curve<THREE.Vector3>, r: number, key: 'chitin' | 'metal' = 'chitin'): void {
  const tube = new THREE.TubeGeometry(curve, 14, 1, 7, false)
  const pos = tube.attributes.position as THREE.BufferAttribute
  const uvs = tube.attributes.uv as THREE.BufferAttribute
  // TubeGeometry lays rings along u: pull each ring toward the curve by its taper
  for (let i = 0; i < pos.count; i++) {
    const u = uvs.getX(i)
    const c = curve.getPointAt(Math.min(1, u)) // TubeGeometry places its rings by arc length
    const k = r * (1 - u * 0.92)
    pos.setXYZ(i, c.x + (pos.getX(i) - c.x) * k, c.y + (pos.getY(i) - c.y) * k, c.z + (pos.getZ(i) - c.z) * k)
  }
  tube.computeVertexNormals()
  b.add(key, tube, at(0, 0, 0), key === 'chitin' ? CHITIN_DARK : 0xffffff, [curve.getLength(), 2 * Math.PI * r])
  tube.dispose()
}

/** Roots that grip a structure of radius r from height y down to the ground and spread out. */
export function roots(b: Batcher, x: number, z: number, r: number, y: number, n: number, seed: number): void {
  const rnd = rng(seed)
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.6
    const spin = (rnd() - 0.5) * 1.6
    const pts: THREE.Vector3[] = []
    for (let k = 0; k <= 6; k++) {
      const t = k / 6
      const rr = r + 0.25 + t * t * (3 + rnd() * 4)
      const aa = a + spin * t
      pts.push(new THREE.Vector3(x + Math.cos(aa) * rr, Math.max(0.15, y * (1 - t) * (1 - t * 0.3)), z + Math.sin(aa) * rr))
    }
    horn(b, new THREE.CatmullRomCurve3(pts), 0.55 + rnd() * 0.45)
  }
}

/** A ribbed egg pod standing on the ground (or on a surface at y), its tip glowing. */
export function pod(b: Batcher, x: number, y: number, z: number, s: number, seed: number): void {
  const rnd = rng(seed)
  const pts: THREE.Vector2[] = []
  for (let i = 0; i <= 14; i++) {
    const t = i / 14
    pts.push(new THREE.Vector2(Math.max(0.02, Math.sin(Math.PI * Math.pow(t, 0.8)) * (0.55 + 0.45 * (1 - t)) * 0.5), t))
  }
  const geo = new THREE.LatheGeometry(pts, 12)
  const pos = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const ang = Math.atan2(pos.getZ(i), pos.getX(i))
    const k = 1 + 0.12 * Math.cos(ang * 6)
    pos.setX(i, pos.getX(i) * k); pos.setZ(i, pos.getZ(i) * k)
  }
  geo.computeVertexNormals()
  const lean = (rnd() - 0.5) * 0.5
  b.add('chitin', geo, at(x, y, z, rnd() * 6, s, s * (1.2 + rnd() * 0.5), s, lean, (rnd() - 0.5) * 0.4), CHITIN, [s * 3, s * 2])
  geo.dispose()
}

/** A hive mouth for a vent: a ribbed crater rim, inward-curling teeth, a glowing throat, roots across the ground. */
export function hiveMouth(b: Batcher, x: number, z: number, seed: number): void {
  const rnd = rng(seed)
  const pts: THREE.Vector2[] = []
  for (let i = 0; i <= 12; i++) {
    const t = i / 12
    pts.push(new THREE.Vector2(3.6 + Math.sin(t * Math.PI) * 1.2 + t * 2.2, Math.sin(t * Math.PI) * 1.6 + (1 - t) * 0.1))
  }
  const rim = new THREE.LatheGeometry(pts, 28)
  const pos = rim.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const ang = Math.atan2(pos.getZ(i), pos.getX(i))
    const k = 1 + 0.08 * Math.sin(ang * 9) + 0.05 * Math.sin(ang * 3 + 1)
    pos.setX(i, pos.getX(i) * k); pos.setZ(i, pos.getZ(i) * k); pos.setY(i, pos.getY(i) * (1 + 0.25 * Math.sin(ang * 5)))
  }
  rim.computeVertexNormals()
  b.add('chitin', rim, at(x, 0, z), CHITIN_DARK, [30, 5])
  rim.dispose()
  const throat = new THREE.CircleGeometry(3.7, 28)
  b.add('glow', throat, at(x, 0.06, z, 0, 1, 1, 1, -Math.PI / 2), 0x4aa098)
  throat.dispose()
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + rnd() * 0.3
    const r0 = 4.4 + rnd() * 0.6
    const len = 3.5 + rnd() * 2.5
    horn(b, new THREE.CatmullRomCurve3([
      new THREE.Vector3(x + Math.cos(a) * r0, 1.2, z + Math.sin(a) * r0),
      new THREE.Vector3(x + Math.cos(a) * (r0 - 0.4), 1.2 + len * 0.6, z + Math.sin(a) * (r0 - 0.4)),
      new THREE.Vector3(x + Math.cos(a) * (r0 - 1.8), 1.2 + len, z + Math.sin(a) * (r0 - 1.8)),
    ]), 0.55)
  }
  roots(b, x, z, 5.6, 0.6, 6, seed + 3)
}

/** A slab of rubble or a fallen beam, for scatter. */
export function rubble(b: Batcher, x: number, z: number, s: number, seed: number, key: 'concrete' | 'metal' | 'rust' = 'concrete', tone = 0x9a9284): void {
  const rnd = rng(seed)
  if (key !== 'concrete') {
    b.add(key, BOX, at(x, 0.2 * s, z, rnd() * 6, 4 * s, 0.4 * s, 0.4 * s, 0, (rnd() - 0.5) * 0.3), 0x6a5a4c)
    return
  }
  b.add('concrete', DODECA, at(x, s * 0.2, z, rnd() * 6, s * (0.8 + rnd() * 0.6), s * (0.4 + rnd() * 0.3), s * (0.8 + rnd() * 0.6), (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5), tone)
}

export { cylOpen }
