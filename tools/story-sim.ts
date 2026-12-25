// Every story level, n seeds, one pilot style: win rate, time vs par, damage, rank. node --experimental-strip-types tools/story-sim.ts (npm run sim:story -- [seeds] [style] [ids]) [seeds] [style] [ids]
import { createGame, stepInPlace } from '../src/engine/engine.ts'
import { autopilot } from '../src/engine/autopilot.ts'
import { checkInvariants } from '../src/engine/invariants.ts'
import { query } from '../src/engine/query.ts'
import { levelIds, getLevel } from '../src/engine/tuning.ts'
const seeds = Number(process.argv[2] ?? 6), style = (process.argv[3] ?? 'fight') as 'fight' | 'kite'
const ids = process.argv[4] ? process.argv[4].split(',') : levelIds()
let totW = 0, totN = 0
for (const id of ids) {
  const L = getLevel(id)!
  let wins = 0, t = 0, dmg = 0, inv = 0, why: Record<string, number> = {}, ranks: Record<string, number> = {}, zones = 0
  for (let seed = 1; seed <= seeds; seed++) {
    const s = createGame({ missionId: id, seed })
    for (let k = 0; k < 60 * 60 * 20 && s.status === 'playing'; k++) {
      stepInPlace(s, autopilot(s, style))
      if (k % 120 === 0 && checkInvariants(null, s).length) inv++
    }
    if (s.status === 'won') { wins++; const r = query.rank(s)!; ranks[r.rank] = (ranks[r.rank] ?? 0) + 1 }
    else { const w = s.level!.failed ?? (s.frame.hp <= 0 ? 'frame down' : 'timeout'); why[w] = (why[w] ?? 0) + 1 }
    t += s.level!.time; dmg += s.stats.damageTaken; zones += s.level!.done.length
  }
  totW += wins; totN += seeds
  console.log(`${id.padEnd(18)} win ${wins}/${seeds}  time ${(t / seeds).toFixed(0)}s/par ${L.par}  dmg ${(dmg / seeds).toFixed(0)}  zones ${(zones / seeds).toFixed(1)}/${L.zones.length}  ranks ${JSON.stringify(ranks)}  lost ${JSON.stringify(why)}${inv ? `  INV ${inv}` : ''}`)
}
console.log(`ALL ${style}: ${totW}/${totN} = ${(100 * totW / totN).toFixed(0)}%`)
