// D30 story mode: the level runner [LVL, OBJ, ALY, CHK, RNK, ELT]. Pure; the engine calls `storyStage` once a tick
// after the deaths, and `allyAi` for an enemy that goes for an ally. Every number is in tuning.json `story`.
import type { Ally, AllyDef, Enemy, EnemyKind, GameEvent, GameState, LevelDef, LevelState, StepDef, Tuning, Vec2, Vec3, WaveDef, WaveRun } from './types.ts'
import { rand } from './rng.ts'
import { type Nav, clampInto, route, zoneAt } from './nav.ts'

export interface StoryCtx { s: GameState; T: Tuning; ev: GameEvent[]; dt: number; wdt: number; nav: Nav | null; L: LevelDef | null; burst: Set<number> }
export interface StoryApi {
  spawn: (kind: EnemyKind, at: Vec2) => Enemy
  spawnHive: (at: Vec2) => Enemy
  queue: (def: WaveDef) => EnemyKind[]
  hurtFrame: (base: number, pos: Vec3) => void
}

/** [ALY-3] The kinds that go for allies, in the order of tuning story.allyRange and story.allyDamage. */
const GROUND_ATTACKERS: readonly EnemyKind[] = ['spore', 'stalker', 'bulwark', 'lancer', 'mortar', 'skimmer', 'weaver']
/** [OBJ-14] Kinds that hurt from range: they come out of the zone's farthest vents. */
const RANGED: readonly EnemyKind[] = ['lancer', 'mortar', 'skimmer']
const RANKS = ['S', 'A', 'B', 'C'] as const
const alive = (s: GameState, id: number) => s.enemies.some((e) => e.id === id && e.hp > 0)

export function newLevelState(L: LevelDef): LevelState {
  return {
    zone: 0, entered: false, awake: false, step: 0, stepT: 0, done: [],
    waves: { list: [], index: -1, queue: [], timer: 0, spawnTimer: 0, ids: [] },
    targets: [], allies: [], ally: -1, reached: false, charges: [], fuse: -1, hold: 0,
    sides: L.sides.map((d) => ({ id: d.id, state: 'open' as const, got: 0, ids: [], started: false })),
    retries: 0, time: 0, failed: null, checkpoints: 0,
  }
}

export const curStep = (L: LevelDef, lv: LevelState): StepDef | null => L.zones[lv.zone]?.steps[lv.step] ?? null
export const stepAlly = (lv: LevelState): Ally | null => lv.allies.find((a) => a.id === lv.ally && a.state !== 'dead' && a.state !== 'done') ?? null

function addAlly(c: StoryCtx, d: AllyDef, path: Vec2[] = []): Ally {
  const s = c.s
  const a: Ally = {
    id: s.nextId++, kind: d.kind, name: d.name, pos: { x: d.x, y: 0, z: d.z }, hp: d.hp, hpMax: d.hp,
    radius: d.radius ?? 3, speed: d.speed ?? c.T.story.escortSpeed, path: path.map((p) => ({ ...p })), pathI: 0,
    state: path.length ? 'blocked' : 'idle', minFrac: 1,
  }
  ;(s.level as LevelState).allies.push(a)
  return a
}

function startWaves(lv: LevelState, list: WaveDef[] | undefined) {
  lv.waves = { list: list ?? [], index: -1, queue: [], timer: 0, spawnTimer: 0, ids: [] }
}

/** [OBJ-1] A step begins: its allies, targets, charges and waves. */
function startStep(c: StoryCtx, api: StoryApi) {
  const L = c.L as LevelDef, lv = c.s.level as LevelState
  const st = curStep(L, lv)
  lv.stepT = 0; lv.targets = []; lv.ally = -1; lv.reached = false; lv.charges = []; lv.fuse = -1; lv.hold = 0
  startWaves(lv, [])
  if (!st) return
  c.ev.push({ type: 'step', zone: lv.zone, step: lv.step, text: st.text })
  switch (st.do) {
    case 'reach': case 'clear': startWaves(lv, st.waves); break
    case 'destroy':
      for (const t of st.targets) { const e = api.spawn('nest', t); e.tag = t.tag; lv.targets.push(e.id) }
      startWaves(lv, st.waves)
      break
    case 'defend': lv.ally = addAlly(c, st.ally).id; startWaves(lv, st.waves); break
    case 'escort': { const a = addAlly(c, st.ally, st.path); lv.ally = a.id; startWaves(lv, st.waves); break }
    case 'rescue': lv.ally = addAlly(c, st.ally).id; break // the waves come when the frame reaches the site [OBJ-6]
    case 'sabotage': lv.charges = st.charges.map((p) => ({ x: p.x, z: p.z, t: 0, planted: false })); startWaves(lv, st.waves); break
    case 'boss': { // [OBJ-8] the hive, renamed and toughened for a later level
      const h = api.spawnHive(st)
      if (st.name) h.elite = st.name
      if (st.hpMul) { h.hp *= st.hpMul; h.hpMax = h.hp }
      lv.targets.push(h.id)
      break
    }
  }
}

/** [OBJ-2] Waves: each starts when the last is dead, or `next` seconds after it started; they spawn at the zone's vents. */
function waveStage(c: StoryCtx, api: StoryApi) {
  const { s, T } = c
  const lv = s.level as LevelState
  const L = c.L as LevelDef
  const w: WaveRun = lv.waves
  w.timer += c.wdt
  const cur = w.index >= 0 ? w.list[w.index] : null
  const curDead = w.queue.length === 0 && w.ids.every((id) => !alive(s, id))
  if (w.index < w.list.length - 1 && (w.index < 0 || curDead || (cur?.next !== undefined && w.timer >= cur.next))) {
    w.index++
    const def = w.list[w.index]
    // [OBJ-2] the level data gives each wave's mix; story.countMul scales every count (the balance knob, SIM-3)
    w.queue = api.queue(Object.fromEntries(Object.entries(def).map(([k, v]) => [k, typeof v === 'number' && k !== 'next' && k !== 'allyShare' ? Math.round(v * T.story.countMul * (L.waveMul ?? 1)) : v])) as unknown as WaveDef)
    w.timer = 0
    w.spawnTimer = 0
    if (def.elite) { // [ELT-1]
      const e = api.spawn(def.elite.kind, pickVent(c, w.index, def.elite.kind))
      e.hp *= T.story.eliteHp; e.hpMax = e.hp; e.radius *= T.story.eliteRadius
      if (c.nav) clampInto(c.nav, e.pos, e.radius) // its larger body stays on the ground (INV-2)
      e.elite = def.elite.name
      w.ids.push(e.id)
      c.ev.push({ type: 'elite', id: e.id, name: def.elite.name, kind: def.elite.kind })
    }
  }
  if (w.queue.length === 0) return
  w.spawnTimer -= c.wdt
  const zone = L.zones[lv.zone]
  if (!zone || zone.vents.length === 0) { w.queue = []; return }
  const ally = stepAlly(lv)
  const def = w.list[w.index]
  while (w.queue.length && w.spawnTimer <= 0 && s.enemies.length < T.caps.enemies) {
    const kind = w.queue.shift() as EnemyKind
    const e = api.spawn(kind, pickVent(c, w.ids.length, kind))
    if (ally && (def.allyShare ?? 0) > 0 && GROUND_ATTACKERS.includes(kind) && rand(s) < (def.allyShare ?? 0)) e.allyTarget = ally.id // [ALY-3]
    w.ids.push(e.id)
    w.spawnTimer += T.mission.spawnInterval
  }
  if (w.queue.length && w.spawnTimer < 0) w.spawnTimer = 0
}

/** [OBJ-2, OBJ-14] The zone's vents at least story.ventMin from the frame (story.rangedVentMin for a kind that hurts
 * from range), taken in turn; if none is that far, the farthest half of them. */
function pickVent(c: StoryCtx, n: number, kind: EnemyKind): Vec2 {
  const lv = c.s.level as LevelState
  const zone = (c.L as LevelDef).zones[lv.zone]
  const f = c.s.frame
  const dist = (v: Vec2) => Math.hypot(v.x - f.pos.x, v.z - f.pos.z)
  const min = RANGED.includes(kind) ? c.T.story.rangedVentMin : c.T.story.ventMin
  const far = zone.vents.filter((v) => dist(v) >= min)
  const vs = far.length ? far : [...zone.vents].sort((a, b) => dist(b) - dist(a)).slice(0, Math.max(1, Math.ceil(zone.vents.length / 2)))
  return vs[n % vs.length]
}

const wavesDone = (s: GameState, w: WaveRun) => w.index >= w.list.length - 1 && w.queue.length === 0 && w.ids.every((id) => !alive(s, id))

/** [OBJ-3..8] One tick of the step; true when it is done. */
function stepTick(c: StoryCtx, api: StoryApi, st: StepDef): boolean {
  const { s, T } = c
  const lv = s.level as LevelState
  const f = s.frame
  const near = (x: number, z: number, r: number) => Math.hypot(f.pos.x - x, f.pos.z - z) <= r
  switch (st.do) {
    case 'reach': return near(st.x, st.z, st.r)
    case 'clear': return wavesDone(s, lv.waves)
    case 'destroy': lv.targets = lv.targets.filter((id) => alive(s, id)); return lv.targets.length === 0
    case 'defend': return stepAlly(lv) !== null && lv.stepT >= st.sec
    case 'escort': {
      const a = stepAlly(lv)
      if (!a) return false
      escortMove(c, a)
      if (a.pathI >= a.path.length) { a.state = 'done'; return true }
      return false
    }
    case 'rescue': {
      if (!lv.reached) {
        if (near(st.x, st.z, st.r)) { lv.reached = true; startWaves(lv, st.waves) }
        return false
      }
      lv.hold += c.wdt
      if (lv.hold >= st.holdSec) { const a = stepAlly(lv); if (a) a.state = 'done'; return true }
      return false
    }
    case 'sabotage': {
      for (let i = 0; i < lv.charges.length; i++) {
        const ch = lv.charges[i]
        if (ch.planted || !near(ch.x, ch.z, T.story.plantRange)) continue
        ch.t += c.wdt
        if (ch.t >= st.plantSec) { ch.planted = true; c.ev.push({ type: 'planted', index: i, pos: { x: ch.x, y: 0, z: ch.z } }) }
      }
      if (lv.fuse < 0 && lv.charges.every((ch) => ch.planted)) lv.fuse = st.fuseSec
      if (lv.fuse >= 0) {
        lv.fuse -= c.wdt
        if (lv.fuse <= 0) { blast(c, api, st); return true }
      }
      return false
    }
    case 'boss': return lv.stepT > 0.5 && !s.enemies.some((e) => e.kind === 'hive' && e.hp > 0)
  }
}

/** [OBJ-7] The charges go off: every enemy in the zone dies; a frame outside the exit takes blastFrac of its armour. */
function blast(c: StoryCtx, api: StoryApi, st: Extract<StepDef, { do: 'sabotage' }>) {
  const { s, T } = c
  const lv = s.level as LevelState
  const n = lv.charges.length || 1
  const pos: Vec3 = { x: lv.charges.reduce((a, ch) => a + ch.x, 0) / n, y: 0, z: lv.charges.reduce((a, ch) => a + ch.z, 0) / n }
  c.ev.push({ type: 'blast', pos, radius: 30 })
  const zone = lv.zone
  for (const e of s.enemies) {
    if (e.kind === 'hive' || e.parent !== undefined) continue
    if (c.nav && zoneAt(c.nav, e.pos.x, e.pos.z) !== zone) continue
    e.hp = 0
  }
  const f = s.frame
  if (Math.hypot(f.pos.x - st.exit.x, f.pos.z - st.exit.z) > st.exit.r) api.hurtFrame(T.frame.hpMax * T.story.blastFrac, { x: f.pos.x, y: 1, z: f.pos.z })
}

/** [OBJ-5] An escort moves along its path; it stops while an enemy is within escortThreat or the frame is past escortWait. */
function escortMove(c: StoryCtx, a: Ally) {
  const { s, T } = c
  const f = s.frame
  const threat = s.enemies.some((e) => e.hp > 0 && e.mode !== 'emerge' && e.parent === undefined && Math.hypot(e.pos.x - a.pos.x, e.pos.z - a.pos.z) <= T.story.escortThreat)
  const far = Math.hypot(f.pos.x - a.pos.x, f.pos.z - a.pos.z) > T.story.escortWait
  if (threat || far) { a.state = 'blocked'; return }
  a.state = 'moving'
  let step = a.speed * c.wdt
  while (step > 0 && a.pathI < a.path.length) {
    const p = a.path[a.pathI]
    const dx = p.x - a.pos.x, dz = p.z - a.pos.z
    const d = Math.hypot(dx, dz)
    if (d <= step) { a.pos.x = p.x; a.pos.z = p.z; step -= d; a.pathI++ } else { a.pos.x += (dx / d) * step; a.pos.z += (dz / d) * step; step = 0 }
  }
}

/** [ALY-3] An enemy that goes for an ally: walks to it (routed) and strikes it on a timer from its kind's range. */
export function allyAi(c: StoryCtx, e: Enemy, a: Ally, move: (v: { x: number; z: number }) => void, speed: number) {
  const { T } = c
  const S = T.story
  const k = GROUND_ATTACKERS.indexOf(e.kind)
  const range = k >= 0 ? S.allyRange[k] : 2
  const dx = a.pos.x - e.pos.x, dz = a.pos.z - e.pos.z
  const d = Math.hypot(dx, dz) - a.radius - e.radius
  let tx = a.pos.x, tz = a.pos.z
  if (c.nav) { const r = route(c.nav, e.pos, a.pos, e.radius); if (r && !r.direct) { tx = r.x; tz = r.z } }
  e.facing = Math.atan2(a.pos.x - e.pos.x, a.pos.z - e.pos.z)
  if (d > range) {
    const mx = tx - e.pos.x, mz = tz - e.pos.z, ml = Math.hypot(mx, mz) || 1
    move({ x: (mx / ml) * speed, z: (mz / ml) * speed })
    return
  }
  e.attackIn -= c.wdt
  if (e.attackIn > 0) return
  e.attackIn = S.allyEvery
  const dmg = k >= 0 ? S.allyDamage[k] : 3
  hurtAlly(c, a, dmg)
  if (range > 6) c.ev.push({ type: 'shot', id: e.id, from: { x: e.pos.x, y: e.pos.y + e.radius, z: e.pos.z }, to: { x: a.pos.x, y: 1.5, z: a.pos.z } })
  if (e.kind === 'spore') { e.hp = 0; c.burst.add(e.id); c.ev.push({ type: 'burst', id: e.id, pos: { x: e.pos.x, y: e.radius, z: e.pos.z } }) }
}

export function hurtAlly(c: StoryCtx, a: Ally, dmg: number) {
  const lv = c.s.level as LevelState
  a.hp = Math.max(0, a.hp - dmg)
  a.minFrac = Math.min(a.minFrac, a.hp / a.hpMax)
  c.ev.push({ type: 'allyHit', id: a.id, hpAfter: a.hp, pos: { ...a.pos, y: 1.5 } })
  if (a.hp <= 0 && a.state !== 'dead') {
    a.state = 'dead'
    c.ev.push({ type: 'allyDown', id: a.id, pos: { ...a.pos } })
    if (lv.ally === a.id) lv.failed = `${a.name} was destroyed`
  }
}

/** [OBJ-9] Side objectives that run during play. */
function sideStage(c: StoryCtx, api: StoryApi) {
  const { s, T } = c
  const L = c.L as LevelDef, lv = s.level as LevelState
  const f = s.frame
  L.sides.forEach((d, i) => {
    const sd = lv.sides[i]
    if (sd.state !== 'open') return
    if (d.do === 'destroy') {
      const zi = L.zones.findIndex((z) => z.id === d.zone)
      if (!sd.started && lv.zone === zi && lv.entered) {
        sd.started = true
        for (const t of d.targets) { const e = api.spawn('nest', t); e.tag = t.tag; e.side = d.id; sd.ids.push(e.id) }
      }
      if (sd.started) { sd.got = sd.ids.filter((id) => !alive(s, id)).length; if (sd.got >= sd.ids.length) done(c, i) }
    } else if (d.do === 'rescue') {
      if (Math.hypot(f.pos.x - d.x, f.pos.z - d.z) <= d.r) { sd.got += c.wdt; if (sd.got >= d.holdSec) done(c, i) }
    } else if (d.do === 'collect') {
      d.items.forEach((it, k) => { if (!sd.ids.includes(k) && Math.hypot(f.pos.x - it.x, f.pos.z - it.z) <= T.story.pickupRange) sd.ids.push(k) })
      sd.got = sd.ids.length
      if (sd.got >= d.items.length) done(c, i)
    }
  })
}

function done(c: StoryCtx, i: number) {
  const lv = c.s.level as LevelState
  lv.sides[i].state = 'done'
  c.ev.push({ type: 'sideDone', id: lv.sides[i].id })
}

/** [OBJ-9] The sides judged at the end: par time, armour, allies, no retry. */
function judgeSides(c: StoryCtx) {
  const { s, T } = c
  const L = c.L as LevelDef, lv = s.level as LevelState
  L.sides.forEach((d, i) => {
    const sd = lv.sides[i]
    if (sd.state !== 'open') return
    let ok: boolean | null = null
    if (d.do === 'par') ok = lv.time <= d.sec
    else if (d.do === 'armour') ok = s.frame.hp / T.frame.hpMax >= d.frac
    else if (d.do === 'allies') ok = lv.allies.length > 0 && lv.allies.every((a) => a.minFrac >= d.frac)
    else if (d.do === 'noRetry') ok = lv.retries === 0
    else ok = false
    if (ok) done(c, i)
    else { sd.state = 'failed'; c.ev.push({ type: 'sideFailed', id: sd.id }) }
  })
}

/** [LVL-4, CHK-1] Zone flow: steps run once the frame is in the zone; a finished zone opens its gates and saves. */
export function storyStage(c: StoryCtx, api: StoryApi) {
  const { s } = c
  const L = c.L as LevelDef, lv = s.level as LevelState
  if (s.status !== 'playing') return
  lv.time += c.dt
  if (!lv.entered) {
    const zi = c.nav ? zoneAt(c.nav, s.frame.pos.x, s.frame.pos.z) : lv.zone
    if (zi === lv.zone) { lv.entered = true; lv.step = 0; startStep(c, api) }
  }
  // [OBJ-14] the level sleeps until the pilot moves story.wakeDist from the start or uses a weapon (or story.wakeSec
  // passes): no wave spawns and no side target is planted, so the first seconds are the pilot's own
  if (lv.awake === false) {
    const st0 = L.start
    const moved = Math.hypot(s.frame.pos.x - st0.x, s.frame.pos.z - st0.z) >= c.T.story.wakeDist
    const used = s.stats.shots + s.stats.swings + s.stats.beams + s.stats.missiles > 0
    if (moved || used || lv.time >= c.T.story.wakeSec) { lv.awake = true; c.ev.push({ type: 'wake' }) }
  }
  const awake = lv.awake !== false
  if (awake) sideStage(c, api)
  eliteStage(c, api)
  if (lv.entered && awake) {
    waveStage(c, api)
    lv.stepT += c.wdt
    const st = curStep(L, lv)
    if (st && st.limit !== undefined && lv.stepT > st.limit && !lv.failed) lv.failed = st.failText ?? 'Out of time' // [OBJ-11]
    if (st && !lv.failed && stepTick(c, api, st)) {
      lv.step++
      if (lv.step < L.zones[lv.zone].steps.length) {
        startStep(c, api)
        if (curStep(L, lv)?.checkpoint) { lv.checkpoints++; c.ev.push({ type: 'checkpoint', why: 'step' }) } // [CHK-3]
      } else finishZone(c)
    }
  }
  allyPush(c)
  if (lv.failed && s.status === 'playing') { s.status = 'lost'; c.ev.push({ type: 'missionFailed' }) }
}

/** [ELT-2] At half health a named elite (not a boss) rages: it moves faster from then on and calls a pack of Spores
 * out of the ground around it. */
function eliteStage(c: StoryCtx, api: StoryApi) {
  const { s, T } = c
  for (const e of [...s.enemies]) {
    if (!e.elite || e.raged || e.kind === 'hive' || e.hp <= 0 || e.hp > e.hpMax * T.story.eliteRageAt) continue
    e.raged = true
    c.ev.push({ type: 'eliteRage', id: e.id, name: e.elite, pos: { ...e.pos } })
    for (let i = 0; i < T.story.eliteCall && s.enemies.length < T.caps.enemies; i++) {
      const a = (i / T.story.eliteCall) * Math.PI * 2 + rand(s) * 0.6
      const p = { x: e.pos.x + Math.cos(a) * (e.radius + 4), z: e.pos.z + Math.sin(a) * (e.radius + 4) }
      if (c.nav) clampInto(c.nav, p, 1)
      const w = s.level?.waves
      const sp = api.spawn('spore', p)
      if (w) w.ids.push(sp.id) // the wave is not done until the pack is dead
    }
  }
}

function finishZone(c: StoryCtx) {
  const { s } = c
  const L = c.L as LevelDef, lv = s.level as LevelState
  const z = L.zones[lv.zone]
  lv.done.push(z.id)
  lv.checkpoints++
  c.ev.push({ type: 'zoneDone', zone: lv.zone, id: z.id })
  L.links.forEach((k, i) => { if (k.gate === z.id) c.ev.push({ type: 'gate', link: i }) })
  lv.zone++
  lv.entered = false
  lv.step = 0
  startWaves(lv, [])
  lv.ally = -1; lv.targets = []; lv.charges = []; lv.fuse = -1
  if (lv.zone >= L.zones.length) { // [LVL-5] the level is won
    judgeSides(c)
    s.status = 'won'
    c.ev.push({ type: 'missionComplete' })
  }
}

/** [ALY-1] Allies are solid: the frame and the swarm are pushed out of them. */
function allyPush(c: StoryCtx) {
  const { s, T } = c
  const lv = s.level as LevelState
  for (const a of lv.allies) {
    if (a.state === 'dead' || a.state === 'done') continue
    const push = (p: Vec3, r: number) => {
      const dx = p.x - a.pos.x, dz = p.z - a.pos.z
      const d = Math.hypot(dx, dz), min = a.radius + r
      if (d >= min || p.y > 4) return
      if (d < 1e-6) p.x = a.pos.x + min
      else { p.x = a.pos.x + (dx / d) * min; p.z = a.pos.z + (dz / d) * min }
      if (c.nav) clampInto(c.nav, p, r)
    }
    push(s.frame.pos, T.frame.radius)
    for (const e of s.enemies) if (e.parent === undefined && e.kind !== 'hive' && e.kind !== 'nest') push(e.pos, e.radius)
  }
}

/** [RNK-1] The level's rank: time against par, armour lost, sides done, retries. */
export function rankOf(s: GameState, L: LevelDef, T: Tuning): { score: number; rank: 'S' | 'A' | 'B' | 'C'; salvage: number } {
  const lv = s.level as LevelState
  const t = lv.time <= L.par ? 1 : lv.time <= L.par * 1.5 ? 0.6 : 0.25
  const hurt = Math.min(1, s.stats.damageTaken / (2 * T.frame.hpMax))
  const sides = L.sides.length ? lv.sides.filter((x) => x.state === 'done').length / L.sides.length : 1
  const score = Math.round(Math.max(0, 40 * t + 30 * (1 - hurt) + 30 * sides - 10 * lv.retries))
  const rank = score >= T.story.rankS ? 'S' : score >= T.story.rankA ? 'A' : score >= T.story.rankB ? 'B' : 'C'
  const sideSalvage = L.sides.reduce((n, d, i) => n + (lv.sides[i].state === 'done' ? d.reward.salvage : 0), 0)
  const salvage = s.status === 'won' ? T.story.baseSalvage + T.story.rankSalvage[RANKS.indexOf(rank)] + sideSalvage : 0
  return { score, rank, salvage }
}

/** [OBJ-10] Where the objective marker points. */
export function markerOf(s: GameState, L: LevelDef): Vec2 | null {
  const lv = s.level
  if (!lv || s.status !== 'playing') return null
  const zone = L.zones[lv.zone]
  if (!zone) return null
  if (!lv.entered) return { x: zone.shape.x, z: zone.shape.z }
  const st = curStep(L, lv)
  if (!st) return null
  const f = s.frame
  const nearest = (ids: number[] | null): Vec2 | null => {
    let best: Vec2 | null = null, bd = Infinity
    for (const e of s.enemies) {
      if (e.hp <= 0 || e.parent !== undefined || (ids && !ids.includes(e.id))) continue
      const d = Math.hypot(e.pos.x - f.pos.x, e.pos.z - f.pos.z)
      if (d < bd) { bd = d; best = { x: e.pos.x, z: e.pos.z } }
    }
    return best
  }
  const a = stepAlly(lv)
  switch (st.do) {
    case 'reach': return { x: st.x, z: st.z }
    case 'clear': return nearest(null) ?? { x: zone.shape.x, z: zone.shape.z }
    case 'destroy': case 'boss': return nearest(lv.targets)
    case 'defend': case 'escort': return a ? { x: a.pos.x, z: a.pos.z } : null
    case 'rescue': return lv.reached && a ? { x: a.pos.x, z: a.pos.z } : { x: st.x, z: st.z }
    case 'sabotage': {
      const ch = lv.charges.find((c) => !c.planted)
      return ch ? { x: ch.x, z: ch.z } : { x: st.exit.x, z: st.exit.z }
    }
  }
}

/** [OBJ-10] The step's progress line. */
export function progressOf(s: GameState, L: LevelDef): string {
  const lv = s.level
  if (!lv) return ''
  const zone = L.zones[lv.zone]
  if (!zone) return ''
  if (!lv.entered) return `MOVE TO ${zone.name.toUpperCase()}`
  const st = curStep(L, lv)
  if (!st) return ''
  const a = stepAlly(lv)
  const pct = (x: number) => `${Math.round(Math.max(0, Math.min(1, x)) * 100)}%`
  const w = lv.waves
  const left = st.limit !== undefined ? ` · ${Math.max(0, Math.ceil(st.limit - lv.stepT))} s LEFT` : ''
  return progressBody(st, lv, a, pct, w) + left
}

function progressBody(st: StepDef, lv: LevelState, a: Ally | null, pct: (x: number) => string, w: WaveRun): string {
  switch (st.do) {
    case 'reach': return ''
    case 'clear': return w.list.length ? `WAVE ${Math.max(1, w.index + 1)} / ${w.list.length}` : ''
    case 'destroy': { const n = st.targets.length; return `${n - lv.targets.length} / ${n}` }
    case 'defend': return `${Math.max(0, Math.ceil(st.sec - lv.stepT))} s`
    case 'escort': return a ? `${pct(a.pathI / Math.max(1, a.path.length))}${a.state === 'blocked' ? ' · HELD UP' : ''}` : ''
    case 'rescue': return lv.reached ? `LIFT IN ${Math.max(0, Math.ceil(st.holdSec - lv.hold))} s` : 'REACH THE CREW'
    case 'sabotage': {
      const n = lv.charges.filter((c) => c.planted).length
      return lv.fuse >= 0 ? `GET CLEAR · ${Math.max(0, Math.ceil(lv.fuse))} s` : `CHARGES ${n} / ${lv.charges.length}`
    }
    case 'boss': return ''
  }
}
