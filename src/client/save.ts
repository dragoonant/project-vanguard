// Save and Continue (KB rule 22, spec SAV-1..3). One slot under `pv-save`. The snapshot is the plain-JSON state
// and is what reopens. Never silent: every refusal says why and offers to discard.
import type { GameState, SaveSummary, Setup } from '../engine/types.ts'
import { query } from '../engine/index.ts'
import missions from '../data/missions.json' with { type: 'json' }

export const SAVE_KEY = 'pv-save'
export const SAVE_VERSION = 5

export interface SaveEnvelope {
  game: 'project-vanguard'
  version: number
  savedAt: number
  setup: Setup
  seed: number
  tick: number
  summary: SaveSummary
  snapshot: GameState
}

export type SaveRead = { ok: true; save: SaveEnvelope } | { ok: false; reason: string } | null

export let storageError: string | null = null

export function writeSave(state: GameState): boolean {
  const env: SaveEnvelope = {
    game: 'project-vanguard',
    version: SAVE_VERSION,
    savedAt: Date.now(),
    setup: state.setup,
    seed: state.setup.seed,
    tick: state.tick,
    summary: query.saveSummary(state),
    snapshot: state,
  }
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(env))
    storageError = null
    return true
  } catch (e) {
    storageError = `Saving is off: this browser refused storage (${e instanceof Error ? e.name : 'unknown error'}).`
    return false
  }
}

export function clearSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY)
  } catch {
    /* storage refused; nothing to clear */
  }
}

export function readSave(): SaveRead {
  let text: string | null
  try {
    text = localStorage.getItem(SAVE_KEY)
  } catch (e) {
    storageError = `Saving is off: this browser refused storage (${e instanceof Error ? e.name : 'unknown error'}).`
    return null
  }
  if (!text) return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'The saved sortie could not be read (the save data is damaged).' }
  }
  const env = raw as Partial<SaveEnvelope>
  if (!env || typeof env !== 'object' || env.game !== 'project-vanguard') return { ok: false, reason: 'The save in this slot belongs to a different game.' }
  if (env.version === 2) migrateV2(env) // [SAV-3] M2b added movement fields; a v2 sortie still continues
  if (env.version === 3) migrateV3(env) // [SAV-3] M2b added the challenge fields; a v3 sortie still continues
  if (env.version === 4) migrateV4(env) // [SAV-3] D28 traded dash charges for the heat chain; a v4 sortie still continues
  if (env.version !== SAVE_VERSION) return { ok: false, reason: `The save is from another version of the game (save v${String(env.version)}, game v${SAVE_VERSION}).` }
  const snap = env.snapshot as Partial<GameState> | undefined
  if (!snap || snap.v !== 5 || !snap.frame || !Array.isArray(snap.enemies) || !snap.setup) return { ok: false, reason: 'The saved sortie is incomplete.' }
  if (!missions.missions.some((m) => m.id === snap.setup!.missionId)) return { ok: false, reason: `The saved sortie uses a mission that is no longer in the game (${String(snap.setup.missionId)}).` }
  if (snap.status !== 'playing') return { ok: false, reason: 'The saved sortie had already ended.' }
  return { ok: true, save: env as SaveEnvelope }
}

/** v2 -> v3: the M2b movement fields start at rest, facing where the torso faces. */
function migrateV2(env: Partial<SaveEnvelope>): void {
  const snap = env.snapshot as unknown as { v: number; frame?: { yaw: number }; stats?: Record<string, number> } | undefined
  if (snap && snap.v === 2 && snap.frame) {
    Object.assign(snap.frame, { gait: 'stand', legYaw: snap.frame.yaw, spool: 0, takeoff: 0, landLag: 0, pivot: false })
    if (snap.stats) snap.stats.swings ??= 0
    snap.v = 3
  }
  env.version = 3
}

/** v3 -> v4: the M2b challenge fields start empty (no poise, no creep, no pack under way). */
function migrateV3(env: Partial<SaveEnvelope>): void {
  type Snap3 = { v: number; frame?: { pos: { x: number; z: number } }; enemies?: { kind: string; pos: { x: number; z: number } }[]; stats?: Record<string, number>; surge?: Record<string, number>; creep?: unknown[] }
  const snap = env.snapshot as unknown as Snap3 | undefined
  if (snap && snap.v === 3 && snap.frame) {
    const fp = snap.frame.pos
    Object.assign(snap.frame, { poise: 0, staggered: 0 })
    for (const e of snap.enemies ?? []) Object.assign(e, { facing: Math.atan2(fp.x - e.pos.x, fp.z - e.pos.z), stagger: 0, shield: 0, aim: null, shots: e.kind === 'lancer' ? 3 : 0, pouncer: false })
    if (snap.stats) { snap.stats.staggers ??= 0; snap.stats.staggered ??= 0; snap.stats.nests ??= 0 }
    if (snap.surge) Object.assign(snap.surge, { packLeft: 0, packVent: 0, packs: 0 })
    snap.creep = []
    snap.v = 4
  }
  env.version = 4
}

/** v4 -> v5 (D28): dash charges become the heat chain; a boost or a step under way gets its new fields. */
function migrateV4(env: Partial<SaveEnvelope>): void {
  type Snap4 = { v: number; frame?: Record<string, unknown> & { dash: { speed?: number } | null; melee: { lunging?: boolean; lunge?: number } | null }; stats?: Record<string, number> }
  const snap = env.snapshot as unknown as Snap4 | undefined
  if (snap && snap.v === 4 && snap.frame) {
    const f = snap.frame
    delete f.dashCharges
    delete f.dashRecharge
    Object.assign(f, { dashChain: 0, dashIdle: 1, dashBuffered: false })
    if (f.dash) f.dash.speed ??= 42
    if (f.melee) { f.melee.lunging ??= false; f.melee.lunge ??= 0 }
    if (snap.stats) snap.stats.cancels ??= 0
    snap.v = 5
  }
  env.version = 5
}

export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} days ago`
}
