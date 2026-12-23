import { advance, createGame, idleInput } from '../../src/engine/index.ts'
import type { Enemy, EnemyKind, EnemyMode, GameEvent, GameState, PilotInput, Setup } from '../../src/engine/index.ts'
import { resolveTuning } from '../../src/engine/index.ts'

export const DT = 1 / 60

/** A game with the first surge pushed out of reach, so a test places its own enemies. */
export function game(tuning: Setup['tuning'] = {}, seed = 1): GameState {
  return createGame({ missionId: 'm1-yard', seed, tuning: { ...tuning, mission: { firstSurgeDelay: 1e9, ...(tuning?.mission ?? {}) } } })
}

export const inp = (o: Partial<PilotInput> = {}): PilotInput => ({ ...idleInput(0), ...o })

/** Arrange an enemy (test set-up only; behaviour is then driven through step/advance). */
export function put(s: GameState, kind: EnemyKind, x: number, z: number, mode: EnemyMode = kind === 'spore' ? 'chase' : 'hold', extra: Partial<Enemy> = {}): Enemy {
  const T = resolveTuning(s.setup)
  const kt = kind === 'spore' ? T.spore : T.lancer
  const e: Enemy = {
    id: s.nextId++, kind, pos: { x, y: 0, z }, vel: { x: 0, z: 0 }, hp: kt.hp, hpMax: kt.hp, radius: kt.radius,
    mode, t: 0, attackIn: 1e9, strafe: 1, ...extra,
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
