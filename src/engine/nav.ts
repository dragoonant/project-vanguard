// D30 story mode: the walkable ground of a level and the paths across it [LVL-2, LVL-3, NAV-1..3]. Pure, no RNG.
// A level's ground is the union of its zones (circles and axis-aligned rectangles) and its open links (straight
// corridors). Actors are kept inside the union; enemies and the story pilot route between zones through the links.
import type { LevelDef, Vec2 } from './types.ts'

export type Piece =
  | { kind: 'circle'; x: number; z: number; r: number; zone: number; link: -1 }
  | { kind: 'box'; x: number; z: number; ux: number; uz: number; hl: number; hw: number; zone: number; link: number }

export interface Nav { pieces: Piece[]; L: LevelDef; open: boolean[] }

const EPS = 1e-6
/** [LVL-2] A link reaches this far past each end into its zones, so that a zone and a link, each shrunk by an actor's radius, still meet. */
const LINK_OVERLAP = 6

/** [LVL-3] A link is open when it has no gate or its gate zone is done. */
export function openLinks(L: LevelDef, done: readonly string[]): boolean[] {
  return L.links.map((k) => !k.gate || done.includes(k.gate))
}

export function buildNav(L: LevelDef, done: readonly string[]): Nav {
  const open = openLinks(L, done)
  const pieces: Piece[] = []
  L.zones.forEach((zn, i) => {
    const s = zn.shape
    if (s.kind === 'circle') pieces.push({ kind: 'circle', x: s.x, z: s.z, r: s.r, zone: i, link: -1 })
    else pieces.push({ kind: 'box', x: s.x, z: s.z, ux: 1, uz: 0, hl: s.w / 2, hw: s.d / 2, zone: i, link: -1 })
  })
  L.links.forEach((k, i) => {
    if (!open[i]) return
    const dx = k.to.x - k.from.x, dz = k.to.z - k.from.z
    const len = Math.hypot(dx, dz)
    if (len < EPS) return
    pieces.push({ kind: 'box', x: (k.from.x + k.to.x) / 2, z: (k.from.z + k.to.z) / 2, ux: dx / len, uz: dz / len, hl: len / 2 + LINK_OVERLAP, hw: k.w / 2, zone: -1, link: i })
  })
  return { pieces, L, open }
}

/** Distance from p to the piece's edge once shrunk by r: positive inside. */
export function inner(pc: Piece, x: number, z: number, r: number): number {
  if (pc.kind === 'circle') return pc.r - r - Math.hypot(x - pc.x, z - pc.z)
  const dx = x - pc.x, dz = z - pc.z
  const a = dx * pc.ux + dz * pc.uz, b = -dx * pc.uz + dz * pc.ux
  return Math.min(pc.hl - Math.abs(a), pc.hw - Math.abs(b)) - r
}

/** [LVL-2] How far p is inside the ground (the deepest piece it stands in); negative outside every piece. */
export function depth(n: Nav, x: number, z: number, r = 0): number {
  let best = -Infinity
  for (const pc of n.pieces) { const d = inner(pc, x, z, r); if (d > best) best = d }
  return best
}

export const inside = (n: Nav, x: number, z: number, r = 0) => depth(n, x, z, r) >= -1e-9

function project(pc: Piece, x: number, z: number, r: number): Vec2 {
  if (pc.kind === 'circle') {
    const dx = x - pc.x, dz = z - pc.z
    const d = Math.hypot(dx, dz), lim = Math.max(0, pc.r - r)
    if (d <= lim) return { x, z }
    if (d < EPS) return { x: pc.x, z: pc.z }
    return { x: pc.x + (dx / d) * lim, z: pc.z + (dz / d) * lim }
  }
  const dx = x - pc.x, dz = z - pc.z
  const la = Math.max(0, pc.hl - r), lb = Math.max(0, pc.hw - r)
  const a = Math.max(-la, Math.min(la, dx * pc.ux + dz * pc.uz))
  const b = Math.max(-lb, Math.min(lb, -dx * pc.uz + dz * pc.ux))
  return { x: pc.x + a * pc.ux - b * pc.uz, z: pc.z + a * pc.uz + b * pc.ux }
}

/** [LVL-2] Moves p to the nearest point of the ground at least r from its edge, if it is not there already. */
export function clampInto(n: Nav, p: { x: number; z: number }, r: number) {
  if (inside(n, p.x, p.z, r)) return
  let bx = p.x, bz = p.z, bd = Infinity
  for (const pc of n.pieces) {
    const q = project(pc, p.x, p.z, r)
    const d = Math.hypot(q.x - p.x, q.z - p.z)
    if (d < bd) { bd = d; bx = q.x; bz = q.z }
  }
  p.x = bx; p.z = bz
}

/** The piece p stands deepest in, or the nearest one. */
export function pieceAt(n: Nav, x: number, z: number): number {
  let best = 0, bd = -Infinity
  n.pieces.forEach((pc, i) => { const d = inner(pc, x, z, 0); if (d > bd) { bd = d; best = i } })
  return best
}

/** The zone p stands in (the deepest zone piece), or -1 when it is only in a link or outside. */
export function zoneAt(n: Nav, x: number, z: number, r = 0): number {
  let best = -1, bd = -1e-9
  for (const pc of n.pieces) if (pc.zone >= 0) { const d = inner(pc, x, z, r); if (d >= bd) { bd = d; best = pc.zone } }
  return best
}

/** [NAV-1] Whether the straight walk from a to b stays on the ground (sampled every 1.5 m). */
export function clear(n: Nav, ax: number, az: number, bx: number, bz: number, r = 0.4): boolean {
  const d = Math.hypot(bx - ax, bz - az)
  const k = Math.max(1, Math.ceil(d / 1.5))
  for (let i = 0; i <= k; i++) {
    const t = i / k
    if (!inside(n, ax + (bx - ax) * t, az + (bz - az) * t, r)) return false
  }
  return true
}

/**
 * [NAV-2] Where to head to reach `to` from `from`: `to` itself when the straight walk is clear; otherwise the farthest
 * visible point of the corridor chain the zone graph gives (breadth first over open links), or null if no path.
 * Also gives the path's length, for an enemy that cannot see its target [NAV-3].
 */
export function route(n: Nav, from: Vec2, to: Vec2, r = 0.4): { x: number; z: number; len: number; direct: boolean } | null {
  const direct = Math.hypot(to.x - from.x, to.z - from.z)
  if (clear(n, from.x, from.z, to.x, to.z, r)) return { x: to.x, z: to.z, len: direct, direct: true }
  const L = n.L
  const za = zoneOrLinkZone(n, from), zb = zoneOrLinkZone(n, to)
  if (za < 0 || zb < 0) return null
  // breadth first over zones, through open links
  const prev = new Map<number, { zone: number; link: number }>()
  const seen = new Set([za])
  const q = [za]
  while (q.length) {
    const z = q.shift() as number
    if (z === zb) break
    L.links.forEach((k, i) => {
      if (!n.open[i]) return
      const ia = L.zones.findIndex((zz) => zz.id === k.a), ib = L.zones.findIndex((zz) => zz.id === k.b)
      const other = ia === z ? ib : ib === z ? ia : -1
      if (other < 0 || seen.has(other)) return
      seen.add(other); prev.set(other, { zone: z, link: i }); q.push(other)
    })
  }
  const pts: Vec2[] = []
  if (za !== zb) {
    if (!prev.has(zb)) return null
    const chain: { from: number; link: number }[] = []
    for (let z = zb; z !== za;) { const p = prev.get(z) as { zone: number; link: number }; chain.unshift({ from: p.zone, link: p.link }); z = p.zone }
    for (const c of chain) {
      const k = L.links[c.link]
      const fromA = L.zones[c.from].id === k.a
      pts.push(fromA ? k.from : k.to, fromA ? k.to : k.from)
    }
  }
  pts.push(to)
  let len = 0, px = from.x, pz = from.z
  for (const p of pts) { len += Math.hypot(p.x - px, p.z - pz); px = p.x; pz = p.z }
  for (let i = pts.length - 1; i >= 0; i--) if (clear(n, from.x, from.z, pts[i].x, pts[i].z, r)) return { x: pts[i].x, z: pts[i].z, len, direct: false }
  return { x: pts[0].x, z: pts[0].z, len, direct: false }
}

/** The zone a point is in, or for a point in a link only, the link's zone nearer to it. */
function zoneOrLinkZone(n: Nav, p: Vec2): number {
  const z = zoneAt(n, p.x, p.z)
  if (z >= 0) return z
  const i = pieceAt(n, p.x, p.z)
  const pc = n.pieces[i]
  if (pc.link < 0) return pc.zone
  const k = n.L.links[pc.link]
  const near = Math.hypot(p.x - k.from.x, p.z - k.from.z) <= Math.hypot(p.x - k.to.x, p.z - k.to.z) ? k.a : k.b
  return n.L.zones.findIndex((zz) => zz.id === near)
}
