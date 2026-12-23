// [ARCH-7] sfc32 with the four-word state stored in state.rng (plain numbers, int32).
import type { GameState } from './types.ts'

/** Four-word sfc32 state from a seed; the first outputs are discarded to mix the seed. */
export function seedRng(seed: number): [number, number, number, number] {
  const s: [number, number, number, number] = [0x9e3779b9 | 0, 0x243f6a88 | 0, 0xb7e15162 | 0, (Number.isFinite(seed) ? Math.floor(seed) : 0) | 0]
  const tmp = { rng: s } as GameState
  for (let i = 0; i < 15; i++) rand(tmp)
  return tmp.rng
}

/** A float in [0, 1). Mutates the passed (already cloned) state. */
export function rand(state: Pick<GameState, 'rng'>): number {
  const r = state.rng
  let a = r[0], b = r[1], c = r[2], d = r[3]
  let t = (a + b) | 0
  a = b ^ (b >>> 9)
  b = (c + (c << 3)) | 0
  c = (c << 21) | (c >>> 11)
  d = (d + 1) | 0
  t = (t + d) | 0
  c = (c + t) | 0
  r[0] = a; r[1] = b; r[2] = c; r[3] = d
  return (t >>> 0) / 4294967296
}
