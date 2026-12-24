// Validates src/data/*.json and checks the spec's `group.key` references. node --experimental-strip-types tools/validate-data.ts
import { readFileSync } from 'node:fs'
import tuning from '../src/data/tuning.json' with { type: 'json' }
import missionsJson from '../src/data/missions.json' with { type: 'json' }
import partsJson from '../src/data/parts.json' with { type: 'json' }
import audioJson from '../src/data/audio.json' with { type: 'json' }
import { existsSync } from 'node:fs'
import { KITS, SLOTS, loadoutProblem, stockLoadout } from '../src/engine/loadout.ts'

const errors: string[] = []
const warnings: string[] = []
const fail = (m: string) => errors.push(m)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

// --- tuning: every value is a finite number or an array of finite numbers
const t = tuning as Record<string, unknown>
for (const [k, v] of Object.entries(t)) {
  if (k === '$comment') continue
  if (isNum(v)) continue
  if (v === null || typeof v !== 'object' || Array.isArray(v)) { fail(`tuning.${k}: expected a number or a group, got ${JSON.stringify(v)}`); continue }
  for (const [kk, vv] of Object.entries(v as Record<string, unknown>)) {
    if (kk === '$comment') continue
    if (isNum(vv)) continue
    if (Array.isArray(vv) && vv.every(isNum)) continue
    fail(`tuning.${k}.${kk}: expected a finite number or an array of finite numbers, got ${JSON.stringify(vv)}`)
  }
}
const melee = (t.melee ?? {}) as Record<string, unknown>
for (const [k, v] of Object.entries(melee)) if (Array.isArray(v) && v.length !== 3) fail(`tuning.melee.${k}: array length ${v.length}, expected 3`)

// --- M2 groups: present, positive numbers, and the relations the rules lean on
for (const g of ['overdrive', 'beam', 'missiles', 'arc', 'drones', 'pike', 'aegis']) {
  const grp = t[g] as Record<string, unknown> | undefined
  if (!grp || typeof grp !== 'object') { fail(`tuning.${g}: group missing`); continue }
  for (const [k, v] of Object.entries(grp)) if (isNum(v) && !(v > 0)) fail(`tuning.${g}.${k}: must be positive, got ${v}`)
}
{
  const g = (n: string) => (t[n] ?? {}) as Record<string, number>
  const { beam, missiles, overdrive, arc, drones, pike, aegis } = { beam: g('beam'), missiles: g('missiles'), overdrive: g('overdrive'), arc: g('arc'), drones: g('drones'), pike: g('pike'), aegis: g('aegis') }
  if (!(beam.minCharge < beam.chargeMax)) fail('tuning.beam: minCharge must be below chargeMax')
  if (!(beam.damageMin <= beam.damageMax)) fail('tuning.beam: damageMin must not exceed damageMax')
  if (!(beam.moveScale <= 1)) fail('tuning.beam.moveScale: must be at most 1')
  if (!(missiles.maxTargets <= missiles.ammo)) fail('tuning.missiles: maxTargets must not exceed ammo')
  if (!(missiles.range <= ((t.lock ?? {}) as Record<string, number>).range)) fail('tuning.missiles.range: must not exceed lock.range')
  if (!(Number.isInteger(drones.slots) && drones.slots >= 1)) fail('tuning.drones.slots: must be a positive integer')
  if (!(overdrive.breakMinSec < overdrive.duration)) fail('tuning.overdrive: breakMinSec must be below duration')
  if (!(overdrive.damageScale >= 1 && overdrive.speedScale >= 1)) fail('tuning.overdrive: damageScale and speedScale must be at least 1')
  if (!(arc.stormCost <= arc.max && arc.rushCost <= arc.max)) fail('tuning.arc: skill costs must not exceed max')
  if (!(pike.breakVolley >= 1 && Number.isInteger(pike.breakVolley))) fail('tuning.pike.breakVolley: must be a positive integer')
  if (!(aegis.arcDeg <= 360)) fail('tuning.aegis.arcDeg: must be at most 360')
}

// --- missions
const ids = new Set<string>()
const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)
for (const m of missionsJson.missions) {
  if (!['surges', 'nests', 'boss'].includes(m.objective)) fail(`${m.id}: objective must be surges, nests or boss (CMP-2)`)
  if (m.objective === 'boss' && !m.surges.some((g) => g.boss > 0)) fail(`${m.id}: a boss sortie needs a surge with boss > 0`)
  if (m.objective === 'nests' && !m.surges.some((g) => g.nests > 0)) fail(`${m.id}: a nest sortie needs nests`)
  if (ids.has(m.id)) fail(`mission ${m.id}: duplicate id`)
  ids.add(m.id)
  const a = m.arena
  const where = `mission ${m.id}`
  if (!(isNum(a.radius) && a.radius > 0)) fail(`${where}: bad arena radius`)
  const start = a.playerStart
  if (dist(start, { x: 0, z: 0 }) > a.radius) fail(`${where}: player start outside the arena`)
  const frameR = ((t.frame ?? {}) as Record<string, number>).radius ?? 0
  a.pillars.forEach((p, i) => {
    if (dist(p, { x: 0, z: 0 }) + p.r > a.radius) fail(`${where}: pillar ${i} not inside the arena`)
    if (dist(p, start) < p.r + frameR) fail(`${where}: pillar ${i} overlaps the player start`)
    a.pillars.forEach((q, j) => { if (j > i && dist(p, q) < p.r + q.r) fail(`${where}: pillars ${i} and ${j} overlap`) })
  })
  a.vents.forEach((v, i) => {
    if (dist(v, { x: 0, z: 0 }) > a.radius) fail(`${where}: vent ${i} outside the arena`)
    if (dist(v, start) < 10) fail(`${where}: vent ${i} is closer than 10 m to the start`)
    a.pillars.forEach((p, j) => { if (dist(v, p) < p.r) fail(`${where}: vent ${i} inside pillar ${j}`) })
  })
  if (a.vents.length === 0) fail(`${where}: no vents`)
  m.surges.forEach((s, i) => {
    for (const k of ['spores', 'lancers', 'stalkers', 'mortars', 'bulwarks', 'weavers', 'skimmers', 'nests', 'boss'] as const) if (!Number.isInteger(s[k]) || s[k] < 0) fail(`${where}: surge ${i} ${k} must be a non-negative integer`)
  })
  if (m.surges.length === 0) fail(`${where}: no surges`)
}

// --- the spec only names keys that exist
const spec = readFileSync(new URL('../docs/spec/10-rules.md', import.meta.url), 'utf8')
const STATE_REFS = new Set(['frame.od', 'frame.arc', 'frame.beamCharge', 'frame.painted', 'frame.missileAmmo'])
const re = /`([a-z][A-Za-z0-9]*)\.([A-Za-z][A-Za-z0-9]*)(?:\[[^\]`]*\])?`/g
const seen = new Set<string>()
for (const m of spec.matchAll(re)) {
  const [, group, key] = m
  const ref = `${group}.${key}`
  if (seen.has(ref)) continue
  if (STATE_REFS.has(ref)) continue // a field of the frame's state, not a tuning key
  seen.add(ref)
  const g = t[group]
  if (g !== undefined && g !== null && typeof g === 'object') {
    if (!(key in (g as object))) fail(`spec names \`${ref}\` but tuning.json has no such key`)
  }
}

// [HNG-1, HNG-2] every hangar mod names a tuning number; every part has a known slot and rarity; each kit's stock fits its cap
let mods = 0
const modSets: [string, Record<string, unknown>][] = [
  ...partsJson.kits.map((k) => [`kit ${k.id}`, k.mods] as [string, Record<string, unknown>]),
  ...partsJson.parts.map((p) => [`part ${p.id}`, p.mods] as [string, Record<string, unknown>]),
  ...partsJson.skills.map((k) => [`skill ${k.id}`, k.mods] as [string, Record<string, unknown>]),
]
for (const [who, m] of modSets) for (const [k, v] of Object.entries(m)) {
  mods++
  const [g, f] = k.split('.')
  const cur = (t[g] as Record<string, unknown> | undefined)?.[f]
  if (typeof cur !== 'number' && !Array.isArray(cur)) fail(`${who}: mod ${k} is not a tuning number`)
  if (!Array.isArray(v) || (v[0] !== 'mul' && v[0] !== 'add') || typeof v[1] !== 'number') fail(`${who}: mod ${k} must be ["mul"|"add", number]`)
}
for (const p of partsJson.parts) {
  if (!SLOTS.includes(p.slot as never)) fail(`part ${p.id}: unknown slot ${p.slot}`)
  if (!(p.rarity in partsJson.rarities)) fail(`part ${p.id}: unknown rarity ${p.rarity}`)
}
for (const k of KITS) { const why = loadoutProblem(stockLoadout(k.id)); if (why) fail(`kit ${k.id}: stock loadout: ${why}`) }

// --- audio.json (AUD-6): unique ids, gains in 0..1, files under public/; a missing file is a warning (generated on the GPU PC)
{
  const seen = new Set<string>()
  const missing: string[] = []
  const check = (id: string, files: string[]) => {
    if (seen.has(id)) fail(`audio: duplicate id ${id}`)
    seen.add(id)
    for (const f of files) if (!existsSync(new URL(`../public/${f}`, import.meta.url))) missing.push(f)
  }
  for (const s of audioJson.sounds) {
    check(s.id, s.files)
    if (!(s.gain > 0 && s.gain <= 1)) fail(`audio.sounds.${s.id}: gain ${s.gain} outside (0, 1]`)
    if (!s.files.length || s.files.length > 4) fail(`audio.sounds.${s.id}: 1 to 4 files`)
  }
  for (const m of audioJson.music) check('music:' + m.state, [m.file])
  for (const v of audioJson.voice) { check('voice:' + v.id, [v.file]); if (!v.text.trim()) fail(`audio.voice.${v.id}: no text`) }
  if (missing.length) warnings.push(`audio: ${missing.length} file(s) not generated yet (npm run audio:gen on the GPU PC), e.g. ${missing.slice(0, 3).join(', ')}`)
}

for (const w of warnings) console.log(`warning: ${w}`)
if (errors.length) {
  for (const e of errors) console.log(`FAIL: ${e}`)
  console.log(`${errors.length} problem(s)`)
  process.exit(1)
}
console.log(`ok: tuning values, ${missionsJson.missions.length} mission(s), ${seen.size} spec key references, ${partsJson.parts.length} parts and ${mods} hangar mods checked`)
