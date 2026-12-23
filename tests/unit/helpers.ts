import { advance, createGame, idleInput } from '../../src/engine/index.ts'
import type { DroneKind, Enemy, EnemyKind, EnemyMode, GameEvent, GameState, PilotInput, Setup } from '../../src/engine/index.ts'
import { resolveTuning } from '../../src/engine/index.ts'

export const DT = 1 / 60

/**
 * RULING TEST-1: the mechanics tests pin the M1/M2 numbers they were written against, so a balance pass (M2b, sim-checked,
 * rule 30) does not rewrite every mechanic test. Balance itself lives in tuning.json and is checked by the sim (SIM-2).
 * A test that checks an M2b rule passes the numbers it needs.
 */
export const PIN: NonNullable<Setup['tuning']> = {
  spore: { hp: 20, blastDamage: 9 },
  lancer: { hp: 70, boltDamage: 7, attackInterval: 3.2, staggerMax: 0 },
  melee: { damage: [28, 28, 55] },
  gun: { falloffStart: 1e9 },
  missiles: { damage: 22, reloadSec: 0.6 },
}

/** A game with the first surge pushed out of reach, so a test places its own enemies. */
export function game(tuning: Setup['tuning'] = {}, seed = 1, drones: DroneKind[] = []): GameState {
  const merged: Record<string, unknown> = { ...PIN }
  for (const [g, v] of Object.entries(tuning ?? {})) merged[g] = { ...((PIN as Record<string, object>)[g] ?? {}), ...(v as object) }
  merged.mission = { firstSurgeDelay: 1e9, ...((tuning?.mission as object) ?? {}) }
  return createGame({ missionId: 'm1-yard', seed, loadout: { drones }, tuning: merged as Setup['tuning'] })
}

export const inp = (o: Partial<PilotInput> = {}): PilotInput => ({ ...idleInput(0), ...o })

/** Arrange an enemy (test set-up only; behaviour is then driven through step/advance). */
export function put(s: GameState, kind: EnemyKind, x: number, z: number, mode: EnemyMode = kind === 'spore' || kind === 'stalker' || kind === 'bulwark' || kind === 'weaver' || kind === 'skimmer' ? 'chase' : 'hold', extra: Partial<Enemy> = {}): Enemy {
  const T = resolveTuning(s.setup)
  const kt = T[kind] as unknown as { hp: number; radius: number }
  const e: Enemy = {
    id: s.nextId++, kind, pos: { x, y: kind === 'skimmer' ? T.skimmer.hover : 0, z }, vel: { x: 0, z: 0 }, hp: kt.hp, hpMax: kt.hp, radius: kt.radius,
    mode, t: 0, attackIn: 1e9, strafe: 1, facing: Math.atan2(s.frame.pos.x - x, s.frame.pos.z - z), stagger: 0,
    shield: kind === 'bulwark' ? T.bulwark.shield : 0, aim: null, shots: kind === 'lancer' ? T.lancer.burst : 0, pouncer: false, ...extra,
  }
  s.enemies.push(e)
  return e
}

export function play(s: GameState, input: PilotInput | ((s: GameState) => PilotInput), seconds: number) {
  return advance(s, input, seconds)
}

export const ofType = <T extends GameEvent['type']>(events: GameEvent[], type: T) =>
  events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type)

export const dist2 = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)

/** A pilot that presses `press` on the first tick only and is idle afterwards (dash, melee and lockCycle are presses). */
export const once = (s: GameState, press: PilotInput) => (st: GameState): PilotInput => (st.tick === s.tick ? press : idleInput(0))

/** A frame on the west edge facing +x (yaw pi/2) along a pillar-free line (z = -10), or through the pillar at (0,-4) with z = -4. */
export function west(s: GameState, z = -10): PilotInput {
  s.frame.pos = { x: -60, y: 0, z }
  s.frame.yaw = Math.PI / 2
  return inp({ camYaw: Math.PI / 2 })
}

/** A stationary, nearly unkillable target: it stays where it is put and never attacks (emerging, so it is not a lock candidate). */
export const dummy = (s: GameState, x: number, z: number, hp = 1e5) =>
  put(s, 'lancer', x, z, 'emerge', { t: -1e6, hp, hpMax: hp })

/** A lock candidate that never attacks: a Lancer already holding position, with a huge attack timer and hp. */
export const target = (s: GameState, x: number, z: number, hp = 1e5) =>
  put(s, 'lancer', x, z, 'hold', { attackIn: 1e9, hp, hpMax: hp })
