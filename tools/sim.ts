// Headless balance and invariant sim. node --experimental-strip-types tools/sim.ts [--games N] [--seconds S] [--idle]
import { createGame, stepInPlace } from '../src/engine/engine.ts'
import { autopilot } from '../src/engine/autopilot.ts'
import { checkInvariants } from '../src/engine/invariants.ts'
import { idleInput } from '../src/engine/types.ts'
import type { GameState } from '../src/engine/types.ts'
import { resolveTuning } from '../src/engine/tuning.ts'

const args = process.argv.slice(2)
const opt = (name: string, def: number) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] !== undefined ? Number(args[i + 1]) : def
}
const games = opt('--games', 50)
const seconds = opt('--seconds', 300)
const idle = args.includes('--idle')

const t0 = Date.now()
let wins = 0, losses = 0, timeouts = 0
const winTimes: number[] = []
const armourLeft: number[] = []
let phase = 0, dodges = 0, overheats = 0, shots = 0, hits = 0, kills = 0
const failures: string[] = []
let failureCount = 0

for (let seed = 1; seed <= games; seed++) {
  let s: GameState = createGame({ missionId: 'm1-yard', seed })
  const T = resolveTuning(s.setup)
  const maxTicks = Math.round(seconds / T.dt)
  let prev: GameState | null = null
  while (s.status === 'playing' && s.tick < maxTicks) {
    prev = structuredClone(s)
    stepInPlace(s, idle ? idleInput(0) : autopilot(s))
    const bad = checkInvariants(prev, s)
    if (bad.length) {
      failureCount += bad.length
      for (const b of bad) if (failures.length < 10) failures.push(`seed ${seed} tick ${s.tick}: ${b}`)
    }
  }
  if (s.status === 'won') { wins++; winTimes.push(s.tick * T.dt); armourLeft.push(s.frame.hp) }
  else if (s.status === 'lost') losses++
  else timeouts++
  phase += s.stats.phaseSteps; dodges += s.stats.dodges; overheats += s.stats.overheats
  shots += s.stats.shots; hits += s.stats.shotHits; kills += s.stats.kills
}

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
const sorted = [...winTimes].sort((a, b) => a - b)
const p90 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] : 0
console.log(`mode: ${idle ? 'idle' : 'autopilot'}  games: ${games}  max ${seconds}s`)
console.log(`wins ${wins}  losses ${losses}  timeouts ${timeouts}`)
console.log(`time to win: mean ${mean(winTimes).toFixed(1)}s  p90 ${p90.toFixed(1)}s`)
console.log(`armour left (wins): mean ${mean(armourLeft).toFixed(1)}`)
console.log(`per game: phase steps ${(phase / games).toFixed(2)}  dodges ${(dodges / games).toFixed(2)}  overheats ${(overheats / games).toFixed(2)}  kills ${(kills / games).toFixed(1)}`)
console.log(`shots hit: ${shots ? ((hits / shots) * 100).toFixed(1) : '0.0'}% (${hits}/${shots})`)
console.log(`invariant failures: ${failureCount}`)
for (const f of failures) console.log('  ' + f)
console.log(`took ${((Date.now() - t0) / 1000).toFixed(1)}s`)
process.exit(failureCount > 0 ? 1 : 0)
