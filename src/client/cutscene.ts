// The Sync, phase 3 (spec STY-10..13, D33): five short cutscenes played in the engine over the level's own scenery,
// letterboxed, voiced and subtitled. The drop (level 1, before the fly-in), the black frame on the tower (level 4),
// the core find (level 5), the handshake (level 7) and the ending (level 10) play after the level is won.
// A tap, Enter or A moves to the next line; Esc or B skips the scene. The sim does not tick under a cutscene.
import * as THREE from 'three'
import type { Frame, LevelDef } from '../engine/types.ts'
import { audioEngine } from './audio/engine.ts'
import { VanguardModel } from './vanguard.ts'
import { cutLines, speaker, type Cutscene, type StoryLine } from './storyScript.ts'

export { CUTSCENES, cutFor, cutLines, type Cutscene } from './storyScript.ts'

/** reading time for a line with no voice yet (s) */
export const readSec = (text: string): number => Math.max(2.2, text.length * 0.062)
/** the beat between two lines (s) */
const GAP = 0.45
/** the act card's time on screen after the last line (s) */
export const CARD_SEC = 2.6

type V3 = [number, number, number]
/** Where things stand: the anchor is a point and a heading on the ground; offsets are [right, up, forward] of it. */
interface Anchor { x: number; z: number; yaw: number }
interface Shot { eye: V3; at: V3; from?: 'anchor' | 'halberd' | 'frame' | 'core' }
interface Actors {
  frame?: { pos: V3; yaw: number; gait?: Frame['gait']; boosting?: boolean }
  halberd?: { pos: V3; yaw: number; gait?: Frame['gait']; eyes: boolean } | null
  core?: { pos: V3; k: number } | null
  probe?: V3 | null
}
interface Stage {
  /** the shot that holds from each line on (eased in over SHOT_EASE) */
  shots: Record<number, Shot>
  actors(i: number, u: number, T: number): Actors
  /** the line at which something lands (the drop's impact) */
  impact?: number
}
const SHOT_EASE = 1.6

const toWorld = (a: Anchor, o: V3): THREE.Vector3 => {
  const s = Math.sin(a.yaw), c = Math.cos(a.yaw)
  // forward is (sin yaw, cos yaw); right is (-cos yaw, sin yaw) as in the camera (gotchas: the right vector's handedness)
  return new THREE.Vector3(a.x + o[2] * s - o[0] * c, o[1], a.z + o[2] * c + o[0] * s)
}
const v3 = (v: THREE.Vector3): V3 => [v.x, v.y, v.z]
const ease = (u: number) => u * u * (3 - 2 * u)

/** The level's boss step position, or the frame's place. */
function bossSpot(L: LevelDef | null): { x: number; z: number } | null {
  for (const z of L?.zones ?? []) for (const s of z.steps) if (s.do === 'boss') return { x: s.x, z: s.z }
  return null
}

/** [STY-12] Each scene's staging, built from where the frame and the boss stand. */
function stage(id: string, A: Anchor, boss: { x: number; z: number } | null): { stage: Stage; anchor: Anchor } {
  switch (id) {
    case 'drop': { // the frame falls out of the sky onto the yard, jets burning; Rook greets it
      const impact = 5
      return {
        anchor: A,
        stage: {
          impact,
          shots: { 0: { eye: [5, 2.2, 11], at: [0, 40, 0] }, 3: { eye: [7, 2, 13], at: [0, 14, 0] }, 5: { eye: [6, 3.2, 9], at: [0, 4, 0] }, 7: { eye: [-5, 4.5, 7.5], at: [0, 4.6, 0] } },
          actors: (i, u) => {
            const p = Math.min(1, (i + u) / impact)
            const y = i >= impact ? 0 : 90 * Math.pow(1 - p, 1.5)
            return { frame: { pos: v3(toWorld(A, [0, y, 0])), yaw: A.yaw, gait: y > 0.2 ? 'air' : i === impact && u < 0.25 ? 'land' : 'stand', boosting: y > 0.2 } }
          },
        },
      }
    }
    case 'tower': { // a black frame on the control tower beyond the apron watches the last ship go, then leaves
      const top = 26
      const T = toWorld(A, [-18, 0, 64])
      const H = { x: T.x, z: T.z, yaw: Math.atan2(A.x - T.x, A.z - T.z) }
      return {
        anchor: A,
        stage: {
          shots: {
            0: { eye: [-2.6, 5.4, -6.5], at: [-8, 18, 40] },
            1: { eye: [-3, 5, -5], at: [-18, top + 3, 64] },
            3: { eye: [-14, top - 6, 50], at: [-18, top + 3.5, 64] },
            5: { eye: [-16.5, top + 2.5, 57], at: [-18, top + 4.2, 64] },
            6: { eye: [-2.6, 5.4, -6.5], at: [-18, top + 3, 64] },
          },
          actors: (i, u) => ({
            frame: { pos: [A.x, 0, A.z], yaw: A.yaw + (i >= 1 ? -0.25 : 0) },
            halberd: i >= 7 && u > 0.65 ? null : { pos: [H.x, top, H.z], yaw: i >= 7 ? H.yaw + Math.PI : H.yaw, gait: i >= 7 ? 'walk' : 'stand', eyes: i >= 2 },
          }),
        },
      }
    }
    case 'core': { // in the dead mound's core Mirren's probe finds a reactor-sync coupling
      const C = boss ?? toWorld(A, [0, 0, 18])
      const B: Anchor = { x: C.x, z: C.z, yaw: Math.atan2(A.x - C.x, A.z - C.z) }
      const core = toWorld(B, [0, 3.2, 0])
      return {
        anchor: B,
        stage: {
          shots: { 0: { eye: [22, 9, 20], at: [0, 3, 6] }, 2: { eye: [5, 5, 14], at: [0, 3.5, 2] }, 4: { eye: [3.2, 4.4, 4.6], at: [0, 3.2, 0] }, 7: { eye: [9, 6, 12], at: [0, 3, 0] } },
          actors: (i, u) => {
            const fp = toWorld(B, [0, 0, 14])
            const pk = i < 2 ? 0 : i === 2 ? ease(u) : 1
            const probe = new THREE.Vector3(fp.x, 4.5, fp.z).lerp(core, pk * 0.94)
            return { frame: { pos: [fp.x, 0, fp.z], yaw: B.yaw + Math.PI }, probe: i >= 2 && i < 7 ? v3(probe) : null, core: { pos: v3(core), k: i < 3 ? 0.15 : i < 7 ? 1 : 1 - ease(u) } }
          },
        },
      }
    }
    case 'handshake': { // on the ridge the relay opens a channel; far below a black frame looks up, then walks back into the Scar
      const far = 34
      const H0 = toWorld(A, [6, 0, far])
      const hy = Math.atan2(A.x - H0.x, A.z - H0.z)
      return {
        anchor: A,
        stage: {
          shots: {
            0: { eye: [10, 4.2, -7], at: [0, 3.6, 0] },
            3: { eye: [1.6, 5.6, 3.6], at: [0, 5.1, 0] },
            10: { eye: [-2.4, 9, -6], at: [6, 3, far] },
            12: { eye: [1.6, 5.6, 3.6], at: [0, 5.1, 0] },
            14: { eye: [-2.4, 9, -6], at: [6, 3, far] },
            17: { eye: [4, 4, far - 13], at: [6, 4.4, far] },
            19: { eye: [1.4, 5.4, 3.2], at: [0, 5.1, 0] },
            21: { eye: [12, 7, -10], at: [4, 2, 30] },
          },
          actors: (i, u) => ({
            frame: { pos: [A.x, 0, A.z], yaw: A.yaw },
            halberd: i < 10 ? null : { pos: v3(i >= 21 ? toWorld(A, [6, 0, far + ((i - 21) + u) * 6]) : H0), yaw: i >= 21 ? hy + Math.PI : hy, gait: i >= 21 ? 'walk' : 'stand', eyes: i < 21 },
          }),
        },
      }
    }
    case 'ending': { // HALBERD holds the heart; the frame lifts out alone
      const C = boss ?? toWorld(A, [0, 0, 18])
      const B: Anchor = { x: C.x, z: C.z, yaw: Math.atan2(A.x - C.x, A.z - C.z) }
      const hp = toWorld(B, [-5, 0, 4])
      return {
        anchor: B,
        stage: {
          shots: { 0: { eye: [16, 7, 18], at: [0, 3, 3] }, 1: { eye: [-9, 3.4, 11], at: [-5, 3.6, 4] }, 4: { eye: [5, 4.8, 13], at: [0, 4, 12] }, 7: { eye: [7, 1.2, 20], at: [0, 18, 12] } },
          actors: (i, u) => {
            const fp = toWorld(B, [0, 0, 12])
            const lift = i < 7 ? 0 : ((i - 7) + u) / 3
            return {
              frame: { pos: [fp.x, 40 * ease(Math.min(1, lift)), fp.z], yaw: B.yaw + Math.PI, gait: lift > 0.02 ? 'air' : 'stand', boosting: lift > 0.02 },
              halberd: { pos: v3(hp), yaw: Math.atan2(C.x - hp.x, C.z - hp.z), gait: 'land', eyes: i < 4 },
              core: { pos: [C.x, 3, C.z], k: i < 4 ? 1 : Math.max(0, 1 - ((i - 4) + u) / 3) },
            }
          },
        },
      }
    }
    default:
      return { anchor: A, stage: { shots: { 0: { eye: [6, 4, 9], at: [0, 4, 0] } }, actors: () => ({}) } }
  }
}

/** The letterboxed player. */
export class CutscenePlayer {
  readonly root: HTMLElement
  active = false
  id: string | null = null
  index = -1
  readonly said: string[] = []
  /** the VANGUARD's pose while a scene holds it (main renders it instead of the engine's frame) */
  frame: Frame | null = null
  private who: HTMLElement
  private text: HTMLElement
  private card: HTMLElement
  private lines: StoryLine[] = []
  private st: Stage | null = null
  private anchor: Anchor = { x: 0, z: 0, yaw: 0 }
  private lineT = 0
  private lineDur = 3
  private T = 0
  private cardT = -1
  private cardText = ''
  private done: (() => void) | null = null
  private eye = new THREE.Vector3()
  private at = new THREE.Vector3()
  private fromEye = new THREE.Vector3()
  private fromAt = new THREE.Vector3()
  private shotT = 99
  private shotKey = -1
  private halberd: VanguardModel
  private halberdLight = new THREE.PointLight(0xffb347, 0, 14, 2)
  private tinted = false
  private coreMesh: THREE.Mesh
  private coreLight = new THREE.PointLight(0x5ff3e0, 0, 30, 2)
  private probeMesh: THREE.Mesh
  private tower: THREE.Group | null = null
  private lastI = -1
  private wallLast = -1
  /** something lands this frame (the drop): main throws the dust */
  impact: THREE.Vector3 | null = null

  constructor(root: HTMLElement, private scene: THREE.Scene) {
    this.root = root
    this.who = root.querySelector('[data-cut-who]') as HTMLElement
    this.text = root.querySelector('[data-cut-text]') as HTMLElement
    this.card = root.querySelector('[data-cut-card]') as HTMLElement
    this.halberd = new VanguardModel()
    this.halberd.root.visible = false
    this.halberd.root.add(this.halberdLight)
    this.halberdLight.position.set(0, 5.4, 0.8)
    scene.add(this.halberd.root)
    this.coreMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.9, 2), new THREE.MeshStandardMaterial({ color: 0x0a2a28, emissive: new THREE.Color(0x5ff3e0), emissiveIntensity: 2.5, roughness: 0.3, metalness: 0.6 }))
    this.coreMesh.visible = false
    this.coreMesh.add(this.coreLight)
    scene.add(this.coreMesh)
    this.probeMesh = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), new THREE.MeshStandardMaterial({ color: 0x111111, emissive: new THREE.Color(0xfff2c8), emissiveIntensity: 3 }))
    this.probeMesh.visible = false
    scene.add(this.probeMesh)
  }

  /** [STY-12] HALBERD is the VANGUARD's rig refinished black, with the Bloom's cyan in its seams. */
  private tint(): void {
    if (this.tinted || this.halberd.describe().status !== 'rigged') return
    this.halberd.root.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh || o === this.coreMesh) return
      const list = Array.isArray(m.material) ? m.material : [m.material]
      const out = list.map((src) => {
        const mm = (src as THREE.MeshStandardMaterial).clone()
        if (mm.color) mm.color.multiplyScalar(0.16)
        mm.roughness = 0.42
        mm.metalness = Math.max(mm.metalness ?? 0, 0.55)
        if (mm.emissive) { mm.emissive.set(0x0b3a36); mm.emissiveIntensity = 0.55 }
        return mm
      })
      m.material = Array.isArray(m.material) ? out : out[0]
    })
    this.tinted = true
  }

  /** A tall control tower beyond the apron for the tower scene: a column, a deck, warning lights. */
  private buildTower(at: THREE.Vector3, top: number): THREE.Group {
    const g = new THREE.Group()
    const concrete = new THREE.MeshStandardMaterial({ color: 0x3a3b3e, roughness: 0.9 })
    const steel = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.55, metalness: 0.6 })
    const col = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.4, top - 1.2, 10), concrete)
    col.position.y = (top - 1.2) / 2
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 5.2, 1.2, 12), steel)
    deck.position.y = top - 0.6
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.8, 3.2, 12, 1, true), new THREE.MeshStandardMaterial({ color: 0x14181c, emissive: new THREE.Color(0x3a2208), emissiveIntensity: 0.6, roughness: 0.2, metalness: 0.4, side: THREE.DoubleSide }))
    cab.position.y = top - 3
    g.add(col, deck, cab)
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff4a2a }))
      lamp.position.set(Math.sin(a) * 6.4, top + 0.1, Math.cos(a) * 6.4)
      g.add(lamp)
    }
    g.position.set(at.x, 0, at.z)
    return g
  }

  /** Start a scene: where the frame stands, its heading, and the level (for the boss's place). */
  play(c: Cutscene, flags: Record<string, boolean>, frame: Frame, L: LevelDef | null, done: () => void): void {
    this.lines = cutLines(c, flags)
    const s = stage(c.id, { x: frame.pos.x, z: frame.pos.z, yaw: frame.yaw }, bossSpot(L))
    this.st = s.stage
    this.anchor = s.anchor
    this.id = c.id
    this.cardText = c.card
    this.done = done
    this.active = true
    this.index = -1
    this.T = 0
    this.cardT = -1
    this.lastI = -1
    this.wallLast = -1
    this.shotKey = -1
    this.shotT = 99
    this.frameBase = frame
    this.root.hidden = false
    this.root.classList.add('on')
    this.root.classList.remove('fade')
    this.card.classList.remove('show')
    this.halberd.setKit('vanguard')
    if (c.id === 'tower') {
      this.tower = this.buildTower(toWorld(this.anchor, [-18, 0, 64]), 26)
      this.scene.add(this.tower)
    }
    if (c.id === 'drop' && c.card) this.showCard(c.card) // the act opens on its card
    this.update(0)
    this.next()
  }

  private frameBase: Frame | null = null

  private showCard(text: string): void {
    this.card.textContent = text
    this.card.classList.remove('show'); void this.card.offsetWidth; this.card.classList.add('show')
  }

  /** The next line (a tap, Enter, A), or the end card, or the end. */
  next(): void {
    if (!this.active) return
    if (this.cardT >= 0) { this.finish(); return }
    this.index++
    audioEngine.stopVoice()
    if (this.index >= this.lines.length) {
      if (this.cardText && this.id !== 'drop') { this.cardT = 0; this.showCard(this.cardText); this.root.classList.add('fade'); this.who.textContent = ''; this.text.textContent = ''; return }
      this.finish()
      return
    }
    const l = this.lines[this.index]
    const sp = speaker(l.who)
    this.who.textContent = l.who === 'dax' || l.who === 'sovereign' ? 'PROGRAM BAND' : sp.name
    this.root.dataset.speaker = l.who
    this.text.textContent = l.text
    this.text.classList.remove('in'); void this.text.offsetWidth; this.text.classList.add('in')
    this.said.push(l.id)
    this.lineT = 0
    this.lineDur = readSec(l.text)
    const id = l.id
    void audioEngine.voice(id).then((sec) => { if (sec > 0 && this.lines[this.index]?.id === id) this.lineDur = sec + 0.15 })
  }

  /** Esc or B: the whole scene. */
  skip(): void { if (this.active) this.finish() }
  /** Leave without running what follows (the screen changed under it). */
  abort(): void { this.done = null; this.finish() }

  private finish(): void {
    if (!this.active) return
    this.active = false
    audioEngine.stopVoice()
    this.root.classList.remove('on', 'fade')
    this.root.hidden = true
    this.card.classList.remove('show')
    this.halberd.root.visible = false
    this.coreMesh.visible = false
    this.probeMesh.visible = false
    if (this.tower) { this.scene.remove(this.tower); this.tower.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); this.tower = null }
    this.frame = null
    const d = this.done
    this.done = null
    d?.()
  }

  /** Each frame: the line clock, the actors and the camera's target. */
  update(dt: number): void {
    if (!this.active || !this.st) return
    // the line and card clocks run on the wall clock, so a slow frame rate never stretches a scene
    const now = performance.now()
    const wall = this.wallLast < 0 ? dt : Math.min(0.5, (now - this.wallLast) / 1000)
    this.wallLast = now
    this.T += wall
    this.impact = null
    if (this.cardT >= 0) {
      this.cardT += wall
      if (this.cardT >= CARD_SEC) this.finish()
      return
    }
    this.lineT += wall
    if (this.index >= 0 && this.lineT >= this.lineDur + GAP) { this.next(); if (!this.active || this.cardT >= 0) return }
    const i = Math.max(0, this.index)
    const u = Math.min(1, this.lineT / Math.max(0.1, this.lineDur))
    const a = this.st.actors(i, u, this.T)
    if (this.st.impact !== undefined && i === this.st.impact && this.lastI !== i) this.impact = new THREE.Vector3(this.anchor.x, 0, this.anchor.z)
    this.lastI = i
    const base = this.frameBase
    if (a.frame && base) {
      const [x, y, z] = a.frame.pos
      this.frame = { ...base, pos: { x, y, z }, yaw: a.frame.yaw, legYaw: a.frame.yaw, vel: { x: 0, y: a.frame.boosting ? -4 : 0, z: 0 }, firing: false, melee: null, dash: null, boosting: !!a.frame.boosting, gait: a.frame.gait ?? 'stand', takeoff: 0, pivot: false } as Frame
    } else this.frame = null
    const h = a.halberd
    this.halberd.root.visible = !!h
    if (h && base) {
      this.tint()
      const [x, y, z] = h.pos
      this.halberd.update({ ...base, pos: { x, y, z }, yaw: h.yaw, legYaw: h.yaw, vel: { x: h.gait === 'walk' ? Math.sin(h.yaw) * 3 : 0, y: 0, z: h.gait === 'walk' ? Math.cos(h.yaw) * 3 : 0 }, firing: false, melee: null, dash: null, boosting: false, gait: h.gait ?? 'stand', takeoff: 0, pivot: false, hp: base.hp } as Frame, dt, this.T)
      this.halberdLight.intensity = h.eyes ? 6 : 0
    }
    this.coreMesh.visible = !!a.core && a.core.k > 0.01
    if (a.core) {
      this.coreMesh.position.set(...a.core.pos)
      const pulse = 0.75 + Math.sin(this.T * 3.2) * 0.25
      ;(this.coreMesh.material as THREE.MeshStandardMaterial).emissiveIntensity = 2.6 * a.core.k * pulse
      this.coreLight.intensity = 40 * a.core.k * pulse
    }
    this.probeMesh.visible = !!a.probe
    if (a.probe) this.probeMesh.position.set(...a.probe)
    // the shot that holds from this line on, eased in from where the camera was
    let key = 0
    for (const k of Object.keys(this.st.shots).map(Number)) if (k <= i && k > key) key = k
    if (this.st.shots[0] === undefined) key = Math.min(...Object.keys(this.st.shots).map(Number))
    const shot = this.st.shots[key]
    const eye = toWorld(this.anchor, shot.eye), at = toWorld(this.anchor, shot.at)
    if (key !== this.shotKey) {
      this.fromEye.copy(this.shotKey < 0 ? eye : this.eye)
      this.fromAt.copy(this.shotKey < 0 ? at : this.at)
      this.shotKey = key
      this.shotT = 0
    }
    this.shotT += wall
    // the drop's first shot tracks the falling frame
    if (this.id === 'drop' && this.frame && i < (this.st.impact ?? 0)) at.set(this.frame.pos.x, this.frame.pos.y + 4, this.frame.pos.z)
    const k = ease(Math.min(1, this.shotT / SHOT_EASE))
    this.eye.copy(this.fromEye).lerp(eye, k)
    this.at.copy(this.fromAt).lerp(at, k)
    // a slow drift so a held shot is never dead still
    this.eye.y += Math.sin(this.T * 0.4) * 0.08
  }

  /** Put the camera where the scene wants it. */
  apply(cam: THREE.PerspectiveCamera): void {
    if (!this.active) return
    cam.position.copy(this.eye)
    cam.lookAt(this.at)
  }

  /** Test hook. */
  info(): { active: boolean; id: string | null; index: number; said: string[]; halberd: boolean; tinted: boolean; card: boolean } {
    return { active: this.active, id: this.id, index: this.index, said: this.said.slice(), halberd: this.halberd.root.visible, tinted: this.tinted, card: this.card.classList.contains('show') }
  }
}
