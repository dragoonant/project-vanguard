// Project Vanguard client: one renderer, a fixed 60 Hz sim stepped by the pure engine, screens, save/Continue,
// and the deterministic test hook window.__pv (KB recipe 11: drive tests through advance(sec), not wall-clock waits).
import './style.css'
import * as THREE from 'three'
import { createGame, step, query, autopilot, idleInput, getMission, getLevel, retryFrom } from './engine/index.ts'
import { depth } from './engine/nav.ts'
import { buildLevel, type LevelArena } from './client/scenery/level.ts'
import { StoryViews } from './client/objectives.ts'
import type { StoryScreen } from './client/hud.ts'
import type { LevelDef, MissionData } from './engine/types.ts'
import type { GameEvent, GameState, PilotInput } from './engine/types.ts'
import tuning from './data/tuning.json' with { type: 'json' }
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
import { CAMPAIGN_ORDER, STORY_ORDER, applySortie, clearCampaign, fitPart, frameLoadout, freshCampaign, isOpen, kitOpen, owns, partCost, pointsLeft, readCampaign, skillCost, toggleSkill, writeCampaign } from './client/campaign.ts'
import { DIFFICULTIES, KITS, PARTS, SKILLS, SLOTS, difficultyById, kitById, loadoutStats, loadoutTuning, mergeTuning, partById } from './engine/loadout.ts'
import type { Slot } from './engine/loadout.ts'
import type { Campaign, SortieResult } from './client/campaign.ts'
import { HANGAR_POS, buildHangar } from './client/hangar.ts'
import { Blobs } from './client/blobs.ts'
import { audioEngine, type AudioSettings } from './client/audio/engine.ts'
import { cuesFor, lineFor, musicFor, MISSION_START } from './client/audio/cues.ts'
import { Comms } from './client/comms.ts'
import { Scene, drawTable } from './client/briefing.ts'
import { briefing, debrief, HURT_SHARE } from './client/storyScript.ts'
import { ReactiveRadio, type RadioCtx } from './client/radio.ts'
import { CUTSCENES, CutscenePlayer, cutFor } from './client/cutscene.ts'

const DT = tuning.dt
const params = new URLSearchParams(location.search)
type Mission = MissionData
/** A level's name without its number ("01 Landfall" -> "Landfall"), for places that show the number apart. */
const bare = (name: string) => name.replace(/^\d+\s+/, '')
/** [LVL-1] A Survival sortie or a story level, both seen through the engine's mission view. */
const missionById = (id: string | null): Mission => { try { return getMission(id ?? 'm1-yard') } catch { return getMission('m1-yard') } }
let MISSION: Mission = missionById(params.get('mission')) // ?mission=m2-hive opens on the boss

// ---- rule 24: no long-press selection or callouts (CSS in base.css, listeners here) ----
const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
document.addEventListener('selectstart', (e) => { if (!editable(e.target)) e.preventDefault() })
document.addEventListener('contextmenu', (e) => { if (!editable(e.target)) e.preventDefault() })

// ---- world ----
const canvas = document.getElementById('view') as HTMLCanvasElement
const ui = document.getElementById('ui') as HTMLElement
const world = createWorld(canvas)
/** [LVL-6] A story level builds its zones; a Survival sortie builds its arena. */
const buildFor = (m: Mission) => { const L = getLevel(m.id); return L ? buildLevel(world, L) : buildArena(world, m) }
let arena = buildFor(MISSION)
let LEVEL: LevelDef | null = getLevel(MISSION.id)
const hangar = buildHangar(world.scene, world.renderer)
const blobs = new Blobs(world.scene) // [ART-11]
// ---- the campaign (CMP-3) ----
let campaignNote = ''
let campaign: Campaign = (() => { const r = readCampaign(); if (r.ok) return r.c; campaignNote = `${r.reason} It was set aside; a new campaign starts here.`; return freshCampaign() })()
/** [CMP-8] The next story level to fly: the first open one not yet done (the last level once all are). */
const nextStory = (): string => STORY_ORDER.find((id) => isOpen(campaign, id) && !campaign.done.includes(id)) ?? STORY_ORDER[STORY_ORDER.length - 1]
let hubSel: string = nextStory()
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
/** [CAM-3, CAM-4] The boom stops short of the arena's edge, or of a level's walls. */
function camFor(m: Mission): void {
  cam.obstacles = m.arena.pillars
  const nav = (arena as LevelArena).userData.nav
  if (getLevel(m.id) && nav) { cam.bound = Infinity; cam.inside = (x, z) => depth(nav, x, z, 0) } else { cam.bound = m.arena.radius + 3.2; cam.inside = null }
}
camFor(MISSION)
const hud = new HudView(ui)
const storyViews = new StoryViews(world.scene) // [LVL-9]
storyViews.setLevel(LEVEL)
let checkpoint: GameState | null = null // [CHK-1] the state at the level's start or its last finished zone
let introT = 0 // [LVL-10] the fly-in over the level before the pilot takes over
let introDur = 1
const levelCard = Object.assign(document.createElement('div'), { className: 'level-card' })
levelCard.innerHTML = '<div class="lc-kicker"></div><div class="lc-name"></div><div class="lc-zone"></div>'
ui.appendChild(levelCard)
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
  if ((campaign.done.includes('s05-brood-mound') || CAMPAIGN_ORDER.every((id) => campaign.done.includes(id))) && !said.includes('vale-epilogue')) { storyMark('vale-epilogue'); comms.say('vale-epilogue'); return }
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

type Screen = 'title' | 'play' | 'pause' | 'end' | 'hub' | 'brief' | 'cut'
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
for (const id of ['title', 'pause', 'end', 'confirm', 'controls', 'hub', 'brief', 'cut']) screens[id] = document.getElementById(id) as HTMLElement
// [STY-1, STY-4] the briefing before a story level, and the debrief over its rank screen (it moves on by itself)
const briefScene = new Scene(screens.brief)
briefScene.root.hidden = true
const debriefScene = new Scene(screens.end.querySelector('[data-debrief]') as HTMLElement, true)
debriefScene.root.hidden = true
// [STY-10..13] the cutscenes, letterboxed over the level's own scenery
const cutPlayer = new CutscenePlayer(screens.cut, world.scene)
screens.cut.hidden = true
let cutDone = false // this run's end cutscene has played
const cutsOff = () => autopilotOn || params.has('nocut') || params.has('nointro')
// [STY-6..9] the reactive radio in a story level
const radio = new ReactiveRadio((id) => comms.say(id), () => comms.busy(), (id) => comms.cut(id))
const radioCtx = (): RadioCtx | null => LEVEL && state.level ? { levelId: LEVEL.id, time: state.level.time, par: LEVEL.par, zones: LEVEL.zones.length, allies: state.level.allies.map((a) => ({ id: a.id, name: a.name, hpMax: a.hpMax })) } : null
let pendingDebrief: ReturnType<typeof debrief> | null = null // waits for the radio's win line to finish
let pendingSince = 0 // ...but never more than DEBRIEF_WAIT_MS: a long radio queue is cut
const DEBRIEF_WAIT_MS = 6000
let modal: 'confirm' | 'controls' | null = null
let confirmYes: (() => void) | null = null
let focusIndex = 0

function activeLayer(): HTMLElement | null {
  if (modal) return screens[modal]
  if (screen === 'title') return screens.title
  if (screen === 'hub') return screens.hub
  if (screen === 'pause') return screens.pause
  if (screen === 'end') return screens.end
  if (screen === 'brief') return screens.brief
  return null
}

function buttons(): HTMLButtonElement[] {
  const layer = activeLayer()
  return layer ? Array.from(layer.querySelectorAll<HTMLButtonElement>('button:not([hidden])')).filter((b) => !b.parentElement?.closest('[hidden]') && getComputedStyle(b).visibility !== 'hidden') : []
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
  screens.brief.hidden = next !== 'brief'
  if (next !== 'brief') briefScene.close()
  if (next !== 'cut' && cutPlayer.active) cutPlayer.abort()
  document.body.classList.toggle('cutting', next === 'cut') // [STY-10] the radio and the level card wait under a cutscene
  if (next !== 'play' && next !== 'pause') levelCard.classList.remove('show', 'out') // [LVL-10] a card from a run left behind never shows over a menu
  if (next !== 'end') { debriefScene.close(); pendingDebrief = null; screens.end.classList.remove('debriefing') }
  hud.root.hidden = next === 'title' || next === 'hub' || next === 'brief' || next === 'cut'
  hangar.visible = next === 'hub' || next === 'brief'
  arena.visible = next !== 'hub' && next !== 'brief'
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
  const storyDone = STORY_ORDER.filter((id) => campaign.done.includes(id)).length
  ;(screens.title.querySelector('[data-carrier-sub]') as HTMLElement).textContent = campaign.done.length ? `Story: ${storyDone} of ${STORY_ORDER.length} levels · salvage ${campaign.salvage}` : 'The story, Survival, briefings and refit'
  const nx = getLevel(nextStory())
  ;(screens.title.querySelector('[data-story-sub]') as HTMLElement).textContent = nx ? `Level ${String(nx.num).padStart(2, '0')} · ${bare(nx.name)}${campaign.done.includes(nx.id) ? ' · replay' : ''}` : ''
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
  LEVEL = getLevel(MISSION.id)
  world.scene.remove(arena)
  arena.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh || (o as THREE.Points).isPoints) m.geometry.dispose() })
  arena = buildFor(MISSION)
  camFor(MISSION)
}

/** [LVL-8] Gates of finished zones stand open (after Continue or a retry). */
function syncGates(): void {
  const gates = (arena as LevelArena).userData.gates
  if (!gates || !LEVEL || !state.level) return
  for (const [i, g] of gates) g.visible = !state.level.done.includes(LEVEL.links[i].gate ?? '')
}

/** [LVL-10] The fly-in and the title card, for a level started from its beginning. */
function startIntro(): void {
  if (!LEVEL) { introT = 0; levelCard.classList.remove('show'); return }
  const L = LEVEL
  ;(levelCard.children[0] as HTMLElement).textContent = `LEVEL ${String(L.num).padStart(2, '0')} · ${L.zones.length} ZONES`
  ;(levelCard.children[1] as HTMLElement).textContent = bare(L.name).toUpperCase()
  ;(levelCard.children[2] as HTMLElement).textContent = L.zones[0].name
  levelCard.classList.remove('show', 'out'); void levelCard.offsetWidth; levelCard.classList.add('show')
  introDur = autopilotOn || params.has('nointro') ? 0 : 3.4
  introT = introDur
}

/** [STY-1] A story level starts with its briefing at the ops table (skippable); the level flies when it ends. */
function startLevel(id: string): void {
  const L = getLevel(id)
  const lines = L ? briefing(id, campaign.story) : []
  if (!L || !lines.length || autopilotOn || params.has('nobrief')) { newGame(undefined, id); return }
  comms.clear()
  ;(screens.brief.querySelector('[data-brief-kicker]') as HTMLElement).textContent = `OPS TABLE · BRIEFING · LEVEL ${String(L.num).padStart(2, '0')}`
  ;(screens.brief.querySelector('[data-brief-title]') as HTMLElement).textContent = bare(L.name).toUpperCase()
  show('brief')
  drawTable(screens.brief.querySelector('[data-table]') as HTMLCanvasElement, L)
  briefScene.open(lines, () => { if (screen === 'brief') newGame(undefined, id) })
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
  storyViews.setLevel(LEVEL)
  checkpoint = LEVEL ? structuredClone(state) : null
  syncGates()
  startIntro()
  const saved = writeSave(state) // before the first frame is drawn (rule 22)
  lastSaveTick = state.tick
  show('play')
  comms.clear()
  radio.reset(0)
  cutDone = false
  const startLine = MISSION_START[MISSION.id] ?? (LEVEL ? `${MISSION.id}-start` : 'quick-start')
  const opening = LEVEL && !cutsOff() ? cutFor(LEVEL.id, 'start') : null
  if (opening) { show('cut'); cutPlayer.play(opening, campaign.story, state.frame, LEVEL, () => { if (screen === 'cut') { show('play'); if (introT > 0) { levelCard.classList.remove('show', 'out'); void levelCard.offsetWidth; levelCard.classList.add('show') } } comms.say(startLine) }) } // [STY-10] the drop, then the fly-in
  else comms.say(startLine) // [STORY-2]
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
  storyViews.setLevel(LEVEL)
  checkpoint = LEVEL ? structuredClone(state) : null // [CHK-1] a continued level retries from where it was saved
  radio.reset(state.level?.time ?? 0) // [STY-6]
  syncGates()
  introT = 0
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

/** [STY-10] A won level with an end cutscene plays it first; then the end screen. */
function endOrCut(): void {
  const c = LEVEL && state.status === 'won' && !cutDone && !cutsOff() ? cutFor(LEVEL.id, 'end') : null
  if (!c) { finish(); return }
  cutDone = true
  comms.clear()
  show('cut')
  cutPlayer.play(c, campaign.story, state.frame, LEVEL, () => finish())
}

function finish(): void {
  clearSave() // a finished game clears its save (rule 22)
  const lostLevel = !!LEVEL && state.status !== 'won'
  if (!campaignApplied && !lostLevel) { // [CMP-4, CMP-7] pay salvage, mark it done, open the next (a lost level pays nothing: it can be retried [CMP-8])
    campaignApplied = true
    lastResult = applySortie(campaign, state)
    if (lastResult.opened) hubSel = lastResult.opened
    writeCampaign(campaign)
  }
  const paidEl = screens.end.querySelector('[data-paid]') as HTMLElement
  const r = lastResult
  const openedName = r?.opened ? missionById(r.opened).name : ''
  const partNames = r?.parts.map((id) => partById(id)?.name ?? id).join(', ')
  paidEl.textContent = lostLevel ? (checkpoint ? 'Retry from the last checkpoint, or return to the carrier.' : '') : r ? `Salvage +${r.paid} · pilot xp +${r.xp}${r.firstClear ? ' · first clear' : ''}${r.best ? ' · best time' : ''}${r.bestRank ? ' · best rank' : ''}${partNames ? ` · new part: ${partNames}` : ''}${r.points ? ` · +${r.points} skill point` : ''}${openedName ? ` · opened ${openedName}` : ''}${r.kitOpened ? ' · the SKIRMISHER kit is on the rack' : ''}` : ''
  const h = query.hud(state)
  const won = state.status === 'won'
  ;(screens.end.querySelector('[data-result]') as HTMLElement).textContent = won ? 'SYNC HELD' : 'SYNC LOST'
  ;(screens.end.querySelector('[data-sub]') as HTMLElement).textContent = LEVEL
    ? (won ? `${MISSION.name}: complete.` : `${MISSION.name}: ${state.level?.failed ?? 'the frame went down'}.`)
    : won ? (MISSION.id === 'm2-hive' ? `${MISSION.name}: the mound is dead.` : `${MISSION.name}: the yard is clear.`) : `${MISSION.name}: the frame went down.`
  ;(screens.end.querySelector('[data-action="retry"]') as HTMLElement).hidden = !(lostLevel && checkpoint)
  const rk = LEVEL ? query.rank(state) : null
  const rankEl = screens.end.querySelector('[data-rank]') as HTMLElement
  rankEl.hidden = !(rk && won)
  if (rk && won) { rankEl.textContent = rk.rank; rankEl.dataset.rank = rk.rank }
  const st = h.stats
  const storyRows: [string, string][] = LEVEL && state.level ? [
    ['Rank', won && rk ? `${rk.rank} · ${rk.score}` : '-'],
    ['Level time', `${Math.floor(state.level.time / 60)}:${String(Math.floor(state.level.time % 60)).padStart(2, '0')} · par ${Math.floor(LEVEL.par / 60)}:${String(LEVEL.par % 60).padStart(2, '0')}`],
    ['Zones', `${state.level.done.length} / ${LEVEL.zones.length}`],
    ['Side objectives', `${state.level.sides.filter((x) => x.state === 'done').length} / ${LEVEL.sides.length}`],
    ['Retries', String(state.level.retries)],
  ] : []
  const rows: [string, string][] = [...storyRows,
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
  if (LEVEL && won && state.level) { // [STY-4] who cares how it went says so, over the rank
    const lv = state.level
    const run = { sides: LEVEL.sides.filter((_, i) => lv.sides[i]?.state === 'done').map((d) => d.id), hurt: state.stats.damageTaken >= HURT_SHARE * h.hpMax }
    const lines = debrief(LEVEL.id, campaign.story, run)
    pendingDebrief = lines.length ? lines : null
    pendingSince = performance.now()
  }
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
  const head = (t: string) => list.appendChild(Object.assign(document.createElement('div'), { className: 'hub-group', textContent: t }))
  const entry = (id: string, label: string, tagFor: (open: boolean) => string) => {
    const open = isOpen(campaign, id)
    const b = document.createElement('button')
    b.dataset.action = `sortie:${id}`
    b.classList.toggle('locked', !open)
    b.classList.toggle('sel', id === hubSel)
    b.innerHTML = `<span class="tag"></span>`
    ;(b.firstChild as HTMLElement).textContent = tagFor(open)
    b.appendChild(document.createTextNode(label))
    list.appendChild(b)
  }
  head('STORY · THE PUSH TO THE HIVE HEART') // [CMP-8]
  for (const id of STORY_ORDER) {
    const L = getLevel(id)!
    const boss = L.zones.some((z) => z.steps.some((st) => st.do === 'boss'))
    entry(id, `${String(L.num).padStart(2, '0')} · ${bare(L.name).toUpperCase()}`, (open) => campaign.done.includes(id) ? `RANK ${campaign.ranks[id] ?? '-'}` : open ? (boss ? 'BOSS' : 'OPEN') : 'LOCKED')
  }
  head('SURVIVAL · HOLD AS LONG AS YOU CAN') // [CMP-1]
  CAMPAIGN_ORDER.forEach((id, i) => entry(id, missionById(id).name.toUpperCase(), (open) => campaign.done.includes(id) ? 'CLEARED' : open ? (i === CAMPAIGN_ORDER.length - 1 ? 'BOSS' : 'OPEN') : 'LOCKED'))
  const m = missionById(hubSel)
  const open = isOpen(campaign, hubSel)
  const HL = getLevel(hubSel)
  const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.round(t) % 60).padStart(2, '0')}`
  const obj = HL ? `STORY · LEVEL ${String(HL.num).padStart(2, '0')} · ${HL.zones.length} ZONES · PAR ${clock(HL.par)}` : m.objective === 'nests' ? 'SURVIVAL · DESTROY EVERY NEST' : m.objective === 'boss' ? 'SURVIVAL · KILL THE BROOD MOUND' : `SURVIVAL · HOLD THE YARD · ${m.surges.length} SURGES`
  ;(hub.querySelector('[data-brief-obj]') as HTMLElement).textContent = obj
  ;(hub.querySelector('[data-brief-name]') as HTMLElement).textContent = m.name
  ;(hub.querySelector('[data-brief-text]') as HTMLElement).textContent = m.brief
  ;(hub.querySelector('[data-brief-threats]') as HTMLElement).textContent = `Threats: ${m.threats}`
  const best = campaign.best[hubSel]
  const bestEl = hub.querySelector('[data-brief-best]') as HTMLElement
  bestEl.textContent = best ? `Best: ${clock(best.timeSec)} · armour ${best.armourPct}%${HL && campaign.ranks[hubSel] ? ` · rank ${campaign.ranks[hubSel]}` : ''}` : ''
  if (HL) { // [OBJ-9] the side objectives and what each pays (once)
    const paid = new Set(campaign.sides[hubSel] ?? [])
    for (const sd of HL.sides) {
      const p = sd.reward.part ? partById(sd.reward.part)?.name : ''
      const row = document.createElement('div')
      row.className = `hub-side${paid.has(sd.id) ? ' paid' : ''}`
      row.textContent = `${paid.has(sd.id) ? '✓' : '◇'} ${sd.text} · ${sd.reward.salvage} salvage${p ? ` · ${p}` : ''}${sd.reward.skill ? ' · skill point' : ''}`
      bestEl.appendChild(row)
    }
  }
  const launch = hub.querySelector('[data-action="launch"]') as HTMLButtonElement
  launch.disabled = !open
  launch.textContent = open ? 'LAUNCH' : HL ? 'LOCKED · CLEAR THE LEVEL BEFORE IT' : 'LOCKED · CLEAR THE SORTIE BEFORE IT'
  ;(hub.querySelector('[data-record]') as HTMLElement).textContent = `STORY ${STORY_ORDER.filter((id) => campaign.done.includes(id)).length} / ${STORY_ORDER.length} · SALVAGE ${campaign.salvage} · ${kitById(campaign.kit).name} · ${difficultyById(campaign.difficulty).name} · DRONES ${campaign.loadout.drones.length ? campaign.loadout.drones.map((d) => d.toUpperCase()).join(' + ') : 'NONE'}`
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
    case 'brief-next': briefScene.next(); break
    case 'brief-skip': briefScene.skip(); break
    case 'debrief-next': debriefScene.next(); break
    case 'debrief-skip': debriefScene.skip(); break
    case 'story': { // [CMP-8] the next story level, straight from the title
      const id = nextStory()
      const go = () => { closeModal(); clearSave(); startLevel(id) }
      if (readSave()?.ok) openModal('confirm', 'Start the next story level? The saved sortie will be discarded.', go)
      else go()
      break
    }
    case 'retry': { // [CHK-2] back to the last checkpoint, armour and heat restored
      if (!checkpoint || !LEVEL) break
      state = retryFrom(checkpoint, state)
      checkpoint = structuredClone(state)
      campaignApplied = false
      lastResult = null
      resetViews()
      storyViews.setLevel(LEVEL)
      syncGates()
      introT = 0
      writeSave(state)
      lastSaveTick = state.tick
      show('play')
      hud.say('CHECKPOINT · SYNC RESTORED')
      comms.clear()
      radio.retried(state.level?.time ?? 0, performance.now()) // [STY-6]
      break
    }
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
      const go = () => { closeModal(); clearSave(); startLevel(id) }
      if (readSave()?.ok) openModal('confirm', 'Launch a new sortie? The saved sortie will be discarded.', go)
      else go()
      break
    }
    case 'reset-campaign': openModal('confirm', 'Start the campaign again? Every cleared sortie, salvage and best time is lost.', () => { clearCampaign(); campaign = freshCampaign(); hubSel = nextStory(); closeModal(); refreshHub() }); break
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
  else if (screen === 'brief' && screens.brief.contains(e.target as Node)) briefScene.next() // [STY-1] a tap anywhere moves the briefing on
  else if (screen === 'cut' && screens.cut.contains(e.target as Node)) cutPlayer.next() // [STY-10]
})
// [LVL-10] any key, click or tap skips the fly-in
const skipIntro = () => { if (screen === 'play' && introT > 0) introT = Math.min(introT, 0.35) }
window.addEventListener('keydown', skipIntro)
canvas.addEventListener('pointerdown', skipIntro)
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
    const line = lineFor(e, { missionId: MISSION.id, level: !!LEVEL, nestsLeft: state.enemies.filter((x) => x.kind === 'nest' && x.hp > 0).length, hpFrac: state.frame.hp / tuning.frame.hpMax })
    if (line) comms.say(line.id, line.bark) // [STORY-3]
    if (LEVEL) { const rc = radioCtx(); if (rc) radio.event(e, rc, performance.now()) } // [STY-6]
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
          if (!lowArmourSaid && e.hpAfter / tuning.frame.hpMax <= 0.3) { hud.say('ARMOUR CRITICAL', true); lowArmourSaid = true; comms.say('sync-armour'); if (LEVEL) radio.lowArmour(performance.now()); else comms.say('armour-low') }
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
      case 'phase': hud.alert(e.phase === 2 ? (LEVEL?.id === 's10-hive-heart' ? 'THE SOVEREIGN ENRAGES' : 'THE MOUND ENRAGES') : 'CORE EXPOSED', 2.2); cam.kick(14); rumble(1, 1, 500); break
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
      case 'missionComplete': hud.say(LEVEL ? 'LEVEL COMPLETE' : 'SWARM BURNED OUT', true); endTimer = 2.2; break
      case 'gate': (arena as LevelArena).userData.openGate?.(e.link); hud.alert('ROUTE OPEN', 1.4); break // [LVL-8]
      case 'zoneDone': // [CHK-1] the checkpoint: kept for a retry and saved
      case 'checkpoint': // [CHK-3] inside a zone: a boss phase or a marked step
        checkpoint = structuredClone(state)
        save()
        hud.say('CHECKPOINT')
        break
      case 'sideDone': hud.say('SIDE OBJECTIVE COMPLETE'); break
      case 'sideFailed': hud.say('SIDE OBJECTIVE LOST', true); break
      case 'allyDown': { const a = state.level?.allies.find((x) => x.id === e.id); hud.say(`${(a?.name ?? 'ALLY').toUpperCase()} DOWN`, true); fx.explode(e.pos); break }
      case 'planted': hud.say('CHARGE SET'); break
      case 'blast': fx.explode(e.pos); fx.shake = Math.max(fx.shake, 1.2); rumble(1, 0.8, 500); break
      case 'elite': hud.alert(e.name.toUpperCase(), 2.2); break // [ELT-1]
      case 'eliteRage': hud.alert(`${e.name.toUpperCase()} ENRAGED`, 1.8); fx.shake = Math.max(fx.shake, 0.8); cam.kick(6); break // [ELT-2]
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
  audioEngine.setMusic(musicFor({ screen: screen === 'brief' ? 'hub' : screen === 'cut' ? (state.status === 'won' ? 'end' : 'hub') : screen, status: state.status, boss: alive.some((x) => x.kind === 'hive'), fighting: alive.length > 0 }))
  const inSortie = screen === 'play' || screen === 'pause' || screen === 'cut'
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
    if (screen === 'cut') cutPlayer.update(dt) // [STY-12]
    frameModel.update(screen === 'cut' && cutPlayer.frame ? cutPlayer.frame : state.frame, dt, time)
    bloomViews.sync(state.enemies, state.frame.pos, dt, time)
    threats.update(state, dt, time)
    droneViews.sync(state, dt, time)
    if (state.frame.skill?.kind === 'rush' && !state.frame.skill.struck) fx.trail(state.frame.pos)
    fx.projectiles(state.projectiles)
    const fr = state.frame
    const skid = fr.pos.y < 0.3 && !fr.dash ? frameModel.skidding() : 0 // [DASH-11] a boost's touchdown skids
    if (fr.pos.y < 0.3 && (fr.gait === 'skate' || fr.gait === 'brake' || fr.gait === 'land' || skid > 0)) { // [MOVE-5] sparks and grit off the feet
      frameModel.feet(footA, footB)
      const hs = Math.hypot(fr.vel.x, fr.vel.z)
      const k = Math.max(skid, fr.slide ? 1 : fr.gait === 'skate' ? Math.min(1, hs / tuning.frame.moveSpeed) * 0.6 : Math.min(1, hs / 12))
      fx.skid(footA, fr.vel, k, fr.gait !== 'skate' || fr.slide || skid > 0, dt) // [DASH-6] a slide throws the full spark spray
      fx.skid(footB, fr.vel, k, fr.gait !== 'skate' || fr.slide || skid > 0, dt)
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
    if (introT > 0 && screen === 'play') { // [LVL-10] a falling arc from high over the first zone down onto the boom
      const u = 1 - introT / introDur, k = u * u * (3 - 2 * u)
      const f = state.frame.pos
      const a = state.frame.yaw + Math.PI + (1 - k) * 1.6
      const r = 70 * (1 - k) + 1, y = 55 * (1 - k)
      tmp.set(f.x - Math.sin(a) * r, y, f.z - Math.cos(a) * r)
      world.camera.position.lerp(tmp, 1 - k * k)
      world.camera.lookAt(f.x, 3 * k, f.z)
    }
    if (screen === 'cut') { // [STY-12]
      cutPlayer.apply(world.camera)
      if (cutPlayer.impact) { fx.land(cutPlayer.impact, 1); fx.shake = Math.max(fx.shake, 1.1); rumble(0.8, 0.8, 260) }
    }
    if (pinnedCam) { world.camera.position.copy(pinnedCam.eye); world.camera.lookAt(pinnedCam.at) }
    storyViews.sync(state, dt)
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
  hud.story(h, h.story && screen !== 'title' ? storyScreen(h) : null)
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

/** [OBJ-10] The objective marker and the ally and elite tags, projected for this frame. */
const projV = new THREE.Vector3()
function storyScreen(h: ReturnType<typeof query.hud>): StoryScreen {
  const W = window.innerWidth, H = window.innerHeight
  const sc: StoryScreen = { marker: null, tags: [] }
  const st = h.story!
  if (st.marker && introT <= 0) {
    projV.set(st.marker.x, 3, st.marker.z).project(world.camera)
    const behind = projV.z > 1
    let x = projV.x, y = projV.y
    if (behind) { x = -x; y = -y }
    const on = !behind && Math.abs(x) < 0.9 && Math.abs(y) < 0.82
    const m = on ? 1 : Math.max(Math.abs(x) / 0.9, Math.abs(y) / 0.82, 1e-6)
    const ex = x / m, ey = y / m
    sc.marker = { x: (ex * 0.5 + 0.5) * W, y: (-ey * 0.5 + 0.5) * H, on, angle: Math.atan2(ex, ey), dist: Math.hypot(st.marker.x - state.frame.pos.x, st.marker.z - state.frame.pos.z) }
  }
  const tag = (x: number, y: number, z: number, name: string, frac: number, ally: boolean) => {
    projV.set(x, y, z).project(world.camera)
    if (projV.z > 1 || Math.abs(projV.x) > 1 || Math.abs(projV.y) > 1) return
    if (Math.hypot(x - state.frame.pos.x, z - state.frame.pos.z) > 90) return
    sc.tags.push({ x: (projV.x * 0.5 + 0.5) * W, y: (-projV.y * 0.5 + 0.5) * H, name, frac, ally })
  }
  for (const a of st.allies) if (a.state !== 'dead') tag(a.x, a.kind === 'relay' ? 19 : 7, a.z, a.name, a.hp / a.hpMax, true)
  for (const e of state.enemies) if (e.elite && e.hp > 0) tag(e.pos.x, e.pos.y + e.radius * 2 + 2.5, e.pos.z, e.elite, e.hp / e.hpMax, false)
  return sc
}

function menuTick(dt: number): void {
  if (pendingDebrief && screen === 'end' && (!comms.busy() || performance.now() - pendingSince > DEBRIEF_WAIT_MS)) { // [STY-4] after the radio's win line
    const l = pendingDebrief
    pendingDebrief = null
    comms.clear() // nobody talks over the debrief
    screens.end.classList.add('debriefing') // small screens hide the end menu under it
    debriefScene.open(l, () => { screens.end.classList.remove('debriefing'); setFocus(0) })
  }
  const m = menuControls.read(dt)
  if (screen === 'cut') { // [STY-10] A or Enter: the next line; B or Esc: the scene
    if (m.back || m.start) cutPlayer.skip()
    else if (m.confirm) cutPlayer.next()
    return
  }
  if (screen === 'play') {
    if (m.start || touch.pause) { touchControls.release(); pause() }
    return
  }
  if (m.up) { setFocus(focusIndex - 1); audioEngine.sfx('ui-move') }
  if (m.down) { setFocus(focusIndex + 1); audioEngine.sfx('ui-move') }
  if (m.confirm) { const b = buttons()[focusIndex]; if (b) handleAction(b.dataset.action!) }
  if (m.back) {
    if (modal) closeModal()
    else if (screen === 'brief') briefScene.skip() // [STY-1]
    else if (screen === 'end' && debriefScene.active) debriefScene.skip()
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
  if (screen === 'play' && LEVEL && introT <= 0) radio.tick(radioCtx(), performance.now()) // [STY-7]
  let ticks = 0
  if (introT > 0 && screen === 'play' && !frozen) { introT = Math.max(0, introT - dt); if (introT === 0) levelCard.classList.add('out') }
  if (screen === 'play' && !frozen && introT <= 0) {
    // hit-stop: a heavy blow freezes the action for a few frames so it lands with weight
    if (hitStop > 0) { hitStop = Math.max(0, hitStop - dt) } else acc += dt
    while (acc >= DT && ticks < 8) { tickOnce(); acc -= DT; ticks++ }
    if (ticks === 8) acc = 0
    if (endTimer > 0 && (endTimer -= dt) <= 0) endOrCut()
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
      model(): { status: string; clip: string; clips: string[]; bones: string[]; kit: string | null; cannonsOut: number; ghosts: number; boost: { key: number; hip: number; pitch: number; roll: number; chestYaw: number | null; legJets: number } }
      fold(t: number | null): number
      cannonTips(): { x: number; y: number; z: number }[]
      audio(): { context: string; enabled: boolean; music: string | null; played: string[]; said: string[]; failures: string[]; settings: AudioSettings }
      bloomModels(): number
      renderInfo(): { calls: number; triangles: number; textures: number; geometries: number; arenaTris: number; theme: string; contacts: number; bakeMs: number; ms: number }
      fxCounts(): { streaks: number; gibs: number; falling: number }
      blobs(): { x: number; z: number; r: number; a: number }[]
      footY(): number[]
      pin(eye: [number, number, number] | null, at?: [number, number, number]): void
      level(): { id: string | null; gates: boolean[]; allies: number; walls: number; card: boolean; intro: number; checkpoint: number | null }
      playCut(id: string): boolean
      cut(): { active: boolean; id: string | null; index: number; said: string[]; halberd: boolean; tinted: boolean; card: boolean }
      radio(): { said: string[]; at: number[]; pending: string | null; holdUntil: number }
      story(): { brief: { active: boolean; index: number; said: string[]; left: string | null; right: string | null; speaking: string | null }; debrief: { active: boolean; index: number; said: string[]; pending: number }; flags: Record<string, boolean> }
    }
  }
}
const seatOf = (root: HTMLElement, side: string) => (root.querySelector(`.bp-portrait.${side}:not(.empty)`) as HTMLElement | null)?.dataset.who ?? null
window.__pv = {
  /** Test hook [STY]: the briefing and debrief scenes (lines said, who sits where, who speaks) and the story flags. */
  /** Test hook [STY-6, STY-7]: the reactive lines said and when, the one waiting, the boss hold. */
  /** Test hook [STY-10..12]: the cutscene on screen, its line, the lines said, HALBERD shown and refinished. */
  cut: () => cutPlayer.info(),
  /** Test hook [STY-10]: play a scene now over the level that is loaded (it returns to play, or the end screen after a win). */
  playCut: (id: string) => {
    const c = CUTSCENES.find((x) => x.id === id)
    if (!c) return false
    comms.clear()
    show('cut')
    cutPlayer.play(c, campaign.story, state.frame, LEVEL, () => show(state.status === 'playing' ? 'play' : 'end'))
    return true
  },
  radio: () => ({ said: radio.said.slice(), at: radio.at.slice(), pending: radio.pending?.line.id ?? null, holdUntil: radio.holdUntil }),
  story: () => ({
    brief: { active: briefScene.active, index: briefScene.index, said: briefScene.said.slice(), left: seatOf(screens.brief, 'left'), right: seatOf(screens.brief, 'right'), speaking: (screens.brief.querySelector('.bp-portrait.speaking') as HTMLElement | null)?.dataset.who ?? null },
    debrief: { active: debriefScene.active, index: debriefScene.index, said: debriefScene.said.slice(), pending: pendingDebrief?.length ?? 0 },
    flags: { ...campaign.story },
  }),
  bloomModels: () => bloomModelsLoaded(),
  /** Test hook [LVL-6..10, CHK-1]: the level's gates (shown = shut), ally views, wall pieces, the title card, the fly-in left and the checkpoint's zone. */
  level: () => ({
    id: LEVEL?.id ?? null,
    gates: [...((arena as LevelArena).userData.gates?.values() ?? [])].map((g) => g.visible),
    allies: storyViews.allyCount(),
    walls: (arena as LevelArena).userData.walls ?? 0,
    card: levelCard.classList.contains('show'),
    intro: introT,
    checkpoint: checkpoint?.level?.zone ?? null,
  }),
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
    introT = 0 // tests drive the sim directly; the fly-in is skipped
    const n = Math.round(sec / DT)
    for (let i = 0; i < n && screen === 'play'; i++) {
      tickOnce()
      fx.update(DT)
      if (endTimer > 0 && (endTimer -= DT) <= 0) endOrCut()
    }
    arena.userData.update(Math.max(0, sec - DT), world.camera.position) // the scenery's own clock (a gate withering) keeps up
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
  model: () => ({ ...frameModel.describe(), clip: frameModel.clip, kit: frameModel.kitShown, cannonsOut: frameModel.cannonsOut, ghosts: frameModel.ghostCount, boost: frameModel.boostInfo() }),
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
