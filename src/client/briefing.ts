// The ops-table briefing before a story level and the debrief over its rank screen (spec STY-1, STY-4, D31).
// Two portraits at a time, the one speaking lit; each line voiced (when its audio is on) and subtitled; a tap,
// click, Enter or the controller's A goes to the next line, SKIP (Esc, B) ends it. The level's zones are drawn on
// the table in the cockpit's amber. DOM only: what plays comes from storyScript.ts.
import type { LevelDef } from '../engine/types.ts'
import { audioEngine } from './audio/engine.ts'
import { seat, speaker, type StoryLine } from './storyScript.ts'

const BASE = import.meta.env.BASE_URL

class Portrait {
  readonly el: HTMLElement
  private img: HTMLImageElement
  private name: HTMLElement
  private role: HTMLElement
  who: string | null = null
  constructor(side: 'left' | 'right') {
    this.el = document.createElement('div')
    this.el.className = `bp-portrait ${side}`
    const frame = document.createElement('div')
    frame.className = 'bp-frame'
    this.img = document.createElement('img')
    this.img.alt = ''
    this.img.decoding = 'async'
    const glyph = document.createElement('div')
    glyph.className = 'bp-glyph' // SYNC has no face: the reactor ring
    frame.append(this.img, glyph)
    const plate = document.createElement('div')
    plate.className = 'bp-plate'
    this.name = document.createElement('div')
    this.name.className = 'bp-name'
    this.role = document.createElement('div')
    this.role.className = 'bp-role'
    plate.append(this.name, this.role)
    this.el.append(frame, plate)
  }
  set(who: string | null): void {
    if (who === this.who) return
    this.who = who
    this.el.classList.toggle('empty', !who)
    if (!who) return
    const sp = speaker(who)
    this.el.dataset.who = who
    this.name.textContent = sp.name
    this.role.textContent = sp.role
    this.el.classList.toggle('glyph', !sp.portrait)
    if (sp.portrait) this.img.src = BASE + sp.portrait
    else this.img.removeAttribute('src')
    this.el.classList.remove('enter'); void this.el.offsetWidth; this.el.classList.add('enter')
  }
}

/** The briefing / debrief player. `open` starts a scene; `next` and `skip` drive it; `done` runs once at the end. */
export class Scene {
  readonly root: HTMLElement
  private ports: [Portrait, Portrait]
  private who: HTMLElement
  private text: HTMLElement
  private count: HTMLElement
  private lines: StoryLine[] = []
  private i = -1
  private slots: [string | null, string | null] = [null, null]
  private done: (() => void) | null = null
  private timer = 0
  private auto: boolean
  /** ids said, in order (tests) */
  readonly said: string[] = []

  /** `auto`: a debrief moves on by itself after each line; a briefing waits for the pilot. */
  constructor(root: HTMLElement, auto = false) {
    this.root = root
    this.auto = auto
    this.ports = [new Portrait('left'), new Portrait('right')]
    const stage = root.querySelector('[data-stage]') as HTMLElement
    stage.prepend(this.ports[0].el)
    stage.append(this.ports[1].el)
    this.who = root.querySelector('[data-line-who]') as HTMLElement
    this.text = root.querySelector('[data-line-text]') as HTMLElement
    this.count = root.querySelector('[data-line-count]') as HTMLElement
  }

  get active(): boolean { return this.done !== null }
  get index(): number { return this.i }

  open(lines: StoryLine[], done: () => void): void {
    this.lines = lines
    this.i = -1
    this.slots = [null, null]
    this.ports.forEach((p) => p.set(null))
    this.done = done
    this.root.hidden = false
    if (!lines.length) { this.finish(); return }
    // seat the first two speakers before anyone talks, so the scene opens with both faces in place
    let prev: string | null = null
    for (const l of lines) {
      if (this.slots[0] && this.slots[1]) break
      this.slots = seat(this.slots, l.who, prev).slots
      prev = l.who
    }
    this.ports[0].set(this.slots[0]); this.ports[1].set(this.slots[1])
    this.next()
  }

  next(): void {
    if (!this.done) return
    clearTimeout(this.timer)
    audioEngine.stopVoice()
    this.i++
    if (this.i >= this.lines.length) { this.finish(); return }
    const l = this.lines[this.i]
    const prev = this.i > 0 ? this.lines[this.i - 1].who : null
    const s = seat(this.slots, l.who, prev)
    this.slots = s.slots
    this.ports[0].set(this.slots[0]); this.ports[1].set(this.slots[1])
    this.ports.forEach((p, k) => p.el.classList.toggle('speaking', k === s.side))
    const sp = speaker(l.who)
    this.who.textContent = sp.name
    this.text.textContent = l.text
    this.text.classList.remove('in'); void this.text.offsetWidth; this.text.classList.add('in')
    this.count.textContent = `${this.i + 1} / ${this.lines.length}`
    this.root.dataset.speaker = l.who
    this.said.push(l.id)
    const read = Math.max(2.4, l.text.length * 0.065)
    if (this.auto) this.timer = window.setTimeout(() => this.next(), read * 1000 + 600)
    const id = l.id
    void audioEngine.voice(id).then((sec) => {
      if (sec <= 0 || !this.auto || this.lines[this.i]?.id !== id) return
      clearTimeout(this.timer)
      this.timer = window.setTimeout(() => this.next(), (sec + 0.7) * 1000)
    })
  }

  skip(): void {
    if (!this.done) return
    clearTimeout(this.timer)
    audioEngine.stopVoice()
    this.finish()
  }

  /** Close without running `done` (leaving the screen some other way). */
  close(): void {
    clearTimeout(this.timer)
    if (this.done) audioEngine.stopVoice()
    this.done = null
    this.root.hidden = true
  }

  private finish(): void {
    const d = this.done
    this.done = null
    this.root.hidden = true
    d?.()
  }
}

/** [STY-1] The level's zones and the corridors between them, drawn on the ops table: zone 1 lit, the rest dim. */
export function drawTable(canvas: HTMLCanvasElement, L: LevelDef): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = canvas.clientWidth || 640, h = canvas.clientHeight || 400
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
  const g = canvas.getContext('2d')
  if (!g) return
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, w, h)
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  const grow = (x: number, z: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z) }
  for (const z of L.zones) {
    const s = z.shape
    if (s.kind === 'circle') { grow(s.x - s.r, s.z - s.r); grow(s.x + s.r, s.z + s.r) } else { grow(s.x - s.w / 2, s.z - s.d / 2); grow(s.x + s.w / 2, s.z + s.d / 2) }
  }
  const pad = 26
  const k = Math.min((w - pad * 2) / (x1 - x0 || 1), (h - pad * 2) / (z1 - z0 || 1))
  // north (far z) at the top of the table
  const px = (x: number) => pad + (x - x0) * k + ((w - pad * 2) - (x1 - x0) * k) / 2
  const py = (z: number) => h - pad - (z - z0) * k - ((h - pad * 2) - (z1 - z0) * k) / 2
  g.lineCap = 'round'
  g.strokeStyle = 'rgba(224,163,71,0.35)'
  g.setLineDash([4, 5])
  for (const l of L.links) {
    g.lineWidth = Math.max(1.5, l.w * k * 0.6)
    g.beginPath(); g.moveTo(px(l.from.x), py(l.from.z)); g.lineTo(px(l.to.x), py(l.to.z)); g.stroke()
  }
  g.setLineDash([])
  L.zones.forEach((z, i) => {
    const s = z.shape
    const lit = i === 0
    g.lineWidth = lit ? 2 : 1.2
    g.strokeStyle = lit ? 'rgba(255,190,96,0.95)' : 'rgba(224,163,71,0.5)'
    g.fillStyle = lit ? 'rgba(224,163,71,0.16)' : 'rgba(224,163,71,0.05)'
    g.beginPath()
    if (s.kind === 'circle') g.arc(px(s.x), py(s.z), s.r * k, 0, Math.PI * 2)
    else g.rect(px(s.x - s.w / 2), py(s.z + s.d / 2), s.w * k, s.d * k)
    g.fill(); g.stroke()
    const cx = px(s.x), cy = py(s.z)
    g.fillStyle = lit ? 'rgba(255,214,150,0.95)' : 'rgba(224,163,71,0.7)'
    g.font = '600 11px system-ui, sans-serif'
    g.textAlign = 'center'
    g.fillText(`${String(i + 1).padStart(2, '0')}  ${z.name.toUpperCase()}`, cx, cy + 4)
  })
  // the drop point
  g.strokeStyle = 'rgba(126,232,255,0.9)'
  g.lineWidth = 1.5
  const sx = px(L.start.x), sy = py(L.start.z)
  g.beginPath(); g.arc(sx, sy, 5, 0, Math.PI * 2); g.stroke()
  g.beginPath(); g.moveTo(sx - 9, sy); g.lineTo(sx + 9, sy); g.moveTo(sx, sy - 9); g.lineTo(sx, sy + 9); g.stroke()
}
