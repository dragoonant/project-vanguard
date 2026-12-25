// Validates src/data/*.json and checks the spec's `group.key` references. node --experimental-strip-types tools/validate-data.ts
import { readFileSync } from 'node:fs'
import tuning from '../src/data/tuning.json' with { type: 'json' }
import missionsJson from '../src/data/missions.json' with { type: 'json' }
import partsJson from '../src/data/parts.json' with { type: 'json' }
import audioJson from '../src/data/audio.json' with { type: 'json' }
import levelsJson from '../src/data/levels.json' with { type: 'json' }
import storyJson from '../src/data/story.json' with { type: 'json' }
import { buildNav, depth, inner } from '../src/engine/nav.ts'
import type { LevelDef } from '../src/engine/types.ts'
import { ENEMY_KINDS } from '../src/engine/types.ts'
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
    if (Array.isArray(vv) && vv.every((x) => (ENEMY_KINDS as readonly unknown[]).includes(x))) continue // [HIV-6] the phase escorts
    fail(`tuning.${k}.${kk}: expected a finite number, an array of finite numbers or of enemy kinds, got ${JSON.stringify(vv)}`)
  }
}
// [OBJ-16] a level's own tuning: known groups and keys only, each the same kind of value as the base
for (const L of (levelsJson as unknown as { levels: { id: string; tuning?: Record<string, Record<string, unknown>> }[] }).levels) {
  for (const [g, over] of Object.entries(L.tuning ?? {})) {
    const base = t[g] as Record<string, unknown> | undefined
    if (!base || typeof base !== 'object') { fail(`${L.id}.tuning.${g}: no such tuning group`); continue }
    for (const [kk, vv] of Object.entries(over)) {
      if (!(kk in base)) fail(`${L.id}.tuning.${g}.${kk}: no such tuning key`)
      else if (Array.isArray(base[kk]) !== Array.isArray(vv) || (!Array.isArray(vv) && !isNum(vv))) fail(`${L.id}.tuning.${g}.${kk}: not the same kind of value as the base (${JSON.stringify(vv)})`)
    }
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

// --- D30 story levels [LVL-1..3]: ids, links, every point on its zone's ground, pillars clear of walls and points
const levels = levelsJson.levels as unknown as LevelDef[]
const partIds = new Set(partsJson.parts.map((p) => p.id))
const levelSeen = new Set<string>()
for (const L of levels) {
  const at = (w: string) => `levels ${L.id}: ${w}`
  if (levelSeen.has(L.id)) fail(at('duplicate id')); levelSeen.add(L.id)
  if (missionsJson.missions.some((m) => m.id === L.id)) fail(at('clashes with a mission id'))
  const zid = new Set(L.zones.map((z) => z.id))
  if (zid.size !== L.zones.length) fail(at('duplicate zone id'))
  const nav = buildNav(L, L.zones.map((z) => z.id))
  const zonePiece = (id: string) => nav.pieces.find((pc) => pc.zone === L.zones.findIndex((z) => z.id === id))!
  const inZone = (id: string, x: number, z: number, m: number) => inner(zonePiece(id), x, z, m) >= 0
  if (!inZone(L.zones[0].id, L.start.x, L.start.z, 4)) fail(at('start is not 4 m inside the first zone'))
  for (const k of L.links) {
    if (!zid.has(k.a) || !zid.has(k.b)) { fail(at(`link ${k.a}-${k.b} names a missing zone`)); continue }
    if (k.gate && !zid.has(k.gate)) fail(at(`link ${k.a}-${k.b} gate ${k.gate} is not a zone`))
    if (!inZone(k.a, k.from.x, k.from.z, 3)) fail(at(`link ${k.a}-${k.b} does not start 3 m inside ${k.a}`))
    if (!inZone(k.b, k.to.x, k.to.z, 3)) fail(at(`link ${k.a}-${k.b} does not end 3 m inside ${k.b}`))
    if (!(k.w >= 10)) fail(at(`link ${k.a}-${k.b} narrower than 10 m`))
  }
  for (let i = 0; i + 1 < L.zones.length; i++) if (!L.links.some((k) => k.a === L.zones[i].id && k.b === L.zones[i + 1].id && k.gate === L.zones[i].id)) fail(at(`no gated link from ${L.zones[i].id} to ${L.zones[i + 1].id}`))
  for (const z of L.zones) {
    const zw = (w: string) => at(`${z.id}: ${w}`)
    if (z.steps.length === 0) fail(zw('no steps'))
    if (z.vents.length === 0) fail(zw('no vents'))
    for (const p of z.pillars) if (!inZone(z.id, p.x, p.z, p.r + 8)) fail(zw(`pillar at ${p.x},${p.z} is within 8 m of the wall`))
    const bossZone = z.steps.some((st) => st.do === 'boss')
    if (bossZone) for (const p of z.pillars) if (!inZone(z.id, p.x, p.z, p.r + 2 * tuning.hive.radius + 1)) fail(zw(`pillar at ${p.x},${p.z} leaves the boss no room to pass the wall`))
    const pts: [string, number, number][] = []
    for (const v of z.vents) pts.push(['vent', v.x, v.z])
    for (const st of z.steps) {
      if ('x' in st) pts.push([st.do, st.x, st.z])
      if ('targets' in st) for (const t of st.targets) pts.push(['target', t.x, t.z])
      if ('charges' in st) for (const c of st.charges) pts.push(['charge', c.x, c.z])
      if ('ally' in st) pts.push(['ally', st.ally.x, st.ally.z])
      if ('exit' in st) pts.push(['exit', st.exit.x, st.exit.z])
      if ('path' in st) for (const p of st.path) if (depth(nav, p.x, p.z, 3) < 0) fail(zw(`escort path point ${p.x},${p.z} is off the ground`))
      if ('waves' in st && st.waves) for (const w of st.waves) for (const [k, v] of Object.entries(w)) if (typeof v === 'number' && k !== 'next' && k !== 'allyShare' && !(v >= 0)) fail(zw(`wave ${k} ${v}`))
    }
    for (const [what, x, zz] of pts) {
      if (!inZone(z.id, x, zz, 2.5)) fail(zw(`${what} at ${x},${zz} is not 2.5 m inside the zone`))
      for (const p of z.pillars) if (Math.hypot(x - p.x, zz - p.z) < p.r + 3.5) fail(zw(`${what} at ${x},${zz} is inside pillar ${p.x},${p.z}`))
    }
  }
  const sideIds = new Set<string>()
  for (const sd of L.sides) {
    if (sideIds.has(sd.id)) fail(at(`duplicate side ${sd.id}`)); sideIds.add(sd.id)
    if (sd.reward.part && !partIds.has(sd.reward.part)) fail(at(`side ${sd.id} rewards an unknown part ${sd.reward.part}`))
    if ('zone' in sd && !zid.has(sd.zone)) fail(at(`side ${sd.id} names a missing zone`))
    if (sd.do === 'collect') for (const it of sd.items) if (depth(nav, it.x, it.z, 2) < 0) fail(at(`side ${sd.id} item ${it.x},${it.z} is off the ground`))
    if (sd.do === 'destroy') { // a side's nests stand in their zone, clear of its pillars (a nest cannot be pushed out of one)
      const z = L.zones.find((q) => q.id === sd.zone)
      if (z) for (const t of sd.targets) {
        if (!inZone(z.id, t.x, t.z, 2.5)) fail(at(`side ${sd.id} target ${t.x},${t.z} is not 2.5 m inside ${z.id}`))
        for (const p of z.pillars) if (Math.hypot(t.x - p.x, t.z - p.z) < p.r + tuning.nest.radius + 1) fail(at(`side ${sd.id} target ${t.x},${t.z} is inside pillar ${p.x},${p.z}`))
      }
    }
  }
}

// [STY-1, STY-3, STY-5] the briefing and debrief script: its speakers, portraits, flags and voices
{
  type Line = { id: string; who: string; text: string; if?: { flag?: string; side?: string } }
  const st = storyJson as unknown as { speakers: Record<string, { portrait: string; voice: { ref: string } }>; flags: Record<string, { level: string; side: string }>; briefings: Record<string, Line[]>; debriefs: Record<string, Line[]> }
  const voices = new Map((audioJson.voice as { id: string; speaker?: string; text: string; clone?: string }[]).map((v) => [v.id, v]))
  for (const [who, sp] of Object.entries(st.speakers)) {
    if (sp.portrait && !existsSync(new URL(`../public/${sp.portrait}`, import.meta.url))) fail(`story: ${who}'s portrait ${sp.portrait} is missing`)
    if (!voices.has(sp.voice.ref)) fail(`story: ${who}'s reference take ${sp.voice.ref} is not in audio.json`)
  }
  const lvById = new Map(levels.map((l) => [l.id, l]))
  for (const [name, f] of Object.entries(st.flags)) {
    const L = lvById.get(f.level)
    if (!L) fail(`story flag ${name}: no level ${f.level}`)
    else if (!L.sides.some((x) => x.id === f.side)) fail(`story flag ${name}: ${f.level} has no side ${f.side}`)
  }
  const ids = new Set<string>()
  for (const [kind, book] of [['briefing', st.briefings], ['debrief', st.debriefs]] as const) {
    for (const L of levels) if (!book[L.id]?.length) fail(`story: level ${L.id} has no ${kind}`)
    for (const [lid, lines] of Object.entries(book)) {
      const L = lvById.get(lid)
      if (!L) fail(`story ${kind}: no level ${lid}`)
      for (const l of lines) {
        if (ids.has(l.id)) fail(`story: line ${l.id} is used twice`)
        ids.add(l.id)
        if (!st.speakers[l.who]) fail(`story ${l.id}: no speaker ${l.who}`)
        if (l.if?.flag && !st.flags[l.if.flag]) fail(`story ${l.id}: no flag ${l.if.flag}`)
        if (l.if?.side && L && !L.sides.some((x) => x.id === l.if!.side)) fail(`story ${l.id}: ${lid} has no side ${l.if.side}`)
        const v = voices.get(l.id)
        if (!v) fail(`story ${l.id}: no voice entry in audio.json (run node tools/audio/story-voices.mjs)`)
        else if (v.text !== l.text || v.speaker !== l.who) fail(`story ${l.id}: audio.json's text or speaker differs from story.json (run node tools/audio/story-voices.mjs)`)
      }
    }
  }
}

// [STY-6] the reactive radio: every named ally and elite has its lines, every line a voice
{
  type L = { id: string; who: string; text: string }
  const r = (storyJson as unknown as { radio: Record<string, Record<string, L> | L[] | Record<string, L[]>>; speakers: Record<string, unknown> })
  const voices = new Map((audioJson.voice as { id: string; text: string }[]).map((v) => [v.id, v]))
  const all: L[] = []
  for (const [kind, set] of Object.entries(r.radio)) {
    if (kind === 'dax') { for (const [lid, lines] of Object.entries(set as Record<string, L[]>)) { if (!levels.some((l) => l.id === lid)) fail(`radio dax: no level ${lid}`); all.push(...lines) } }
    else all.push(...(Array.isArray(set) ? set : Object.values(set as Record<string, L>)))
  }
  for (const l of all) {
    if (!r.speakers[l.who]) fail(`radio ${l.id}: no speaker ${l.who}`)
    const v = voices.get(l.id)
    if (!v) fail(`radio ${l.id}: no voice entry in audio.json (run node tools/audio/story-voices.mjs)`)
    else if (v.text !== l.text) fail(`radio ${l.id}: audio.json's text differs from story.json`)
  }
  const named = (key: 'ally' | 'elite') => { const out = new Set<string>(); const walk = (o: unknown): void => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { const x = o as Record<string, unknown>; if (x[key] && typeof x[key] === 'object') out.add((x[key] as { name: string }).name); Object.values(x).forEach(walk) } }; walk(levels); return out }
  const rr = r.radio as unknown as Record<string, Record<string, L>>
  for (const a of named('ally')) if (!rr.allyHit[a] || !rr.allyDown[a]) fail(`radio: ally ${a} has no under-fire or lost line`)
  for (const e of named('elite')) if (!rr.eliteSeen[e] || !rr.eliteDown[e]) fail(`radio: elite ${e} has no seen or killed line`)
}

// [STY-10, STY-13] the cutscenes: a real level each, unique line ids, every line a speaker and a voice
{
  type L = { id: string; who: string; text: string; if?: { flag: string } }
  const st = storyJson as unknown as { cutscenes: { id: string; level: string; when: string; lines: L[] }[]; speakers: Record<string, unknown> }
  const voices = new Map((audioJson.voice as { id: string; text: string }[]).map((v) => [v.id, v]))
  const ids = new Set<string>()
  for (const c of st.cutscenes ?? []) {
    if (!levels.some((l) => l.id === c.level)) fail(`cutscene ${c.id}: no level ${c.level}`)
    if (c.when !== 'start' && c.when !== 'end') fail(`cutscene ${c.id}: when must be start or end`)
    for (const l of c.lines) {
      if (ids.has(l.id)) fail(`cutscene ${c.id}: line id ${l.id} twice`)
      ids.add(l.id)
      if (!st.speakers[l.who]) fail(`cutscene ${l.id}: no speaker ${l.who}`)
      const v = voices.get(l.id)
      if (!v) fail(`cutscene ${l.id}: no voice entry in audio.json (run node tools/audio/story-voices.mjs)`)
      else if (v.text !== l.text) fail(`cutscene ${l.id}: audio.json's text differs from story.json`)
    }
  }
}

for (const w of warnings) console.log(`warning: ${w}`)
if (errors.length) {
  for (const e of errors) console.log(`FAIL: ${e}`)
  console.log(`${errors.length} problem(s)`)
  process.exit(1)
}
console.log(`ok: tuning values, ${missionsJson.missions.length} mission(s), ${levels.length} level(s), ${seen.size} spec key references, ${partsJson.parts.length} parts and ${mods} hangar mods checked`)
