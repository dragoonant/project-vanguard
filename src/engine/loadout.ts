// [HNG] The hangar's loadout as tuning: a frame kit, one part per slot, pilot skills and a difficulty become a
// `Setup.tuning` override (pure: the same loadout always gives the same numbers, so the sim can fly it).
import partsJson from '../data/parts.json' with { type: 'json' }
import tuningJson from '../data/tuning.json' with { type: 'json' }
import type { Setup } from './types.ts'

export type Slot = 'arms' | 'back' | 'shoulders' | 'core' | 'legs' | 'armour'
export type KitId = 'vanguard' | 'skirmisher'
export type DifficultyId = 'story' | 'pilot' | 'ace'
export type Mod = [string, number]
export interface Part { id: string; slot: Slot; name: string; rarity: 'common' | 'rare' | 'prototype'; power: number; desc: string; mods: Record<string, Mod> }
export interface Skill { id: string; branch: string; tier: number; name: string; desc: string; mods: Record<string, Mod> }
export interface Kit { id: KitId; name: string; desc: string; power: number; stock: Record<Slot, string>; mods: Record<string, Mod> }
export interface Difficulty { id: DifficultyId; name: string; desc: string; enemyDamage: number; enemyHp: number; attackers: number }

export interface FrameLoadout {
  kit: KitId
  fit: Record<Slot, string> // part id per slot
  skills: string[]
  difficulty: DifficultyId
}

export const SLOTS = partsJson.slots as Slot[]
export const KITS = partsJson.kits as unknown as Kit[]
export const PARTS = partsJson.parts as unknown as Part[]
export const SKILLS = partsJson.skills as unknown as Skill[]
export const DIFFICULTIES = partsJson.difficulty as unknown as Difficulty[]
export const RARITY_COST = partsJson.rarities as Record<Part['rarity'], number>
export const PILOT = partsJson.pilot

export const kitById = (id: string): Kit => KITS.find((k) => k.id === id) ?? KITS[0]
export const partById = (id: string): Part | undefined => PARTS.find((p) => p.id === id)
export const skillById = (id: string): Skill | undefined => SKILLS.find((s) => s.id === id)
export const difficultyById = (id: string): Difficulty => DIFFICULTIES.find((d) => d.id === id) ?? DIFFICULTIES[1]

export const stockLoadout = (kit: KitId = 'vanguard'): FrameLoadout => ({ kit, fit: { ...kitById(kit).stock }, skills: [], difficulty: 'pilot' })

/** [HNG-2] Power drawn by the fitted parts. */
export function powerUsed(l: FrameLoadout): number {
  return SLOTS.reduce((n, s) => n + (partById(l.fit[s])?.power ?? 0), 0)
}

/** [HNG-2, HNG-4] Why a loadout cannot fly, or null. */
export function loadoutProblem(l: FrameLoadout): string | null {
  const kit = kitById(l.kit)
  for (const s of SLOTS) {
    const p = partById(l.fit[s])
    if (!p) return `No part in the ${s} slot.`
    if (p.slot !== s) return `${p.name} does not fit the ${s} slot.`
  }
  const used = powerUsed(l)
  if (used > kit.power) return `Over the power cap: ${used} of ${kit.power}.`
  for (const id of l.skills) {
    const k = skillById(id)
    if (!k) return `Unknown skill ${id}.`
    if (k.tier > 1 && !l.skills.some((o) => { const q = skillById(o); return q && q.branch === k.branch && q.tier === k.tier - 1 })) return `${k.name} needs the skill before it in ${k.branch}.`
  }
  return null
}

// enemy numbers the difficulty scales [HNG-5]
const ENEMY_DAMAGE: [string, string][] = [
  ['spore', 'blastDamage'], ['lancer', 'boltDamage'], ['stalker', 'damage'], ['mortar', 'damage'], ['bulwark', 'slamDamage'],
  ['skimmer', 'diveDamage'], ['skimmer', 'boltDamage'], ['hive', 'sweepDamage'], ['hive', 'chargeDamage'], ['hive', 'waveDamage'],
]
const ENEMY_HP: [string, string][] = [
  ['spore', 'hp'], ['lancer', 'hp'], ['stalker', 'hp'], ['mortar', 'hp'], ['bulwark', 'hp'], ['bulwark', 'shield'], ['weaver', 'hp'],
  ['skimmer', 'hp'], ['nest', 'hp'], ['hive', 'hp'], ['hive', 'plateHp'], ['hive', 'sacHp'], ['plate', 'hp'], ['sac', 'hp'],
]

/** [HNG-1] The loadout as a tuning override over the defaults. Only the numbers it changes are in it. */
export function loadoutTuning(l: FrameLoadout): NonNullable<Setup['tuning']> {
  const base = tuningJson as unknown as Record<string, Record<string, unknown>>
  const out: Record<string, Record<string, unknown>> = {}
  const get = (g: string, f: string): unknown => (out[g] && f in out[g] ? out[g][f] : base[g]?.[f])
  const set = (g: string, f: string, v: unknown) => { (out[g] ??= {})[f] = v }
  const apply = (key: string, [op, x]: Mod) => {
    const [g, f] = key.split('.')
    const cur = get(g, f)
    const one = (v: number) => (op === 'mul' ? v * x : v + x)
    if (Array.isArray(cur)) set(g, f, cur.map((v) => one(v as number)))
    else if (typeof cur === 'number') set(g, f, one(cur))
    else throw new Error(`loadout mod on a missing number: ${key}`)
  }
  const mods: Record<string, Mod>[] = [kitById(l.kit).mods]
  for (const s of SLOTS) { const p = partById(l.fit[s]); if (p) mods.push(p.mods) }
  for (const id of l.skills) { const k = skillById(id); if (k) mods.push(k.mods) }
  for (const m of mods) for (const [k, v] of Object.entries(m)) apply(k, v)
  // whole-number counts stay whole
  for (const [g, f] of [['missiles', 'ammo'], ['missiles', 'maxTargets']] as const) {
    const v = get(g, f)
    if (typeof v === 'number' && out[g] && f in out[g]) set(g, f, Math.max(1, Math.round(v)))
  }
  const d = difficultyById(l.difficulty)
  if (d.enemyDamage !== 1) for (const [g, f] of ENEMY_DAMAGE) set(g, f, (get(g, f) as number) * d.enemyDamage)
  if (d.enemyHp !== 1) for (const [g, f] of ENEMY_HP) set(g, f, Math.round((get(g, f) as number) * d.enemyHp))
  if (d.attackers !== 0) set('director', 'maxAttackers', Math.max(1, (get('director', 'maxAttackers') as number) + d.attackers))
  return out as NonNullable<Setup['tuning']>
}

/** Two overrides as one (per group; `b` wins). */
export function mergeTuning(a: Setup['tuning'] = {}, b: Setup['tuning'] = {}): NonNullable<Setup['tuning']> {
  const out: Record<string, unknown> = { ...(a as object) }
  for (const [g, v] of Object.entries(b ?? {})) out[g] = { ...((out[g] as object) ?? {}), ...(v as object) }
  return out as NonNullable<Setup['tuning']>
}

/** [HNG-6] Quick boosts in one chain from a cold reactor before the next would overheat it [DASH-1]. */
function qbChain(heat: number, step: number, max: number): number {
  let n = 0, h = 0
  while (n < 20 && h + heat + step * n < max) { h += heat + step * n; n++ }
  return n
}

/** [HNG-6] The numbers the hangar shows for a loadout. */
export function loadoutStats(l: FrameLoadout) {
  const o = loadoutTuning(l) as unknown as Record<string, Record<string, number | number[]>>
  const base = tuningJson as unknown as Record<string, Record<string, number | number[]>>
  const n = (g: string, f: string) => (o[g]?.[f] ?? base[g][f]) as number
  return {
    armour: Math.round(n('frame', 'hpMax')),
    speed: +n('frame', 'moveSpeed').toFixed(1),
    boosts: qbChain(n('dash', 'heat'), n('dash', 'chainHeat'), n('heat', 'max')),
    rifleDps: Math.round(n('gun', 'damage') / n('gun', 'interval')),
    beam: Math.round(n('beam', 'damageMax')),
    missiles: n('missiles', 'ammo'),
    heat: Math.round(n('heat', 'max')),
    power: powerUsed(l),
    powerMax: kitById(l.kit).power,
  }
}
