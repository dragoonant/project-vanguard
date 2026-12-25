// Every story level, n seeds, one pilot style (fight | kite | person): win rate, the first zone survived, time vs par,
// damage, rank [SIM-4, SIM-5]. npm run sim:story -- [seeds] [style] [ids|all] [retries]
// retries: [SIM-6] how many times a lost run goes again from its last checkpoint (CHK-2), as a player would; 0 = one life
import { createGame, stepInPlace, retryFrom } from '../src/engine/engine.ts'
import { autopilot, personPilot } from '../src/engine/autopilot.ts'
import { checkInvariants } from '../src/engine/invariants.ts'
import { query } from '../src/engine/query.ts'
import { levelIds, getLevel } from '../src/engine/tuning.ts'
const seeds = Number(process.argv[2] ?? 6), style = (process.argv[3] ?? 'fight') as 'fight' | 'kite' | 'person'
const ids = process.argv[4] && process.argv[4] !== 'all' ? process.argv[4].split(',') : levelIds()
const retries = Number(process.argv[5] ?? 0)
let totW = 0, totN = 0, totF = 0
for (const id of ids) {
  const L = getLevel(id)!
  let wins = 0, first1 = 0, used = 0, t = 0, dmg = 0, inv = 0, why: Record<string, number> = {}, ranks: Record<string, number> = {}, zones = 0, first = 0
  for (let seed = 1; seed <= seeds; seed++) {
    let s = createGame({ missionId: id, seed })
    const pilot = style === 'person' ? personPilot() : (x: typeof s) => autopilot(x, style)
    let cp = structuredClone(s), tries = 0
    for (;;) {
      for (let k = 0; k < 60 * 60 * 20 && s.status === 'playing'; k++) {
        const ev = stepInPlace(s, pilot(s))
        if (ev.some((e) => e.type === 'zoneDone' || e.type === 'checkpoint')) cp = structuredClone(s)
        if (k % 120 === 0 && checkInvariants(null, s).length) inv++
      }
      if (s.status !== 'lost' || tries >= retries) break
      tries++
      s = retryFrom(cp, s)
    }
    if (s.status === 'won' && tries === 0) first1++
    used += tries
    if (s.status === 'won') { wins++; const r = query.rank(s)!; ranks[r.rank] = (ranks[r.rank] ?? 0) + 1 }
    else { const w = s.level!.failed ?? (s.frame.hp <= 0 ? 'frame down' : 'timeout'); why[w] = (why[w] ?? 0) + 1 }
    t += s.level!.time; dmg += s.stats.damageTaken; zones += s.level!.done.length; if (s.level!.done.length >= 1) first++
  }
  totW += wins; totN += seeds; totF += first
  console.log(`${id.padEnd(18)} win ${wins}/${seeds}${retries ? ` (first try ${first1}, retries ${used})` : ''}  zone1 ${first}/${seeds}  time ${(t / seeds).toFixed(0)}s/par ${L.par}  dmg ${(dmg / seeds).toFixed(0)}  zones ${(zones / seeds).toFixed(1)}/${L.zones.length}  ranks ${JSON.stringify(ranks)}  lost ${JSON.stringify(why)}${inv ? `  INV ${inv}` : ''}`)
}
console.log(`ALL ${style}: ${totW}/${totN} = ${(100 * totW / totN).toFixed(0)}%  first zone survived ${totF}/${totN}`)
