// The Sync, phase 1 (spec STY, D31): the briefing before each story level and the debrief over its rank screen,
// read from src/data/story.json; and the story flags a won level leaves in the campaign (who was saved, the samples
// taken) that later lines read. Pure: no DOM, so the unit tests can run it.
import storyJson from '../data/story.json' with { type: 'json' }

export interface StoryLine { id: string; who: string; text: string; if?: Cond }
export interface Cond { flag?: string; side?: string; hurt?: boolean; is?: boolean }
export interface Speaker { name: string; role: string; portrait: string }
/** What a debrief reads of the run just won. */
export interface RunFacts { sides: string[]; hurt: boolean }
type Story = {
  speakers: Record<string, Speaker>
  flags: Record<string, { level: string; side: string; text: string }>
  briefings: Record<string, StoryLine[]>
  debriefs: Record<string, StoryLine[]>
}
export const STORY = storyJson as unknown as Story

export const speaker = (who: string): Speaker => STORY.speakers[who] ?? { name: who.toUpperCase(), role: '', portrait: '' }

/** [STY-2] A line plays when its condition holds; a flag never set reads false. */
export function holds(c: Cond | undefined, flags: Record<string, boolean>, run?: RunFacts): boolean {
  if (!c) return true
  const want = c.is ?? true
  if (c.flag !== undefined) return (flags[c.flag] ?? false) === want
  if (c.side !== undefined) return (run?.sides.includes(c.side) ?? false) === want
  if (c.hurt !== undefined) return (run?.hurt ?? false) === (c.hurt === want)
  return true
}

/** [STY-1] The briefing lines for a level, in order, with the campaign's flags applied. */
export const briefing = (levelId: string, flags: Record<string, boolean>): StoryLine[] =>
  (STORY.briefings[levelId] ?? []).filter((l) => holds(l.if, flags))

/** [STY-4] The debrief lines for a won level, given what happened in the run. */
export const debrief = (levelId: string, flags: Record<string, boolean>, run: RunFacts): StoryLine[] =>
  (STORY.debriefs[levelId] ?? []).filter((l) => holds(l.if, flags, run))

/** [STY-3] A won level sets each flag it owns from the run: saved or not, taken or not. Returns the flags it set. */
export function setFlags(flags: Record<string, boolean>, levelId: string, sidesDone: string[]): string[] {
  const set: string[] = []
  for (const [name, f] of Object.entries(STORY.flags)) {
    if (f.level !== levelId) continue
    flags[name] = sidesDone.includes(f.side)
    set.push(name)
  }
  return set
}

/** [STY-4] The frame came back badly damaged: it took at least this share of full armour in the run. */
export const HURT_SHARE = 0.6

/** Which portrait slot a speaker takes: Ada keeps the right when she is in the scene; a newcomer replaces whoever
 * did not just speak. Returns the slots after the line and the side speaking. */
export function seat(slots: [string | null, string | null], who: string, prev: string | null): { slots: [string | null, string | null]; side: 0 | 1 } {
  const s: [string | null, string | null] = [slots[0], slots[1]]
  const at = s.indexOf(who)
  if (at >= 0) return { slots: s, side: at as 0 | 1 }
  let side: 0 | 1
  if (who === 'ada') side = 1
  else if (s[0] === null) side = 0
  else if (s[1] === null && s[0] !== 'ada' && s[0] === prev) side = 1
  else if (s[1] === 'ada') side = 0
  else side = s[0] === prev ? 1 : 0
  s[side] = who
  return { slots: s, side }
}

/** [STY-10] A cutscene: played at a level's start or after its win. */
export interface Cutscene { id: string; level: string; when: 'start' | 'end'; card: string; lines: StoryLine[] }
export const CUTSCENES = (STORY as unknown as { cutscenes: Cutscene[] }).cutscenes
/** [STY-10] The cutscene a level plays at its start or after its win, if it has one. */
export const cutFor = (levelId: string, when: 'start' | 'end'): Cutscene | null => CUTSCENES.find((c) => c.level === levelId && c.when === when) ?? null
/** [STY-11] Its lines for this campaign: a line with a condition plays only when the story flags say so. */
export const cutLines = (c: Cutscene, flags: Record<string, boolean>): StoryLine[] => c.lines.filter((l) => holds(l.if, flags))
