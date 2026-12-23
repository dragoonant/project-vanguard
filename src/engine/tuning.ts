// Tuning and mission lookup. Every number the engine uses comes from here.
import tuningJson from '../data/tuning.json' with { type: 'json' }
import missionsJson from '../data/missions.json' with { type: 'json' }
import type { MissionData, Setup, Tuning } from './types.ts'

const cache = new Map<string, Tuning>()

const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** [ARCH-1] Defaults merged per group with `setup.tuning` (arrays are replaced whole). Cached per override set. */
export function resolveTuning(setup: Setup): Tuning {
  const key = JSON.stringify(setup.tuning ?? {})
  const hit = cache.get(key)
  if (hit) return hit
  const base = structuredClone(tuningJson) as Record<string, unknown>
  delete base.$comment
  const over = (setup.tuning ?? {}) as Record<string, unknown>
  for (const g of Object.keys(over)) {
    const v = over[g]
    if (v === undefined) continue
    base[g] = isPlainObject(v) && isPlainObject(base[g]) ? { ...(base[g] as object), ...v } : structuredClone(v)
  }
  const t = base as unknown as Tuning
  cache.set(key, t)
  return t
}

const missions = new Map<string, MissionData>(missionsJson.missions.map((m) => [m.id, m]))

/** Unknown ids are a programmer error and throw. */
export function getMission(id: string): MissionData {
  const m = missions.get(id)
  if (!m) throw new Error(`unknown mission: ${id}`)
  return m
}
