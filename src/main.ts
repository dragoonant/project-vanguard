// Project Vanguard client: one renderer, a fixed 60 Hz sim stepped by the pure engine, screens, save/Continue,
// and the deterministic test hook window.__pv (KB recipe 11: drive tests through advance(sec), not wall-clock waits).
import './style.css'
import * as THREE from 'three'
import { createGame, step, query, autopilot, idleInput } from './engine/index.ts'
import type { GameEvent, GameState, PilotInput } from './engine/types.ts'
import tuning from './data/tuning.json' with { type: 'json' }
import missions from './data/missions.json' with { type: 'json' }
import { createWorld, buildArena } from './client/world.ts'
import { VanguardModel, preloadFrame, type ClipName } from './client/vanguard.ts'
import type { Enemy } from './engine/types.ts'
import { BloomViews, preloadBloom, bloomModelsLoaded } from './client/bloom.ts'
import { Threats } from './client/threats.ts'
import { DroneViews } from './client/drones.ts'
import { Fx } from './client/fx.ts'
import { ChaseCamera } from './client/camera.ts'
import { HudView } from './client/hud.ts'
import { PilotControls, MenuControls, endFrame, rumble, lastDevice, touch } from './client/input.ts'
import { TouchControls } from './client/touch.ts'
import { readSave, writeSave, clearSave, ago, storageError } from './client/save.ts'
import { CAMPAIGN_ORDER, applySortie, clearCampaign, fitPart, frameLoadout, freshCampaign, isOpen, kitOpen, owns, partCost, pointsLeft, readCampaign, skillCost, toggleSkill, writeCampaign } from './client/campaign.ts'
import { DIFFICULTIES, KITS, PARTS, SKILLS, SLOTS, difficultyById, kitById, loadoutStats, loadoutTuning, mergeTuning, partById } from './engine/loadout.ts'
import type { Slot } from './engine/loadout.ts'
import type { Campaign, SortieResult } from './client/campaign.ts'
import { HANGAR_POS, buildHangar } from './client/hangar.ts'
import { Blobs } from './client/blobs.ts'
import { audioEngine, type AudioSettings } from './client/audio/engine.ts'
import { cuesFor, lineFor, musicFor, MISSION_START } from './client/audio/cues.ts'
import { Comms } from './client/comms.ts'

const DT = tuning.dt
const params = new URLSearchParams(location.search)
type Mission = (typeof missions.missions)[number]
const missionById = (id: string | null): Mission => missions.missions.find((m) => m.id === id) ?? missions.missions[0]
let MISSION: Mission = missionById(params.get('mission')) // ?mission=m2-hive opens on the boss

// ---- rule 24: no long-press selection or callouts (CSS in base.css, listeners here) ----
const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
document.addEventListener('selectstart', (e) => { if (!editable(e.target)) e.preventDefault() })
document.addEventListener('contextmenu', (e) => { if (!editable(e.target)) e.preventDefault() })

// ---- world ----
const canvas = document.getElementById('view') as HTMLCanvasElement
const ui = document.getElementById('ui') as HTMLElement
const world = createWorld(canvas)
let arena = buildArena(world, MISSION)
const hangar = buildHangar(world.scene, world.renderer)
const blobs = new Blobs(world.scene) // [ART-11]
// ---- the campaign (CMP-3) ----
let campaignNote = ''
let campaign: Campaign = (() => { const r = readCampaign(); if (r.ok) return r.c; campaignNote = `${r.reason} It was set aside; a new campaign starts here.`; return freshCampaign() })()
let hubSel: string = CAMPAIGN_ORDER[0]
let hubTab: 'sorties' | 'refit' | 'pilot' = 'sorties'
let hubSlot: Slot = 'arms'
let hubMsg = ''
let lastResult: SortieResult | null = null
let campaignApplied = false
preloadFrame().catch(() => {}) // rule 26: the frame model loads while the title shows; a failure shows the stand-in
preloadBloom().catch(() => {}) // [D15] the Bloom models too; any that fail keep their procedural stand-ins
const frameModel = new VanguardModel()
world.scene.add(frameModel.root)
frameModel.ghostLayer = world.scene // [DASH-7..10] the afterimages are left in the world
const enemyRoot = new THREE.Group()
world.scene.add(enemyRoot)
const bloomViews = new BloomViews(enemyRoot)
const droneViews = new DroneViews(world.scene)
const fx = new Fx(world.scene)
const threats = new Threats(world.scene)
const cam = new ChaseCamera()
cam.obstacles = MISSION.arena.pillars
cam.bound = MISSION.arena.radius + 3.2 // [CAM-3] short of the edge's container stacks
const hud = new HudView(ui)
const controls = new PilotControls()
const menuControls = new MenuControls()
const touchControls = new TouchControls(ui)
const comms = new Comms(ui) // [STORY-1]
audioEngine.install() // [AUD-1] the context opens on the first gesture
const STORY_KEY = 'pv-story' // the hub's one-time lines (intro, epilogue) already said
const storySaid = (): string[] => { try { return JSON.parse(localStorage.getItem(STORY_KEY) ?? '[]') as string[] } catch { return [] } }
const storyMark = (id: string): void => { try { localStorage.setItem(STORY_KEY, JSON.stringify([...storySaid(), id])) } catch { /* private mode */ } }
/** [STORY-4] the carrier speaks when the pilot comes aboard: the intro once, the epilogue once the mound is dead, else the deck chief after a sortie. */
function hubLine(afterSortie: boolean): void {
  const said = storySaid()
  if (!said.includes('vale-intro')) { storyMark('vale-intro'); comms.say('vale-intro'); return }
  if (campaign.done.length >= CAMPAIGN_ORDER.length && !said.includes('vale-epilogue')) { storyMark('vale-epilogue'); comms.say('vale-epilogue'); return }
  if (afterSortie) comms.say('rook-refit')
}
const VOL_STEPS = [1, 0.7, 0.4, 0]
function volLabels(): void {
  const st = audioEngine.settings
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-vol]')) {
    const k = b.dataset.vol as keyof AudioSettings
    const name = k === 'sfx' ? 'SOUND' : k === 'music' ? 'MUSIC' : 'RADIO'
    b.textContent = `${name} ${st[k] > 0 ? Math.round(st[k] * 100) + '%' : 'OFF'}`
  }
}
volLabels()

// ---- ?gallery: the frame model close up, one button per clip (KB recipe 7: the close-up check before wiring) ----
const gallery = params.has('gallery')
let galleryClip: ClipName | null = null
let galleryTurn = 0
if (gallery) {
  document.body.classList.add('gallery')
  const panel = document.createElement('div')
  panel.className = 'gallery-panel'
  panel.innerHTML = '<div class="gallery-title">VANGUARD · model check</div><div class="gallery-status" data-gallery-status>loading…</div><div class="gallery-clips" data-gallery-clips></div>'
  ui.appendChild(panel)
  const fill = () => {
    const d = frameModel.describe()
    ;(panel.querySelector('[data-gallery-status]') as HTMLElement).textContent =
      d.status === 'rigged' ? `rigged · ${d.bones.length} bones · ${d.clips.length} clips` : d.status === 'standin' ? 'model failed to load: stand-in shown' : 'loading…'
    if (d.status !== 'rigged') return d.status === 'loading' ? void setTimeout(fill, 200) : undefined
    const box = panel.querySelector('[data-gallery-clips]') as HTMLElement
    box.innerHTML = ''
    for (const c of d.clips) {
      const b = document.createElement('button')
      b.className = 'gallery-clip'
      b.textContent = c
      b.dataset.clip = c
      b.addEventListener('click', () => {
        galleryClip = c as ClipName
        frameModel.force(galleryClip)
        box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b))
      })
      box.appendChild(b)
    }
    // the back cannons' fold (FRM-8): toggles them out onto the pods and back
    const fold = document.createElement('button')
    fold.className = 'gallery-clip'
    fold.textContent = 'cannons'
    fold.addEventListener('click', () => {
      frameModel.foldOverride = frameModel.foldOverride === 1 ? 0 : 1
      fold.classList.toggle('on', frameModel.foldOverride === 1)
    })
    box.appendChild(fold)
  }
  fill()
}

type Screen = 'title' | 'play' | 'pause' | 'end' | 'hub'
let screen: Screen = 'title'
let state: GameState = createGame({ missionId: MISSION.id, seed: 1 })
let autopilotOn = params.get('autopilot') === '1'
let scripted: Partial<PilotInput> | null = null // __pv.drive
let touchPilotOn = false // test hook: the autopilot plays through the touch controls [TCH gate]
let acc = 0
let lastSaveTick = 0
let endTimer = -1
let lowArmourSaid = false
let time = 0
let hitStop = 0 // real seconds the sim holds still after a heavy blow lands (presentation only; the engine never sees it)

// ---- screens ----
const screens: Record<string, HTMLElement> = {}
for (const id of ['title', 'pause', 'end', 'confirm', 'controls', 'hub']) screens[id] = document.getElementById(id) as HTMLElement
let modal: 'confirm' | 'controls' | null = null
let confirmYes: (() => void) | null = null
let focusIndex = 0

function activeLayer(): HTMLElement | null {
  if (modal) return screens[modal]
  if (screen === 'title') return screens.title
  if (screen === 'hub') return screens.hub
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
  screens.hub.hidden = next !== 'hub'
  hud.root.hidden = next === 'title' || next === 'hub'
  hangar.visible = next === 'hub'
  arena.visible = next !== 'hub'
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
  ;(screens.title.querySelector('[data-carrier-sub]') as HTMLElement).textContent = campaign.done.length ? `Campaign: ${campaign.done.length} of ${CAMPAIGN_ORDER.length} sorties cleared · salvage ${campaign.salvage}` : 'The campaign: sorties, briefings, refit'
}

// ---- game flow ----
function resetViews(): void {
  bloomViews.clear()
  droneViews.clear()
  fx.clear()
  threats.clear()
  cam.reset(state.frame.yaw)
  acc = 0
  endTimer = -1
  lowArmourSaid = state.frame.hp / tuning.frame.hpMax <= 0.3
  controls.latch()
}

/** Rebuild the arena when the sortie changes (M3: the boss has its own yard). */
function setMission(id: string): void {
  if (id === MISSION.id) return
  MISSION = missionById(id)
  world.scene.remove(arena)
  arena.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh || (o as THREE.Points).isPoints) m.geometry.dispose() })
  arena = buildArena(world, MISSION)
  cam.obstacles = MISSION.arena.pillars
  cam.bound = MISSION.arena.radius + 3.2
}

function newGame(seed = Number(params.get('seed') ?? Math.floor(Math.random() * 1e9)), missionId = MISSION.id): void {
  setMission(missionId)
  // ?calm (tests of the HUD and controls only): the swarm never comes, so an idle frame is not attacked mid-check
  // ?sturdy (tests that need the swarm present): the frame cannot be staggered or destroyed
  const testTuning = { ...(params.has('calm') ? { mission: { firstSurgeDelay: 1e9 } } : {}), ...(params.has('sturdy') ? { frame: { hpMax: 1e6 }, stagger: { framePoiseMax: 1e9 } } : {}) }
  const tun = mergeTuning(loadoutTuning(frameLoadout(campaign)), testTuning as never) // [HNG-1] the hangar's loadout, then any test flags
  state = createGame({ missionId: MISSION.id, seed, loadout: { drones: [...campaign.loadout.drones] }, ...(Object.keys(tun).length ? { tuning: tun } : {}) }) // [CMP-5]
  campaignApplied = false
  lastResult = null
  frameModel.setKit(campaign.kit)
  resetViews()
  const saved = writeSave(state) // before the first frame is drawn (rule 22)
  lastSaveTick = state.tick
  show('play')
  comms.clear()
  comms.say(MISSION_START[MISSION.id] ?? 'quick-start') // [STORY-2]
  if (saved) hud.say(MISSION.name.toUpperCase())
  else hud.say('SAVING IS OFF · STORAGE REFUSED', true) // never silent (SAV-3)
  hud.setHint(lastDevice === 'touch' ? '' : lastDevice === 'pad'
    ? 'RT rifle · X blade · RB beam · LT missiles · Y overdrive · B dash · A boost · RS lock · LB+X storm · LB+RT rush'
    : 'Click to capture the mouse · LMB rifle · RMB/F blade · E beam · Q missiles · V overdrive · 1 storm · 2 rush · Shift dash · Space boost · Tab lock')
}

function continueGame(): void {
  const read = readSave()
  if (!read || !read.ok) { refreshTitle(); return }
  state = read.save.snapshot
  setMission(state.setup.missionId)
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
  audioEngine.stopHolds()
  audioEngine.sfx('ui-back')
}

function finish(): void {
  clearSave() // a finished game clears its save (rule 22)
  if (!campaignApplied) { // [CMP-4, CMP-7] pay salvage, mark it done, open the next
    campaignApplied = true
    lastResult = applySortie(campaign, state)
    if (lastResult.opened) hubSel = lastResult.opened
    writeCampaign(campaign)
  }
  const paidEl = screens.end.querySelector('[data-paid]') as HTMLElement
  const r = lastResult
  const openedName = r?.opened ? missionById(r.opened).name : ''
  paidEl.textContent = r ? `Salvage +${r.paid} · pilot xp +${r.xp}${r.firstClear ? ' · first clear' : ''}${r.best ? ' · best time' : ''}${openedName ? ` · opened ${openedName}` : ''}${r.kitOpened ? ' · the SKIRMISHER kit is on the rack' : ''}` : ''
  const h = query.hud(state)
  const won = state.status === 'won'
  ;(screens.end.querySelector('[data-result]') as HTMLElement).textContent = won ? 'SYNC HELD' : 'SYNC LOST'
  ;(screens.end.querySelector('[data-sub]') as HTMLElement).textContent = won ? (MISSION.id === 'm2-hive' ? `${MISSION.name}: the mound is dead.` : `${MISSION.name}: the yard is clear.`) : `${MISSION.name}: the frame went down.`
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

const btn = (action: string, label: string, sub = '', cls = ''): HTMLButtonElement => {
  const b = document.createElement('button')
  b.dataset.action = action
  if (cls) b.className = cls
  b.append(label)
  if (sub) b.append(Object.assign(document.createElement('span'), { className: 'sub', textContent: sub }))
  return b
}

/** [HNG-6] The hangar and pilot panels: kit, slots, parts to fit or buy, power, stats; the skill tree. */
function refreshHangar(hub: HTMLElement): void {
  const l = frameLoadout(campaign)
  const st = loadoutStats(l)
  const stock = loadoutStats({ ...l, fit: { ...kitById('vanguard').stock }, kit: 'vanguard', skills: [], difficulty: 'pilot' })
  const kits = hub.querySelector('[data-kits]') as HTMLElement
  kits.textContent = ''
  for (const k of KITS) kits.append(btn(`kit:${k.id}`, k.name, kitOpen(campaign, k.id) ? `Power ${k.power} · ${k.desc}` : 'Comes aboard with your first cleared sortie', [k.id === campaign.kit ? 'on' : '', kitOpen(campaign, k.id) ? '' : 'locked'].join(' ').trim()))
  ;(hub.querySelector('[data-power-fill]') as HTMLElement).style.width = `${Math.min(100, (st.power / st.powerMax) * 100)}%`
  ;(hub.querySelector('[data-power-text]') as HTMLElement).textContent = `POWER ${st.power} / ${st.powerMax}`
  const grid = hub.querySelector('[data-stat-grid]') as HTMLElement
  grid.textContent = ''
  const rows: [string, number, number][] = [['ARMOUR', st.armour, stock.armour], ['SPEED', st.speed, stock.speed], ['QB CHAIN', st.boosts, stock.boosts], ['RIFLE DPS', st.rifleDps, stock.rifleDps], ['BEAM', st.beam, stock.beam], ['MISSILES', st.missiles, stock.missiles], ['HEAT', st.heat, stock.heat]]
  for (const [k, v, ref] of rows) {
    const d = document.createElement('div')
    const b = document.createElement('b')
    b.textContent = String(v)
    b.className = v > ref ? 'up' : v < ref ? 'down' : ''
    d.append(b, k)
    grid.append(d)
  }
  const slots = hub.querySelector('[data-slots]') as HTMLElement
  slots.textContent = ''
  for (const sl of SLOTS) slots.append(btn(`slot:${sl}`, sl.toUpperCase(), partById(l.fit[sl])?.name ?? '-', sl === hubSlot ? 'on' : ''))
  const parts = hub.querySelector('[data-parts]') as HTMLElement
  parts.textContent = ''
  for (const p of PARTS.filter((x) => x.slot === hubSlot)) {
    const fitted = l.fit[hubSlot] === p.id
    const price = owns(campaign, p.id) ? (fitted ? 'FITTED' : 'OWNED') : `${partCost(p.id)} SALVAGE`
    const b = btn(`part:${p.id}`, `${p.name}  ·  ${p.power} P  ·  ${price}`, p.desc, fitted ? 'on' : '')
    const r = document.createElement('span')
    r.className = `r-${p.rarity}`
    r.textContent = `${p.rarity.toUpperCase()} · `
    b.insertBefore(r, b.firstChild)
    parts.append(b)
  }
  // pilot
  ;(hub.querySelector('[data-points]') as HTMLElement).textContent = `Pilot xp ${campaign.xp} · skill points left ${pointsLeft(campaign)} (one per ${250} xp; a third-tier skill costs 2). Each branch opens from the top.`
  const sk = hub.querySelector('[data-skills]') as HTMLElement
  sk.textContent = ''
  const branches = [...new Set(SKILLS.map((k) => k.branch))]
  for (const b of branches) sk.append(Object.assign(document.createElement('div'), { className: 'branch', textContent: b }))
  for (let tier = 1; tier <= 3; tier++) for (const b of branches) {
    const k = SKILLS.find((x) => x.branch === b && x.tier === tier)!
    const has = campaign.skills.includes(k.id)
    const prev = tier === 1 || campaign.skills.includes(SKILLS.find((x) => x.branch === b && x.tier === tier - 1)!.id)
    sk.append(btn(`skill:${k.id}`, `${k.name}${has ? ' ✓' : ` · ${skillCost(k.id)} P`}`, k.desc, [has ? 'on' : '', prev ? '' : 'locked'].join(' ').trim()))
  }
}

/** [CMP-6] Fill the hub from the campaign. */
function refreshHub(): void {
  const hub = screens.hub
  const list = hub.querySelector('[data-sorties]') as HTMLElement
  list.textContent = ''
  CAMPAIGN_ORDER.forEach((id, i) => {
    const m = missionById(id)
    const open = isOpen(campaign, id)
    const b = document.createElement('button')
    b.dataset.action = `sortie:${id}`
    b.classList.toggle('locked', !open)
    b.classList.toggle('sel', id === hubSel)
    const tag = campaign.done.includes(id) ? 'CLEARED' : open ? (i === CAMPAIGN_ORDER.length - 1 ? 'BOSS' : 'OPEN') : 'LOCKED'
    b.innerHTML = `<span class="tag"></span>`
    ;(b.firstChild as HTMLElement).textContent = tag
    b.appendChild(document.createTextNode(m.name.toUpperCase()))
    list.appendChild(b)
  })
  const m = missionById(hubSel)
  const open = isOpen(campaign, hubSel)
  const obj = m.objective === 'nests' ? 'OBJECTIVE · DESTROY EVERY NEST' : m.objective === 'boss' ? 'OBJECTIVE · KILL THE BROOD MOUND' : `OBJECTIVE · HOLD THE YARD · ${m.surges.length} SURGES`
  ;(hub.querySelector('[data-brief-obj]') as HTMLElement).textContent = obj
  ;(hub.querySelector('[data-brief-name]') as HTMLElement).textContent = m.name
  ;(hub.querySelector('[data-brief-text]') as HTMLElement).textContent = m.brief
  ;(hub.querySelector('[data-brief-threats]') as HTMLElement).textContent = `Threats: ${m.threats}`
  const best = campaign.best[hubSel]
  ;(hub.querySelector('[data-brief-best]') as HTMLElement).textContent = best ? `Best: ${Math.floor(best.timeSec / 60)}:${String(best.timeSec % 60).padStart(2, '0')} · armour ${best.armourPct}%` : ''
  const launch = hub.querySelector('[data-action="launch"]') as HTMLButtonElement
  launch.disabled = !open
  launch.textContent = open ? 'LAUNCH' : 'LOCKED · CLEAR THE SORTIE BEFORE IT'
  ;(hub.querySelector('[data-record]') as HTMLElement).textContent = `CLEARED ${campaign.done.length} / ${CAMPAIGN_ORDER.length} · SALVAGE ${campaign.salvage} · ${kitById(campaign.kit).name} · ${difficultyById(campaign.difficulty).name} · DRONES ${campaign.loadout.drones.length ? campaign.loadout.drones.map((d) => d.toUpperCase()).join(' + ') : 'NONE'}`
  for (const k of ['pike', 'aegis'] as const) (hub.querySelector(`[data-action="drone-${k}"]`) as HTMLElement).classList.toggle('on', campaign.loadout.drones.includes(k))
  ;(hub.querySelector('[data-diff]') as HTMLElement).innerHTML = ''
  const dif = difficultyById(campaign.difficulty)
  ;(hub.querySelector('[data-diff]') as HTMLElement).append(`DIFFICULTY · ${dif.name}`, Object.assign(document.createElement('span'), { className: 'sub', textContent: dif.desc }))
  refreshHangar(hub)
  frameModel.setKit(campaign.kit)
  ;(hub.querySelector('[data-rack]') as HTMLElement).textContent = `${kitById(campaign.kit).name} ON THE RACK`
  hub.querySelectorAll<HTMLElement>('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== hubTab })
  hub.querySelectorAll<HTMLElement>('.hub-tabs .tab').forEach((t) => t.classList.toggle('on', t.dataset.action === `tab-${hubTab}`))
  ;(hub.querySelector('[data-hub-note]') as HTMLElement).textContent = hubMsg || campaignNote
  if (screen === 'hub') setFocus(Math.min(focusIndex, buttons().length - 1))
}

function handleAction(action: string): void {
  audioEngine.sfx(action === 'close' || action === 'no' || action === 'resume' || action === 'title' ? 'ui-back' : 'ui-confirm') // [AUD-2]
  if (action.startsWith('vol-')) { // [AUD-5] each press steps the bus down: 100, 70, 40, off, then back to 100
    const k = action.slice(4) as keyof AudioSettings
    const i = VOL_STEPS.findIndex((v) => Math.abs(v - audioEngine.settings[k]) < 0.05)
    audioEngine.set({ [k]: VOL_STEPS[(i + 1) % VOL_STEPS.length] })
    volLabels()
    return
  }
  if (action.startsWith('sortie:')) { hubSel = action.slice(7); refreshHub(); return }
  if (action.startsWith('kit:')) { // [HNG-4]
    const k = action.slice(4) as typeof campaign.kit
    if (kitOpen(campaign, k)) { campaign.kit = k; hubMsg = ''; writeCampaign(campaign) } else hubMsg = 'The SKIRMISHER kit comes aboard with your first cleared sortie.'
    refreshHub(); return
  }
  if (action.startsWith('slot:')) { hubSlot = action.slice(5) as Slot; hubMsg = ''; refreshHub(); return }
  if (action.startsWith('part:')) { const why = fitPart(campaign, action.slice(5)); hubMsg = why ?? ''; if (!why) writeCampaign(campaign); refreshHub(); return }
  if (action.startsWith('skill:')) { const why = toggleSkill(campaign, action.slice(6)); hubMsg = why ?? ''; if (!why) writeCampaign(campaign); refreshHub(); return }
  switch (action) {
    case 'new':
    case 'new-hive': {
      const id = action === 'new-hive' ? 'm2-hive' : params.has('mission') ? missionById(params.get('mission')).id : 'm1-yard' // NEW SORTIE: the quick sortie (it still counts for the campaign); ?mission= picks it for tests and screenshots
      const go = () => { closeModal(); clearSave(); newGame(undefined, id) }
      if (readSave()?.ok) openModal('confirm', 'Start a new sortie? The saved sortie will be discarded.', go)
      else go()
      break
    }
    case 'continue': continueGame(); break
    case 'carrier': { const fromEnd = screen === 'end'; refreshHub(); show('hub'); comms.clear(); hubLine(fromEnd); break }
    case 'tab-sorties': hubTab = 'sorties'; refreshHub(); break
    case 'tab-refit': hubTab = 'refit'; hubMsg = ''; refreshHub(); break
    case 'tab-pilot': hubTab = 'pilot'; hubMsg = ''; refreshHub(); break
    case 'difficulty': { // [HNG-5] cycles Story -> Pilot -> Ace
      const i = DIFFICULTIES.findIndex((d) => d.id === campaign.difficulty)
      campaign.difficulty = DIFFICULTIES[(i + 1) % DIFFICULTIES.length].id
      writeCampaign(campaign); refreshHub(); break
    }
    case 'drone-pike': case 'drone-aegis': { // [CMP-5]
      const k = action === 'drone-pike' ? 'pike' : 'aegis'
      const d = campaign.loadout.drones
      campaign.loadout.drones = d.includes(k) ? d.filter((x) => x !== k) : [...d, k]
      writeCampaign(campaign)
      refreshHub()
      break
    }
    case 'launch': {
      if (!isOpen(campaign, hubSel)) break
      const id = hubSel
      const go = () => { closeModal(); clearSave(); newGame(undefined, id) }
      if (readSave()?.ok) openModal('confirm', 'Launch a new sortie? The saved sortie will be discarded.', go)
      else go()
      break
    }
    case 'reset-campaign': openModal('confirm', 'Start the campaign again? Every cleared sortie, salvage and best time is lost.', () => { clearCampaign(); campaign = freshCampaign(); hubSel = CAMPAIGN_ORDER[0]; closeModal(); refreshHub() }); break
    case 'discard': openModal('confirm', 'Discard the saved sortie? This cannot be undone.', () => { clearSave(); closeModal(); refreshTitle(); setFocus(0) }); break
    case 'controls': openModal('controls'); break
    case 'close': closeModal(); break
    case 'yes': confirmYes?.(); break
    case 'no': closeModal(); break
    case 'resume': show('play'); controls.latch(); break
    case 'restart': openModal('confirm', 'Restart the sortie from the beginning?', () => { closeModal(); clearSave(); newGame(state.setup.seed) }); break
    case 'quit': save(); refreshTitle(); show('title'); comms.clear(); break
    case 'title': refreshTitle(); show('title'); comms.clear(); break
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
const enemyPos = (id: number) => state.enemies.find((x) => x.id === id)?.pos ?? null
function present(events: GameEvent[]): void {
  for (const e of events) {
    for (const c of cuesFor(e, { framePos: state.frame.pos, enemyPos })) audioEngine.sfx(c.id, c) // [AUD-2]
    const line = lineFor(e, { missionId: MISSION.id, nestsLeft: state.enemies.filter((x) => x.kind === 'nest' && x.hp > 0).length, hpFrac: state.frame.hp / tuning.frame.hpMax })
    if (line) comms.say(line.id, line.bark) // [STORY-3]
    switch (e.type) {
      case 'shot':
        frameModel.flashMuzzle()
        fx.muzzle(frameModel.muzzleWorld(tmp))
        break
      case 'hit':
        if (e.target === 'frame') {
          fx.shake = Math.max(fx.shake, 0.6)
          fx.frameHit(state.frame.pos, e.pos, e.base >= 14) // [VFX-6]
          { // the hurt arc points where the blow came from, measured off the camera's view
            const a = Math.atan2(e.pos.x - state.frame.pos.x, e.pos.z - state.frame.pos.z)
            hud.hurt(Math.atan2(Math.sin(cam.yaw - a), Math.cos(cam.yaw - a)), Math.min(1, e.base / 25))
          }
          rumble(0.7, 0.4, 160)
          if (!lowArmourSaid && e.hpAfter / tuning.frame.hpMax <= 0.3) { hud.say('ARMOUR CRITICAL', true); lowArmourSaid = true; comms.say('sync-armour'); comms.say('armour-low') }
        } else if (e.source === 'gun' || e.source === 'pike') {
          const f = state.frame
          const d = { x: e.pos.x - f.pos.x, y: e.pos.y - (f.pos.y + 3), z: e.pos.z - f.pos.z }
          const l = Math.hypot(d.x, d.y, d.z) || 1
          fx.bulletHit(e.pos, { x: d.x / l, y: d.y / l, z: d.z / l })
          bloomViews.hit(e.target, f.pos, false) // [VFX-8]
          hud.hitmarker()
        } else if (e.source === 'beam' || e.source === 'break' || e.source === 'storm') {
          fx.impact(e.pos, state.frame.pos, e.source !== 'storm')
          bloomViews.hit(e.target, state.frame.pos, e.source !== 'storm')
          hud.hitmarker()
        } else if (e.source === 'missile') { bloomViews.hit(e.target, state.frame.pos, true); hud.hitmarker() }
        // blade and rush hits are drawn from the strike event, where the blow actually lands
        break
      case 'strike': {
        const range = tuning.melee.range
        fx.strike(e.pos, e.yaw, e.step, range, tuning.melee.arcDeg, frameModel.slashStyle(e.step))
        const heavy = e.step === 2 || e.step === 'rush'
        cam.kick(heavy ? 5 : 2.5) // a punch in the view on every blow
        for (const h of e.hits) { fx.impact(h.pos, e.pos, heavy); bloomViews.hit(h.id, e.pos, heavy) }
        if (e.hits.length) {
          hitStop = Math.max(hitStop, heavy ? 0.09 : 0.055)
          hud.hitmarker()
          rumble(heavy ? 0.8 : 0.45, heavy ? 0.9 : 0.65, heavy ? 140 : 80)
        } else rumble(0.15, 0.25, 50)
        break
      }
      case 'overdriveStart': fx.overdriveStart(state.frame.pos); hud.say('OVERDRIVE · ALL WEAPONS FREE', true); rumble(1, 1, 400); break
      case 'overdriveEnd': if (!e.broken) hud.say('OVERDRIVE SPENT'); break
      case 'overdriveBreak': fx.breakBlast(e.pos, e.radius); hud.say('OVERDRIVE BREAK', true); hitStop = Math.max(hitStop, 0.12); rumble(1, 1, 500); break
      case 'beam': fx.beam(e.from, e.to, e.charge01); frameModel.onBeam(e.charge01); rumble(0.6, 0.5, 160); break
      case 'volley': if (e.count > 0) { frameModel.onVolley(); rumble(0.3, 0.4, 120) } break
      case 'explode': fx.explode(e.pos); break
      case 'shielded': fx.shield(state.frame.pos, state.frame.yaw); hud.say('AEGIS HELD'); rumble(0.5, 0.3, 120); break
      case 'skill': if (e.kind === 'storm') { fx.storm(state.frame.pos, tuning.arc.stormRadius); hud.say('WING STORM', true) } else hud.say('BLADE RUSH', true); break
      case 'kill': { // [VFX-5, VFX-9] the body comes apart where it was hit, then falls and sinks
        const heavy = e.source !== 'gun' && e.source !== 'pike'
        fx.kill(e.pos, e.kind === 'hive' ? 'huge' : e.kind === 'spore' || e.kind === 'stalker' || e.kind === 'skimmer' ? 'small' : 'big', state.frame.pos)
        bloomViews.kill(e.id, state.frame.pos, heavy)
        hud.killmarker()
        break
      }
      case 'burst': fx.burst(e.pos, tuning.spore.blastRadius); break
      case 'shellLand': fx.shellLand(e.pos, e.radius); break
      case 'slam': fx.land(e.pos, 1); fx.shake = Math.max(fx.shake, 0.5); break
      case 'stagger': fx.stagger(e.pos, e.id === 'frame'); if (e.id === 'frame') { hud.alert('STAGGERED'); rumble(1, 1, 260) } else if (time - lastOpen > 2.5 && Math.hypot(e.pos.x - state.frame.pos.x, e.pos.z - state.frame.pos.z) < 18) { lastOpen = time; hud.alert('OPEN', 0.6) } break
      case 'shieldBreak': fx.shatter(e.pos); hud.alert('SHIELD BROKEN', 0.9); break
      case 'blocked': if (Math.random() < 0.35) fx.spark(e.pos, true); break
      case 'telegraph':
        if (e.attack === 'slam') threats.slam(e.at, e.kind === 'hive' ? tuning.hive.sweepRadius : tuning.bulwark.slamRadius, e.sec)
        if (e.kind === 'hive' && e.attack === 'charge') { hud.alert('CHARGE', 1.2); rumble(0.4, 0.2, 300) }
        if (e.kind === 'hive' && e.attack === 'wave') hud.alert('SHOCKWAVE · JUMP', 1.2)
        if (Math.hypot(e.at.x - state.frame.pos.x, e.at.z - state.frame.pos.z) < 16) incoming.push({ at: { ...e.at }, until: time + e.sec + 0.3, sec: e.sec })
        break
      case 'spawn': fx.emerge(e.pos); break
      case 'partBreak': fx.shatter(e.pos); fx.burst(e.pos, e.kind === 'plate' ? 5 : 3.5); cam.kick(e.kind === 'plate' ? 10 : 6); rumble(0.8, 0.6, 260); hud.say(e.kind === 'plate' ? 'PLATE BROKEN' : 'SAC BURST', true); break
      case 'phase': hud.alert(e.phase === 2 ? 'THE MOUND ENRAGES' : 'CORE EXPOSED', 2.2); cam.kick(14); rumble(1, 1, 500); break
      case 'bossDown': fx.breakBlast(e.pos, 16); fx.burst(e.pos, 12); fx.shatter(e.pos); cam.kick(22); rumble(1, 1, 900); hud.alert('BROOD MOUND DOWN', 3); break
      case 'dash':
        if (e.cancel) frameModel.onCancel(e.cancel) // before onDash: the afterimage keeps the pose it cut from
        fx.dash(state.frame.pos, e.dir); frameModel.onDash(e.dir, state.frame.legYaw); cam.kick(7); rumble(0.35, 0.5, 90)
        if (e.cancel) { fx.cancel(state.frame.pos, e.dir); cam.kick(4); rumble(0.6, 0.7, 70) }
        break
      case 'takeoff': fx.takeoff(e.pos); rumble(0.15, 0.2, 60); break
      case 'land': fx.land(e.pos, e.strength); frameModel.onLand(e.strength); rumble(0.3 + e.strength * 0.5, 0.2 + e.strength * 0.4, 90 + e.strength * 120); break
      case 'dodged': hud.say('EVADED'); break
      case 'phaseStep': fx.phase(e.from, e.to); hud.say('PHASE STEP', true); rumble(0.9, 0.9, 220); break
      case 'slash': // the step starts: pick the move; the arc is drawn at the strike, so a cancelled swing draws none
        if (e.fromDash) { frameModel.onCancel('boost'); fx.cancel(state.frame.pos, { x: Math.sin(state.frame.yaw), z: Math.cos(state.frame.yaw) }); rumble(0.5, 0.6, 60) } // [DASH-7] boost into lunge
        frameModel.onSlash(e.step, state.frame)
        break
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
  touch.beam = ai.beam
  touch.missiles = ai.missiles
  touch.overdrive = ai.overdrive
  touch.skill1 = ai.skill1
  touch.skill2 = ai.skill2
}

// ---- one sim tick ----
function tickOnce(): void {
  if (touch.pause && screen === 'play') { touchControls.release(); pause(); return } // [TCH-3]
  let input: PilotInput
  if (scripted) {
    input = { ...idleInput(cam.yaw), camPitch: cam.pitch, ...scripted, aimFrom: cam.origin() }
    if (scripted.camYaw !== undefined) cam.yaw = scripted.camYaw
  } else if (autopilotOn) {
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
    input.aimFrom = cam.origin() // the crosshair ray starts at the camera [GUN-3]
  }
  const r = step(state, input)
  state = r.state
  present(r.events)
  if (state.status === 'playing' && state.tick - lastSaveTick >= 300) save() // every 5 s of play (SAV-2)
}

// ---- sound each frame [AUD-3, AUD-4] ----
const earRight = new THREE.Vector3()
let lastStep = -1
function sound(dt: number): void {
  void dt
  earRight.set(1, 0, 0).applyQuaternion(world.camera.quaternion)
  audioEngine.listen(world.camera.position, { x: earRight.x, z: earRight.z })
  const alive = state.enemies.filter((x) => x.hp > 0)
  audioEngine.setMusic(musicFor({ screen, status: state.status, boss: alive.some((x) => x.kind === 'hive'), fighting: alive.length > 0 }))
  const inSortie = screen === 'play' || screen === 'pause'
  audioEngine.hold('ambience', inSortie ? 1 : 0)
  if (screen !== 'play') { audioEngine.hold('skate-loop', 0); audioEngine.hold('beam-charge', 0); lastStep = -1; return }
  const fr = state.frame
  const hs = Math.hypot(fr.vel.x, fr.vel.z)
  const ground = fr.pos.y < 0.3
  const jets = ground && (fr.gait === 'skate' || fr.gait === 'brake') ? Math.min(1, hs / tuning.frame.moveSpeed) : !ground && fr.boosting ? 0.6 : 0
  audioEngine.hold('skate-loop', jets, ground ? 0.9 + jets * 0.2 + (fr.slide ? 0.12 : 0) : 0.8) // [DASH-6] the slide pitches the roar up
  const charge = fr.beamCharge / tuning.beam.chargeMax
  audioEngine.hold('beam-charge', fr.beamCharge > 0 ? 0.4 + Math.min(1, charge) * 0.6 : 0)
  // footfalls: two per walk cycle, at the clip's foot plants
  const ph = ground && fr.gait === 'walk' ? frameModel.walkPhase() : null
  if (ph !== null) {
    const half = Math.floor(ph * 2)
    if (lastStep !== -1 && half !== lastStep) audioEngine.sfx('step', { gain: 0.8 })
    lastStep = half
  } else lastStep = -1
}

// ---- drawing ----
const lockV = new THREE.Vector3()
const footA = new THREE.Vector3(), footB = new THREE.Vector3()
const bladeA = new THREE.Vector3(), bladeB = new THREE.Vector3()
let lastOpen = -9
let incoming: { at: { x: number; y: number; z: number }; until: number; sec: number }[] = []
/** Test hook state: a fixed camera for screenshots, or null for the chase camera. */
let pinnedCam: { eye: THREE.Vector3; at: THREE.Vector3 } | null = null
/** [ART-11] the frame's feet sit this far above its root when it stands */
const FOOT_REST = 0.72
const rootW = new THREE.Vector3()
function castBlobs(frameToo: boolean): void {
  blobs.begin()
  if (frameToo && frameModel.root.visible) {
    const r = frameModel.root.position
    frameModel.feet(footA, footB)
    blobs.add(r.x, r.z, 2.6, r.y, 0.36) // the body
    blobs.add(footA.x, footA.z, 1.25, footA.y - FOOT_REST, 0.5)
    blobs.add(footB.x, footB.z, 1.25, footB.y - FOOT_REST, 0.5)
  }
  bloomViews.shadows((x, z, r, h) => blobs.add(x, z, r, h, 0.55))
  blobs.end()
}
function draw(dt: number): void {
  time += dt
  if (gallery) {
    // the frame turns slowly on the spot; the camera holds a three-quarter close-up
    const f = state.frame
    galleryTurn += dt * 0.35
    frameModel.update({ ...f, yaw: galleryTurn, legYaw: galleryTurn, vel: { x: 0, y: 0, z: 0 }, firing: false, melee: null, dash: null, boosting: false, gait: 'stand', takeoff: 0, pivot: false }, dt, time)
    if (params.get('gallery') === 'bloom') { // [D15] the Bloom models in a row, each turning, for the close-up check
      const kinds = ['spore', 'lancer', 'stalker', 'mortar', 'bulwark', 'weaver', 'skimmer', 'nest', 'hive'] as const
      const row = kinds.map((k, i) => ({ id: 9000 + i, kind: k, pos: { x: f.pos.x - 30 + i * 8.5 + (k === 'hive' ? 4 : 0), y: k === 'skimmer' ? 2.5 : 0, z: f.pos.z - (k === 'hive' ? 18 : 0) }, vel: { x: 0, y: 0, z: 0 }, facing: galleryTurn + i, mode: 'hold', t: 0, hp: 1, hpMax: 1, shield: 0, attackIn: 9, phase: 1 })) as unknown as Enemy[]
      bloomViews.sync(row, { x: f.pos.x, z: f.pos.z + 60 }, dt, time)
      frameModel.root.visible = false
      const gp = document.querySelector('.gallery-panel') as HTMLElement | null
      if (gp) gp.style.display = 'none'
      world.camera.position.set(f.pos.x + 4, 17, f.pos.z + 44)
      world.camera.lookAt(f.pos.x + 4, 2.5, f.pos.z - 6)
    } else if (params.has('close')) { // ?gallery&close: shoulders and back pack, for the cannon fold
      world.camera.position.set(f.pos.x + 3.2, 7.2, f.pos.z + 3.2)
      world.camera.lookAt(f.pos.x, 5.9, f.pos.z)
    } else {
      world.camera.position.set(f.pos.x + 9, 4.4, f.pos.z + 9)
      world.camera.lookAt(f.pos.x, 3.2, f.pos.z)
    }
    castBlobs(false)
    fx.update(dt)
    world.render()
    return
  }
  if (screen === 'hub') {
    // [CMP-6] the frame on its rack in the hangar bay, turning slowly; framed on the right so the panels stay clear
    galleryTurn += dt * 0.25
    const hp = { x: HANGAR_POS.x, y: 0, z: HANGAR_POS.z }
    frameModel.update({ ...state.frame, pos: hp, yaw: galleryTurn, legYaw: galleryTurn, vel: { x: 0, y: 0, z: 0 }, firing: false, melee: null, dash: null, boosting: false, gait: 'stand', takeoff: 0, pivot: false, skill: null, odLeft: 0 }, dt, time)
    const narrow = window.innerWidth < 700
    world.camera.position.set(hp.x + (narrow ? 0 : -3.5), narrow ? 6.5 : 5, hp.z + (narrow ? 15 : 13))
    world.camera.lookAt(hp.x + (narrow ? 0 : -4.2), narrow ? 5.6 : 4.2, hp.z)
    bloomViews.sync([], hp, dt, time)
    droneViews.sync({ ...state, frame: { ...state.frame, pos: hp } }, dt, time)
    const weld = (hangar.userData.update as (dt: number, t: number) => THREE.Vector3 | null)(dt, time) // [HUB-3]
    if (weld) fx.weld(weld)
    castBlobs(true)
    fx.update(dt)
    world.render()
    return
  }
  if (screen === 'title') {
    // the frame stands in the yard while the camera circles it
    const f = state.frame
    frameModel.update({ ...f, legYaw: f.yaw, vel: { x: 0, y: 0, z: 0 }, firing: false, melee: null, dash: null, boosting: false, gait: 'stand', takeoff: 0, pivot: false }, dt, time)
    // slow sway in front of the frame, framed on the right third so the title column stays clear
    const a = state.frame.yaw + 0.5 + Math.sin(time * 0.08) * 0.3
    const cx = f.pos.x + Math.sin(a) * 16
    const cz = f.pos.z + Math.cos(a) * 16
    world.camera.position.set(cx, 4.2, cz)
    const dx = f.pos.x - cx, dz = f.pos.z - cz, dl = Math.hypot(dx, dz)
    world.camera.lookAt(f.pos.x + (dz / dl) * 5.5, 4.6, f.pos.z - (dx / dl) * 5.5)
    bloomViews.sync([], f.pos, dt, time)
    droneViews.sync(state, dt, time)
  } else {
    frameModel.update(state.frame, dt, time)
    bloomViews.sync(state.enemies, state.frame.pos, dt, time)
    threats.update(state, dt, time)
    droneViews.sync(state, dt, time)
    if (state.frame.skill?.kind === 'rush' && !state.frame.skill.struck) fx.trail(state.frame.pos)
    fx.projectiles(state.projectiles)
    const fr = state.frame
    if (fr.pos.y < 0.3 && (fr.gait === 'skate' || fr.gait === 'brake' || fr.gait === 'land')) { // [MOVE-5] sparks and grit off the feet
      frameModel.feet(footA, footB)
      const hs = Math.hypot(fr.vel.x, fr.vel.z)
      const k = fr.slide ? 1 : fr.gait === 'skate' ? Math.min(1, hs / tuning.frame.moveSpeed) * 0.6 : Math.min(1, hs / 12)
      fx.skid(footA, fr.vel, k, fr.gait !== 'skate' || fr.slide, dt) // [DASH-6] a slide throws the full spark spray
      fx.skid(footB, fr.vel, k, fr.gait !== 'skate' || fr.slide, dt)
    }
    fx.bladeTrail(bladeA, bladeB, frameModel.bladeEnds(bladeA, bladeB)) // [FRM-7]
    if (state.status === 'playing') {
      const hpK = fr.hp / tuning.frame.hpMax
      if (hpK < 0.35) fx.damaged(fr.pos, (0.35 - hpK) / 0.35 + 0.2, dt) // [VFX-6]
      for (const e of state.enemies) { // [VFX-5] a Bloom under half its health bleeds
        const k = e.hp / e.hpMax
        if (k < 0.5 && e.hp > 0 && e.kind !== 'plate' && e.kind !== 'sac') fx.drip(e.pos, e.kind === 'hive' ? 8 : e.kind === 'lancer' ? 3.5 : 2, 1 - k * 2, dt)
      }
    }
    cam.motion(fr.gait === 'skate' || fr.gait === 'dash' ? Math.min(1, Math.hypot(fr.vel.x, fr.vel.z) / tuning.frame.moveSpeed) : 0, fr.dash !== null, dt)
    cam.apply(world.camera, state.frame.pos, dt, fx.shake)
    if (pinnedCam) { world.camera.position.copy(pinnedCam.eye); world.camera.lookAt(pinnedCam.at) }
  }
  castBlobs(true)
  fx.update(dt)
  sound(dt)
  world.sun.position.set(state.frame.pos.x - 60, 80, state.frame.pos.z - 40)
  world.sun.target.position.set(state.frame.pos.x, 0, state.frame.pos.z)
  const h = query.hud(state)
  let lockScreen: { x: number; y: number } | null = null
  if (h.lockId !== null && bloomViews.centre(h.lockId, lockV)) {
    lockV.project(world.camera)
    if (lockV.z < 1) lockScreen = { x: (lockV.x * 0.5 + 0.5) * window.innerWidth, y: (-lockV.y * 0.5 + 0.5) * window.innerHeight }
  }
  const painted: { x: number; y: number }[] = []
  for (const id of h.painted) {
    if (!bloomViews.centre(id, lockV)) continue
    lockV.project(world.camera)
    if (lockV.z < 1) painted.push({ x: (lockV.x * 0.5 + 0.5) * window.innerWidth, y: (-lockV.y * 0.5 + 0.5) * window.innerHeight })
  }
  hud.update(h, dt, lockScreen, fx.flash, painted)
  // [DIR-2] incoming tells that are off screen get a chevron on the edge, pointing their way
  incoming = incoming.filter((t) => t.until > time && screen === 'play')
  const chevrons: { x: number; y: number; angle: number; k: number }[] = []
  const W = window.innerWidth, H = window.innerHeight
  for (const t of incoming) {
    lockV.set(t.at.x, t.at.y + 1, t.at.z).project(world.camera)
    const behind = lockV.z > 1
    let x = lockV.x, y = lockV.y
    if (behind) { x = -x; y = -y }
    if (!behind && Math.abs(x) < 0.92 && Math.abs(y) < 0.88) continue // on screen: the enemy's own tell shows it
    const m = Math.max(Math.abs(x) / 0.92, Math.abs(y) / 0.88, 1e-6)
    const ex = x / m, ey = y / m
    chevrons.push({ x: (ex * 0.5 + 0.5) * W, y: (-ey * 0.5 + 0.5) * H, angle: Math.atan2(ex, ey), k: Math.max(0, Math.min(1, 1 - (t.until - time - 0.3) / t.sec)) })
  }
  hud.threats(chevrons.sort((a, b) => b.k - a.k).slice(0, 3)) // the three soonest
  touchControls.update(screen === 'play' && !modal && lastDevice === 'touch', {
    dashReady: h.dashReady, dashHot: h.dashOverheats, gunReady: h.gunReady, locked: h.lockId !== null,
    odReady: h.odReady, odActive: h.odActive, beamReady: h.beamReady, beamArmed: h.beamArmed, missilesReady: h.missilesReady,
    painted: h.painted.length, stormReady: h.stormReady, rushReady: h.rushReady,
  })
  canvas.classList.toggle('slowmo', h.slowmo)
  arena.userData.update(dt, world.camera.position) // [ART-5] ash, embers or spores round the camera; smoke; vent light
  world.render()
}

function menuTick(dt: number): void {
  const m = menuControls.read(dt)
  if (screen === 'play') {
    if (m.start || touch.pause) { touchControls.release(); pause() }
    return
  }
  if (m.up) { setFocus(focusIndex - 1); audioEngine.sfx('ui-move') }
  if (m.down) { setFocus(focusIndex + 1); audioEngine.sfx('ui-move') }
  if (m.confirm) { const b = buttons()[focusIndex]; if (b) handleAction(b.dataset.action!) }
  if (m.back) {
    if (modal) closeModal()
    else if (screen === 'pause') handleAction('resume')
    else if (screen === 'hub') handleAction('title')
  }
  if (m.start && screen === 'pause' && !modal) handleAction('resume')
}

let last = performance.now()
let frozen = false // __pv.freeze: the live loop draws but never ticks (screenshots of an exact moment)
function loop(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  menuTick(dt)
  let ticks = 0
  if (screen === 'play' && !frozen) {
    // hit-stop: a heavy blow freezes the action for a few frames so it lands with weight
    if (hitStop > 0) { hitStop = Math.max(0, hitStop - dt) } else acc += dt
    while (acc >= DT && ticks < 8) { tickOnce(); acc -= DT; ticks++ }
    if (ticks === 8) acc = 0
    if (endTimer > 0 && (endTimer -= dt) <= 0) finish()
  }
  draw(frozen ? 0 : dt)
  if (ticks > 0 || screen !== 'play') endFrame() // keep taps until a tick has seen them
  requestAnimationFrame(loop)
}

// ---- deterministic test hook (KB recipe 11) ----
declare global {
  interface Window {
    __pv: {
      advance(sec: number): { tick: number; status: string }
      autopilot(on: boolean): void
      drive(o: Partial<PilotInput> | null): void
      freeze(on: boolean): void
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
      fill(o: { od?: number; arc?: number }): void
      look(yaw: number, pitch: number): { x: number; y: number; z: number } | null
      model(): { status: string; clip: string; clips: string[]; bones: string[]; kit: string | null; cannonsOut: number; ghosts: number }
      fold(t: number | null): number
      cannonTips(): { x: number; y: number; z: number }[]
      audio(): { context: string; enabled: boolean; music: string | null; played: string[]; said: string[]; failures: string[]; settings: AudioSettings }
      bloomModels(): number
      renderInfo(): { calls: number; triangles: number; textures: number; geometries: number; arenaTris: number; theme: string; contacts: number; bakeMs: number; ms: number }
      fxCounts(): { streaks: number; gibs: number; falling: number }
      blobs(): { x: number; z: number; r: number; a: number }[]
      footY(): number[]
      pin(eye: [number, number, number] | null, at?: [number, number, number]): void
    }
  }
}
window.__pv = {
  bloomModels: () => bloomModelsLoaded(),
  /** Test hook: hold the camera at eye looking at at (play screen), or null to give it back to the chase camera. */
  pin(eye: [number, number, number] | null, at?: [number, number, number]) {
    pinnedCam = eye && at ? { eye: new THREE.Vector3(...eye), at: new THREE.Vector3(...at) } : null
    draw(0)
  },
  /** Test hook [ART-11]: the blob shadows drawn in the last frame. */
  blobs: () => blobs.list(),
  /** Test hook: the feet's heights above the frame's root. */
  footY: () => { frameModel.feet(footA, footB); return [footA.y - frameModel.root.position.y, footB.y - frameModel.root.position.y] },
  /** Test hook [VFX-7]: live spark streaks, chunks and falling bodies. */
  fxCounts: () => ({ ...fx.counts(), falling: bloomViews.falling }),
  /** Test hook: draw calls and triangles of one rendered frame, the arena's own triangles, and the mean ms of 20 renders. */
  renderInfo() {
    const r = world.renderer
    r.info.autoReset = false
    r.info.reset()
    world.render()
    const one = { calls: r.info.render.calls, triangles: r.info.render.triangles }
    r.info.autoReset = true
    const gl = r.getContext()
    const t0 = performance.now()
    for (let i = 0; i < 20; i++) world.render()
    gl.finish()
    return { ...one, textures: r.info.memory.textures, geometries: r.info.memory.geometries, arenaTris: Math.round(arena.userData.tris), theme: arena.userData.theme, contacts: arena.userData.contacts, bakeMs: arena.userData.bakeMs, ms: (performance.now() - t0) / 20 }
  },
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
  /** A scripted pilot for tests and screenshots: this input every tick (presses repeat), or null to hand back. */
  drive(o: Partial<PilotInput> | null) { scripted = o },
  /** Stop the live loop from ticking (it still draws), so a test or a screenshot holds an exact moment. */
  freeze(on: boolean) { frozen = on },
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
  /** Test hook: point the camera and draw once; returns where the rendered camera now sits (the crosshair ray start). */
  look(yaw: number, pitch: number) {
    cam.yaw = yaw
    cam.pitch = pitch
    for (let i = 0; i < 30; i++) draw(1 / 60) // let the boom settle
    return cam.origin()
  },
  /** Test hook: the frame model's load state, the clip it plays now, and its clips and bones. */
  model: () => ({ ...frameModel.describe(), clip: frameModel.clip, kit: frameModel.kitShown, cannonsOut: frameModel.cannonsOut, ghosts: frameModel.ghostCount }),
  /** Hold the back cannons' fold at t (0 upright .. 1 seated forward); null gives it back to the frame. */
  fold: (t: number | null) => { frameModel.foldOverride = t; return frameModel.cannonsOut },
  cannonTips: () => frameModel.cannonTips(),
  audio: () => ({ context: audioEngine.contextState(), enabled: audioEngine.anyEnabled(), music: audioEngine.musicState(), played: audioEngine.played.slice(-60), said: comms.said.slice(), failures: audioEngine.failures(), settings: audioEngine.settings }),
  /** Test hook: set the Overdrive gauge or the Arc meter (plain JSON state, so this is a direct write). */
  fill(o: { od?: number; arc?: number }) {
    if (o.od !== undefined) state.frame.od = o.od
    if (o.arc !== undefined) state.frame.arc = o.arc
  },
}

refreshTitle()
show('title')
if (gallery) screens.title.hidden = true
requestAnimationFrame(loop)
