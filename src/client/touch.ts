// On-screen controls for phones (owner D9, spec TCH-1..6). A floating move stick under the left thumb, a camera drag
// on the right half, and a right-thumb cluster: RIFLE (held), BLADE, DASH, BOOST (held), LOCK, and an inert
// OVERDRIVE slot for M2. Every control tracks its own pointerId, so the stick, the camera and buttons work at once.
// Pattern from Virtually Off `src/touch.ts`; multi-touch rules from arcade-kb gotchas ("Multi-touch pads").
import { touch, releaseTouch } from './input.ts'

type Btn = 'fire' | 'melee' | 'dash' | 'boost' | 'lock' | 'overdrive' | 'pause'
const STICK_R = 58 // px from the stick centre to full tilt [TCH-1]
const DEAD = 0.14

export class TouchControls {
  readonly root: HTMLDivElement
  private base: HTMLDivElement
  private knob: HTMLDivElement
  private stickId = -1
  private camId = -1
  private camX = 0
  private camY = 0
  private ox = 0
  private oy = 0
  private held = new Map<number, Btn>() // pointer id -> the button under it
  private btns = new Map<Btn, HTMLDivElement>()
  private shown = false

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div')
    this.root.className = 'tpad'
    this.root.hidden = true
    this.root.dataset.testid = 'touch'
    this.root.innerHTML = `
      <div class="t-base"><div class="t-knob"></div></div>
      <div class="t-btn t-pause" data-b="pause">II</div>
      <div class="t-btn t-overdrive" data-b="overdrive">OVR<small>M2</small></div>
      <div class="t-btn t-lock" data-b="lock">LOCK</div>
      <div class="t-btn t-boost" data-b="boost">BOOST</div>
      <div class="t-btn t-dash" data-b="dash">DASH</div>
      <div class="t-btn t-melee" data-b="melee">BLADE</div>
      <div class="t-btn t-fire" data-b="fire">RIFLE</div>`
    parent.appendChild(this.root)
    this.base = this.root.querySelector('.t-base') as HTMLDivElement
    this.knob = this.root.querySelector('.t-knob') as HTMLDivElement
    for (const e of this.root.querySelectorAll<HTMLDivElement>('.t-btn')) this.btns.set(e.dataset.b as Btn, e)
    const r = this.root
    r.addEventListener('pointerdown', (e) => this.down(e))
    r.addEventListener('pointermove', (e) => this.move(e))
    r.addEventListener('pointerup', (e) => this.up(e))
    r.addEventListener('pointercancel', (e) => this.up(e))
    r.addEventListener('lostpointercapture', (e) => this.up(e))
    window.addEventListener('blur', () => this.release())
    window.addEventListener('resize', () => { if (this.stickId < 0) this.restStick() })
    this.restStick()
  }

  /** The screen-space centre of a button, for tests and the touch pilot. */
  centre(b: Btn): { x: number; y: number } {
    const r = this.btns.get(b)!.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }

  private btnAt(x: number, y: number): Btn | null {
    const hit = document.elementFromPoint(x, y)?.closest?.('.t-btn') as HTMLElement | null
    return hit && this.root.contains(hit) ? (hit.dataset.b as Btn) : null
  }

  private down(e: PointerEvent): void {
    e.preventDefault() // no compatibility mouse events, no long-press callout (rule 24)
    try { this.root.setPointerCapture(e.pointerId) } catch { /* synthetic pointer */ }
    const b = this.btnAt(e.clientX, e.clientY)
    if (b) { this.held.set(e.pointerId, b); this.sync(); return }
    if (e.clientX < window.innerWidth * 0.5) {
      if (this.stickId >= 0) return
      this.stickId = e.pointerId
      this.ox = e.clientX
      this.oy = e.clientY
      this.base.classList.add('on')
      this.place(this.ox, this.oy)
      this.knob.style.transform = ''
    } else if (this.camId < 0) {
      this.camId = e.pointerId
      this.camX = e.clientX
      this.camY = e.clientY
    }
  }

  private move(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      let dx = e.clientX - this.ox, dy = e.clientY - this.oy
      const len = Math.hypot(dx, dy)
      // the base follows a thumb that runs past the rim, so turning back never needs a long drag [TCH-1]
      if (len > STICK_R * 1.35) {
        const k = (len - STICK_R * 1.35) / len
        this.ox += dx * k
        this.oy += dy * k
        dx = e.clientX - this.ox
        dy = e.clientY - this.oy
        this.place(this.ox, this.oy)
      }
      const l = Math.hypot(dx, dy)
      const c = l > STICK_R ? STICK_R / l : 1
      this.knob.style.transform = `translate(${dx * c}px, ${dy * c}px)`
      const m = Math.min(1, l / STICK_R)
      const s = m < DEAD ? 0 : (m - DEAD) / (1 - DEAD)
      touch.mx = l ? (dx / l) * s : 0
      touch.my = l ? (-dy / l) * s : 0
      return
    }
    if (e.pointerId === this.camId) {
      touch.camDX += e.clientX - this.camX
      touch.camDY += e.clientY - this.camY
      this.camX = e.clientX
      this.camY = e.clientY
      return
    }
    if (this.held.has(e.pointerId)) {
      const b = this.btnAt(e.clientX, e.clientY)
      // slide between buttons; sliding off every button keeps the last one held [TCH-3]
      if (b && b !== 'pause' && b !== this.held.get(e.pointerId)) { this.held.set(e.pointerId, b); this.sync() }
    }
  }

  private up(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      this.stickId = -1
      touch.mx = touch.my = 0
      this.base.classList.remove('on')
      this.restStick()
    }
    if (e.pointerId === this.camId) this.camId = -1
    if (this.held.delete(e.pointerId)) this.sync()
  }

  private place(x: number, y: number): void {
    this.base.style.transform = `translate(${x}px, ${y}px)`
  }

  private restStick(): void {
    this.knob.style.transform = ''
    this.place(Math.max(96, window.innerWidth * 0.16), window.innerHeight - Math.max(110, window.innerHeight * 0.2))
  }

  private sync(): void {
    const on = new Set(this.held.values())
    touch.fire = on.has('fire')
    touch.melee = on.has('melee')
    touch.dash = on.has('dash')
    touch.boost = on.has('boost')
    touch.lock = on.has('lock')
    touch.pause = on.has('pause')
    for (const [k, e] of this.btns) e.classList.toggle('on', on.has(k))
  }

  /** Let go of everything, as when the overlay hides or the game pauses [TCH-4]. */
  release(): void {
    this.held.clear()
    this.stickId = -1
    this.camId = -1
    releaseTouch()
    this.base.classList.remove('on')
    this.restStick()
    for (const e of this.btns.values()) e.classList.remove('on')
  }

  update(show: boolean, dashCharges: number, gunReady: boolean, locked: boolean): void {
    if (show !== this.shown) {
      this.shown = show
      this.root.hidden = !show
      document.body.classList.toggle('touch', show)
      if (!show) this.release()
      else this.restStick()
    }
    if (!show) return
    this.btns.get('dash')!.classList.toggle('empty', dashCharges <= 0)
    this.btns.get('fire')!.classList.toggle('empty', !gunReady)
    this.btns.get('lock')!.classList.toggle('active', locked)
  }
}
