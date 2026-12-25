// The campaign (spec CMP): which sorties are done, salvage, the refit loadout and best results. One slot under
// `pv-campaign`, separate from the sortie save (`pv-save`, SAV). Never silent: a refused save says why (CMP-3).
import type { DroneKind, GameState } from '../engine/types.ts'
import { query } from '../engine/index.ts'
import missions from '../data/missions.json' with { type: 'json' }
import levelsJson from '../data/levels.json' with { type: 'json' }
import { KITS, PARTS, PILOT, RARITY_COST, SKILLS, SLOTS, kitById, loadoutProblem, partById, skillById, stockLoadout } from '../engine/loadout.ts'
import type { DifficultyId, FrameLoadout, KitId, Slot } from '../engine/loadout.ts'
import tuning from '../data/tuning.json' with { type: 'json' }
import { STORY, setFlags } from './storyScript.ts'

export const CAMPAIGN_KEY = 'pv-campaign'
export const CAMPAIGN_VERSION = 3 // v2 (M5): the hangar; v3 (D30): story levels, ranks and side rewards; older campaigns upgrade
/** [CMP-1] The Survival sorties (the M1-M3 arenas), in order. */
export const CAMPAIGN_ORDER = ['m1-yard', 'm3-foundry', 'm2-hive'] as const
/** [CMP-8] The story levels, in order. */
export const STORY_ORDER: readonly string[] = [...(levelsJson.levels as { id: string; num: number }[])].sort((a, b) => a.num - b.num).map((l) => l.id)
type Rank = 'S' | 'A' | 'B' | 'C'
const RANK_ORDER: Rank[] = ['S', 'A', 'B', 'C']
/** [CMP-8] A Survival sortie opens with the story level that visits its place, or by the old order. */
const SURVIVAL_GATE: Record<string, string> = { 'm3-foundry': 's03-foundry-line', 'm2-hive': 's05-brood-mound' }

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
  // D30 story mode [CMP-8]
  sides: Record<string, string[]> // per level, the side objectives already paid
  ranks: Record<string, Rank> // per level, the best rank
  // D31 The Sync [STY-3]
  story: Record<string, boolean> // story flags: who was saved, the samples taken (set by the latest win of the level that owns each)
}

export type CampaignRead = { ok: true; c: Campaign } | { ok: false; reason: string }

export const freshCampaign = (): Campaign => ({
  v: CAMPAIGN_VERSION, done: [], salvage: 0, loadout: { drones: ['pike', 'aegis'] }, best: {}, savedAt: 0,
  kit: 'vanguard', kits: ['vanguard'], fits: { vanguard: { ...kitById('vanguard').stock }, skirmisher: { ...kitById('skirmisher').stock } },
  owned: [], skills: [], xp: 0, difficulty: 'pilot', sides: {}, ranks: {}, story: {},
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

/** [CMP-1, CMP-8] A story level is open when it is the first or the one before it is done; a Survival sortie is
 * open when it is the first, the one before it is done, or its story level is done. */
export function isOpen(c: Campaign, id: string): boolean {
  const k = STORY_ORDER.indexOf(id)
  if (k >= 0) return k === 0 || c.done.includes(STORY_ORDER[k - 1])
  const i = CAMPAIGN_ORDER.indexOf(id as (typeof CAMPAIGN_ORDER)[number])
  if (i < 0) return false
  return i === 0 || c.done.includes(CAMPAIGN_ORDER[i - 1]) || (SURVIVAL_GATE[id] !== undefined && c.done.includes(SURVIVAL_GATE[id]))
}

export function readCampaign(): CampaignRead {
  let text: string | null = null
  try { text = localStorage.getItem(CAMPAIGN_KEY) } catch (e) { return { ok: false, reason: `This browser refused storage (${e instanceof Error ? e.name : 'unknown error'}), so the campaign cannot be read.` } }
  if (text === null) return { ok: true, c: freshCampaign() }
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return { ok: false, reason: 'The campaign save is damaged (it is not valid JSON).' } }
  const c = raw as Partial<Campaign>
  if (!c || typeof c !== 'object') return { ok: false, reason: 'The campaign save is damaged.' }
  if (c.v !== 1 && c.v !== 2 && c.v !== CAMPAIGN_VERSION) return { ok: false, reason: `The campaign save is version ${String(c.v)}; this build reads versions 1 to ${CAMPAIGN_VERSION}.` }
  if (!Array.isArray(c.done) || typeof c.salvage !== 'number' || !c.loadout || !Array.isArray(c.loadout.drones) || typeof c.best !== 'object') return { ok: false, reason: 'The campaign save is damaged (a field is missing).' }
  const ids = new Set([...missions.missions.map((m) => m.id), ...STORY_ORDER])
  const done = c.done.filter((d) => ids.has(d))
  const drones = c.loadout.drones.filter((d): d is DroneKind => d === 'pike' || d === 'aegis')
  const fresh = freshCampaign()
  const out: Campaign = { ...fresh, done, salvage: Math.max(0, c.salvage), loadout: { drones }, best: c.best ?? {}, savedAt: c.savedAt ?? 0 }
  if (c.v === CAMPAIGN_VERSION) { // v3 fields
    const lv = new Set(STORY_ORDER)
    for (const [id, list] of Object.entries((c.sides ?? {}) as Record<string, unknown>)) if (lv.has(id) && Array.isArray(list)) out.sides[id] = list.filter((x): x is string => typeof x === 'string')
    for (const [id, r] of Object.entries((c.ranks ?? {}) as Record<string, unknown>)) if (lv.has(id) && RANK_ORDER.includes(r as Rank)) out.ranks[id] = r as Rank
    for (const [k, b] of Object.entries((c.story ?? {}) as Record<string, unknown>)) if (k in STORY.flags && typeof b === 'boolean') out.story[k] = b // [STY-3] (absent in saves before D31)
  }
  if (c.v === 2 || c.v === CAMPAIGN_VERSION) { // v2 fields, each checked; anything unknown falls back to the stock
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

export interface SortieResult {
  paid: number; opened: string | null; firstClear: boolean; best: boolean; kitOpened: boolean; xp: number
  // story levels [CMP-8]
  rank?: Rank; score?: number; bestRank?: boolean; parts: string[]; sidesNew: number; points: number
  flags?: string[] // [STY-3] the story flags this win set
}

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
  const res: SortieResult = { paid, opened, firstClear: won && !replay, best, kitOpened, xp: (won ? PILOT.xpWin : 0) + PILOT.xpPerKill * kills, parts: [], sidesNew: 0, points: 0 }
  if (s.level) storyPayout(c, s, res, replay)
  return res
}

/** [CMP-8] A story level pays by rank instead of by kills: its rank salvage, each side objective's reward the first
 * time it is done (a part goes straight into the hangar, a skill reward is a skill point's worth of xp), and opens
 * the next level. */
function storyPayout(c: Campaign, s: GameState, res: SortieResult, replay: boolean): void {
  const id = s.setup.missionId
  const L = (levelsJson.levels as unknown as { id: string; sides: { id: string; reward: { salvage: number; part?: string; skill?: number } }[] }[]).find((l) => l.id === id)
  const r = query.rank(s)
  if (!L || !r) return
  const won = s.status === 'won'
  c.salvage -= res.paid // undo the kill pay worked out above
  const T = tuning.campaign
  const paidBefore = new Set(c.sides[id] ?? [])
  const lv = s.level!
  let sideSalvage = 0
  L.sides.forEach((d, i) => {
    if (lv.sides[i]?.state !== 'done') return
    if (paidBefore.has(d.id)) return
    res.sidesNew++
    sideSalvage += d.reward.salvage
    if (d.reward.part && !c.owned.includes(d.reward.part)) { c.owned.push(d.reward.part); res.parts.push(d.reward.part) }
    if (d.reward.skill) { c.xp += d.reward.skill * PILOT.xpPerPoint; res.points += d.reward.skill }
    paidBefore.add(d.id)
  })
  c.sides[id] = [...paidBefore]
  const base = won ? r.salvage - L.sides.reduce((n, d, i) => n + (lv.sides[i]?.state === 'done' ? d.reward.salvage : 0), 0) : T.salvageLoss * s.stats.kills
  res.paid = Math.round(base * (replay ? T.replayMul : 1)) + sideSalvage
  c.salvage += res.paid
  res.rank = r.rank
  res.score = r.score
  if (won) {
    const prev = c.ranks[id]
    if (!prev || RANK_ORDER.indexOf(r.rank) < RANK_ORDER.indexOf(prev)) { c.ranks[id] = r.rank; res.bestRank = true }
    if (!replay) { const k = STORY_ORDER.indexOf(id); res.opened = k >= 0 && k + 1 < STORY_ORDER.length ? STORY_ORDER[k + 1] : null }
    res.flags = setFlags(c.story, id, L.sides.filter((_, i) => lv.sides[i]?.state === 'done').map((d) => d.id)) // [STY-3]
  }
}
