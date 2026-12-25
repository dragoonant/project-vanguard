// On-screen controls for phones (owner D9, spec TCH-1..6). A floating move stick under the left thumb, a camera drag
// on the right half (and on a held RIFLE, BEAM or MSL button, which aims as it drags: TCH-7), and a right-thumb cluster: RIFLE (held), BLADE, DASH, BOOST (held), LOCK, OVERDRIVE, and (M2)
// BEAM (held), MSL (held) and the two Arc skills STORM and RUSH. Every control tracks its own pointerId, so the stick, the camera and buttons work at once.
// Pattern from Virtually Off `src/touch.ts`; multi-touch rules from arcade-kb gotchas ("Multi-touch pads").
import { touch, releaseTouch } from './input.ts'

type Btn = 'fire' | 'melee' | 'dash' | 'boost' | 'lock' | 'overdrive' | 'beam' | 'missiles' | 'skill1' | 'skill2' | 'pause'

/** What the buttons show; every flag comes from query.hud [ARCH-4]. */
export interface TouchLights {
  dashReady: boolean; dashHot: boolean; gunReady: boolean; locked: boolean
  odReady: boolean; odActive: boolean; beamReady: boolean; beamArmed: boolean; missilesReady: boolean; painted: number
  stormReady: boolean; rushReady: boolean
}
/** Held weapons are also aim pads: the thumb that holds one turns the camera as it drags [TCH-7]. */
const AIM_BTNS: ReadonlySet<Btn> = new Set<Btn>(['fire', 'beam', 'missiles'])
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
  private last = new Map<number, { x: number; y: number }>() // pointer id -> where it was, for aiming from a weapon button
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
      <div class="t-btn t-overdrive" data-b="overdrive">OVR</div>
      <div class="t-btn t-skill1" data-b="skill1">STORM</div>
      <div class="t-btn t-skill2" data-b="skill2">RUSH</div>
      <div class="t-btn t-beam" data-b="beam">BEAM</div>
      <div class="t-btn t-missiles" data-b="missiles">MSL<small></small></div>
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
    if (b) { this.held.set(e.pointerId, b); this.last.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.sync(); return }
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
    const h = this.held.get(e.pointerId)
    if (h) {
      const p = this.last.get(e.pointerId)
      this.last.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (AIM_BTNS.has(h)) { // [TCH-7] a held weapon stays held wherever the thumb goes, and the drag aims
        if (p) { touch.camDX += e.clientX - p.x; touch.camDY += e.clientY - p.y }
        return
      }
      const b = this.btnAt(e.clientX, e.clientY)
      // slide between buttons; sliding off every button keeps the last one held [TCH-3]
      if (b && b !== 'pause' && b !== h) { this.held.set(e.pointerId, b); this.sync() }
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
    this.last.delete(e.pointerId)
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
    touch.beam = on.has('beam')
    touch.missiles = on.has('missiles')
    touch.overdrive = on.has('overdrive')
    touch.skill1 = on.has('skill1')
    touch.skill2 = on.has('skill2')
    for (const [k, e] of this.btns) e.classList.toggle('on', on.has(k))
  }

  /** Let go of everything, as when the overlay hides or the game pauses [TCH-4]. */
  release(): void {
    this.held.clear()
    this.last.clear()
    this.stickId = -1
    this.camId = -1
    releaseTouch()
    this.base.classList.remove('on')
    this.restStick()
    for (const e of this.btns.values()) e.classList.remove('on')
  }

  update(show: boolean, l: TouchLights): void {
    if (show !== this.shown) {
      this.shown = show
      this.root.hidden = !show
      document.body.classList.toggle('touch', show)
      if (!show) this.release()
      else this.restStick()
    }
    if (!show) return
    const b = (k: Btn) => this.btns.get(k)!
    b('dash').classList.toggle('empty', !l.dashReady) // [DASH-1] no charges: venting is the only stop
    b('dash').classList.toggle('hot', l.dashHot) // the next boost would overheat
    b('fire').classList.toggle('empty', !l.gunReady)
    b('lock').classList.toggle('active', l.locked)
    b('overdrive').classList.toggle('empty', !l.odReady && !l.odActive)
    b('overdrive').classList.toggle('ready', l.odReady)
    b('overdrive').classList.toggle('active', l.odActive)
    b('overdrive').firstChild!.textContent = l.odActive ? 'BREAK' : 'OVR'
    b('beam').classList.toggle('empty', !l.beamReady && !l.beamArmed)
    b('beam').classList.toggle('active', l.beamArmed)
    b('missiles').classList.toggle('empty', !l.missilesReady)
    b('missiles').querySelector('small')!.textContent = l.painted > 0 ? String(l.painted) : ''
    b('skill1').classList.toggle('empty', !l.stormReady)
    b('skill2').classList.toggle('empty', !l.rushReady)
  }
}
