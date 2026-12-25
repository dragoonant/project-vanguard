#!/usr/bin/env node
// [STY-5] Keep src/data/audio.json's voice list in step with src/data/story.json: one entry per briefing, debrief and radio
// line (same id, speaker and text, cloned from the speaker's reference take) and one reference take per speaker
// (designed from its description). New entries start disabled; gen-audio.mjs makes them and --enable turns them on.
//   node tools/audio/story-voices.mjs [--check]   --check only reports what is out of step (exit 1)
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const AUDIO = path.join(ROOT, 'src', 'data', 'audio.json')
const STORY = path.join(ROOT, 'src', 'data', 'story.json')

/** The voice entries story.json asks for, in order: each speaker's reference take, then every line. */
export function storyVoices(story, existing = []) {
  const have = new Map(existing.map((v) => [v.id, v]))
  const out = []
  for (const [who, sp] of Object.entries(story.speakers)) {
    const vc = sp.voice
    if (!vc?.design || have.get(vc.ref)?.text && !vc.refText) continue // an existing take (Vale) is used as it is
    out.push({ id: vc.ref, speaker: who, event: 'voice reference take (not played)', text: vc.refText, file: `audio/voice/${vc.ref}.mp3`, voiceDesign: vc.design, ...(vc.filter ? { filter: vc.filter } : {}) })
  }
  const line = (kind, level, l) => {
    const vc = story.speakers[l.who].voice
    return { id: l.id, speaker: l.who, event: `${kind} ${level}`, text: l.text, file: `audio/voice/${l.id}.mp3`, clone: vc.ref, ...(vc.filter ? { filter: vc.filter } : {}) }
  }
  for (const [lv, lines] of Object.entries(story.briefings)) for (const l of lines) out.push(line('briefing', lv, l))
  for (const [lv, lines] of Object.entries(story.debriefs)) for (const l of lines) out.push(line('debrief', lv, l))
  for (const c of story.cutscenes ?? []) for (const l of c.lines) out.push(line(`cutscene ${c.id}`, c.level, l)) // [STY-10]
  for (const [kind, set] of Object.entries(story.radio ?? {})) { // [STY-6] the reactive radio
    if (kind === 'dax') { for (const [lv, lines] of Object.entries(set)) for (const l of lines) out.push(line('radio dax', lv, l)); continue }
    for (const [key, l] of Array.isArray(set) ? set.map((x) => ['', x]) : Object.entries(set)) out.push(line(`radio ${kind}`, key, l))
  }
  return out
}

/** The manifest with those entries added or updated; an entry whose text changed loses `enabled` (it must be made again). */
export function merge(audio, wanted) {
  const byId = new Map(audio.voice.map((v) => [v.id, v]))
  const changed = []
  for (const w of wanted) {
    const old = byId.get(w.id)
    if (!old) { byId.set(w.id, { ...w, enabled: false }); changed.push(`+ ${w.id}`); continue }
    const same = old.text === w.text && old.speaker === w.speaker && old.clone === w.clone && old.filter === w.filter && old.voiceDesign === w.voiceDesign
    if (!same) { byId.set(w.id, { ...old, ...w, enabled: old.text === w.text ? old.enabled : false }); changed.push(`~ ${w.id}`) }
  }
  const order = [...audio.voice.map((v) => v.id), ...wanted.map((w) => w.id).filter((id) => !audio.voice.some((v) => v.id === id))]
  return { audio: { ...audio, voice: order.map((id) => byId.get(id)) }, changed }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const audio = JSON.parse(readFileSync(AUDIO, 'utf8'))
  const story = JSON.parse(readFileSync(STORY, 'utf8'))
  const { audio: next, changed } = merge(audio, storyVoices(story, audio.voice))
  if (process.argv.includes('--check')) {
    console.log(changed.length ? `out of step: ${changed.join(', ')}` : 'audio.json matches story.json')
    process.exitCode = changed.length ? 1 : 0
  } else {
    writeFileSync(AUDIO, JSON.stringify(next, null, 2) + '\n')
    console.log(`${changed.length} voice entr${changed.length === 1 ? 'y' : 'ies'} added or updated`)
  }
}
