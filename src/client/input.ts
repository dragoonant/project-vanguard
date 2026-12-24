// Controller-first input (PLAN D3, D6). Reads the pad and the keyboard/mouse once per sim tick and builds one
// PilotInput [spec IN-1]. Presses are edge-detected per tick, and a per-frame "taps" set keeps a key tap shorter
// than a frame from being lost (KB recipe 11, Virtually Off lesson).
import type { PilotInput } from '../engine/types.ts'

// Xbox layout under the browser's standard gamepad mapping.
export const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 } as const

const DEAD = 0.16
const dz = (v: number) => (Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD))

const keys = new Set<string>()
const taps = new Set<string>()
const down = (c: string) => keys.has(c) || taps.has(c)
let mouseDX = 0
let mouseDY = 0

/** Which input the player used last; the touch overlay shows only for 'touch' [TCH-5]. A coarse pointer starts as touch. */
export let lastDevice: 'pad' | 'keys' | 'touch' =
  typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 'touch' : 'keys'
let lastPadIndex = -1

/** Held state of the on-screen touch controls, written by touch.ts and read here like a pad [TCH-1..4]. */
export const touch = {
  mx: 0, my: 0, fire: false, melee: false, dash: false, boost: false, lock: false, pause: false, camDX: 0, camDY: 0,
  beam: false, missiles: false, overdrive: false, skill1: false, skill2: false,
}
export function releaseTouch(): void {
  touch.mx = touch.my = touch.camDX = touch.camDY = 0
  touch.fire = touch.melee = touch.dash = touch.boost = touch.lock = touch.pause = false
  touch.beam = touch.missiles = touch.overdrive = touch.skill1 = touch.skill2 = false
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (isTyping(e.target)) return
    keys.add(e.code)
    if (!e.repeat) taps.add(e.code)
    lastDevice = 'keys'
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault()
  })
  window.addEventListener('keyup', (e) => keys.delete(e.code))
  window.addEventListener('blur', () => { keys.clear(); releaseTouch() })
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') lastDevice = 'touch' }, { capture: true })
  window.addEventListener('mousedown', (e) => {
    if (lastDevice === 'touch' && (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities?.firesTouchEvents) return
    lastDevice = 'keys'
    const code = 'Mouse' + e.button
    keys.add(code)
    taps.add(code)
    if (e.button === 1) e.preventDefault() // Windows autoscroll
  })
  window.addEventListener('mouseup', (e) => keys.delete('Mouse' + e.button))
  window.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement) {
      lastDevice = 'keys'
      mouseDX += e.movementX
      mouseDY += e.movementY
    }
  })
  window.addEventListener('gamepadconnected', (e) => {
    lastPadIndex = (e as GamepadEvent).gamepad.index
    lastDevice = 'pad'
  })
}

/** Called once at the end of every drawn frame. */
export function endFrame(): void {
  taps.clear()
}

export function getPad(): Gamepad | null {
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : []
  if (lastPadIndex >= 0 && pads[lastPadIndex]) return pads[lastPadIndex]
  for (const p of pads) if (p && p.connected) return p
  return null
}

const pressed = (p: Gamepad | null, i: number, threshold = 0.35) => !!p && !!p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > threshold)

export function rumble(strong: number, weak: number, ms: number): void {
  const p = getPad() as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, o: object) => Promise<unknown> } }) | null
  try {
    p?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) })?.catch?.(() => {})
  } catch {
    /* no rumble on this pad */
  }
}

export interface CameraDelta { yaw: number; pitch: number; mouse: boolean }

/** Turns the pad and keyboard/mouse into one PilotInput per tick, plus how far to turn the camera. */
export class PilotControls {
  private prev = { dash: false, melee: false, lock: false, overdrive: false, skill1: false, skill2: false }
  mouseSens = 0.0024
  touchScale = 1.6 // a thumb drag moves fewer pixels than a mouse

  /** Camera turn requested since the last call, in radians (right stick rate x dt, or mouse movement). */
  camera(dt: number): CameraDelta {
    const p = getPad()
    let yaw = 0
    let pitch = 0
    if (p) {
      const rx = dz(p.axes[2] ?? 0)
      const ry = dz(p.axes[3] ?? 0)
      yaw -= Math.sign(rx) * rx * rx * 3.4 * dt
      pitch -= Math.sign(ry) * ry * ry * 2.0 * dt
    }
    if (down('ArrowLeft')) yaw += 2.6 * dt
    if (down('ArrowRight')) yaw -= 2.6 * dt
    if (down('ArrowUp')) pitch += 1.6 * dt
    if (down('ArrowDown')) pitch -= 1.6 * dt
    const mouse = mouseDX !== 0 || mouseDY !== 0 || touch.camDX !== 0 || touch.camDY !== 0
    yaw -= (mouseDX + touch.camDX * this.touchScale) * this.mouseSens
    pitch -= (mouseDY + touch.camDY * this.touchScale) * this.mouseSens
    mouseDX = 0
    mouseDY = 0
    touch.camDX = 0
    touch.camDY = 0
    return { yaw, pitch, mouse }
  }

  read(camYaw: number, camPitch: number): PilotInput {
    const p = getPad()
    let mx = 0, my = 0
    let boost = false, dash = false, melee = false, fire = false, lock = false
    let beam = false, missiles = false, overdrive = false, skill1 = false, skill2 = false
    if (p) {
      const lx = dz(p.axes[0] ?? 0), ly = -dz(p.axes[1] ?? 0)
      if (Math.abs(lx) + Math.abs(ly) > 0.2 || p.buttons.some((b) => b.pressed)) lastDevice = 'pad'
      mx += lx
      my += ly
      // [IN-1a] LB is the skill modifier: with it held, X and RT give the Arc skills instead of the blade and rifle
      const mod = pressed(p, BTN.LB)
      boost ||= pressed(p, BTN.A)
      dash ||= pressed(p, BTN.B)
      if (mod) {
        skill1 ||= pressed(p, BTN.X)
        skill2 ||= pressed(p, BTN.RT, 0.2)
      } else {
        melee ||= pressed(p, BTN.X)
        fire ||= pressed(p, BTN.RT, 0.2)
      }
      beam ||= pressed(p, BTN.RB)
      missiles ||= pressed(p, BTN.LT, 0.2)
      const both = pressed(p, BTN.LS) && pressed(p, BTN.RS)
      overdrive ||= pressed(p, BTN.Y) || both
      lock ||= pressed(p, BTN.RS) && !both
    }
    mx += touch.mx
    my += touch.my
    boost ||= touch.boost
    dash ||= touch.dash
    melee ||= touch.melee
    fire ||= touch.fire
    lock ||= touch.lock
    beam ||= touch.beam
    missiles ||= touch.missiles
    overdrive ||= touch.overdrive
    skill1 ||= touch.skill1
    skill2 ||= touch.skill2
    if (down('KeyA')) mx -= 1
    if (down('KeyD')) mx += 1
    if (down('KeyW')) my += 1
    if (down('KeyS')) my -= 1
    boost ||= down('Space')
    dash ||= down('ShiftLeft') || down('ShiftRight')
    melee ||= down('KeyF') || down('KeyK') || down('Mouse2')
    fire ||= down('KeyJ') || down('Mouse0')
    lock ||= down('Tab') || down('KeyR') || down('Mouse1')
    beam ||= down('KeyE')
    missiles ||= down('KeyQ')
    overdrive ||= down('KeyV')
    skill1 ||= down('Digit1')
    skill2 ||= down('Digit2')
    const len = Math.hypot(mx, my)
    if (len > 1) { mx /= len; my /= len }
    const out: PilotInput = {
      moveX: mx, moveY: my, camYaw, camPitch, boost, fire, beam, missiles, aimFrom: null,
      dash: dash && !this.prev.dash,
      dashHeld: dash,
      melee: melee && !this.prev.melee,
      lockCycle: lock && !this.prev.lock,
      overdrive: overdrive && !this.prev.overdrive,
      skill1: skill1 && !this.prev.skill1,
      skill2: skill2 && !this.prev.skill2,
    }
    this.prev = { dash, melee, lock, overdrive, skill1, skill2 }
    return out
  }

  /** Swallow whatever is held now, so the press that started or resumed a game does not also act in it. */
  latch(): void {
    this.prev = { dash: true, melee: true, lock: true, overdrive: true, skill1: true, skill2: true }
  }
}

export interface MenuInput { up: boolean; down: boolean; confirm: boolean; back: boolean; start: boolean }

/** Edge-triggered menu navigation: d-pad, left stick, A/B/Menu, arrows/WASD, Enter/Space/Escape. */
export class MenuControls {
  private held = new Set<string>()
  private repeatAt = new Map<string, number>()
  private t = 0

  read(dt: number): MenuInput {
    this.t += dt
    const p = getPad()
    const ay = p ? p.axes[1] ?? 0 : 0
    const raw: Record<keyof MenuInput, boolean> = {
      up: pressed(p, BTN.UP) || ay < -0.55 || down('ArrowUp') || down('KeyW'),
      down: pressed(p, BTN.DOWN) || ay > 0.55 || down('ArrowDown') || down('KeyS'),
      confirm: pressed(p, BTN.A) || down('Enter') || down('Space'),
      back: pressed(p, BTN.B) || down('Backspace'),
      start: pressed(p, BTN.MENU) || pressed(p, BTN.VIEW) || down('Escape') || down('KeyP'),
    }
    const out: MenuInput = { up: false, down: false, confirm: false, back: false, start: false }
    for (const k of Object.keys(raw) as (keyof MenuInput)[]) {
      if (raw[k]) {
        if (!this.held.has(k)) {
          out[k] = true
          this.held.add(k)
          this.repeatAt.set(k, this.t + 0.38)
        } else if ((k === 'up' || k === 'down') && this.t >= (this.repeatAt.get(k) ?? Infinity)) {
          out[k] = true
          this.repeatAt.set(k, this.t + 0.12)
        }
      } else this.held.delete(k)
    }
    return out
  }

  /** Treat everything held now as already handled. */
  latch(): void {
    for (const k of ['up', 'down', 'confirm', 'back', 'start']) this.held.add(k)
  }
}
