// Project Vanguard client: one renderer, a fixed 60 Hz sim stepped by the pure engine, screens, save/Continue,
// and the deterministic test hook window.__pv (KB recipe 11: drive tests through advance(sec), not wall-clock waits).
import './style.css'
import * as THREE from 'three'
import { createGame, step, query, autopilot, idleInput } from './engine/index.ts'
import type { GameEvent, GameState, PilotInput } from './engine/types.ts'
import tuning from './data/tuning.json' with { type: 'json' }
import missions from './data/missions.json' with { type: 'json' }
import { createWorld, buildArena } from './client/world.ts'
import { VanguardModel } from './client/vanguard.ts'
import { BloomViews } from './client/bloom.ts'
import { Fx } from './client/fx.ts'
import { ChaseCamera } from './client/camera.ts'
import { HudView } from './client/hud.ts'
import { PilotControls, MenuControls, endFrame, rumble, lastDevice, touch } from './client/input.ts'
import { TouchControls } from './client/touch.ts'
import { readSave, writeSave, clearSave, ago, storageError } from './client/save.ts'

const DT = tuning.dt
const MISSION = missions.missions[0]
const params = new URLSearchParams(location.search)

// ---- rule 24: no long-press selection or callouts (CSS in base.css, listeners here) ----
const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
document.addEventListener('selectstart', (e) => { if (!editable(e.target)) e.preventDefault() })
document.addEventListener('contextmenu', (e) => { if (!editable(e.target)) e.preventDefault() })

// ---- world ----
const canvas = document.getElementById('view') as HTMLCanvasElement
const ui = document.getElementById('ui') as HTMLElement
const world = createWorld(canvas)
buildArena(world.scene, MISSION)
const frameModel = new VanguardModel()
world.scene.add(frameModel.root)
const enemyRoot = new THREE.Group()
world.scene.add(enemyRoot)
const bloomViews = new BloomViews(enemyRoot)
const fx = new Fx(world.scene)
const cam = new ChaseCamera()
cam.obstacles = MISSION.arena.pillars
const hud = new HudView(ui)
const controls = new PilotControls()
const menuControls = new MenuControls()
const touchControls = new TouchControls(ui)

type Screen = 'title' | 'play' | 'pause' | 'end'
let screen: Screen = 'title'
let state: GameState = createGame({ missionId: MISSION.id, seed: 1 })
let autopilotOn = params.get('autopilot') === '1'
let touchPilotOn = false // test hook: the autopilot plays through the touch controls [TCH gate]
let acc = 0
let lastSaveTick = 0
let endTimer = -1
let lowArmourSaid = false
let time = 0

// ---- screens ----
const screens: Record<string, HTMLElement> = {}
for (const id of ['title', 'pause', 'end', 'confirm', 'controls']) screens[id] = document.getElementById(id) as HTMLElement
let modal: 'confirm' | 'controls' | null = null
let confirmYes: (() => void) | null = null
let focusIndex = 0

function activeLayer(): HTMLElement | null {
  if (modal) return screens[modal]
  if (screen === 'title') return screens.title
  if (screen === 'pause') return screens.pause
  if (screen === 'end') return screens.end
  return null
}

function buttons(): HTMLButtonElement[] {
  const layer = activeLayer()
  return layer ? Array.from(layer.querySelectorAll<HTMLButtonElement>('button:not([hidden])')) : []
}

function setFocus(i: number): void {
  const b = buttons()
  if (!b.length) return
  focusIndex = (i + b.length) % b.length
  b.forEach((x, j) => x.classList.toggle('focus', j === focusIndex))
}

function show(next: Screen): void {
  screen = next
  screens.title.hidden = next !== 'title'
  screens.pause.hidden = next !== 'pause'
  screens.end.hidden = next !== 'end'
  hud.root.hidden = next === 'title'
  document.body.dataset.screen = next
  if (next !== 'play' && document.pointerLockElement) document.exitPointerLock()
  menuControls.latch()
  setFocus(0)
}

function openModal(which: 'confirm' | 'controls', text?: string, yes?: () => void): void {
  modal = which
  screens[which].hidden = false
  if (which === 'confirm') {
    ;(screens.confirm.querySelector('[data-text]') as HTMLElement).textContent = text ?? ''
    confirmYes = yes ?? null
  }
  menuControls.latch()
  setFocus(which === 'confirm' ? 1 : 0)
}

function closeModal(): void {
  if (!modal) return
  screens[modal].hidden = true
  modal = null
  menuControls.latch()
  setFocus(0)
}

function refreshTitle(): void {
  const read = readSave()
  const cont = screens.title.querySelector('[data-action="continue"]') as HTMLButtonElement
  const discard = screens.title.querySelector('[data-action="discard"]') as HTMLButtonElement
  const note = screens.title.querySelector('[data-save-note]') as HTMLElement
  cont.hidden = !(read && read.ok)
  discard.hidden = !read
  note.classList.remove('warn')
  if (read && read.ok) {
    const s = read.save.summary
    ;(cont.querySelector('[data-sub]') as HTMLElement).textContent =
      `${s.missionName} · ${s.surgeLabel} · ${s.kills} kills · armour ${s.armourPct}% · saved ${ago(Date.now() - read.save.savedAt)}`
    note.textContent = ''
  } else if (read && !read.ok) {
    note.textContent = `${read.reason} You can discard it and start a new sortie.`
    note.classList.add('warn')
  } else note.textContent = storageError ?? ''
  if (storageError) { note.textContent = storageError; note.classList.add('warn') }
  ;(screens.title.querySelector('[data-brief]') as HTMLElement).textContent = MISSION.brief
}

// ---- game flow ----
function resetViews(): void {
  bloomViews.clear()
  fx.clear()
  cam.reset(state.frame.yaw)
  acc = 0
  endTimer = -1
  lowArmourSaid = state.frame.hp / tuning.frame.hpMax <= 0.3
  controls.latch()
}

function newGame(seed = Number(params.get('seed') ?? Math.floor(Math.random() * 1e9))): void {
  state = createGame({ missionId: MISSION.id, seed })
  resetViews()
  const saved = writeSave(state) // before the first frame is drawn (rule 22)
  lastSaveTick = state.tick
  show('play')
  if (saved) hud.say(MISSION.name.toUpperCase())
  else hud.say('SAVING IS OFF · STORAGE REFUSED', true) // never silent (SAV-3)
  hud.setHint(lastDevice === 'touch' ? '' : lastDevice === 'pad' ? 'LS move · RS camera · RT rifle · X blade · B dash · A boost · LB lock' : 'Click to capture the mouse · WASD · mouse aim · LMB rifle · RMB/F blade · Shift dash · Space boost · Tab lock')
}

function continueGame(): void {
  const read = readSave()
  if (!read || !read.ok) { refreshTitle(); return }
  state = read.save.snapshot
  resetViews()
  show('pause') // reopens on the same tick, paused
  hud.say('SYNC RESTORED')
}

function save(): void {
  if (state.status === 'playing') writeSave(state)
  lastSaveTick = state.tick
}

function pause(): void {
  if (screen !== 'play') return
  save()
  show('pause')
}

function finish(): void {
  clearSave() // a finished game clears its save (rule 22)
  const h = query.hud(state)
  const won = state.status === 'won'
  ;(screens.end.querySelector('[data-result]') as HTMLElement).textContent = won ? 'SYNC HELD' : 'SYNC LOST'
  ;(screens.end.querySelector('[data-sub]') as HTMLElement).textContent = won ? `${MISSION.name}: the yard is clear.` : `${MISSION.name}: the frame went down.`
  const st = h.stats
  const rows: [string, string][] = [
    ['Time', `${Math.floor(h.timeSec / 60)}:${String(Math.floor(h.timeSec % 60)).padStart(2, '0')}`],
    ['Kills', String(st.kills)],
    ['Armour left', `${Math.round((h.hp / h.hpMax) * 100)}%`],
    ['Rifle accuracy', st.shots ? `${Math.round((st.shotHits / st.shots) * 100)}%` : '-'],
    ['Blade hits', String(st.meleeHits)],
    ['Phase Steps', String(st.phaseSteps)],
    ['Dodges', String(st.dodges)],
    ['Overheats', String(st.overheats)],
  ]
  const table = screens.end.querySelector('[data-stats]') as HTMLElement
  table.innerHTML = ''
  for (const [k, v] of rows) {
    const row = document.createElement('div')
    row.className = 'stat'
    row.innerHTML = `<span></span><b></b>`
    row.children[0].textContent = k
    row.children[1].textContent = v
    table.appendChild(row)
  }
  ;(screens.end.querySelector('[data-copied]') as HTMLElement).textContent = ''
  show('end')
}

function report(): string {
  const h = query.hud(state)
  return [
    `Project Vanguard playtest report`,
    `Mission: ${MISSION.name} (${MISSION.id})`,
    `Result: ${state.status}`,
    `Seed: ${state.setup.seed}  Tick: ${state.tick}  Time: ${h.timeSec.toFixed(1)} s`,
    `Armour: ${h.hp}/${h.hpMax}  Surge: ${h.surgeIndex + 1}/${h.surgeCount}`,
    `Stats: ${JSON.stringify(h.stats)}`,
    `Input: ${lastDevice}${autopilotOn ? ' (autopilot)' : ''}`,
    `Browser: ${navigator.userAgent}`,
  ].join('\n')
}

function handleAction(action: string): void {
  switch (action) {
    case 'new': {
      const go = () => { closeModal(); clearSave(); newGame() }
      if (readSave()?.ok) openModal('confirm', 'Start a new sortie? The saved sortie will be discarded.', go)
      else go()
      break
    }
    case 'continue': continueGame(); break
    case 'discard': openModal('confirm', 'Discard the saved sortie? This cannot be undone.', () => { clearSave(); closeModal(); refreshTitle(); setFocus(0) }); break
    case 'controls': openModal('controls'); break
    case 'close': closeModal(); break
    case 'yes': confirmYes?.(); break
    case 'no': closeModal(); break
    case 'resume': show('play'); controls.latch(); break
    case 'restart': openModal('confirm', 'Restart the sortie from the beginning?', () => { closeModal(); clearSave(); newGame(state.setup.seed) }); break
    case 'quit': save(); refreshTitle(); show('title'); break
    case 'title': refreshTitle(); show('title'); break
    case 'copy': {
      const text = report()
      const done = (ok: boolean) => ((screens.end.querySelector('[data-copied]') as HTMLElement).textContent = ok ? 'Report copied.' : 'Could not copy; the report is in the console.')
      navigator.clipboard?.writeText(text).then(() => done(true), () => { console.info(text); done(false) }) ?? done(false)
      break
    }
  }
}

document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button[data-action]') as HTMLButtonElement | null
  if (b) handleAction(b.dataset.action!)
})
document.addEventListener('mouseover', (e) => {
  const b = (e.target as HTMLElement).closest('button[data-action]') as HTMLButtonElement | null
  if (b) { const i = buttons().indexOf(b); if (i >= 0) setFocus(i) }
})

// mouse-look capture (PLAN D6)
canvas.addEventListener('mousedown', () => {
  if (screen === 'play' && !document.pointerLockElement && !autopilotOn) canvas.requestPointerLock?.()?.catch?.(() => {})
})
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && screen === 'play' && lastDevice === 'keys') pause()
})
document.addEventListener('visibilitychange', () => { if (document.hidden && screen === 'play') pause() })
window.addEventListener('pagehide', () => { if (screen === 'play' || screen === 'pause') save() })

// ---- events -> presentation ----
const tmp = new THREE.Vector3()
function present(events: GameEvent[]): void {
  for (const e of events) {
    switch (e.type) {
      case 'shot':
        frameModel.flashMuzzle()
        fx.muzzle(frameModel.muzzleWorld(tmp))
        break
      case 'hit':
        if (e.target === 'frame') {
          fx.shake = Math.max(fx.shake, 0.6)
          rumble(0.7, 0.4, 160)
          if (!lowArmourSaid && e.hpAfter / tuning.frame.hpMax <= 0.3) { hud.say('ARMOUR CRITICAL', true); lowArmourSaid = true }
        } else {
          fx.spark(e.pos, e.source === 'gun')
          if (e.source === 'gun') hud.hitmarker()
          else { fx.shake = Math.max(fx.shake, 0.25); rumble(0.4, 0.6, 90) }
        }
        break
      case 'kill': fx.kill(e.pos, e.kind === 'lancer'); break
      case 'burst': fx.burst(e.pos, tuning.spore.blastRadius); break
      case 'spawn': fx.emerge(e.pos); break
      case 'dash': fx.dash(state.frame.pos); rumble(0.2, 0.3, 60); break
      case 'dodged': hud.say('EVADED'); break
      case 'phaseStep': fx.phase(e.from, e.to); hud.say('PHASE STEP', true); rumble(0.9, 0.9, 220); break
      case 'slash': fx.slash(state.frame.pos, state.frame.yaw, e.step, tuning.melee.range); rumble(0.3, 0.5, 70); break
      case 'overheat': hud.say('OVERHEAT · VENTING', true); fx.vent(state.frame.pos); rumble(0.5, 0.2, 300); break
      case 'vented': hud.say('REACTOR STABLE'); break
      case 'surge': hud.say(`SURGE ${e.index + 1} OF ${e.of} INBOUND`, true); save(); break
      case 'missionComplete': hud.say('SWARM BURNED OUT', true); endTimer = 2.2; break
      case 'missionFailed': hud.say('SYNC LOST', true); endTimer = 2.2; break
      case 'lock': break
    }
  }
}

// The autopilot's intent written into the touch state as thumbs would, so the touch path is what plays.
function driveTouch(): void {
  const ai = autopilot(state)
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
  const k = controls.mouseSens * controls.touchScale
  touch.camDX = -wrap(ai.camYaw - cam.yaw) / k
  touch.camDY = -(Math.max(-0.5, Math.min(0.6, ai.camPitch)) - cam.pitch) / k
  touch.mx = ai.moveX
  touch.my = ai.moveY
  touch.fire = ai.fire
  touch.boost = ai.boost
  touch.dash = ai.dash
  touch.melee = ai.melee
  touch.lock = ai.lockCycle
}

// ---- one sim tick ----
function tickOnce(): void {
  if (touch.pause && screen === 'play') { touchControls.release(); pause(); return } // [TCH-3]
  let input: PilotInput
  if (autopilotOn) {
    input = autopilot(state)
    cam.yaw = input.camYaw
    cam.pitch = Math.max(-0.4, Math.min(0.4, input.camPitch)) - 0.05
  } else {
    if (touchPilotOn) driveTouch()
    const d = controls.camera(DT)
    cam.turn(d.yaw, d.pitch)
    const lock = state.frame.lockId !== null ? state.enemies.find((x) => x.id === state.frame.lockId) : undefined
    if (lock && !d.mouse) cam.track(state.frame.pos, lock.pos, DT)
    input = screen === 'play' ? controls.read(cam.yaw, cam.pitch) : idleInput(cam.yaw)
  }
  const r = step(state, input)
  state = r.state
  present(r.events)
  if (state.status === 'playing' && state.tick - lastSaveTick >= 300) save() // every 5 s of play (SAV-2)
}

// ---- drawing ----
const lockV = new THREE.Vector3()
function draw(dt: number): void {
  time += dt
  if (screen === 'title') {
    // the frame stands in the yard while the camera circles it
    const f = state.frame
    frameModel.update({ ...f, vel: { x: 0, y: 0, z: 0 }, firing: false, melee: null, dash: null, boosting: false }, dt, time)
    // slow sway in front of the frame, framed on the right third so the title column stays clear
    const a = state.frame.yaw + 0.5 + Math.sin(time * 0.08) * 0.3
    const cx = f.pos.x + Math.sin(a) * 16
    const cz = f.pos.z + Math.cos(a) * 16
    world.camera.position.set(cx, 4.2, cz)
    const dx = f.pos.x - cx, dz = f.pos.z - cz, dl = Math.hypot(dx, dz)
    world.camera.lookAt(f.pos.x + (dz / dl) * 5.5, 4.6, f.pos.z - (dx / dl) * 5.5)
    bloomViews.sync([], f.pos, dt, time)
  } else {
    frameModel.update(state.frame, dt, time)
    bloomViews.sync(state.enemies, state.frame.pos, dt, time)
    fx.projectiles(state.projectiles)
    cam.apply(world.camera, state.frame.pos, dt, fx.shake)
  }
  fx.update(dt)
  world.sun.position.set(state.frame.pos.x - 60, 80, state.frame.pos.z - 40)
  world.sun.target.position.set(state.frame.pos.x, 0, state.frame.pos.z)
  const h = query.hud(state)
  let lockScreen: { x: number; y: number } | null = null
  if (h.lockId !== null && bloomViews.centre(h.lockId, lockV)) {
    lockV.project(world.camera)
    if (lockV.z < 1) lockScreen = { x: (lockV.x * 0.5 + 0.5) * window.innerWidth, y: (-lockV.y * 0.5 + 0.5) * window.innerHeight }
  }
  hud.update(h, dt, lockScreen, fx.flash)
  touchControls.update(screen === 'play' && !modal && lastDevice === 'touch', h.dashCharges, h.gunReady, h.lockId !== null)
  canvas.classList.toggle('slowmo', h.slowmo)
  world.render()
}

function menuTick(dt: number): void {
  const m = menuControls.read(dt)
  if (screen === 'play') {
    if (m.start || touch.pause) { touchControls.release(); pause() }
    return
  }
  if (m.up) setFocus(focusIndex - 1)
  if (m.down) setFocus(focusIndex + 1)
  if (m.confirm) { const b = buttons()[focusIndex]; if (b) handleAction(b.dataset.action!) }
  if (m.back) {
    if (modal) closeModal()
    else if (screen === 'pause') handleAction('resume')
  }
  if (m.start && screen === 'pause' && !modal) handleAction('resume')
}

let last = performance.now()
function loop(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  menuTick(dt)
  let ticks = 0
  if (screen === 'play') {
    acc += dt
    while (acc >= DT && ticks < 8) { tickOnce(); acc -= DT; ticks++ }
    if (ticks === 8) acc = 0
    if (endTimer > 0 && (endTimer -= dt) <= 0) finish()
  }
  draw(dt)
  if (ticks > 0 || screen !== 'play') endFrame() // keep taps until a tick has seen them
  requestAnimationFrame(loop)
}

// ---- deterministic test hook (KB recipe 11) ----
declare global {
  interface Window {
    __pv: {
      advance(sec: number): { tick: number; status: string }
      autopilot(on: boolean): void
      touchPilot(on: boolean): void
      touchCentre(button: string): { x: number; y: number }
      camera(): { yaw: number; pitch: number }
      device(): string
      state(): GameState
      hud(): ReturnType<typeof query.hud>
      screen(): string
      modal(): string | null
      action(name: string): void
      save(): void
    }
  }
}
window.__pv = {
  advance(sec: number) {
    const n = Math.round(sec / DT)
    for (let i = 0; i < n && screen === 'play'; i++) {
      tickOnce()
      fx.update(DT)
      if (endTimer > 0 && (endTimer -= DT) <= 0) finish()
    }
    draw(DT)
    endFrame()
    return { tick: state.tick, status: state.status }
  },
  autopilot(on: boolean) { autopilotOn = on },
  touchPilot(on: boolean) { touchPilotOn = on; if (!on) touchControls.release() },
  camera: () => ({ yaw: cam.yaw, pitch: cam.pitch }),
  device: () => lastDevice,
  touchCentre: (b: string) => touchControls.centre(b as Parameters<TouchControls['centre']>[0]),
  state: () => state,
  hud: () => query.hud(state),
  screen: () => screen,
  modal: () => modal,
  action: (name: string) => handleAction(name),
  save,
}

refreshTitle()
show('title')
requestAnimationFrame(loop)
