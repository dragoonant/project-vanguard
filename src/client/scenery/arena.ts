// The arena for a sortie, dressed by its theme: Kessler Yard (a container yard at dusk), the Foundry Line (smelters and
// slag under smoke), the Brood Mound (a district the Bloom has swallowed). The pillars keep their collision cylinders
// exactly; what stands in each is chosen by its size. [ART-1..7]
import * as THREE from 'three'
import { bakeContact, shadeFloor } from './contact.ts'
import type { MissionData } from '../../engine/types.ts'
import { at, BOX, Batcher, CYL, materials, mul, rng, tex, type Materials } from './kit.ts'
import {
  blastFurnace, container, CONTAINER_COLOURS, containerStack, controlTower, floodMast, gantry, hiveMouth, horn, pipeRack,
  pod, roots, rubble, shedWall, smelter, spire, tank, tWall,
} from './pieces.ts'

export type ThemeId = 'yard' | 'foundry' | 'hive'

export interface Theme {
  id: ThemeId
  ground: string
  groundTile: number // metres per repeat
  groundTint: number
  fog: number
  fogDensity: number
  sky: string
  skyTint: number
  planet: boolean
  sun: number
  sunIntensity: number
  hemiSky: number
  hemiGround: number
  hemiIntensity: number
  exposure: number
  bloom: number
  motes: 'ash' | 'embers' | 'spores'
  windows: number // share of skyline windows lit
  shadowTint: number // the grade: shadows pulled toward this, highlights toward hiTint
  hiTint: number
}

export const THEMES: Record<ThemeId, Theme> = {
  yard: {
    id: 'yard', ground: 'ground-concrete', groundTile: 9, groundTint: 0x8c847c, fog: 0x4e3c44, fogDensity: 0.0078,
    sky: 'sky-yard', skyTint: 0xffffff, planet: false, sun: 0xffb978, sunIntensity: 2.9, hemiSky: 0x9aa6c8, hemiGround: 0x4a3426,
    hemiIntensity: 1.35, exposure: 1.1, bloom: 0.6, motes: 'ash', windows: 0.14, shadowTint: 0xc8c4e8, hiTint: 0xfff0dc,
  },
  foundry: {
    id: 'foundry', ground: 'ground-plate', groundTile: 7, groundTint: 0x8a8078, fog: 0x4a3024, fogDensity: 0.0085,
    sky: 'sky-foundry', skyTint: 0xffffff, planet: false, sun: 0xff9a5a, sunIntensity: 2.4, hemiSky: 0xb08a70, hemiGround: 0x3a2214,
    hemiIntensity: 1.3, exposure: 1.12, bloom: 0.75, motes: 'embers', windows: 0.05, shadowTint: 0xd8c4c0, hiTint: 0xffe4c8,
  },
  hive: {
    id: 'hive', ground: 'ground-creep', groundTile: 8, groundTint: 0x5c625f, fog: 0x1e3236, fogDensity: 0.0082,
    sky: 'sky-hive', skyTint: 0xffffff, planet: false, sun: 0xa8e8e0, sunIntensity: 2.0, hemiSky: 0x7aa8b0, hemiGround: 0x1e2a28,
    hemiIntensity: 1.25, exposure: 1.18, bloom: 0.8, motes: 'spores', windows: 0.02, shadowTint: 0xb8d8dc, hiTint: 0xf0fff8,
  },
}

const MISSION_THEME: Record<string, ThemeId> = { 'm1-yard': 'yard', 'm3-foundry': 'foundry', 'm2-hive': 'hive' }
export const themeFor = (mission: MissionData): Theme => THEMES[MISSION_THEME[mission.id] ?? 'yard']

export interface ArenaWorld {
  scene: THREE.Scene
  renderer: THREE.WebGLRenderer
  sun: THREE.DirectionalLight
  hemi: THREE.HemisphereLight
  fill: THREE.DirectionalLight
  bloom: { strength: number }
  grade: { uniforms: Record<string, { value: unknown }> }
}

export interface Arena extends THREE.Group {
  userData: { update(dt: number, camPos: THREE.Vector3): void; tris: number; theme: ThemeId; contacts: number; bakeMs: number }
}

const PHONE = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false)

/** Builds the arena for a mission into the scene, sets the sortie's light, and returns its root. */
export function buildArena(world: ArenaWorld, mission: MissionData): Arena {
  const T = themeFor(mission)
  const root = new THREE.Group() as Arena
  const R = mission.arena.radius
  const seed = [...mission.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0
  const rnd = rng(seed)
  applyLight(world, T)

  const mats = materials(T.windows * 9)
  const near = new Batcher(true) // the arena and its edge: casts shadows and leaves contact shadows [ART-10]
  const far = new Batcher() // the skyline: no shadows

  root.add(skyDome(T))
  const floor = ground(T, R)
  const decals = groundDecals(T, { cx: 0, cz: 0, size: (R + 12) * 2, R }, mission.arena.vents, seed)
  root.add(floor, decals)

  dressPillars(near, T, mission.arena.pillars, seed, rnd)
  dressVents(near, mission.arena.vents, seed, rnd)

  edge(near, T, R, rnd)
  skyline(far, T, R, rnd)
  scatter(near, T, mission, rnd)

  const contacts = near.contact!.length
  const bake0 = performance.now()
  const contact = bakeContact(world.renderer, near.contact!, new THREE.Vector2(0, 0), (R + 12) * 2, 1024)
  const bakeMs = performance.now() - bake0
  shadeFloor(floor.material as THREE.Material, contact)
  shadeFloor(decals.material as THREE.Material, contact)
  const nearG = near.build(mats)
  const farG = far.build(skylineMats(mats, T), false)
  root.add(nearG, farG)
  const lights = ventLights(mission.arena.vents)
  root.add(lights)
  const motes = makeMotes(T)
  root.add(motes.points)
  const smoke = T.id === 'foundry' ? makeSmoke(R, seed) : null
  if (smoke) root.add(smoke.group)

  let time = 0
  root.userData = {
    tris: near.tris + far.tris,
    theme: T.id,
    contacts,
    bakeMs,
    update(dt: number, camPos: THREE.Vector3) {
      time += dt
      motes.update(time, camPos)
      smoke?.update(time)
      const pulse = 0.85 + 0.15 * Math.sin(time * 2.1)
      for (const l of lights.children) (l as THREE.PointLight).intensity = 34 * pulse
    },
  }
  world.scene.add(root)
  return root
}


/** [ART-1] The pillars: exactly their collision cylinders, dressed by size and theme. */
export function dressPillars(near: Batcher, T: Theme, pillars: readonly { x: number; z: number; r: number; h: number }[], seed: number, rnd: () => number): void {
  pillars.forEach((p, i) => {
    const s = seed + i * 101
    if (T.id === 'yard') {
      if (p.r >= 5) tank(near, p.x, p.z, p.r, p.h, s)
      else if (p.h / p.r >= 7) controlTower(near, p.x, p.z, p.r, p.h)
      else {
        const top = containerStack(near, p.x, p.z, p.r, p.h, s)
        if (p.h > top + 1) { spire(near, p.x, p.z, top - 1.5, p.h, p.r * 0.62, s); roots(near, p.x, p.z, p.r * 0.9, top - 0.5, 4, s + 1) }
      }
    } else if (T.id === 'foundry') {
      if (p.r >= 5) blastFurnace(near, p.x, p.z, p.r, p.h, s)
      else smelter(near, p.x, p.z, p.r, p.h, s)
    } else {
      spire(near, p.x, p.z, 0, p.h, p.r * 0.95, s)
      roots(near, p.x, p.z, p.r * 0.85, Math.min(p.h * 0.3, 6), 6, s + 1)
      for (let k = 0; k < 4; k++) {
        const a = rnd() * Math.PI * 2, d = p.r + 1.5 + rnd() * 2.5
        pod(near, p.x + Math.cos(a) * d, 0, p.z + Math.sin(a) * d, 1 + rnd() * 0.8, s + 10 + k)
      }
    }
  })

}

/** [ART-1] The vents: hive mouths in every theme (the swarm comes out of them). */
export function dressVents(near: Batcher, vents: readonly { x: number; z: number }[], seed: number, rnd: () => number): void {
  vents.forEach((v, i) => {
    hiveMouth(near, v.x, v.z, seed + 500 + i)
    for (let k = 0; k < 3; k++) {
      const a = rnd() * Math.PI * 2, d = 8 + rnd() * 4
      pod(near, v.x + Math.cos(a) * d, 0, v.z + Math.sin(a) * d, 0.7 + rnd() * 0.6, seed + 600 + i * 7 + k)
    }
  })
}

export function applyLight(world: ArenaWorld, T: Theme): void {
  world.scene.fog = new THREE.FogExp2(T.fog, T.fogDensity)
  world.scene.background = new THREE.Color(T.fog)
  world.sun.color.set(T.sun)
  world.sun.intensity = T.sunIntensity
  world.hemi.color.set(T.hemiSky)
  world.hemi.groundColor.set(T.hemiGround)
  world.hemi.intensity = T.hemiIntensity
  world.fill.color.set(T.hemiSky)
  world.renderer.toneMappingExposure = T.exposure
  world.bloom.strength = T.bloom
  ;(world.grade.uniforms.shadowTint.value as THREE.Color).set(T.shadowTint)
  ;(world.grade.uniforms.hiTint.value as THREE.Color).set(T.hiTint)
}

// ---------------------------------------------------------------- the edge of the arena

export function edge(b: Batcher, T: Theme, R: number, rnd: () => number): void {
  if (T.id === 'yard') {
    // a wall of long containers stacked one to three high, with T-walls in the gaps
    const n = 34
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.04
      const rr = R + 4.5 + rnd() * 2.5
      const yaw = -a + Math.PI / 2 + (rnd() - 0.5) * 0.15
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr
      const layers = 1 + Math.floor(rnd() * 3)
      for (let k = 0; k < layers; k++) container(b, at(x + (rnd() - 0.5) * 0.6, k * 2.59, z + (rnd() - 0.5) * 0.6, yaw + (rnd() - 0.5) * 0.08), CONTAINER_COLOURS[Math.floor(rnd() * CONTAINER_COLOURS.length)], true)
      if (rnd() < 0.5) {
        const a2 = a + Math.PI / n
        for (let k = -1; k <= 1; k++) tWall(b, at(Math.cos(a2 + k * 0.018) * (R + 2.2), 0, Math.sin(a2 + k * 0.018) * (R + 2.2), -a2 - Math.PI / 2))
      }
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2
      floodMast(b, Math.cos(a) * (R + 3), Math.sin(a) * (R + 3), 18, -a - Math.PI / 2)
    }
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.7
      gantry(b, at(Math.cos(a) * (R + 16), 0, Math.sin(a) * (R + 16), -a + Math.PI / 2), 30, 24)
    }
    for (let i = 0; i < 12; i++) { // warehouses behind the wall
      const a = (i / 12) * Math.PI * 2 + rnd() * 0.2
      const rr = R + 30 + rnd() * 14
      const w = 24 + rnd() * 16, h = 10 + rnd() * 6
      const m = at(Math.cos(a) * rr, 0, Math.sin(a) * rr, -a - Math.PI / 2)
      shedWall(b, m, w, h, 0x8a857a, rnd() < 0.5)
      b.add('container', BOX, m.clone().multiply(at(0, h / 2, -9, 0, w, h, 18)), 0x6e6a62)
    }
  } else if (T.id === 'foundry') {
    const n = 26
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const rr = R + 6
      const m = at(Math.cos(a) * rr, 0, Math.sin(a) * rr, -a - Math.PI / 2)
      const h = 13 + (i % 3) * 3
      shedWall(b, m, 2 * Math.PI * rr / n + 0.6, h, [0x6d6a64, 0x5a5650, 0x7a6e62][i % 3], i % 4 === 0)
      b.add('container', BOX, m.clone().multiply(at(0, h / 2, -10, 0, 2 * Math.PI * rr / n + 0.6, h, 20)), 0x4e4a46)
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.15
      pipeRack(b, at(Math.cos(a) * (R + 2.5), 0, Math.sin(a) * (R + 2.5), -a + Math.PI / 2), 18, 5 + (i % 2) * 2)
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4
      smelter(b, Math.cos(a) * (R + 26), Math.sin(a) * (R + 26), 4.5, 48 + rnd() * 14, 900 + i)
    }
  } else {
    // chitin walls: spires thick at the edge, ribs arching in over it, the shells of buildings swallowed whole
    const n = 30
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.1
      const rr = R + 5 + rnd() * 6
      spire(b, Math.cos(a) * rr, Math.sin(a) * rr, 0, 9 + rnd() * 22, 2.2 + rnd() * 2, 700 + i)
    }
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rnd()
      const span = 0.18 + rnd() * 0.12
      const pts = [0, 0.5, 1].map((t) => {
        const aa = a + (t - 0.5) * span * 2
        const rr = R + 8 - Math.sin(t * Math.PI) * 6
        return new THREE.Vector3(Math.cos(aa) * rr, Math.sin(t * Math.PI) * (16 + rnd() * 10), Math.sin(aa) * rr)
      })
      horn(b, new THREE.CatmullRomCurve3(pts), 1.6)
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rnd() * 0.3
      const rr = R + 22 + rnd() * 16
      const w = 14 + rnd() * 10, h = 14 + rnd() * 18
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr
      b.add('concrete', BOX, at(x, h / 2, z, -a, w, h, w * 0.8), 0x8a8478)
      b.add('concrete', BOX, at(x + 2, h + 2, z, -a + 0.2, w * 0.5, 4, w * 0.4, 0.15, 0.2), 0x7a746a)
      roots(b, x, z, w * 0.5, h * 0.8, 5, 800 + i)
    }
  }
}

// ---------------------------------------------------------------- skyline

/**
 * [ART-8] The skyline in three rings, near, middle and far, so it has depth and parallax: towers of mixed heights and
 * outlines (setbacks, broken crowns, bare floor frames, roof clutter, masts), tower cranes left standing, stacks over
 * the foundry and spires over the mound. Its materials (`skylineMats`) haze each piece toward the sky behind it with
 * distance, thin the lit windows with it, and catch a rim of sky light on the edges.
 */
export function skyline(b: Batcher, T: Theme, R: number, rnd: () => number): void {
  const rings = [
    { n: 22, r0: R + 50, r1: R + 82, h0: 24, h1: 66, w0: 11, w1: 20, tint: 0x84828e, detail: 2 },
    { n: 34, r0: R + 105, r1: R + 160, h0: 38, h1: 110, w0: 14, w1: 26, tint: 0xa09eaa, detail: 1 },
    { n: 48, r0: R + 200, r1: R + 300, h0: 50, h1: 140, w0: 18, w1: 34, tint: 0xc4c2cc, detail: 0 },
  ]
  rings.forEach((g, li) => {
    const off = rnd() * 6.28
    for (let i = 0; i < g.n; i++) {
      const a = off + (i / g.n) * Math.PI * 2 + (rnd() - 0.5) * (2.6 / g.n)
      const rr = g.r0 + rnd() * (g.r1 - g.r0)
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr
      const yaw = -a + (rnd() - 0.5) * 0.5
      const h = g.h0 + Math.pow(rnd(), 1.6) * (g.h1 - g.h0)
      if (T.id === 'hive' && g.detail > 0 && rnd() < 0.3) { spire(b, x, z, 0, h * (0.8 + rnd() * 0.5), 5 + rnd() * 5 + li * 2, 1200 + li * 100 + i, true); continue }
      if (T.id === 'foundry' && rnd() < 0.22) { stack(b, x, z, h * (1 + rnd() * 0.4), 3 + rnd() * 3 + li * 1.5, rnd); continue }
      tower(b, x, z, yaw, g.w0 + rnd() * (g.w1 - g.w0), h, g.tint, g.detail, rnd)
      if (T.id === 'hive' && g.detail > 1 && rnd() < 0.45) spire(b, x + (rnd() - 0.5) * 8, z + (rnd() - 0.5) * 8, 0, h * (0.5 + rnd() * 0.6), 3 + rnd() * 3, 1500 + li * 100 + i, true)
    }
    // tower cranes over the unfinished blocks (the colony was still building when the Bloom came)
    if (g.detail > 0 && T.id !== 'hive') {
      for (let k = 0; k < 3; k++) {
        const a = off + rnd() * 6.28, rr = g.r0 + rnd() * (g.r1 - g.r0)
        crane(b, Math.cos(a) * rr, Math.sin(a) * rr, g.h1 * (0.9 + rnd() * 0.4), rnd() * 6.28, rnd)
      }
    }
  })
  // a ridge far out, under the haze
  const ridge = new THREE.CylinderGeometry(1, 1, 1, 96, 4, true)
  const pos = ridge.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const ang = Math.atan2(pos.getZ(i), pos.getX(i))
    const top = pos.getY(i) > 0.4
    const hgt = 0.5 + 0.3 * Math.sin(ang * 3 + 1) + 0.15 * Math.sin(ang * 11) + 0.07 * Math.sin(ang * 29)
    pos.setY(i, top ? hgt : pos.getY(i) + 0.5 > 0.1 ? hgt * (pos.getY(i) + 0.5) : 0)
  }
  ridge.computeVertexNormals()
  b.add('dark', ridge, at(0, -2, 0, 0, 470, 80, 470), 0x6a6070, [40, 1])
  ridge.dispose()
}

/** One skyline tower: a block with setbacks and a broken, cluttered or bare-framed top. */
function tower(b: Batcher, x: number, z: number, yaw: number, w: number, h: number, tint: number, detail: number, rnd: () => number): void {
  const d = w * (0.6 + rnd() * 0.5)
  const T = (ox: number, y: number, oz: number) => at(x + Math.cos(-yaw) * ox - Math.sin(-yaw) * oz, y, z + Math.sin(-yaw) * ox + Math.cos(-yaw) * oz, yaw)
  const wide = rnd() < 0.2 // a slab: long and low
  const bw = wide ? w * 1.9 : w, bh = wide ? h * 0.45 : h
  b.add('facade', BOX, mul(T(0, bh / 2, 0), at(0, 0, 0, 0, bw, bh, d)), tint)
  let top = bh, tw = bw, td = d
  // setbacks
  const tiers = wide ? 0 : rnd() < 0.55 ? 1 + (rnd() < 0.4 ? 1 : 0) : 0
  for (let t = 0; t < tiers; t++) {
    tw *= 0.55 + rnd() * 0.2; td *= 0.6 + rnd() * 0.2
    const th = h * (0.12 + rnd() * 0.22)
    const ox = (rnd() - 0.5) * (bw - tw) * 0.6
    b.add('facade', BOX, mul(T(ox, top + th / 2, 0), at(0, 0, 0, 0, tw, th, td)), tint)
    top += th
  }
  const crown = rnd()
  if (crown < 0.32) { // broken: a jagged stub of the floors above, leaning
    for (let k = 0; k < 2; k++) {
      const sw = tw * (0.25 + rnd() * 0.35), sh = 3 + rnd() * 9
      b.add('facade', BOX, mul(T((rnd() - 0.5) * tw * 0.6, top + sh / 2 - 0.5, (rnd() - 0.5) * td * 0.4), at(0, 0, 0, rnd() * 0.3, sw, sh, td * 0.7, (rnd() - 0.5) * 0.25, (rnd() - 0.5) * 0.35)), tint)
    }
  } else if (crown < 0.5 && detail > 0) { // bare floor frames where the top storeys were never clad
    const fh = 3.6, floors = 2 + Math.floor(rnd() * 3)
    for (let f = 0; f < floors; f++) {
      b.add('dark', BOX, mul(T(0, top + (f + 1) * fh, 0), at(0, 0, 0, 0, tw * 0.95, 0.5, td * 0.95)), 0x606068)
      for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.add('metal', BOX, mul(T(cx * tw * 0.44, top + f * fh + fh / 2, cz * td * 0.44), at(0, 0, 0, 0, 0.6, fh, 0.6)), 0x55555c)
    }
    top += floors * fh
  } else if (detail > 1) { // roof clutter: plant rooms, a water tank
    b.add('dark', BOX, mul(T((rnd() - 0.5) * tw * 0.4, top + 1.6, (rnd() - 0.5) * td * 0.3), at(0, 0, 0, 0, tw * 0.35, 3.2, td * 0.4)), 0x707078)
    b.add('metal', CYL(10), mul(T((rnd() - 0.5) * tw * 0.5, top + 2.4, (rnd() - 0.5) * td * 0.4), at(0, 0, 0, 0, 1.8, 4.8, 1.8)), 0x6a6a70)
  }
  if (rnd() < 0.4) { // a mast with a red beacon
    const mh = 8 + rnd() * 18
    b.add('metal', BOX, mul(T((rnd() - 0.5) * tw * 0.5, top + mh / 2, 0), at(0, 0, 0, 0, 0.35, mh, 0.35)), 0x2a2a2e)
    b.add('glow', BOX, mul(T(0, top + mh + 0.5, 0), at(0, 0, 0, 0, 0.9, 0.9, 0.9)), 0xff4a3a)
  }
}

/** A tower crane: mast, jib and counter-jib with its weight, the cab, a hook line and a beacon. */
function crane(b: Batcher, x: number, z: number, h: number, yaw: number, rnd: () => number): void {
  const m = at(x, 0, z, yaw)
  b.add('metal', BOX, mul(m, at(0, h / 2, 0, 0, 2, h, 2)), 0xc08a3a)
  const jib = 36 + rnd() * 20
  b.add('metal', BOX, mul(m, at(jib / 2 - 4, h + 1, 0, 0, jib, 1.6, 1.4)), 0xc08a3a)
  b.add('metal', BOX, mul(m, at(-10, h + 1, 0, 0, 14, 1.4, 1.4)), 0xc08a3a)
  b.add('dark', BOX, mul(m, at(-14, h - 0.5, 0, 0, 4, 3.5, 3)), 0x505058)
  b.add('dark', BOX, mul(m, at(1.8, h - 1.5, 0, 0, 2.6, 2.6, 2.6)), 0x606068)
  b.add('metal', BOX, mul(m, at(0, h + 5, 0, 0, 1, 8, 1)), 0xc08a3a)
  const hx = 10 + rnd() * (jib - 14), drop = 8 + rnd() * h * 0.5
  b.add('metal', BOX, mul(m, at(hx, h - drop / 2, 0, 0, 0.15, drop, 0.15)), 0x202024)
  b.add('glow', BOX, mul(m, at(0, h + 9.5, 0, 0, 1, 1, 1)), 0xff4a3a)
}

/** A factory stack on the foundry skyline, banded, with a hot lip. */
function stack(b: Batcher, x: number, z: number, h: number, r: number, rnd: () => number): void {
  b.add('soot', CYL(14), at(x, h / 2, z, 0, r, h, r), 0x9a948c)
  for (let k = 1; k < 4; k++) b.add('dark', CYL(14), at(x, h * k / 4, z, 0, r * 1.08, 1.2, r * 1.08), 0x4a4644)
  b.add('warm', CYL(14, true), at(x, h + 0.4, z, 0, r * 0.9, 0.8, r * 0.9), rnd() < 0.5 ? 0xff7a30 : 0xa04a20)
}

/**
 * [ART-8] The skyline's materials: copies of the kit's with the scene fog off and an aerial haze instead, mixing each
 * piece toward the sky texture just behind it with distance (so a far tower takes the horizon's colour, not a flat
 * fog), thinning the lit windows faster, and adding a rim of sky light on edges seen side-on.
 */
export function skylineMats(base: Materials, T: Theme): Materials {
  const pano = tex(T.sky)
  const out = { ...base }
  for (const key of ['facade', 'metal', 'dark', 'soot', 'chitin', 'glow', 'warm'] as const) {
    const m = base[key].clone() as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial
    m.fog = false
    const lit = key !== 'glow' && key !== 'warm'
    m.onBeforeCompile = (sh) => {
      sh.uniforms.skyPano = { value: pano }
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSkW;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvSkW = (modelMatrix * vec4(transformed, 1.0)).xyz;')
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vSkW; uniform sampler2D skyPano;
        vec3 skyBehind(vec3 dir) {
          float el = asin(clamp(dir.y, -1.0, 1.0));
          return texture2D(skyPano, vec2(atan(dir.z, dir.x) / 6.2831853 + 0.5, clamp(0.01 + max(el, 0.0) / 1.45, 0.0, 1.0))).rgb;
        }`)
        .replace('#include <fog_fragment>', `
        vec3 sv = vSkW - cameraPosition;
        float sd = length(sv);
        vec3 sdir = sv / sd;
        float hz = (1.0 - exp(-max(sd - 60.0, 0.0) / 380.0)) * mix(1.0, 0.75, clamp(vSkW.y / 160.0, 0.0, 1.0));
        vec3 skyC = skyBehind(sdir);
        ${lit ? `float rim = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 4.0);
        gl_FragColor.rgb += skyC * rim * 0.3 * (1.0 - hz);` : 'hz *= 0.55;'}
        gl_FragColor.rgb = mix(gl_FragColor.rgb, skyC * 0.8, clamp(hz, 0.0, 0.8));
        #include <fog_fragment>`)
      if (key === 'facade') sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float wd = length(vSkW - cameraPosition); totalEmissiveRadiance *= exp(-wd / 140.0) * 1.6; }`)
    }
    m.customProgramCacheKey = () => `skyline-${key}`
    out[key] = m
  }
  return out
}

// ---------------------------------------------------------------- scatter

function scatter(b: Batcher, T: Theme, mission: MissionData, rnd: () => number): void {
  const R = mission.arena.radius
  const st = mission.arena.playerStart
  const clear = (x: number, z: number, pad: number) =>
    Math.hypot(x - st.x, z - st.z) > 10 &&
    mission.arena.pillars.every((p) => Math.hypot(x - p.x, z - p.z) > p.r + pad) &&
    mission.arena.vents.every((v) => Math.hypot(x - v.x, z - v.z) > 8)
  let placed = 0
  for (let tries = 0; tries < 900 && placed < 90; tries++) {
    const a = rnd() * Math.PI * 2
    const d = Math.sqrt(rnd()) * (R - 1)
    const x = Math.cos(a) * d, z = Math.sin(a) * d
    const edgeBias = d / R
    if (rnd() > 0.25 + edgeBias * 0.75) continue // more rubble toward the walls and pillars
    if (!clear(x, z, 1.2)) continue
    const k = rnd()
    if (T.id === 'hive' && k < 0.45) pod(b, x, 0, z, 0.5 + rnd() * 0.7, 3000 + placed)
    else if (k < 0.75) rubble(b, x, z, 0.4 + rnd() * 1.1, 3000 + placed, 'concrete', T.id === 'yard' ? 0x9a9284 : T.id === 'foundry' ? 0x5a504a : 0x6a6e6a)
    else rubble(b, x, z, 0.6 + rnd() * 0.8, 3000 + placed, T.id === 'foundry' ? 'rust' : 'metal')
    placed++
  }
}

// ---------------------------------------------------------------- sky, ground, decals

export function skyDome(T: Theme): THREE.Mesh {
  const geo = new THREE.SphereGeometry(520, 48, 24)
  const pano = tex(T.sky)
  pano.wrapT = THREE.ClampToEdgeWrapping
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { pano: { value: pano }, fogC: { value: new THREE.Color(T.fog) }, planet: { value: T.planet ? 1 : 0 } },
    vertexShader: 'varying vec3 vp; void main(){ vp = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 vp; uniform sampler2D pano; uniform vec3 fogC; uniform float planet;
      void main(){
        vec3 d = normalize(vp);
        float el = asin(clamp(d.y, -1.0, 1.0));
        float az = atan(d.z, d.x);
        vec2 uv = vec2(az / 6.2831853 + 0.5, clamp(el / 1.45, 0.0, 1.0));
        vec3 c = texture2D(pano, uv).rgb;
        c = mix(c, c * 0.35, smoothstep(0.75, 1.0, uv.y));
        if (planet > 0.5) {
          vec3 pd = normalize(vec3(0.55, 0.24, 0.8));
          float a = acos(clamp(dot(d, pd), -1.0, 1.0));
          float disc = smoothstep(0.125, 0.12, a);
          float lit = 0.35 + 0.65 * clamp(dot(normalize(d - pd * 0.9), normalize(vec3(-0.7, 0.6, -0.3))) * 0.5 + 0.5, 0.0, 1.0);
          vec3 pc = vec3(0.7, 0.6, 0.52) * lit * (0.9 + 0.1 * sin(a * 160.0 + d.y * 40.0));
          c = mix(c, pc, disc * 0.92);
          float ring = abs(dot(d - pd, normalize(vec3(0.2, 1.0, -0.25))));
          float rr = length(d - pd);
          c += vec3(0.5, 0.42, 0.34) * smoothstep(0.012, 0.0, ring) * smoothstep(0.13, 0.16, rr) * smoothstep(0.27, 0.22, rr) * 0.6;
        }
        c = mix(fogC, c, smoothstep(-0.04, 0.06, d.y));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  })
  const m = new THREE.Mesh(geo, mat)
  m.renderOrder = -1
  m.frustumCulled = false
  return m
}

/** The floor: the theme's tiling surface, broken up by a large-scale tone map so the repeat does not show. */
export function ground(T: Theme, R: number): THREE.Mesh {
  const map = tex(T.ground)
  map.repeat.set(1, 1)
  const macro = macroNoise()
  const mat = new THREE.MeshStandardMaterial({ map, normalMap: tex(`${T.ground}_n`, false), normalScale: new THREE.Vector2(0.8, 0.8), color: T.groundTint, roughness: 0.9, metalness: T.id === 'foundry' ? 0.35 : 0.05 })
  const hive = T.id === 'hive'
  if (hive) { mat.emissiveMap = tex('ground-creep_e'); mat.emissive.set(0x5ff3e0); mat.emissiveIntensity = 0.42; mat.color.set(0xffffff) }
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.macro = { value: macro }
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vWorldXZ;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;')
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vWorldXZ;\nuniform sampler2D macro;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float mA = texture2D(macro, vWorldXZ / 150.0).r;
        float mB = texture2D(macro, vWorldXZ / 41.0 + 0.37).g;
        ${hive ? `// [ART-9] the membrane: stretch the pale texture's narrow range between a deep wet base and a dull skin,
        // break the repeat with the same texture turned and scaled, sink the veins into dark grooves
        float tl = dot(sampledDiffuseColor.rgb, vec3(0.3333));
        float dl = dot(texture2D(map, mat2(0.8, -0.6, 0.6, 0.8) * vWorldXZ / 3.3).rgb, vec3(0.3333));
        float tt = smoothstep(0.30, 0.62, tl * 0.6 + dl * 0.4);
        diffuseColor.rgb = mix(vec3(0.006, 0.014, 0.016), vec3(0.062, 0.088, 0.082), tt);
        float vein = texture2D(emissiveMap, vEmissiveMapUv).r;
        diffuseColor.rgb *= 1.0 - 0.8 * smoothstep(0.04, 0.45, vein);
        diffuseColor.rgb *= mix(0.45, 1.3, mA) * mix(0.72, 1.15, mB);` : 'diffuseColor.rgb *= mix(0.62, 1.15, mA) * mix(0.85, 1.08, mB);'}`)
    if (hive) sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.5, 0.96, smoothstep(0.36, 0.5, mB * 0.6 + mA * 0.4)); // a few wet patches, dry skin elsewhere (no sun glare)`)
  }
  const geo = new THREE.CircleGeometry(R + 330, 96)
  const uv = geo.attributes.uv as THREE.BufferAttribute
  const pos = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / T.groundTile, pos.getY(i) / T.groundTile)
  const m = new THREE.Mesh(geo, mat)
  m.rotation.x = -Math.PI / 2
  m.receiveShadow = true
  m.name = 'scenery-ground'
  return m
}

let macroTex: THREE.CanvasTexture | null = null
function macroNoise(): THREE.CanvasTexture {
  if (macroTex) return macroTex
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  const rnd = rng(41)
  g.fillStyle = 'rgb(128,128,128)'
  g.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 380; i++) {
    const x = rnd() * 256, y = rnd() * 256, r = 6 + rnd() * 44
    const v = rnd() < 0.5 ? 0 : 255
    for (const [dx, dy] of [[0, 0], [256, 0], [-256, 0], [0, 256], [0, -256]]) {
      const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r)
      gr.addColorStop(0, `rgba(${v},${rnd() < 0.5 ? v : 255 - v},128,0.10)`)
      gr.addColorStop(1, 'rgba(128,128,128,0)')
      g.fillStyle = gr
      g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2)
    }
  }
  macroTex = new THREE.CanvasTexture(c)
  macroTex.wrapS = macroTex.wrapT = THREE.RepeatWrapping
  return macroTex
}

/**
 * One painted layer over the floor of the arena: yard markings and oil, or slag runs, or creep, plus scorch, tyre and
 * floodlight pools; its emissive twin lights the slag and the creep veins. 2048 px over the arena (about 8 cm a pixel).
 */
export interface DecalArea { cx: number; cz: number; size: number; R: number }
export function groundDecals(T: Theme, area: DecalArea, ventsW: readonly { x: number; z: number }[], seed: number): THREE.Mesh {
  const { R, size } = area
  const vents = ventsW.map((v) => ({ x: v.x - area.cx, z: v.z - area.cz })) // painted in the area's own frame
  const N = PHONE ? 1024 : 2048
  const k = N / size
  const px = (x: number) => (x + size / 2) * k
  const pz = (z: number) => (z + size / 2) * k
  const col = document.createElement('canvas'); col.width = col.height = N
  const emi = document.createElement('canvas'); emi.width = emi.height = N
  const g = col.getContext('2d')!, e = emi.getContext('2d')!
  e.fillStyle = '#000'; e.fillRect(0, 0, N, N)
  const rnd = rng(seed + 77)
  const blot = (ctx: CanvasRenderingContext2D, x: number, z: number, r: number, rgba: string) => {
    const gr = ctx.createRadialGradient(px(x), pz(z), 0, px(x), pz(z), r * k)
    gr.addColorStop(0, rgba); gr.addColorStop(1, rgba.replace(/[\d.]+\)$/, '0)'))
    ctx.fillStyle = gr
    ctx.fillRect(px(x) - r * k, pz(z) - r * k, r * 2 * k, r * 2 * k)
  }
  if (T.id === 'yard') {
    // painted bays and lanes, worn
    g.lineCap = 'butt'
    for (let i = -6; i <= 6; i++) {
      g.strokeStyle = `rgba(214,178,74,${0.32 + rnd() * 0.15})`
      g.lineWidth = 0.22 * k
      g.setLineDash([3.2 * k, 1.6 * k])
      g.beginPath(); g.moveTo(px(i * 12), pz(-R)); g.lineTo(px(i * 12), pz(R)); g.stroke()
    }
    g.setLineDash([])
    g.strokeStyle = 'rgba(230,226,214,0.28)'
    g.lineWidth = 0.35 * k
    for (const zz of [-36, -12, 12, 36]) { g.beginPath(); g.moveTo(px(-R), pz(zz)); g.lineTo(px(R), pz(zz)); g.stroke() }
    for (let i = 0; i < 16; i++) { // hazard chevrons at bay ends
      const x = (Math.floor(rnd() * 12) - 6) * 12 + 1, z = (Math.floor(rnd() * 4) - 2) * 24 + 12
      for (let s = 0; s < 4; s++) { g.fillStyle = s % 2 ? 'rgba(20,20,20,0.35)' : 'rgba(214,170,60,0.4)'; g.fillRect(px(x + s * 0.8), pz(z - 0.5), 0.8 * k, 1 * k) }
    }
    for (let i = 0; i < 46; i++) blot(g, (rnd() - 0.5) * size, (rnd() - 0.5) * size, 1 + rnd() * 3.5, 'rgba(14,12,10,0.38)') // oil
    for (let i = 0; i < 8; i++) { // floodlight pools near the masts
      const a = (i / 8) * Math.PI * 2 + 0.2
      blot(g, Math.cos(a) * (R - 8), Math.sin(a) * (R - 8), 14, 'rgba(255,220,160,0.16)')
    }
  } else if (T.id === 'foundry') {
    // slag runs: glowing channels that meander between the stacks
    for (let r = 0; r < 7; r++) {
      let x = (rnd() - 0.5) * size * 0.8, z = (rnd() - 0.5) * size * 0.8, h = rnd() * 6.28
      g.beginPath(); e.beginPath(); g.moveTo(px(x), pz(z)); e.moveTo(px(x), pz(z))
      for (let s = 0; s < 40; s++) { h += (rnd() - 0.5) * 0.7; x += Math.cos(h) * 2.2; z += Math.sin(h) * 2.2; g.lineTo(px(x), pz(z)); e.lineTo(px(x), pz(z)) }
      g.strokeStyle = 'rgba(30,14,8,0.8)'; g.lineWidth = 1.6 * k; g.stroke()
      e.strokeStyle = 'rgba(255,110,30,0.95)'; e.lineWidth = 0.45 * k; e.stroke()
      e.strokeStyle = 'rgba(255,60,10,0.35)'; e.lineWidth = 1.3 * k; e.stroke()
    }
    for (let i = 0; i < 30; i++) blot(g, (rnd() - 0.5) * size, (rnd() - 0.5) * size, 2 + rnd() * 5, 'rgba(8,6,4,0.45)')
  } else {
    // [ART-9] wet dark pools and a few dull skin patches, not pale ones
    for (let i = 0; i < 40; i++) blot(g, (rnd() - 0.5) * size, (rnd() - 0.5) * size, 3 + rnd() * 8, rnd() < 0.7 ? 'rgba(4,12,12,0.32)' : 'rgba(70,104,96,0.14)')
  }
  // creep spreading from every vent: pale membrane with branching cyan veins (glow in the emissive layer)
  for (const v of vents) {
    blot(g, v.x, v.z, 15, T.id === 'hive' ? 'rgba(26,44,42,0.5)' : 'rgba(206,214,204,0.55)')
    for (let r = 0; r < 14; r++) {
      let x = v.x, z = v.z, h = rnd() * 6.28
      e.beginPath(); e.moveTo(px(x), pz(z))
      const len = 6 + rnd() * 10
      for (let s = 0; s < len; s++) { h += (rnd() - 0.5) * 0.9; x += Math.cos(h) * 1.1; z += Math.sin(h) * 1.1; e.lineTo(px(x), pz(z)) }
      e.strokeStyle = 'rgba(95,243,224,0.75)'; e.lineWidth = 0.18 * k; e.stroke()
    }
  }
  for (let i = 0; i < 18; i++) blot(g, (rnd() - 0.5) * size * 0.9, (rnd() - 0.5) * size * 0.9, 2 + rnd() * 3, 'rgba(10,8,8,0.5)') // scorch
  const tc = new THREE.CanvasTexture(col); tc.colorSpace = THREE.SRGBColorSpace; tc.anisotropy = 8
  const te = new THREE.CanvasTexture(emi); te.colorSpace = THREE.SRGBColorSpace
  const mat = new THREE.MeshStandardMaterial({
    map: tc, emissiveMap: te, emissive: 0xffffff, emissiveIntensity: 1.4, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, roughness: 0.8, metalness: 0,
  })
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat)
  m.rotation.x = -Math.PI / 2
  m.position.set(area.cx, 0.02, area.cz)
  m.receiveShadow = true
  m.renderOrder = 1
  m.name = 'scenery-decals'
  return m
}

export function ventLights(vents: readonly { x: number; z: number }[]): THREE.Group {
  const g = new THREE.Group()
  for (const v of vents) {
    const l = new THREE.PointLight(0x5ff3e0, 34, 28, 2)
    l.position.set(v.x, 2.2, v.z)
    g.add(l)
  }
  return g
}

// ---------------------------------------------------------------- air: ash, embers, spores; smoke over the foundry

export function makeMotes(T: Theme): { points: THREE.Points; update(t: number, cam: THREE.Vector3): void } {
  const n = PHONE ? 500 : 1200
  const box = new THREE.Vector3(140, 46, 140)
  const pos = new Float32Array(n * 3), seedA = new Float32Array(n)
  const rnd = rng(5)
  for (let i = 0; i < n; i++) { pos[i * 3] = rnd() * box.x; pos[i * 3 + 1] = rnd() * box.y; pos[i * 3 + 2] = rnd() * box.z; seedA[i] = rnd() }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('seed', new THREE.BufferAttribute(seedA, 1))
  const look = { ash: { c: new THREE.Color(0.75, 0.72, 0.7), v: -0.8, add: false, s: 0.09 }, embers: { c: new THREE.Color(3.2, 1.3, 0.35), v: 1.6, add: true, s: 0.07 }, spores: { c: new THREE.Color(0.6, 2.4, 2.1), v: 0.25, add: true, s: 0.08 } }[T.motes]
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: look.add ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { t: { value: 0 }, cam: { value: new THREE.Vector3() }, box: { value: box }, col: { value: look.c }, rise: { value: look.v }, size: { value: look.s * (window.innerHeight || 720) } },
    vertexShader: `attribute float seed; uniform float t; uniform vec3 cam; uniform vec3 box; uniform float rise; uniform float size; varying float vA;
      void main(){
        vec3 p = position;
        p.y += t * rise * (0.6 + seed);
        p.x += sin(t * 0.4 + seed * 30.0) * 2.0 + t * 0.6;
        p.z += cos(t * 0.33 + seed * 20.0) * 2.0;
        vec3 o = cam - box * 0.5;
        p = mod(p - o, box) + o;
        p.y = mod(p.y, box.y);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = -mv.z;
        vA = smoothstep(70.0, 20.0, d) * smoothstep(1.0, 4.0, d) * (0.5 + 0.5 * sin(t * (1.0 + seed * 3.0) + seed * 40.0));
        gl_PointSize = size * (0.6 + seed) / d;
      }`,
    fragmentShader: `uniform vec3 col; varying float vA;
      void main(){ vec2 q = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.1, length(q)) * vA; if (a < 0.01) discard; gl_FragColor = vec4(col, a * 0.85); }`,
  })
  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  points.renderOrder = 3
  return {
    points,
    update(t: number, cam: THREE.Vector3) { mat.uniforms.t.value = t; (mat.uniforms.cam.value as THREE.Vector3).copy(cam) },
  }
}

/** Smoke rising from the foundry's big stacks: soft billboards that climb, spread and fade, lit from below. */
export function makeSmoke(R: number, seed: number): { group: THREE.Group; update(t: number): void } {
  const group = new THREE.Group()
  const c = document.createElement('canvas'); c.width = c.height = 128
  const g = c.getContext('2d')!
  const rnd = rng(seed + 3)
  for (let i = 0; i < 30; i++) {
    const x = 30 + rnd() * 68, y = 30 + rnd() * 68, r = 18 + rnd() * 26
    const gr = g.createRadialGradient(x, y, 0, x, y, r)
    gr.addColorStop(0, 'rgba(255,255,255,0.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128)
  }
  const map = new THREE.CanvasTexture(c)
  const puffs: { s: THREE.Sprite; base: THREE.Vector3; ph: number }[] = []
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4
    const base = new THREE.Vector3(Math.cos(a) * (R + 26), 52, Math.sin(a) * (R + 26))
    for (let k = 0; k < 9; k++) {
      const mat = new THREE.SpriteMaterial({ map, color: 0x6a5850, transparent: true, depthWrite: false, fog: true })
      const s = new THREE.Sprite(mat)
      group.add(s)
      puffs.push({ s, base, ph: k / 9 + rnd() * 0.05 })
    }
  }
  return {
    group,
    update(t: number) {
      for (const p of puffs) {
        const u = (t * 0.045 + p.ph) % 1
        p.s.position.set(p.base.x + u * 30, p.base.y + u * 60, p.base.z + u * 8)
        p.s.scale.setScalar(8 + u * 38)
        ;(p.s.material as THREE.SpriteMaterial).opacity = Math.sin(u * Math.PI) * 0.75
      }
    },
  }
}

export type { Materials }
