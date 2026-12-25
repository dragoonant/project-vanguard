// The Sync, phase 2 (spec STY-6..9, D32): the radio in a story level answers what happens. An ally under fire and an
// ally lost, by name; a side objective done or missed; an elite seen and an elite killed, by name; low armour, a
// checkpoint retry, a zone cleared fast; and in levels 7-10 Dax breaking in on the program band.
// At most one of these lines every 8 s, and none starts during a boss's warning (one already playing is cut).
// Pure: the clock is passed in and the radio is reached through two callbacks, so the unit tests can drive it.
import type { GameEvent } from '../engine/types.ts'
import storyJson from '../data/story.json' with { type: 'json' }

export interface RadioLine { id: string; who: string; text: string }
type Radio = {
  allyHit: Record<string, RadioLine>; allyDown: Record<string, RadioLine>
  eliteSeen: Record<string, RadioLine>; eliteDown: Record<string, RadioLine>
  sideDone: RadioLine[]; sideMissed: RadioLine[]; retry: RadioLine[]; fastZone: RadioLine[]; armour: RadioLine[]
  dax: Record<string, RadioLine[]>
}
export const RADIO = (storyJson as unknown as { radio: Radio }).radio

/** [STY-7] the shortest gap between two reactive lines */
export const GAP_MS = 8000
/** [STY-7] a boss's warning holds the radio this long past the tell's own seconds */
export const TELL_PAD_MS = 600
/** [STY-6] an ally is "under fire" the first time it drops below this share of its armour */
export const ALLY_HIT_SHARE = 0.5
/** [STY-6] a zone is "cleared fast" when it took under this share of its slice of the level's par */
export const FAST_SHARE = 0.45
/** [STY-6] Dax's first break-in comes this long into the level */
export const DAX_FIRST_S = 20

/** How long a line may wait for the radio before it is dropped (ms), and which wins when two wait. */
const KINDS = {
  allyDown: { prio: 4, wait: 10000 }, retry: { prio: 4, wait: 10000 }, armour: { prio: 3, wait: 8000 },
  eliteDown: { prio: 3, wait: 8000 }, dax: { prio: 3, wait: 30000 }, eliteSeen: { prio: 2, wait: 6000 },
  allyHit: { prio: 2, wait: 4000 }, sideDone: { prio: 1, wait: 8000 }, sideMissed: { prio: 1, wait: 8000 },
  fastZone: { prio: 1, wait: 12000 },
} as const
export type RadioKind = keyof typeof KINDS

/** What the radio reads of the level when an event comes in. */
export interface RadioCtx {
  levelId: string
  /** level seconds so far */
  time: number
  par: number
  zones: number
  /** the allies' names and armour, by id */
  allies: { id: number; name: string; hpMax: number }[]
  /** the enemy kinds that are bosses (their warnings hold the radio) */
  bossKinds?: string[]
}

export interface Pending { kind: RadioKind; line: RadioLine; until: number }

export class ReactiveRadio {
  /** when the last reactive line started (ms) */
  last = -Infinity
  /** a boss's warning holds the radio until then (ms) */
  holdUntil = -Infinity
  pending: Pending | null = null
  /** the reactive line now on the radio, if any */
  playing: string | null = null
  /** ids said, newest last (tests) */
  readonly said: string[] = []
  /** when each was said (ms) */
  readonly at: number[] = []
  private hit = new Set<string>()
  private elites = new Map<number, string>()
  private turn: Record<string, number> = {}
  private zoneT = 0
  private dax = 0
  private armourSaid = false

  constructor(private say: (id: string) => void, private busy: () => boolean, private cut: (id: string) => void = () => {}) {}

  /** A fresh level (or a fresh run of one). */
  reset(time = 0): void {
    this.last = -Infinity; this.holdUntil = -Infinity; this.pending = null; this.playing = null
    this.hit.clear(); this.elites.clear(); this.turn = {}; this.zoneT = time; this.dax = 0; this.armourSaid = false
  }

  /** Offer a line; the more important one waits if two compete. */
  offer(kind: RadioKind, line: RadioLine | undefined, now: number): void {
    if (!line) return
    const k = KINDS[kind]
    if (this.pending && this.pending.until > now && KINDS[this.pending.kind].prio > k.prio) return
    this.pending = { kind, line, until: now + k.wait }
  }

  /** Lines that take turns: each call gives the next one. */
  private next(kind: 'sideDone' | 'sideMissed' | 'retry' | 'fastZone' | 'armour'): RadioLine | undefined {
    const set = RADIO[kind]
    const i = this.turn[kind] ?? 0
    this.turn[kind] = i + 1
    return set[i % set.length]
  }

  /** [STY-6] Read one engine event. */
  event(e: GameEvent, c: RadioCtx, now: number): void {
    switch (e.type) {
      case 'telegraph': // [STY-7] a boss's warning: nothing reactive starts over it, and one playing is cut
        if ((c.bossKinds ?? ['hive']).includes(e.kind)) {
          this.holdUntil = Math.max(this.holdUntil, now + e.sec * 1000 + TELL_PAD_MS)
          if (this.playing) { this.cut(this.playing); this.playing = null }
        }
        return
      case 'phase':
        this.holdUntil = Math.max(this.holdUntil, now + 3000)
        return
      case 'allyHit': {
        const a = c.allies.find((x) => x.id === e.id)
        if (!a || this.hit.has(a.name) || e.hpAfter > ALLY_HIT_SHARE * a.hpMax) return
        this.hit.add(a.name)
        this.offer('allyHit', RADIO.allyHit[a.name], now)
        return
      }
      case 'allyDown': {
        const a = c.allies.find((x) => x.id === e.id)
        if (a) this.offer('allyDown', RADIO.allyDown[a.name], now)
        return
      }
      case 'elite':
        this.elites.set(e.id, e.name)
        this.offer('eliteSeen', RADIO.eliteSeen[e.name], now)
        return
      case 'kill': {
        const name = this.elites.get(e.id)
        if (name === undefined) return
        this.elites.delete(e.id)
        this.offer('eliteDown', RADIO.eliteDown[name], now)
        return
      }
      case 'sideDone': this.offer('sideDone', this.next('sideDone'), now); return
      case 'sideFailed': this.offer('sideMissed', this.next('sideMissed'), now); return
      case 'zoneDone': {
        const took = c.time - this.zoneT
        this.zoneT = c.time
        const last = e.zone >= c.zones - 1
        if (!last && took < FAST_SHARE * (c.par / Math.max(1, c.zones))) this.offer('fastZone', this.next('fastZone'), now)
        if (this.dax === 1) this.daxLine(c, now) // Dax's second break-in follows the first zone done
        return
      }
      default: return
    }
  }

  /** [STY-6] The frame fell to low armour (once a run). */
  lowArmour(now: number): void {
    if (this.armourSaid) return
    this.armourSaid = true
    this.offer('armour', this.next('armour'), now)
  }

  /** [STY-6] The pilot pressed RETRY FROM CHECKPOINT. */
  retried(time: number, now: number): void {
    this.pending = null; this.playing = null; this.zoneT = time; this.armourSaid = false; this.hit.clear()
    this.offer('retry', this.next('retry'), now)
  }

  private daxLine(c: RadioCtx, now: number): void {
    const lines = RADIO.dax[c.levelId]
    if (!lines || this.dax >= lines.length) return
    this.offer('dax', lines[this.dax], now)
    this.dax++
  }

  /** Each frame: Dax's first break-in, and the waiting line if the radio is free. */
  tick(c: RadioCtx | null, now: number): void {
    if (c && this.dax === 0 && c.time >= DAX_FIRST_S) this.daxLine(c, now)
    const p = this.pending
    if (!p) return
    if (now > p.until) { this.pending = null; return }
    if (now < this.last + GAP_MS || now < this.holdUntil || this.busy()) return
    this.pending = null
    this.last = now
    this.playing = p.line.id
    this.said.push(p.line.id)
    this.at.push(now)
    this.say(p.line.id)
  }
}
