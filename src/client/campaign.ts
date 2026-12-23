// The campaign (spec CMP): which sorties are done, salvage, the refit loadout and best results. One slot under
// `pv-campaign`, separate from the sortie save (`pv-save`, SAV). Never silent: a refused save says why (CMP-3).
import type { DroneKind, GameState } from '../engine/types.ts'
import { query } from '../engine/index.ts'
import missions from '../data/missions.json' with { type: 'json' }
import tuning from '../data/tuning.json' with { type: 'json' }

export const CAMPAIGN_KEY = 'pv-campaign'
export const CAMPAIGN_VERSION = 1
/** [CMP-1] The campaign order. */
export const CAMPAIGN_ORDER = ['m1-yard', 'm3-foundry', 'm2-hive'] as const

export interface Best { timeSec: number; armourPct: number }
export interface Campaign {
  v: number
  done: string[]
  salvage: number
  loadout: { drones: DroneKind[] }
  best: Record<string, Best>
  savedAt: number
}

export type CampaignRead = { ok: true; c: Campaign } | { ok: false; reason: string }

export const freshCampaign = (): Campaign => ({ v: CAMPAIGN_VERSION, done: [], salvage: 0, loadout: { drones: ['pike', 'aegis'] }, best: {}, savedAt: 0 })

/** [CMP-1] Open when it is the first, or the one before it is done. */
export function isOpen(c: Campaign, id: string): boolean {
  const i = CAMPAIGN_ORDER.indexOf(id as (typeof CAMPAIGN_ORDER)[number])
  if (i < 0) return false
  return i === 0 || c.done.includes(CAMPAIGN_ORDER[i - 1])
}

export function readCampaign(): CampaignRead {
  let text: string | null = null
  try { text = localStorage.getItem(CAMPAIGN_KEY) } catch (e) { return { ok: false, reason: `This browser refused storage (${e instanceof Error ? e.name : 'unknown error'}), so the campaign cannot be read.` } }
  if (text === null) return { ok: true, c: freshCampaign() }
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return { ok: false, reason: 'The campaign save is damaged (it is not valid JSON).' } }
  const c = raw as Partial<Campaign>
  if (!c || typeof c !== 'object') return { ok: false, reason: 'The campaign save is damaged.' }
  if (c.v !== CAMPAIGN_VERSION) return { ok: false, reason: `The campaign save is version ${String(c.v)}; this build reads version ${CAMPAIGN_VERSION}.` }
  if (!Array.isArray(c.done) || typeof c.salvage !== 'number' || !c.loadout || !Array.isArray(c.loadout.drones) || typeof c.best !== 'object') return { ok: false, reason: 'The campaign save is damaged (a field is missing).' }
  const ids = new Set(missions.missions.map((m) => m.id))
  const done = c.done.filter((d) => ids.has(d))
  const drones = c.loadout.drones.filter((d): d is DroneKind => d === 'pike' || d === 'aegis')
  return { ok: true, c: { v: CAMPAIGN_VERSION, done, salvage: Math.max(0, c.salvage), loadout: { drones }, best: c.best ?? {}, savedAt: c.savedAt ?? 0 } }
}

export function writeCampaign(c: Campaign): boolean {
  try {
    localStorage.setItem(CAMPAIGN_KEY, JSON.stringify({ ...c, savedAt: Date.now() }))
    return true
  } catch {
    return false
  }
}

export function clearCampaign(): void {
  try { localStorage.removeItem(CAMPAIGN_KEY) } catch { /* storage refused */ }
}

export interface SortieResult { paid: number; opened: string | null; firstClear: boolean; best: boolean }

/** [CMP-4, CMP-7] Apply a finished sortie to the campaign: salvage, done, best. Returns what it paid and opened. */
export function applySortie(c: Campaign, s: GameState): SortieResult {
  const T = tuning.campaign
  const id = s.setup.missionId
  const won = s.status === 'won'
  const h = query.hud(s)
  const kills = h.stats.kills
  const replay = c.done.includes(id)
  let paid = won ? T.salvageWin + T.salvagePerKill * kills : T.salvageLoss * kills
  if (replay) paid = Math.round(paid * T.replayMul)
  c.salvage += paid
  let opened: string | null = null
  let best = false
  if (won) {
    if (!replay) {
      c.done.push(id)
      const i = CAMPAIGN_ORDER.indexOf(id as (typeof CAMPAIGN_ORDER)[number])
      if (i >= 0 && i + 1 < CAMPAIGN_ORDER.length) opened = CAMPAIGN_ORDER[i + 1]
    }
    const r: Best = { timeSec: Math.round(h.timeSec), armourPct: Math.round((h.hp / h.hpMax) * 100) }
    const prev = c.best[id]
    if (!prev || r.timeSec < prev.timeSec) { c.best[id] = r; best = true }
  }
  return { paid, opened, firstClear: won && !replay, best }
}
