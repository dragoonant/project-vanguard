// The pure half of the sound (spec AUD-2, AUD-3, STORY-*): which effects an engine event plays and where, which music
// state the sortie is in, and which radio line a story beat says. Unit-tested; no Web Audio here.
import type { GameEvent } from '../../engine/types.ts'
import type { MusicState, Vec3 } from './engine.ts'

export interface Cue { id: string; at?: Vec3; gain?: number; rate?: number }
export interface CueContext {
  framePos: Vec3
  /** where an enemy is now (telegraphs carry the target point, not the attacker) */
  enemyPos(id: number): Vec3 | null
}

/** Effects for one engine event. The frame's own sounds play at the ear; the swarm's are placed in the world. */
export function cuesFor(e: GameEvent, c: CueContext): Cue[] {
  switch (e.type) {
    case 'shot': return [{ id: 'rifle-shot' }]
    case 'hit':
      if (e.target === 'frame') return [{ id: 'frame-hit', gain: Math.min(1, 0.5 + e.final / 40) }]
      if (e.source === 'gun' || e.source === 'pike') return [{ id: 'bullet-impact', at: e.pos, gain: 0.7 }]
      return []
    case 'kill':
      if (e.kind === 'hive') return []
      return e.kind === 'nest' ? [{ id: 'spore-burst', at: e.pos }, { id: 'bloom-death', at: e.pos, rate: 0.7 }] : [{ id: 'bloom-death', at: e.pos, rate: e.kind === 'spore' ? 1.25 : e.kind === 'bulwark' ? 0.75 : 1 }]
    case 'burst': return [{ id: 'spore-burst', at: e.pos }]
    case 'boltFired': return [{ id: 'acid-spit', at: e.from }]
    case 'dash': return [{ id: 'boost' }]
    case 'dodged': return [{ id: 'dodge' }]
    case 'phaseStep': return [{ id: 'phase-step' }]
    case 'slash': return [{ id: 'blade-swing', rate: e.step === 2 ? 0.85 : 1 }]
    case 'strike': return e.hits.length ? [{ id: 'blade-hit', gain: e.step === 2 || e.step === 'rush' ? 1 : 0.8, rate: e.step === 2 || e.step === 'rush' ? 0.85 : 1 }] : []
    case 'overheat': return [{ id: 'overheat' }]
    case 'lock': return e.id === null ? [] : [{ id: 'lock-on' }]
    case 'overdriveStart': return [{ id: 'overdrive' }]
    case 'overdriveBreak': return [{ id: 'break-blast' }]
    case 'beam': return [{ id: 'beam-fire', gain: 0.6 + e.charge01 * 0.4, rate: 1.1 - e.charge01 * 0.15 }]
    case 'volley': return e.count > 0 ? [{ id: 'missile-launch' }] : []
    case 'explode': return [{ id: 'missile-blast', at: e.pos }]
    case 'pike': return [{ id: 'pike-zap', at: c.framePos }]
    case 'shielded': return [{ id: 'shield' }]
    case 'blocked': return [{ id: 'shield', at: e.pos, gain: 0.45, rate: 1.3 }]
    case 'skill': return e.kind === 'storm' ? [{ id: 'break-blast', gain: 0.6, rate: 1.2 }, { id: 'blade-swing', rate: 0.7 }] : [{ id: 'boost', rate: 0.85 }]
    case 'takeoff': return [{ id: 'takeoff' }]
    case 'land': return [{ id: 'land', gain: 0.35 + e.strength * 0.65, rate: 1.1 - e.strength * 0.2 }]
    case 'telegraph': {
      const at = c.enemyPos(e.id) ?? e.at
      if (e.kind === 'hive') return e.attack === 'charge' || e.attack === 'wave' ? [{ id: 'boss-roar', at, rate: e.attack === 'wave' ? 0.85 : 1 }] : []
      return [{ id: 'bloom-call', at, rate: e.kind === 'bulwark' ? 0.7 : e.kind === 'stalker' ? 1.15 : 1 }]
    }
    case 'partBreak': return [{ id: e.kind === 'plate' ? 'plate-break' : 'spore-burst', at: e.pos }]
    case 'phase': return [{ id: 'boss-roar' }]
    case 'bossDown': return [{ id: 'hive-death' }, { id: 'break-blast', gain: 0.8 }]
    case 'shellLand': return [{ id: 'acid-splash', at: e.pos }]
    case 'slam': return [{ id: 'ground-slam', at: e.pos }]
    case 'stagger': return e.id === 'frame' ? [{ id: 'stagger' }] : [{ id: 'stagger', at: e.pos, gain: 0.6, rate: 1.2 }]
    case 'shieldBreak': return [{ id: 'shield-break', at: e.pos }]
    case 'spawn': return [{ id: 'spawn', at: e.pos, gain: 0.6 }]
    case 'surge': return [{ id: 'surge-alarm' }]
    default: return []
  }
}

export interface MusicInput {
  screen: 'title' | 'play' | 'pause' | 'end' | 'hub'
  status: 'playing' | 'won' | 'lost' | string
  /** the boss is on the field */
  boss: boolean
  /** a surge is out (enemies alive) */
  fighting: boolean
}

/** The music state (AUD-3): the hub theme on the title and in the hangar, battle while the swarm is out, the boss theme
 *  while the Brood Mound lives, a victory or defeat sting at the end; the hub theme in the lull before the first surge. */
export function musicFor(i: MusicInput): MusicState {
  if (i.screen === 'title' || i.screen === 'hub') return 'hub'
  if (i.status === 'won') return 'victory'
  if (i.status === 'lost') return 'defeat'
  if (i.boss) return 'boss'
  return i.fighting ? 'battle' : 'hub'
}

/** Mission start lines by mission id (STORY-2). */
export const MISSION_START: Record<string, string> = { 'm1-yard': 'm1-start', 'm3-foundry': 'm2-start', 'm2-hive': 'm3-start' }

export interface StoryContext {
  missionId: string
  /** a story level (D30): its own start, zone and win lines [STORY-5] */
  level?: boolean
  /** nests still alive after this event */
  nestsLeft: number
  hpFrac: number
}

/**
 * The radio line a story beat says (STORY-3), and whether it may be dropped when the radio is busy (a bark) or must wait
 * its turn (a beat). The comms queue rate-limits barks.
 */
export function lineFor(e: GameEvent, c: StoryContext): { id: string; bark: boolean } | null {
  switch (e.type) {
    case 'surge': return e.index === 0 ? null : { id: e.index === e.of - 1 ? 'surge-final' : 'surge-next', bark: false }
    case 'kill': return e.kind === 'nest' ? { id: c.nestsLeft === 0 ? 'nest-last' : 'nest-down', bark: c.nestsLeft !== 0 } : null
    case 'phase': return { id: e.phase === 2 ? 'boss-enrage' : 'boss-core', bark: false }
    case 'bossDown': return { id: 'boss-down', bark: false }
    case 'missionComplete': return c.level ? { id: `${c.missionId}-win`, bark: false } : c.missionId === 'm2-hive' ? null : { id: 'win', bark: false }
    case 'zoneDone': return c.level ? { id: `${c.missionId}-${e.id}`, bark: false } : null // [STORY-5] the next zone's brief
    // [STY-6] in a story level the reactive radio (client/radio.ts) answers these by name; elsewhere the generic lines
    case 'elite': return c.level ? null : { id: 'story-elite', bark: false }
    case 'allyHit': return c.level ? null : { id: 'story-ally-hit', bark: true }
    case 'allyDown': return c.level ? null : { id: 'story-ally-down', bark: false }
    case 'sideDone': return c.level ? null : { id: 'story-side', bark: true }
    case 'missionFailed': return { id: 'fail', bark: false }
    case 'overdriveStart': return { id: 'sync-overdrive', bark: true }
    case 'overheat': return { id: 'sync-overheat', bark: true }
    case 'stagger': return e.id === 'frame' ? { id: 'sync-stagger', bark: true } : null
    default: return null
  }
}
