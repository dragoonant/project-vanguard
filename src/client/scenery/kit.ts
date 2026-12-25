// The scenery kit: a batcher that merges every piece into one mesh per material (a handful of draw calls for a whole
// arena), the shared materials with the Flux textures (tools/art), and seeded randomness. [ART-1, ART-6]
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type MatKey =
  | 'concrete' | 'container' | 'metal' | 'rust' | 'chitin' | 'glow' | 'warm' | 'lamp' | 'facade' | 'dark' | 'soot' | 'slag'

/** Metres one texture repeat covers, for the projected UVs of each material. */
const TILE: Record<MatKey, number> = {
  concrete: 6, container: 2.6, metal: 3, rust: 4, chitin: 5, glow: 1, warm: 1, lamp: 1, facade: 24, dark: 8, soot: 6, slag: 6,
}

export const rng = (seed: number) => {
  let s = (seed >>> 0) || 1
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296)
}

const tmpN = new THREE.Vector3()
const tmpP = new THREE.Vector3()
const white = new THREE.Color(1, 1, 1)

/** Collects transformed pieces per material and merges them at the end. */
export class Batcher {
  private parts = new Map<MatKey, THREE.BufferGeometry[]>()
  tris = 0
  /** [ART-10] positions of every solid piece that starts below 4 m and is more than a flat floor plate, for the contact bake */
  readonly contact: THREE.BufferGeometry[] | null

  constructor(collectContact = false) { this.contact = collectContact ? [] : null }

  /**
   * Add a piece. `uv`: 'box' projects world-space UVs by the face's main axis (crisp texel density on hard surfaces);
   * a number pair scales the geometry's own UVs (lathes, tubes) by metres per repeat.
   */
  add(key: MatKey, geo: THREE.BufferGeometry, m: THREE.Matrix4, color: THREE.ColorRepresentation = white, uv: 'box' | [number, number] = 'box'): void {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone())
    g.applyMatrix4(m)
    if (!g.attributes.normal) g.computeVertexNormals()
    const pos = g.attributes.position as THREE.BufferAttribute
    const nor = g.attributes.normal as THREE.BufferAttribute
    const n = pos.count
    const col = new Float32Array(n * 3)
    const c = new THREE.Color(color)
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3))
    const tile = TILE[key]
    if (uv === 'box') {
      const out = new Float32Array(n * 2)
      for (let i = 0; i < n; i++) {
        tmpN.fromBufferAttribute(nor, i)
        tmpP.fromBufferAttribute(pos, i)
        const ax = Math.abs(tmpN.x), ay = Math.abs(tmpN.y), az = Math.abs(tmpN.z)
        let u: number, v: number
        if (ay >= ax && ay >= az) { u = tmpP.x; v = tmpP.z }
        else if (ax >= az) { u = tmpP.z * Math.sign(tmpN.x || 1); v = tmpP.y }
        else { u = -tmpP.x * Math.sign(tmpN.z || 1); v = tmpP.y }
        out[i * 2] = u / tile
        out[i * 2 + 1] = v / tile
      }
      g.setAttribute('uv', new THREE.BufferAttribute(out, 2))
    } else {
      const src = g.attributes.uv as THREE.BufferAttribute | undefined
      const out = new Float32Array(n * 2)
      for (let i = 0; i < n; i++) {
        out[i * 2] = (src ? src.getX(i) : 0) * uv[0] / tile
        out[i * 2 + 1] = (src ? src.getY(i) : 0) * uv[1] / tile
      }
      g.setAttribute('uv', new THREE.BufferAttribute(out, 2))
    }
    if (this.contact && !['glow', 'warm', 'lamp'].includes(key)) {
      g.computeBoundingBox()
      const bb = g.boundingBox!
      if (bb.min.y < 4 && bb.max.y > 0.12) {
        const c = new THREE.BufferGeometry()
        c.setAttribute('position', (g.attributes.position as THREE.BufferAttribute).clone())
        this.contact.push(c)
      }
    }
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k)
    g.morphAttributes = {}
    let list = this.parts.get(key)
    if (!list) this.parts.set(key, (list = []))
    list.push(g)
    this.tris += n / 3
  }

  /** One mesh per material; hard surfaces cast and take shadows, lamps and glows do not. */
  build(mats: Materials, shadows = true): THREE.Group {
    const root = new THREE.Group()
    for (const [key, list] of this.parts) {
      const geo = mergeGeometries(list, false)
      for (const g of list) g.dispose()
      if (!geo) continue
      geo.computeBoundingSphere()
      const mesh = new THREE.Mesh(geo, mats[key])
      const lit = !['glow', 'warm', 'lamp'].includes(key)
      mesh.castShadow = shadows && lit
      mesh.receiveShadow = lit
      mesh.name = `scenery-${key}`
      root.add(mesh)
    }
    this.parts.clear()
    return root
  }
}

// ---------------------------------------------------------------- textures

const loader = new THREE.TextureLoader()
const cache = new Map<string, THREE.Texture>()
const BASE = `${import.meta.env.BASE_URL}textures/`

/** A tiling texture from public/textures (the colour map in sRGB, the rest linear); cached across arenas. */
export function tex(name: string, color = true): THREE.Texture {
  const key = `${name}:${color}`
  let t = cache.get(key)
  if (!t) {
    t = loader.load(`${BASE}${name}.jpg`)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.anisotropy = 8
    if (color) t.colorSpace = THREE.SRGBColorSpace
    cache.set(key, t)
  }
  return t
}

export type Materials = Record<MatKey, THREE.Material>

/** The shared materials; `windowGlow` scales the skyline's lit windows for the sortie. */
export function materials(windowGlow: number): Materials {
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o })
  const n = (name: string, s = 1) => ({ normalMap: tex(`${name}_n`, false), normalScale: new THREE.Vector2(s, s) })
  return {
    concrete: std({ map: tex('wall-concrete'), ...n('wall-concrete', 0.9), roughness: 0.93, metalness: 0.02 }),
    container: std({ map: tex('wall-container'), ...n('wall-container', 1.4), roughness: 0.72, metalness: 0.35 }),
    metal: std({ map: tex('metal-panel'), ...n('metal-panel', 1), roughness: 0.55, metalness: 0.6 }),
    rust: std({ map: tex('ground-plate'), ...n('ground-plate', 1), roughness: 0.75, metalness: 0.5 }),
    chitin: std({ map: tex('chitin'), ...n('chitin', 1.3), emissiveMap: tex('chitin_e'), emissive: new THREE.Color(0x5ff3e0), emissiveIntensity: 1.1, roughness: 0.38, metalness: 0.15, envMapIntensity: 0.6 }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(0x5ff3e0).multiplyScalar(1.8), vertexColors: true }),
    warm: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff8a2a).multiplyScalar(2.2), vertexColors: true }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe2b0).multiplyScalar(2.4), vertexColors: true }),
    facade: std({ map: tex('facade'), ...n('facade', 0.8), emissiveMap: tex('facade_e'), emissive: new THREE.Color(0xffffff), emissiveIntensity: windowGlow, roughness: 0.95, metalness: 0 }),
    dark: std({ color: 0x2a2a30, roughness: 0.9, metalness: 0.2 }),
    soot: std({ map: tex('wall-concrete'), color: 0x3a3634, roughness: 0.97, metalness: 0 }),
    slag: std({ map: tex('ground-plate'), color: 0x3a2a22, emissive: new THREE.Color(0xff5a14), emissiveMap: tex('ground-plate'), emissiveIntensity: 0.25, roughness: 0.8, metalness: 0.3 }),
  }
}

// ---------------------------------------------------------------- matrices

const M = new THREE.Matrix4()
const Q = new THREE.Quaternion()
const E = new THREE.Euler()
const S = new THREE.Vector3()
const P = new THREE.Vector3()

/** A matrix from position, Euler rotation (radians, YXZ so yaw comes first) and scale. */
export function at(x: number, y: number, z: number, ry = 0, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0): THREE.Matrix4 {
  E.set(rx, ry, rz, 'YXZ')
  Q.setFromEuler(E)
  return M.clone().compose(P.set(x, y, z), Q, S.set(sx, sy, sz))
}

/** parent * local */
export const mul = (parent: THREE.Matrix4, local: THREE.Matrix4) => parent.clone().multiply(local)

export const BOX = new THREE.BoxGeometry(1, 1, 1)
export const CYL = (seg = 16, open = false) => new THREE.CylinderGeometry(1, 1, 1, seg, 1, open)
