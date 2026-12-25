// Tuning and mission lookup. Every number the engine uses comes from here.
import tuningJson from '../data/tuning.json' with { type: 'json' }
import missionsJson from '../data/missions.json' with { type: 'json' }
import levelsJson from '../data/levels.json' with { type: 'json' }
import type { LevelDef, MissionData, Setup, Tuning } from './types.ts'

const cache = new Map<string, Tuning>()

const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** [ARCH-1] Defaults merged per group with `setup.tuning` (arrays are replaced whole). Cached per override set. */
export function resolveTuning(setup: Setup): Tuning {
  const lvl = levels.get(setup.missionId)?.tuning // [OBJ-16] a story level's own tuning, under the setup's
  const key = JSON.stringify([lvl ? setup.missionId : '', setup.tuning ?? {}])
  const hit = cache.get(key)
  if (hit) return hit
  const base = structuredClone(tuningJson) as Record<string, unknown>
  delete base.$comment
  for (const over of [(lvl ?? {}) as Record<string, unknown>, (setup.tuning ?? {}) as Record<string, unknown>]) {
    for (const g of Object.keys(over)) {
      const v = over[g]
      if (v === undefined) continue
      base[g] = isPlainObject(v) && isPlainObject(base[g]) ? { ...(base[g] as object), ...v } : structuredClone(v)
    }
  }
  const t = base as unknown as Tuning
  cache.set(key, t)
  return t
}

const missions = new Map<string, MissionData>(missionsJson.missions.map((m) => [m.id, m]))

const levels = new Map<string, LevelDef>((levelsJson.levels as unknown as LevelDef[]).map((l) => [l.id, l]))

/** [LVL-1] A story level, or null for a Survival sortie. */
export function getLevel(id: string): LevelDef | null {
  return levels.get(id) ?? null
}

export const levelIds = (): string[] => [...levels.keys()]

/**
 * Unknown ids are a programmer error and throw. [LVL-1] A story level is seen by the combat code as a mission whose
 * pillars and vents are every zone's; its ground is the zones and links (nav.ts), not the arena radius.
 */
export function getMission(id: string): MissionData {
  const m = missions.get(id)
  if (m) return m
  const L = levels.get(id)
  if (!L) throw new Error(`unknown mission: ${id}`)
  let synth = synthCache.get(id)
  if (!synth) {
    synth = {
      id: L.id, name: L.name, brief: L.brief, threats: L.threats, objective: 'story', surges: [],
      arena: { radius: 1e4, playerStart: L.start, pillars: L.zones.flatMap((z) => z.pillars), vents: L.zones.flatMap((z) => z.vents) },
    } as unknown as MissionData
    synthCache.set(id, synth)
  }
  return synth
}
const synthCache = new Map<string, MissionData>()
