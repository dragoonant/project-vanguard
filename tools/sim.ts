// Headless balance and invariant sim. node --experimental-strip-types tools/sim.ts [--games N] [--seconds S] [--idle] [--kite]
//   [--mission id] [--loadout pike,aegis|none] [--kit vanguard|skirmisher] [--parts rr6h,hx,...] [--skills g1,b1,...] [--difficulty story|pilot|ace]
import { createGame, stepInPlace } from '../src/engine/engine.ts'
import { autopilot } from '../src/engine/autopilot.ts'
import { checkInvariants } from '../src/engine/invariants.ts'
import { idleInput } from '../src/engine/types.ts'
import type { DroneKind, GameState } from '../src/engine/types.ts'
import { resolveTuning } from '../src/engine/tuning.ts'
import { loadoutProblem, loadoutStats, loadoutTuning, partById, stockLoadout } from '../src/engine/loadout.ts'
import type { DifficultyId, KitId } from '../src/engine/loadout.ts'

const args = process.argv.slice(2)
const opt = (name: string, def: number) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] !== undefined ? Number(args[i + 1]) : def
}
const games = opt('--games', 50)
const seconds = opt('--seconds', 300)
const idle = args.includes('--idle')
const kite = args.includes('--kite') // [SIM-2] the kite-only pilot
const missionArg = args.includes('--mission') ? args[args.indexOf('--mission') + 1] : 'm1-yard' // [HIV-8] e.g. --mission m2-hive
const loadoutArg = args.includes('--loadout') ? args[args.indexOf('--loadout') + 1] ?? '' : null
const loadout = loadoutArg === null ? undefined : { drones: (loadoutArg === 'none' ? [] : loadoutArg.split(',')) as DroneKind[] }
// [HNG-1, SIM-5] the hangar loadout: kit, parts (each replaces the part in its slot), skills, difficulty
const sarg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] ?? '' : null)
const frame = stockLoadout((sarg('--kit') ?? 'vanguard') as KitId)
for (const id of (sarg('--parts') ?? '').split(',').filter(Boolean)) { const p = partById(id); if (!p) throw new Error(`unknown part ${id}`); frame.fit[p.slot] = id }
frame.skills = (sarg('--skills') ?? '').split(',').filter(Boolean)
frame.difficulty = (sarg('--difficulty') ?? 'pilot') as DifficultyId
const problem = loadoutProblem(frame)
if (problem) { console.error(`loadout: ${problem}`); process.exit(2) }
const frameTuning = loadoutTuning(frame)
console.log(`loadout: ${frame.kit} ${Object.values(frame.fit).join(',')} skills[${frame.skills.join(',')}] ${frame.difficulty} :: ${JSON.stringify(loadoutStats(frame))}`)

const t0 = Date.now()
let wins = 0, losses = 0, timeouts = 0
const winTimes: number[] = []
const armourLeft: number[] = []
let staggers = 0, staggered = 0, nests = 0, dmg = 0
let phase = 0, dodges = 0, overheats = 0, shots = 0, hits = 0, kills = 0
const tot = { dashes: 0, cancels: 0, swings: 0, overdrives: 0, breaks: 0, beams: 0, beamHits: 0, missiles: 0, missileHits: 0, pikeShots: 0, shielded: 0, storms: 0, rushes: 0 }
const failures: string[] = []
let failureCount = 0

for (let seed = 1; seed <= games; seed++) {
  let s: GameState = createGame({ missionId: missionArg, seed, tuning: frameTuning, ...(loadout ? { loadout } : {}) })
  const T = resolveTuning(s.setup)
  const maxTicks = Math.round(seconds / T.dt)
  let prev: GameState | null = null
  while (s.status === 'playing' && s.tick < maxTicks) {
    prev = structuredClone(s)
    stepInPlace(s, idle ? idleInput(0) : autopilot(s, kite ? 'kite' : 'fight'))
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
  for (const k of Object.keys(tot) as (keyof typeof tot)[]) tot[k] += s.stats[k]
  staggers += s.stats.staggers; staggered += s.stats.staggered; nests += s.stats.nests; dmg += s.stats.damageTaken
  shots += s.stats.shots; hits += s.stats.shotHits; kills += s.stats.kills
}

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
const sorted = [...winTimes].sort((a, b) => a - b)
const p90 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] : 0
console.log(`mode: ${idle ? 'idle' : kite ? 'kite autopilot' : 'fight autopilot'}  loadout: ${loadout ? loadout.drones.join(',') || 'none' : 'default (pike,aegis)'}  games: ${games}  max ${seconds}s`)
console.log(`wins ${wins}  losses ${losses}  timeouts ${timeouts}`)
console.log(`time to win: mean ${mean(winTimes).toFixed(1)}s  p90 ${p90.toFixed(1)}s`)
console.log(`armour left (wins): mean ${mean(armourLeft).toFixed(1)}`)
console.log(`per game: phase steps ${(phase / games).toFixed(2)}  dodges ${(dodges / games).toFixed(2)}  overheats ${(overheats / games).toFixed(2)}  kills ${(kills / games).toFixed(1)}`)
const pg = (k: keyof typeof tot) => (tot[k] / games).toFixed(2)
console.log(`per game (M2): overdrives ${pg('overdrives')}  breaks ${pg('breaks')}  beams ${pg('beams')} (hits ${pg('beamHits')})  missiles ${pg('missiles')} (hits ${pg('missileHits')})  pike shots ${pg('pikeShots')}  shielded ${pg('shielded')}  storms ${pg('storms')}  rushes ${pg('rushes')}`)
console.log(`per game (D28): quick boosts ${pg('dashes')}  blade steps ${pg('swings')}  boost cancels ${pg('cancels')}`)
console.log(`per game (M2b): enemies staggered ${(staggers / games).toFixed(2)}  frame staggered ${(staggered / games).toFixed(2)}  nests ${(nests / games).toFixed(2)}  damage taken ${(dmg / games).toFixed(1)}`)
console.log(`shots hit: ${shots ? ((hits / shots) * 100).toFixed(1) : '0.0'}% (${hits}/${shots})`)
console.log(`invariant failures: ${failureCount}`)
for (const f of failures) console.log('  ' + f)
console.log(`took ${((Date.now() - t0) / 1000).toFixed(1)}s`)
process.exit(failureCount > 0 ? 1 : 0)
