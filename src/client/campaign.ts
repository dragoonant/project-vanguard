// The campaign (spec CMP): which sorties are done, salvage, the refit loadout and best results. One slot under
// `pv-campaign`, separate from the sortie save (`pv-save`, SAV). Never silent: a refused save says why (CMP-3).
import type { DroneKind, GameState } from '../engine/types.ts'
import { query } from '../engine/index.ts'
import missions from '../data/missions.json' with { type: 'json' }
import { KITS, PARTS, PILOT, RARITY_COST, SKILLS, SLOTS, kitById, loadoutProblem, partById, skillById, stockLoadout } from '../engine/loadout.ts'
import type { DifficultyId, FrameLoadout, KitId, Slot } from '../engine/loadout.ts'
import tuning from '../data/tuning.json' with { type: 'json' }

export const CAMPAIGN_KEY = 'pv-campaign'
export const CAMPAIGN_VERSION = 2 // v2 (M5): the hangar; a v1 campaign upgrades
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
  // M5 hangar [HNG]
  kit: KitId
  kits: KitId[] // kits unlocked
  fits: Record<KitId, Record<Slot, string>>
  owned: string[] // part ids bought (stock parts are always owned)
  skills: string[]
  xp: number
  difficulty: DifficultyId
}

export type CampaignRead = { ok: true; c: Campaign } | { ok: false; reason: string }

export const freshCampaign = (): Campaign => ({
  v: CAMPAIGN_VERSION, done: [], salvage: 0, loadout: { drones: ['pike', 'aegis'] }, best: {}, savedAt: 0,
  kit: 'vanguard', kits: ['vanguard'], fits: { vanguard: { ...kitById('vanguard').stock }, skirmisher: { ...kitById('skirmisher').stock } },
  owned: [], skills: [], xp: 0, difficulty: 'pilot',
})

/** [HNG-1] The loadout the next sortie flies. */
export const frameLoadout = (c: Campaign): FrameLoadout => ({ kit: c.kit, fit: { ...c.fits[c.kit] }, skills: [...c.skills], difficulty: c.difficulty })

const STOCK = new Set(KITS.flatMap((k) => Object.values(k.stock)))
export const owns = (c: Campaign, id: string) => STOCK.has(id) || c.owned.includes(id)
export const partCost = (id: string) => { const p = partById(id); return p && !STOCK.has(id) ? RARITY_COST[p.rarity] : 0 }
/** [HNG-3] Points earned from pilot xp, less those spent (a tier-3 skill costs 2). */
export const skillCost = (id: string) => (skillById(id)?.tier === 3 ? 2 : 1)
export const pointsLeft = (c: Campaign) => Math.floor(c.xp / PILOT.xpPerPoint) - c.skills.reduce((n, id) => n + skillCost(id), 0)

/** [HNG-2] Buy (if needed) and fit a part; refused with the reason when it cannot be. */
export function fitPart(c: Campaign, id: string): string | null {
  const p = partById(id)
  if (!p) return 'Unknown part.'
  if (!owns(c, id)) {
    const cost = partCost(id)
    if (c.salvage < cost) return `${p.name} costs ${cost} salvage; you have ${c.salvage}.`
    const trial = { ...frameLoadout(c), fit: { ...c.fits[c.kit], [p.slot]: id } }
    const why = loadoutProblem(trial)
    if (why) return why
    c.salvage -= cost
    c.owned.push(id)
  }
  const fit = { ...c.fits[c.kit], [p.slot]: id }
  const why = loadoutProblem({ ...frameLoadout(c), fit })
  if (why) return why
  c.fits[c.kit] = fit
  return null
}

/** [HNG-3] Learn or forget a skill (forgetting refunds; a skill another one needs cannot be forgotten). */
export function toggleSkill(c: Campaign, id: string): string | null {
  const k = skillById(id)
  if (!k) return 'Unknown skill.'
  if (c.skills.includes(id)) {
    if (c.skills.some((o) => { const q = skillById(o); return q && q.branch === k.branch && q.tier > k.tier })) return `${k.name} is needed by the skill after it.`
    c.skills = c.skills.filter((x) => x !== id)
    return null
  }
  if (pointsLeft(c) < skillCost(id)) return `${k.name} needs ${skillCost(id)} point${skillCost(id) > 1 ? 's' : ''}.`
  const why = loadoutProblem({ ...frameLoadout(c), skills: [...c.skills, id] })
  if (why) return why
  c.skills = [...c.skills, id]
  return null
}

/** [HNG-4] The SKIRMISHER kit opens with the first cleared sortie. */
export const kitOpen = (c: Campaign, kit: KitId) => kit === 'vanguard' || c.kits.includes(kit)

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
  if (c.v !== 1 && c.v !== CAMPAIGN_VERSION) return { ok: false, reason: `The campaign save is version ${String(c.v)}; this build reads versions 1 and ${CAMPAIGN_VERSION}.` }
  if (!Array.isArray(c.done) || typeof c.salvage !== 'number' || !c.loadout || !Array.isArray(c.loadout.drones) || typeof c.best !== 'object') return { ok: false, reason: 'The campaign save is damaged (a field is missing).' }
  const ids = new Set(missions.missions.map((m) => m.id))
  const done = c.done.filter((d) => ids.has(d))
  const drones = c.loadout.drones.filter((d): d is DroneKind => d === 'pike' || d === 'aegis')
  const fresh = freshCampaign()
  const out: Campaign = { ...fresh, done, salvage: Math.max(0, c.salvage), loadout: { drones }, best: c.best ?? {}, savedAt: c.savedAt ?? 0 }
  if (c.v === CAMPAIGN_VERSION) { // v2 fields, each checked; anything unknown falls back to the stock
    out.kits = (Array.isArray(c.kits) ? c.kits : ['vanguard']).filter((k): k is KitId => KITS.some((x) => x.id === k))
    if (!out.kits.includes('vanguard')) out.kits.unshift('vanguard')
    out.kit = out.kits.includes(c.kit as KitId) ? (c.kit as KitId) : 'vanguard'
    out.owned = (Array.isArray(c.owned) ? c.owned : []).filter((id) => PARTS.some((p) => p.id === id))
    for (const k of KITS) {
      const f = (c.fits as Record<string, Record<string, string>> | undefined)?.[k.id] ?? {}
      out.fits[k.id] = Object.fromEntries(SLOTS.map((sl) => { const id = f[sl]; const p = id ? partById(id) : undefined; return [sl, p && p.slot === sl && (STOCK.has(id) || out.owned.includes(id)) ? id : k.stock[sl]] })) as Record<Slot, string>
      if (loadoutProblem({ ...stockLoadout(k.id), fit: out.fits[k.id] })) out.fits[k.id] = { ...k.stock }
    }
    out.xp = typeof c.xp === 'number' && c.xp >= 0 ? c.xp : 0
    out.skills = []
    for (const id of Array.isArray(c.skills) ? [...c.skills].sort((a, b) => (skillById(a)?.tier ?? 9) - (skillById(b)?.tier ?? 9)) : []) if (SKILLS.some((k) => k.id === id)) toggleSkill(out, id)
    out.difficulty = c.difficulty === 'story' || c.difficulty === 'ace' ? c.difficulty : 'pilot'
  } else if (done.length) { // a v1 campaign: it has earned the kit and a win's xp for each cleared sortie
    out.kits = ['vanguard', 'skirmisher']
    out.xp = done.length * PILOT.xpWin
  }
  return { ok: true, c: out }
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

export interface SortieResult { paid: number; opened: string | null; firstClear: boolean; best: boolean; kitOpened: boolean; xp: number }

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
  c.xp += (won ? PILOT.xpWin : 0) + PILOT.xpPerKill * kills // [HNG-3]
  let kitOpened = false
  if (won && !c.kits.includes('skirmisher')) { c.kits.push('skirmisher'); kitOpened = true } // [HNG-4]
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
  return { paid, opened, firstClear: won && !replay, best, kitOpened, xp: (won ? PILOT.xpWin : 0) + PILOT.xpPerKill * kills }
}
