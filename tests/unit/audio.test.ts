// Sound and story (spec AUD-*, STORY-*): the pure halves. No Web Audio, no studio, no generated file needed.
import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import audio from '../../src/data/audio.json' with { type: 'json' }
import missions from '../../src/data/missions.json' with { type: 'json' }
import { cuesFor, lineFor, musicFor, MISSION_START } from '../../src/client/audio/cues.ts'
import { nextVariant, placement } from '../../src/client/audio/engine.ts'
import { buildMusicJob, buildSfxJob, buildVoiceJob, convertArgs, planAudio } from '../../tools/audio/lib.mjs'
import { analyse, crestFlag, isGunshot, silenceBounds, SR } from '../../tools/audio/measure-lib.mjs'
import type { GameEvent } from '../../src/engine/types.ts'

const ids = new Set(audio.sounds.map((s) => s.id))
const voiceIds = new Set(audio.voice.map((v) => v.id))
const at = { x: 0, y: 0, z: 0 }
const ctx = { framePos: at, enemyPos: () => ({ x: 5, y: 0, z: 5 }) }

describe('AUD-2 cues', () => {
  const samples: GameEvent[] = [
    { type: 'shot', id: 1, from: at, to: at },
    { type: 'hit', target: 'frame', source: 'stalker' as never, base: 10, final: 10, hpAfter: 90, pos: at },
    { type: 'hit', target: 3, source: 'gun', base: 9, final: 9, hpAfter: 1, pos: at },
    { type: 'kill', id: 3, kind: 'spore', source: 'gun', pos: at },
    { type: 'kill', id: 4, kind: 'nest', source: 'gun', pos: at },
    { type: 'dash', dir: { x: 1, z: 0 }, cancel: null, chain: 1 },
    { type: 'slash', step: 0, fromDash: false, lunge: false },
    { type: 'strike', step: 2, pos: at, yaw: 0, hits: [{ id: 2, pos: at }] },
    { type: 'beam', from: at, to: at, charge01: 1, hits: [] },
    { type: 'volley', count: 4, targets: [1] },
    { type: 'explode', pos: at },
    { type: 'land', pos: at, strength: 1 },
    { type: 'telegraph', id: 9, kind: 'hive', attack: 'charge', at, sec: 1 },
    { type: 'telegraph', id: 9, kind: 'stalker', attack: 'pounce', at, sec: 1 },
    { type: 'partBreak', id: 1, parentId: 9, kind: 'plate', pos: at },
    { type: 'bossDown', id: 9, pos: at },
    { type: 'surge', index: 1, of: 3 },
    { type: 'overdriveStart' },
  ]
  it('every event that sounds names a sound in the manifest', () => {
    for (const e of samples) {
      const c = cuesFor(e, ctx)
      expect(c.length, e.type).toBeGreaterThan(0)
      for (const x of c) expect(ids.has(x.id), `${e.type} -> ${x.id}`).toBe(true)
    }
  })
  it('the frame is heard at the ear; the swarm where it is', () => {
    expect(cuesFor(samples[0], ctx)[0].at).toBeUndefined()
    expect(cuesFor(samples[3], ctx)[0].at).toEqual(at)
    expect(cuesFor(samples[13], ctx)[0].at).toEqual({ x: 5, y: 0, z: 5 }) // a tell sounds at the attacker, not its target
  })
  it('a miss with the blade is silent past the swing; the boss kill is not a Bloom death', () => {
    expect(cuesFor({ type: 'strike', step: 0, pos: at, yaw: 0, hits: [] }, ctx)).toEqual([])
    expect(cuesFor({ type: 'kill', id: 9, kind: 'hive', source: 'gun', pos: at }, ctx)).toEqual([])
  })
})

describe('AUD-3 music state', () => {
  const base = { screen: 'play' as const, status: 'playing', boss: false, fighting: true }
  it('hub on menus, battle in a surge, boss while the mound lives, stings at the end', () => {
    expect(musicFor({ ...base, screen: 'title' })).toBe('hub')
    expect(musicFor({ ...base, screen: 'hub' })).toBe('hub')
    expect(musicFor(base)).toBe('battle')
    expect(musicFor({ ...base, fighting: false })).toBe('hub')
    expect(musicFor({ ...base, boss: true })).toBe('boss')
    expect(musicFor({ ...base, status: 'won', screen: 'end' })).toBe('victory')
    expect(musicFor({ ...base, status: 'lost' })).toBe('defeat')
  })
  it('every state has a track', () => {
    for (const s of ['hub', 'battle', 'boss', 'victory', 'defeat']) expect(audio.music.some((m) => m.state === s), s).toBe(true)
  })
})

describe('AUD-4 placement and variants', () => {
  it('full level close by, fading with distance, silent far away', () => {
    const right = { x: 1, z: 0 }
    expect(placement({ x: 5, y: 0, z: 0 }, at, right).gain).toBe(1)
    const mid = placement({ x: 0, y: 0, z: 50 }, at, right).gain
    expect(mid).toBeGreaterThan(0.2)
    expect(mid).toBeLessThan(0.6)
    expect(placement({ x: 0, y: 0, z: 200 }, at, right).gain).toBe(0)
  })
  it('pans toward the side the sound is on', () => {
    const right = { x: 1, z: 0 }
    expect(placement({ x: 30, y: 0, z: 0 }, at, right).pan).toBeGreaterThan(0.5)
    expect(placement({ x: -30, y: 0, z: 0 }, at, right).pan).toBeLessThan(-0.5)
    expect(Math.abs(placement({ x: 0, y: 0, z: 30 }, at, right).pan)).toBeLessThan(0.01)
  })
  it('never repeats the last variant', () => {
    for (let r = 0; r < 1; r += 0.05) expect(nextVariant(1, 3, r)).not.toBe(1)
    expect(nextVariant(0, 1, 0.9)).toBe(0)
  })
})

describe('STORY-2..3 radio lines', () => {
  it('each sortie opens on its own line, and every line exists', () => {
    for (const m of missions.missions) expect(voiceIds.has(MISSION_START[m.id]), m.id).toBe(true)
    for (const id of ['quick-start', 'vale-intro', 'rook-refit', 'vale-epilogue', 'sync-armour', 'armour-low']) expect(voiceIds.has(id), id).toBe(true)
  })
  const sc = { missionId: 'm3-foundry', nestsLeft: 2, hpFrac: 1 }
  it('surges after the first, nests, boss phases, the end', () => {
    expect(lineFor({ type: 'surge', index: 0, of: 3 }, sc)).toBeNull()
    expect(lineFor({ type: 'surge', index: 1, of: 3 }, sc)?.id).toBe('surge-next')
    expect(lineFor({ type: 'surge', index: 2, of: 3 }, sc)?.id).toBe('surge-final')
    expect(lineFor({ type: 'kill', id: 1, kind: 'nest', source: 'gun', pos: at }, sc)).toEqual({ id: 'nest-down', bark: true })
    expect(lineFor({ type: 'kill', id: 1, kind: 'nest', source: 'gun', pos: at }, { ...sc, nestsLeft: 0 })).toEqual({ id: 'nest-last', bark: false })
    expect(lineFor({ type: 'phase', id: 9, phase: 2 }, sc)?.id).toBe('boss-enrage')
    expect(lineFor({ type: 'phase', id: 9, phase: 3 }, sc)?.id).toBe('boss-core')
    expect(lineFor({ type: 'missionComplete' }, sc)?.id).toBe('win')
    expect(lineFor({ type: 'missionComplete' }, { ...sc, missionId: 'm2-hive' })).toBeNull() // the boss kill line says it
    expect(lineFor({ type: 'overheat' }, sc)?.bark).toBe(true)
    for (const e of [{ type: 'bossDown', id: 9, pos: at }, { type: 'missionFailed' }, { type: 'overdriveStart' }] as GameEvent[]) expect(voiceIds.has(lineFor(e, sc)!.id)).toBe(true)
  })
})

describe('AUD-6 generator and measurement', () => {
  it('plans one job per entry, skips entries whose files exist', () => {
    const skipped: string[] = []
    const all = planAudio(audio as never, { skipped })
    const cloned = (audio.voice as { clone?: string }[]).filter((v) => v.clone).length
    expect(all).toHaveLength(audio.sounds.length + audio.music.length + audio.voice.length - cloned) // [AUD-9] a cloned line waits for its take
    expect(skipped).toHaveLength(cloned)
    const some = planAudio(audio as never, {}, (f) => f.startsWith('audio/sfx/'))
    expect(some.every((j) => j.kind !== 'sfx')).toBe(true)
  })
  it('job bodies follow the studio fields', () => {
    expect(buildSfxJob(audio.sounds[0])).toMatchObject({ mode: 'sfx', steps: 50, batch: audio.sounds[0].files.length })
    expect(buildMusicJob(audio.music[1])).toMatchObject({ mode: 'music', lyrics: '[Instrumental]', duration: 120 })
    expect(buildVoiceJob(audio.voice[0])).toMatchObject({ mode: 'voice', model: 'qwen-design' })
    expect(convertArgs('voice', 'a.wav', 'b.mp3').join(' ')).toContain('highpass')
  })
  it('gunshots need crest 8; a silent file has no bounds', () => {
    expect(isGunshot('rifle-shot')).toBe(true)
    expect(crestFlag('rifle-shot', 5)).toMatch(/crest/)
    expect(crestFlag('rifle-shot', 9)).toBeNull()
    const quiet = new Float32Array(SR / 10)
    expect(silenceBounds(quiet)).toBeNull()
    const click = new Float32Array(SR / 10)
    click[100] = 1
    expect(analyse(click).crest).toBeGreaterThan(8)
  })
  it('every file path sits under audio/ and every entry has a prompt', () => {
    for (const s of audio.sounds) { expect(s.prompt.length).toBeGreaterThan(20); for (const f of s.files) expect(f).toMatch(/^audio\/sfx\/[a-z0-9-]+\.mp3$/) }
    for (const m of audio.music) expect(m.file).toMatch(/^audio\/music\/[a-z]+\.mp3$/)
    for (const v of audio.voice) expect(v.file).toBe(`audio/voice/${v.id}.mp3`)
  })
})

describe('STY-5 shipped voices', () => {
  it('every voice line whose file exists is enabled (cloned lines included)', () => {
    const off = (audio as { voice: { id: string; file: string; enabled: boolean }[] }).voice
      .filter((v) => !v.enabled && existsSync(`public/${v.file}`))
      .map((v) => v.id)
    expect(off).toEqual([])
  })
})
