// [CMP-6, HUB-1..4] The carrier's hangar bay: the frame stands in a maintenance cradle on a lit rack while the hub
// panels show. Built once from the scenery kit (merged per material, the same Flux textures as the arenas), far from
// every arena, and shown only on the hub screen (the arena is hidden then). Through the open bay door: the colony world
// from orbit. The frame faces +z, toward the camera; the panels cover the left of the view.
import * as THREE from 'three'
import { Batcher, materials, at, mul, BOX, CYL } from './scenery/kit.ts'
import { containerStack } from './scenery/pieces.ts'
import { bakeContact, shadeFloor } from './scenery/contact.ts'

export const HANGAR_POS = { x: 0, z: 600 }

const cyl8 = CYL(8)
const cyl16 = CYL(16)
const STEEL = 0x5a5f66
const DARK_STEEL = 0x34383e
const YELLOW = 0xc99a2e
const BLACK = 0x1c1c1e

/** Alternating yellow and black blocks along local x from -len/2 to len/2: a painted hazard edge. */
function hazard(b: Batcher, m: THREE.Matrix4, len: number, w: number, h = 0.02, step = 0.9): void {
  const n = Math.max(1, Math.round(len / step))
  for (let i = 0; i < n; i++) b.add('metal', BOX, mul(m, at(-len / 2 + (i + 0.5) * (len / n), h / 2, 0, 0, len / n, h, w)), i % 2 ? BLACK : YELLOW)
}

/** A railing along local x: posts every 1.2 m, a top and a mid rail, 1.1 m high. */
function railing(b: Batcher, m: THREE.Matrix4, len: number): void {
  for (let x = -len / 2; x <= len / 2 + 0.01; x += 1.2) b.add('metal', BOX, mul(m, at(x, 0.55, 0, 0, 0.06, 1.1, 0.06)), YELLOW)
  for (const y of [1.1, 0.6]) b.add('metal', BOX, mul(m, at(0, y, 0, 0, len, 0.05, 0.05)), YELLOW)
}

/** One side of the maintenance cradle: a lattice tower, two catwalks reaching in toward the frame, a clamp arm at the
 *  shoulder and a work lamp aimed at the chest. `s` is -1 (frame's left as the camera sees it) or 1. */
function cradleTower(b: Batcher, s: number): void {
  const cx = s * 6.2, cz = -1.2, h = 13
  for (const dx of [-0.9, 0.9]) for (const dz of [-0.9, 0.9]) b.add('metal', BOX, at(cx + dx, h / 2, cz + dz, 0, 0.3, h, 0.3), STEEL)
  for (let y = 1.6; y < h; y += 3.2) {
    for (const dz of [-0.9, 0.9]) b.add('metal', BOX, at(cx, y, cz + dz, 0, 1.8, 0.2, 0.2), STEEL)
    for (const dx of [-0.9, 0.9]) b.add('metal', BOX, at(cx + dx, y, cz, 0, 0.2, 0.2, 1.8), STEEL)
    // diagonal braces on the outer and back faces
    if (y + 3.2 < h) {
      b.add('metal', BOX, at(cx + s * 0.9, y + 1.6, cz, 0, 0.14, 3.6, 0.14, 0.52), DARK_STEEL)
      b.add('metal', BOX, at(cx, y + 1.6, cz - 0.9, 0, 0.14, 3.6, 0.14, 0, 0.52 * s), DARK_STEEL)
    }
  }
  b.add('metal', BOX, at(cx, h + 0.2, cz, 0, 2.4, 0.4, 2.4), DARK_STEEL)
  // catwalks: grating decks from the tower in to the frame, railed on the open sides
  for (const y of [3.4, 6.6]) {
    const inner = s * 2.9, outer = s * 7.1
    const mid = (inner + outer) / 2, w = Math.abs(outer - inner)
    b.add('metal', BOX, at(mid, y, cz, 0, w, 0.14, 2.6), 0x4a4e54)
    hazard(b, at(inner + s * 0.15, y + 0.07, cz, Math.PI / 2), 2.6, 0.3, 0.02, 0.5)
    for (const dz of [-1.3, 1.3]) railing(b, at(mid, y + 0.07, cz + dz), w)
    b.add('metal', BOX, at(mid, y - 0.35, cz, 0, w, 0.5, 0.18), DARK_STEEL) // the deck's spine
  }
  // the shoulder clamp: an arm in to just short of the frame's pack, a pad on the end
  b.add('metal', BOX, at(s * 4.4, 5.3, cz - 0.6, 0, 3.6, 0.55, 0.7), YELLOW)
  b.add('metal', BOX, at(s * 2.55, 5.3, cz - 0.6, 0, 0.35, 1.1, 1.1), DARK_STEEL)
  // a work lamp on the tower, aimed in and down at the chest
  const lamp = at(cx - s * 0.9, 9.2, cz + 0.9, -s * 0.9, 1, 1, 1, 0.45)
  b.add('metal', BOX, mul(lamp, at(0, 0, 0, 0, 1.2, 0.7, 0.5)), 0x2a2c2f)
  b.add('lamp', BOX, mul(lamp, at(0, 0, 0.26, 0, 1.0, 0.52, 0.02)), 0xffffff)
  // a ladder up the outer face
  for (let y = 0.4; y < h; y += 0.4) b.add('metal', BOX, at(cx + s * 1.25, y, cz, 0, 0.05, 0.05, 0.6), DARK_STEEL)
  for (const dz of [-0.3, 0.3]) b.add('metal', BOX, at(cx + s * 1.25, h / 2, cz + dz, 0, 0.06, h, 0.06), DARK_STEEL)
}

/** A hose or cable hanging between two points with a sag. */
function hose(b: Batcher, a: THREE.Vector3, z: THREE.Vector3, sag: number, r: number, colour = 0x1a1a1c): void {
  const mid = a.clone().lerp(z, 0.5)
  mid.y -= sag
  const curve = new THREE.CatmullRomCurve3([a, a.clone().lerp(mid, 0.6).setY(a.y - sag * 0.6), mid, z.clone().lerp(mid, 0.6).setY(z.y - sag * 0.6), z])
  const len = curve.getLength()
  const tube = new THREE.TubeGeometry(curve, Math.max(8, Math.round(len * 1.5)), r, 6, false)
  b.add('dark', tube, new THREE.Matrix4(), colour, [len, 1])
  tube.dispose()
}

/** A pallet of shoulder missile pods: an olive box with a 4 x 3 grid of dark tubes in its face. */
function podPallet(b: Batcher, x: number, z: number, yaw: number, layers: number): void {
  const m = at(x, 0, z, yaw)
  b.add('metal', BOX, mul(m, at(0, 0.12, 0, 0, 2.6, 0.24, 1.4)), 0x6a5a3c)
  for (let l = 0; l < layers; l++) for (const px of [-0.62, 0.62]) {
    const pod = mul(m, at(px, 0.24 + l * 1.02, 0))
    b.add('container', BOX, mul(pod, at(0, 0.5, 0, 0, 1.18, 1.0, 1.3)), 0x5c6444)
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) b.add('dark', cyl8, mul(pod, at(-0.39 + i * 0.26, 0.24 + j * 0.26, 0.66, 0, 0.09, 0.04, 0.09, Math.PI / 2)), 0x0c0c0e)
    b.add('metal', BOX, mul(pod, at(0, 0.98, 0.5, 0, 1.18, 0.06, 0.25)), YELLOW)
  }
}

/** The view through the bay door: stars over the night side of the colony world, its limb lit by a far sun. */
function spaceTexture(): THREE.CanvasTexture {
  const w = 2048, h = 1024
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const g = c.getContext('2d')!
  const sky = g.createLinearGradient(0, 0, 0, h)
  sky.addColorStop(0, '#020308'); sky.addColorStop(0.6, '#060a16'); sky.addColorStop(1, '#0b1224')
  g.fillStyle = sky
  g.fillRect(0, 0, w, h)
  let s = 77
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 1400; i++) {
    const x = rnd() * w, y = rnd() * h * 0.8, r = rnd() < 0.04 ? 1.6 : 0.4 + rnd() * 0.8
    g.fillStyle = `rgba(${200 + rnd() * 55},${210 + rnd() * 45},255,${0.3 + rnd() * 0.7})`
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill()
  }
  // a band of faint nebula
  for (let i = 0; i < 40; i++) {
    const x = w * (0.1 + rnd() * 0.8), y = h * (0.15 + rnd() * 0.25), r = 60 + rnd() * 160
    const gr = g.createRadialGradient(x, y, 0, x, y, r)
    gr.addColorStop(0, 'rgba(70,110,160,0.07)'); gr.addColorStop(1, 'rgba(70,110,160,0)')
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2)
  }
  // the planet: a huge dark disc whose top edge crosses the lower view, an amber-and-blue limb on the sunward side
  const px = w * 0.62, py = h * 2.35, pr = h * 1.75
  const limb = g.createRadialGradient(px, py, pr * 0.97, px, py, pr * 1.05)
  limb.addColorStop(0, 'rgba(255,150,60,0.0)'); limb.addColorStop(0.42, 'rgba(255,170,90,0.85)'); limb.addColorStop(0.6, 'rgba(110,170,255,0.55)'); limb.addColorStop(1, 'rgba(60,110,220,0)')
  g.fillStyle = limb
  g.beginPath(); g.arc(px, py, pr * 1.05, 0, Math.PI * 2); g.fill()
  const body = g.createRadialGradient(px - pr * 0.3, py - pr * 0.9, pr * 0.1, px, py, pr)
  body.addColorStop(0, '#2a2420'); body.addColorStop(0.5, '#120f10'); body.addColorStop(1, '#07070a')
  g.fillStyle = body
  g.beginPath(); g.arc(px, py, pr, 0, Math.PI * 2); g.fill()
  // city lights on the night side: the colony belt, a dark gap where the Bloom took it
  for (let i = 0; i < 900; i++) {
    const a = -Math.PI / 2 + (rnd() - 0.5) * 0.9, d = pr * (0.9 + rnd() * 0.095)
    const x = px + Math.cos(a) * d, y = py + Math.sin(a) * d
    if (y > h || Math.abs(a + Math.PI / 2) < 0.06) continue
    g.fillStyle = `rgba(255,${170 + rnd() * 60},${90 + rnd() * 50},${0.25 + rnd() * 0.5})`
    g.fillRect(x, y, 1.4, 1.4)
  }
  // the ring, a thin pale arc
  g.strokeStyle = 'rgba(210,200,180,0.35)'; g.lineWidth = 3
  g.beginPath(); g.ellipse(px, py - pr * 0.82, pr * 1.45, pr * 0.16, -0.05, Math.PI * 1.05, Math.PI * 1.95); g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** "BAY 02" in stencil letters for the wall. */
function bayLabel(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 1024; c.height = 256
  const g = c.getContext('2d')!
  g.font = '700 180px "Arial Narrow", "Roboto Condensed", Arial, sans-serif'
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillStyle = 'rgba(214,170,70,0.92)'
  g.fillText('BAY 02', 512, 136)
  g.globalCompositeOperation = 'destination-out' // stencil breaks
  for (let x = 120; x < 1000; x += 118) g.fillRect(x, 60, 9, 150)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** A soft beam of light from a ceiling lamp: brightest at the lamp, gone at the floor, faded at its edges. */
function lightCone(top: THREE.Vector3, r: number, h: number, colour: number, k: number): THREE.Mesh {
  const geo = new THREE.ConeGeometry(r, h, 32, 1, true)
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { col: { value: new THREE.Color(colour).multiplyScalar(k) } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying float vY;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        vY = position.y / ${h.toFixed(2)} + 0.5; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 col; varying vec3 vN; varying vec3 vV; varying float vY;
      void main(){ float f = pow(abs(dot(vN, vV)), 2.0); gl_FragColor = vec4(col, f * vY * vY * 0.5); }`,
  })
  const m = new THREE.Mesh(geo, mat)
  m.position.set(top.x, top.y - h / 2, top.z)
  m.renderOrder = 3
  return m
}

export function buildHangar(scene: THREE.Scene, renderer?: THREE.WebGLRenderer): THREE.Group {
  const root = new THREE.Group()
  root.position.set(HANGAR_POS.x, 0, HANGAR_POS.z)
  const b = new Batcher(!!renderer)

  // ---- the deck: steel plate with seams, lanes painted yellow, a hazard border round the rack
  b.add('rust', new THREE.PlaneGeometry(96, 76).rotateX(-Math.PI / 2), at(0, 0, -8), 0x80848a)
  for (let x = -42; x <= 42; x += 6) b.add('dark', BOX, at(x, 0.006, -8, 0, 0.06, 0.012, 76), 0x0e0e10)
  for (let z = -44; z <= 28; z += 6) b.add('dark', BOX, at(0, 0.006, z, 0, 96, 0.012, 0.06), 0x0e0e10)
  for (const x of [-11, 11]) b.add('metal', BOX, at(x, 0.008, -2, 0, 0.32, 0.016, 52), YELLOW)
  for (const [x, z, yaw, len] of [[0, 5.5, 0, 11], [0, -5.5, 0, 11], [5.5, 0, Math.PI / 2, 11], [-5.5, 0, Math.PI / 2, 11]] as const) hazard(b, at(x, 0.008, z, yaw), len, 0.5)
  // the rack: an eight-sided plate, a darker centre, clamp shoes either side of the feet
  b.add('metal', cyl8, at(0, 0.03, 0, Math.PI / 8, 4.7, 0.06, 4.7), 0x4a4e54)
  b.add('dark', cyl8, at(0, 0.065, 0, Math.PI / 8, 3.6, 0.01, 3.6), 0x18191b)
  for (const s of [-1, 1]) b.add('metal', BOX, at(s * 1.9, 0.15, 0.4, 0, 0.6, 0.3, 2), YELLOW)

  // ---- the cradle round the frame, with hoses from the tower tops into its back
  cradleTower(b, -1)
  cradleTower(b, 1)
  for (const s of [-1, 1]) {
    hose(b, new THREE.Vector3(s * 6.2, 13.1, -1.4), new THREE.Vector3(s * 1.0, 6.2, -1.6), 1.8, 0.12)
    hose(b, new THREE.Vector3(s * 6.0, 13.1, -0.8), new THREE.Vector3(s * 1.6, 4.8, -1.4), 2.6, 0.08, 0x3a2a1a)
    hose(b, new THREE.Vector3(s * 5.3, 0.1, -0.2), new THREE.Vector3(s * 2.2, 0.1, 1.6), 0.0, 0.1) // along the deck
  }

  // ---- the back wall: ribbed plate round an open bay door; the door leaves drawn back either side
  const wz = -18, doorL = -9, doorR = 13, doorH = 14, wallH = 24
  const wall = (x0: number, x1: number, y0: number, y1: number) => b.add('metal', BOX, at((x0 + x1) / 2, (y0 + y1) / 2, wz, 0, x1 - x0, y1 - y0, 0.8), 0x4a4f55)
  wall(-48, doorL - 1.2, 0, wallH)
  wall(doorR + 1.2, 48, 0, wallH)
  wall(doorL - 1.2, doorR + 1.2, doorH + 1.2, wallH)
  for (let x = -46; x <= 46; x += 4) if (x < doorL - 1.2 || x > doorR + 1.2) b.add('metal', BOX, at(x, wallH / 2, wz + 0.5, 0, 0.5, wallH, 0.4), DARK_STEEL)
  for (const y of [7.5, 15.5]) {
    for (const [x0, x1] of [[-48, doorL - 1.2], [doorR + 1.2, 48]] as const) {
      b.add('metal', BOX, at((x0 + x1) / 2, y, wz + 0.6, 0, x1 - x0, 0.6, 0.3), DARK_STEEL)
      for (let x = x0 + 3; x < x1 - 2; x += 8) b.add('lamp', BOX, at(x, y - 0.55, wz + 0.78, 0, 2.2, 0.16, 0.04), 0xffb060)
    }
  }
  // the door frame: thick jambs and a lintel striped for hazard
  for (const x of [doorL - 0.6, doorR + 0.6]) {
    b.add('metal', BOX, at(x, doorH / 2, wz + 0.2, 0, 1.2, doorH, 1.6), DARK_STEEL)
    for (let y = 0.45; y < doorH; y += 0.9) b.add('metal', BOX, at(x, y, wz + 1.02, 0, 1.2, 0.9, 0.02), Math.round(y / 0.9) % 2 ? BLACK : YELLOW)
  }
  b.add('metal', BOX, at((doorL + doorR) / 2, doorH + 0.6, wz + 0.2, 0, doorR - doorL + 2.4, 1.2, 1.6), DARK_STEEL)
  for (let i = 0; i < 26; i++) { // the lintel's face, striped
    const x = doorL - 1.2 + (i + 0.5) * ((doorR - doorL + 2.4) / 26)
    b.add('metal', BOX, at(x, doorH + 0.6, wz + 1.02, 0, (doorR - doorL + 2.4) / 26, 1.2, 0.02), i % 2 ? BLACK : YELLOW)
  }
  b.add('metal', BOX, at((doorL + doorR) / 2, 0.15, wz + 0.2, 0, doorR - doorL, 0.3, 1.8), 0x2a2d31) // the sill
  for (const x of [doorL - 1.2 - 5.5, doorR + 1.2 + 5.5]) {
    b.add('metal', BOX, at(x, doorH / 2, wz + 1.6, 0, 11, doorH, 0.7), 0x3e4349)
    for (let y = 1.5; y < doorH; y += 2.5) b.add('metal', BOX, at(x, y, wz + 2.0, 0, 11, 0.25, 0.15), DARK_STEEL)
  }

  // ---- side walls and the right-hand bay: stacked containers, pod pallets, crates
  for (const s of [-1, 1]) {
    b.add('metal', BOX, at(s * 34, wallH / 2, -4, 0, 0.8, wallH, 44), 0x464b51)
    for (let z = -24; z <= 16; z += 5) b.add('metal', BOX, at(s * 33.5, wallH / 2, z, 0, 0.4, wallH, 0.5), DARK_STEEL)
    for (let z = -22; z <= 14; z += 8) b.add('lamp', BOX, at(s * 33.4, 9, z, 0, 0.04, 0.18, 2.6), 0xffb060)
  }
  containerStack(b, 19, -10, 4, 8, 41)
  containerStack(b, 24.5, -4, 3, 5, 42)
  containerStack(b, -22, -11, 4, 10, 43)
  podPallet(b, 9.2, -4.5, -0.25, 2)
  podPallet(b, 12.6, -2.2, -0.6, 1)
  podPallet(b, 15.5, -7, 0.1, 2)
  for (const [x, z, s, c] of [[8.4, 2.8, 0.9, 0x6a5a3c], [9.5, 3.4, 0.6, 0x5c6444], [-8.2, 3.6, 0.8, 0x6a5a3c]] as const) b.add('container', BOX, at(x, s / 2, z, x, s * 1.4, s, s), c)
  // a tool cart and a cable drum by the rack
  b.add('metal', BOX, at(-7.2, 0.75, 2.6, 0.3, 1.4, 0.9, 0.7), 0x8a2a22)
  b.add('metal', BOX, at(-7.2, 1.25, 2.6, 0.3, 1.5, 0.08, 0.8), 0x2a2c2f)
  for (const dx of [-0.55, 0.55]) for (const dz of [-0.25, 0.25]) b.add('dark', cyl8, mul(at(-7.2, 0, 2.6, 0.3), at(dx, 0.14, dz, 0, 0.14, 0.08, 0.14, Math.PI / 2)), 0x101010)
  b.add('rust', cyl16, at(7.6, 0.75, 0.8, 0.4, 0.75, 0.9, 0.75, 0, Math.PI / 2), 0x6a4a34, [4.7, 0.9])
  b.add('dark', cyl16, at(7.6, 0.75, 0.8, 0.4, 0.55, 0.95, 0.55, 0, Math.PI / 2), 0x151515, [3.5, 0.9])

  // ---- the ceiling: trusses, lamp strips, an overhead crane bridge
  for (let x = -32; x <= 32; x += 8) b.add('metal', BOX, at(x, wallH - 0.8, -4, 0, 0.7, 1.6, 46), 0x2e3136)
  for (let z = -18; z <= 14; z += 8) b.add('metal', BOX, at(0, wallH - 1.8, z, 0, 68, 0.5, 0.5), 0x2e3136)
  for (let x = -28; x <= 28; x += 8) for (let z = -14; z <= 10; z += 8) b.add('lamp', BOX, at(x, wallH - 1.65, z, 0, 2.4, 0.08, 0.5), 0xfff0d8)
  b.add('metal', BOX, at(0, 20.5, -6, 0, 66, 1.5, 1.2), YELLOW)
  b.add('metal', BOX, at(3, 19.5, -6, 0, 3, 1.2, 2.2), DARK_STEEL)

  const mats = materials(0.1)
  // [ART-10] contact shadows on the deck: baked in the hangar's own frame, read in world space
  root.userData.contacts = b.contact?.length ?? 0
  const contact = renderer && b.contact ? bakeContact(renderer, b.contact, new THREE.Vector2(0, -8), 96, 1024, 0.75) : null
  if (contact) {
    contact.centre.add(new THREE.Vector2(HANGAR_POS.x, HANGAR_POS.z))
    for (const k of ['rust', 'dark', 'metal'] as const) shadeFloor(mats[k], contact)
  }
  root.add(b.build(mats, true))
  root.userData.tris = b.tris

  // ---- the view out: space and the colony world, a faint cyan field across the opening
  const space = new THREE.Mesh(new THREE.PlaneGeometry(90, 45), new THREE.MeshBasicMaterial({ map: spaceTexture(), fog: false }))
  space.position.set(2, 8, -40)
  root.add(space)
  const field = new THREE.Mesh(new THREE.PlaneGeometry(doorR - doorL, doorH), new THREE.MeshBasicMaterial({ color: 0x0e3a40, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))
  field.position.set((doorL + doorR) / 2, doorH / 2, wz + 0.1)
  root.add(field)
  const label = new THREE.Mesh(new THREE.PlaneGeometry(8, 2), new THREE.MeshStandardMaterial({ map: bayLabel(), transparent: true, roughness: 0.8, metalness: 0.2 }))
  label.position.set(20, 19, wz + 0.45)
  root.add(label)

  // ---- live parts: the rack's ring, the door's warning lamps, the crane hook, beams of lamp light, dust
  const cyan = new THREE.MeshStandardMaterial({ color: 0x041414, emissive: new THREE.Color(0x5ff3e0), emissiveIntensity: 1.4 })
  const ring = new THREE.Mesh(new THREE.TorusGeometry(4.3, 0.06, 6, 64), cyan)
  ring.rotation.x = Math.PI / 2
  ring.position.y = 0.08
  root.add(ring)
  const warn = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff5a2a).multiplyScalar(2.2) })
  for (const x of [doorL - 0.6, doorR + 0.6]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.3), warn)
    l.position.set(x, doorH + 1.6, wz + 1.1)
    root.add(l)
  }
  const hook = new THREE.Group()
  hook.position.set(3, 19, -6)
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 6, 6), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6, metalness: 0.6 }))
  cable.position.y = -3
  const block = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.6), new THREE.MeshStandardMaterial({ color: YELLOW, roughness: 0.6, metalness: 0.5 }))
  block.position.y = -6.4
  hook.add(cable, block)
  root.add(hook)
  for (const [x, z] of [[0, 2], [-8, -6], [8, -6]] as const) root.add(lightCone(new THREE.Vector3(x, wallH - 1.7, z), x === 0 ? 4.2 : 3.2, wallH - 1.7, 0xffe8c8, x === 0 ? 0.32 : 0.22))
  const N = 260
  const mp = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) { mp[i * 3] = (Math.random() - 0.5) * 30; mp[i * 3 + 1] = Math.random() * 18; mp[i * 3 + 2] = -14 + Math.random() * 24 }
  const mg = new THREE.BufferGeometry()
  mg.setAttribute('position', new THREE.BufferAttribute(mp, 3))
  const motes = new THREE.Points(mg, new THREE.PointsMaterial({ color: 0xffd8a8, size: 0.06, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))
  root.add(motes)

  // light: a key spot on the rack, warm fill from the deck lamps, a cold rim from the door
  const key = new THREE.SpotLight(0xfff1dc, 42, 60, Math.PI / 6, 0.8, 1.6)
  key.position.set(4, 20, 12)
  key.target.position.set(0, 5.5, 0)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  root.add(key, key.target)
  const fill = new THREE.PointLight(0xffb347, 14, 40, 1.6)
  fill.position.set(-8, 4, 6)
  const rim = new THREE.PointLight(0x6fc8ff, 70, 44, 1.5)
  rim.position.set(2, 9, -12)
  root.add(fill, rim)

  let weldIn = 1.2
  const weldAt = new THREE.Vector3()
  /** Each frame on the hub: the live parts move; now and then returns where a welding torch flares on the frame. */
  root.userData.update = (dt: number, time: number): THREE.Vector3 | null => {
    cyan.emissiveIntensity = 1.2 + Math.sin(time * 1.6) * 0.35
    const on = Math.sin(time * 4) > 0
    warn.color.setRGB(on ? 2.2 : 0.25, on ? 0.8 : 0.1, 0.1)
    hook.rotation.z = Math.sin(time * 0.7) * 0.03
    hook.rotation.x = Math.sin(time * 0.53 + 1) * 0.02
    const p = mg.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < N; i++) {
      let y = p.getY(i) + dt * (0.15 + (i % 7) * 0.03)
      if (y > 18) y = 0
      p.setXYZ(i, p.getX(i) + Math.sin(time * 0.3 + i) * dt * 0.1, y, p.getZ(i))
    }
    p.needsUpdate = true
    weldIn -= dt
    if (weldIn > 0) return null
    weldIn = 1.4 + Math.random() * 3
    const s = Math.random() < 0.5 ? -1 : 1 // a technician on a catwalk working on the frame's arm
    return weldAt.set(HANGAR_POS.x + s * 2.95, Math.random() < 0.5 ? 3.5 : 6.7, HANGAR_POS.z - 1.2 + (Math.random() - 0.5) * 1.6)
  }
  root.visible = false
  scene.add(root)
  return root
}
