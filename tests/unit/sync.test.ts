// D31 The Sync, phase 1 (owner via the hub, 2026-12-25: "Do it"): briefings, debriefs and the story flags.
// Rule ids: docs/spec/10-rules.md section 26.
import { describe, expect, it } from 'vitest'
import { CUTSCENES, STORY, briefing, cutFor, cutLines, debrief, holds, seat, setFlags, speaker } from '../../src/client/storyScript.ts'
import { storyVoices, merge } from '../../tools/audio/story-voices.mjs'
import { buildVoiceJob, convertArgs, planAudio } from '../../tools/audio/lib.mjs'
import audio from '../../src/data/audio.json' with { type: 'json' }
import levelsJson from '../../src/data/levels.json' with { type: 'json' }

const LEVELS = (levelsJson.levels as { id: string; sides: { id: string }[] }[])

describe('STY the briefing and debrief script', () => {
  it('STY-1 every story level has a briefing of 4-8 lines and a debrief of 2-5; every speaker is in the cast', () => {
    for (const L of LEVELS) {
      const b = STORY.briefings[L.id], d = STORY.debriefs[L.id]
      expect(b?.length, L.id).toBeGreaterThanOrEqual(4)
      expect(b.length, L.id).toBeLessThanOrEqual(8)
      expect(d?.length, L.id).toBeGreaterThanOrEqual(2)
      expect(d.length, L.id).toBeLessThanOrEqual(5)
      for (const l of [...b, ...d]) expect(STORY.speakers[l.who], `${l.id} ${l.who}`).toBeDefined()
    }
    const ids = [...Object.values(STORY.briefings), ...Object.values(STORY.debriefs)].flat().map((l) => l.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('STY-2 conditions: a flag never set reads false; is: false asks for the opposite; side and hurt read the run', () => {
    expect(holds(undefined, {})).toBe(true)
    expect(holds({ flag: 'sunny' }, {})).toBe(false)
    expect(holds({ flag: 'sunny', is: false }, {})).toBe(true)
    expect(holds({ flag: 'sunny' }, { sunny: true })).toBe(true)
    expect(holds({ side: 'convoy' }, {}, { sides: ['convoy'], hurt: false })).toBe(true)
    expect(holds({ side: 'convoy', is: false }, {}, { sides: ['convoy'], hurt: false })).toBe(false)
    expect(holds({ hurt: true }, {}, { sides: [], hurt: true })).toBe(true)
    expect(holds({ hurt: true }, {}, { sides: [], hurt: false })).toBe(false)
  })

  it('STY-2 the briefings that remember: Sunny on the pad crew at Lumen only if she was saved; her voice in the choir only if she was not', () => {
    expect(briefing('s04-lumen', { sunny: true }).map((l) => l.id)).toContain('b04-4')
    expect(briefing('s04-lumen', { sunny: false }).map((l) => l.id)).not.toContain('b04-4')
    expect(briefing('s10-hive-heart', { sunny: false }).map((l) => l.id)).toContain('b10-7')
    expect(briefing('s10-hive-heart', { sunny: true }).map((l) => l.id)).not.toContain('b10-7')
    expect(briefing('s07-signal-hill', { crew: false }).map((l) => l.id)).toContain('b07-3')
  })

  it('STY-4 the debrief follows the run: the convoy saved or lost, the sample taken or not, a beaten-up frame', () => {
    const saved = debrief('s02-evac-road', {}, { sides: ['convoy'], hurt: false }).map((l) => l.id)
    const lost = debrief('s02-evac-road', {}, { sides: [], hurt: true }).map((l) => l.id)
    expect(saved).toEqual(['d02-1'])
    expect(lost).toEqual(['d02-2', 'd02-3', 'd02-4'])
    expect(debrief('s03-foundry-line', {}, { sides: ['sample'], hurt: false }).map((l) => l.id)).toEqual(['d03-1', 'd03-2', 'd03-4'])
    expect(debrief('s03-foundry-line', {}, { sides: [], hurt: false }).map((l) => l.id)).toEqual(['d03-3', 'd03-4'])
    for (const L of LEVELS) expect(debrief(L.id, {}, { sides: [], hurt: false }).length, L.id).toBeGreaterThan(0)
  })

  it('STY-3 a won level sets the flags it owns from its side objectives; each flag names a real side', () => {
    for (const [name, f] of Object.entries(STORY.flags)) {
      const L = LEVELS.find((l) => l.id === f.level)
      expect(L, name).toBeDefined()
      expect(L!.sides.map((x) => x.id), name).toContain(f.side)
    }
    const flags: Record<string, boolean> = {}
    expect(setFlags(flags, 's02-evac-road', ['convoy', 'par'])).toEqual(['sunny'])
    expect(flags).toEqual({ sunny: true })
    setFlags(flags, 's02-evac-road', ['par']) // a replay that loses her
    expect(flags.sunny).toBe(false)
    expect(setFlags(flags, 's01-landfall', ['dockers'])).toEqual([])
  })

  it('STY-3 the Foundry Line has the sample side: a pickup beside a nest on the Line', () => {
    const L = (levelsJson.levels as unknown as { id: string; sides: { id: string; do: string; items?: { x: number; z: number }[] }[] }[]).find((l) => l.id === 's03-foundry-line')!
    const side = L.sides.find((x) => x.id === 'sample')!
    expect(side.do).toBe('collect')
    expect(side.items).toHaveLength(1)
  })

  it('STY-1 seating: Ada keeps the right; a newcomer replaces whoever did not just speak', () => {
    let r = seat([null, null], 'vale', null)
    expect(r).toEqual({ slots: ['vale', null], side: 0 })
    r = seat(r.slots, 'ada', 'vale')
    expect(r).toEqual({ slots: ['vale', 'ada'], side: 1 })
    r = seat(r.slots, 'rook', 'vale') // Vale just spoke, but Ada holds the right: Rook takes Vale's seat
    expect(r).toEqual({ slots: ['rook', 'ada'], side: 0 })
    r = seat(['vale', 'mirren'], 'rook', 'vale')
    expect(r).toEqual({ slots: ['vale', 'rook'], side: 1 })
    expect(seat(['vale', 'rook'], 'vale', 'rook').side).toBe(0)
    expect(speaker('sync').portrait).toBe('') // SYNC has no face: the reactor ring
  })
})

describe('STY-5 the voices', () => {
  it('audio.json carries every story line with the same speaker and text, cloned from its speaker\'s reference take', () => {
    const { changed } = merge(audio as never, storyVoices(STORY, (audio as { voice: { id: string; text: string }[] }).voice))
    expect(changed).toEqual([])
    const byId = new Map((audio.voice as { id: string; speaker: string; text: string; clone?: string; voiceDesign?: string }[]).map((v) => [v.id, v]))
    for (const l of [...Object.values(STORY.briefings), ...Object.values(STORY.debriefs)].flat()) {
      const v = byId.get(l.id)!
      expect(v.text).toBe(l.text)
      expect(v.speaker).toBe(l.who)
      expect(v.clone).toBe((STORY.speakers[l.who] as unknown as { voice: { ref: string } }).voice.ref)
      expect(byId.get(v.clone!), v.clone).toBeDefined() // the take exists as an entry
    }
    for (const who of ['ada', 'dax', 'mirren', 'sovereign']) expect(byId.get(`${who}-voice`)?.voiceDesign, who).toBeTruthy()
  })

  it('a cloned line goes to qwen-clone with its take and transcript; with no take yet it waits instead of inventing a voice', () => {
    const v = { id: 'x', text: 'Hello there.', clone: 'ada-voice', file: 'audio/voice/x.mp3', voiceDesign: 'unused' }
    expect(buildVoiceJob(v, 0, { 'ada-voice': { ref: 'data:audio/wav;base64,AA', text: 'ref text' } })).toMatchObject({ model: 'qwen-clone', ref: 'data:audio/wav;base64,AA', refText: 'ref text', text: 'Hello there.' })
    const skipped: string[] = []
    const jobs = planAudio({ sounds: [], music: [], voice: [v], models: [] }, { refs: {}, skipped }, () => false)
    expect(jobs).toEqual([])
    expect(skipped).toEqual(['x'])
    expect(convertArgs('voice', 'a.wav', 'b.mp3', 'aecho=0.8:0.6:45:0.3').join(' ')).toMatch(/aecho=.*highpass/)
  })
})

describe('STY-3 the flags in the campaign save', () => {
  it('a v3 save keeps known boolean flags and drops the rest; a save with none reads as no flags', async () => {
    const { CAMPAIGN_KEY, freshCampaign, readCampaign } = await import('../../src/client/campaign.ts')
    const store = new Map<string, string>()
    ;(globalThis as { localStorage?: unknown }).localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
    localStorage.setItem(CAMPAIGN_KEY, JSON.stringify({ ...freshCampaign(), story: { sunny: true, sample: false, bogus: true, crew: 'yes' } }))
    const r = readCampaign()
    expect(r.ok && r.c.story).toEqual({ sunny: true, sample: false })
    const { story: _none, ...old } = freshCampaign()
    localStorage.setItem(CAMPAIGN_KEY, JSON.stringify(old))
    const r2 = readCampaign()
    expect(r2.ok && r2.c.story).toEqual({})
    localStorage.removeItem(CAMPAIGN_KEY)
  })
})

describe('STY-10 the cutscenes', () => {
  it('five scenes: the drop opens level 1; the tower, the core, the handshake and the ending close levels 4, 5, 7 and 10', () => {
    expect(CUTSCENES.map((c) => `${c.id}:${c.level}:${c.when}`)).toEqual(['drop:s01-landfall:start', 'tower:s04-lumen:end', 'core:s05-brood-mound:end', 'handshake:s07-signal-hill:end', 'ending:s10-hive-heart:end'])
    expect(cutFor('s04-lumen', 'end')?.id).toBe('tower')
    expect(cutFor('s04-lumen', 'start')).toBeNull()
    expect(cutFor('s02-evac-road', 'end')).toBeNull()
    for (const c of CUTSCENES) {
      expect(c.lines.length, c.id).toBeGreaterThanOrEqual(8)
      for (const l of c.lines) expect(STORY.speakers[l.who], `${l.id} ${l.who}`).toBeDefined()
    }
  })
  it('STY-11 the handshake hears Sunny in the choir only if she was lost on Evacuation Road', () => {
    const hs = cutFor('s07-signal-hill', 'end')!
    const choir = hs.lines.find((l) => l.who === 'sovereign')!
    expect(cutLines(hs, { sunny: false }).map((l) => l.id)).toContain(choir.id)
    expect(cutLines(hs, {}).map((l) => l.id)).toContain(choir.id)
    expect(cutLines(hs, { sunny: true }).map((l) => l.id)).not.toContain(choir.id)
  })
})
