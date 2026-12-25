// Pure parts of the audio generator: job bodies from the manifest, the idempotent plan, ffmpeg arguments. Unit-tested.
// Request fields follow the 3d-game-generation KB local-ai-studios.md ("Audio Studio job parameters").
import path from 'node:path'
import { REPO_ROOT } from '../lib/studio.mjs'

export const DEFAULT_BASE = 'http://localhost:7890'
export const PUBLIC_ASSETS = path.join(REPO_ROOT, 'public')
export const RAW_DIR = path.join(REPO_ROOT, 'tools', 'out', 'audio', 'raw')
export const KINDS = ['sfx', 'music', 'voice']

/** A stable seed from an id, so a re-run reproduces the same take (the seed is recorded in the request); `reroll` offsets it for another take. */
export function seedOf(id, reroll = 0) {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return (h + Math.max(0, Math.floor(reroll))) % 2147483647
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

export function buildSfxJob(s, reroll = 0) {
  return {
    mode: 'sfx',
    prompt: s.prompt,
    negative: s.negative ?? 'music, voices, speech',
    seconds: clamp(Math.ceil(s.seconds), 1, 47),
    steps: 50,
    guidance: 5,
    batch: clamp(s.files.length, 1, 4),
    seed: seedOf(s.id, reroll),
  }
}

export function buildMusicJob(m, reroll = 0) {
  return {
    mode: 'music',
    prompt: m.prompt,
    lyrics: '[Instrumental]',
    duration: clamp(Math.round(m.seconds), 10, 240),
    steps: 8,
    bpm: clamp(Math.round(m.bpm), 10, 300),
    key: m.key ?? 'C minor',
    timesig: '4',
    batch: 1,
    seed: seedOf(`music-${m.state}`, reroll),
  }
}

/**
 * A voice line. With `clone` (the id of another voice entry, its reference take) and that take in `refs`
 * ({ [id]: { ref: data URL, text } }), the line is cloned from it with qwen-clone so a character keeps one voice
 * (KB local-ai-studios: design once, then clone); otherwise it is designed from `voiceDesign`.
 */
export function buildVoiceJob(v, reroll = 0, refs = {}) {
  const r = v.clone ? refs[v.clone] : undefined
  if (r) return { mode: 'voice', model: 'qwen-clone', text: v.text, language: 'English', ref: r.ref, refText: r.text, temperature: 0.7, seed: seedOf(v.id, reroll) }
  return {
    mode: 'voice',
    model: 'qwen-design',
    text: v.text,
    language: 'English',
    instruct: v.voiceDesign,
    temperature: 0.8,
    seed: seedOf(v.id, reroll),
  }
}

/**
 * The jobs still to run. `exists(relPath)` says whether a public file is already there. An entry is skipped when every one of its
 * files exists (unless `force`). `only` is a Set of ids (sound id, music state, voice id) or null; `kind` is sfx|music|voice or null;
 * `reroll` (with `force`) offsets every seed for another take.
 */
export function planAudio(manifest, { only = null, kind = null, force = false, reroll = 0, refs = {}, skipped = [] } = {}, exists = () => false) {
  const jobs = []
  const add = (k, id, body, files, extra = {}) => {
    if (kind && kind !== k) return
    if (only && !only.has(id)) return
    const missing = files.filter((f) => !exists(f))
    if (!force && missing.length === 0) return
    jobs.push({ kind: k, id, body, files, missing: force ? files : missing, ...extra })
  }
  for (const s of manifest.sounds) add('sfx', s.id, buildSfxJob(s, reroll), s.files, { loop: !!s.loop })
  for (const m of manifest.music) add('music', m.state, buildMusicJob(m, reroll), [m.file])
  for (const v of manifest.voice) {
    if (v.clone && !refs[v.clone]) { // never design a stand-in voice for a cloned line: wait for its reference take
      if ((!kind || kind === 'voice') && (!only || only.has(v.id)) && (force || !exists(v.file))) skipped.push(v.id)
      continue
    }
    add('voice', v.id, buildVoiceJob(v, reroll, refs), [v.file], v.filter ? { filter: v.filter } : {})
  }
  return jobs
}

/** Ids a user may name with --only. */
export function knownIds(manifest) {
  return new Set([...manifest.sounds.map((s) => s.id), ...manifest.music.map((m) => m.state), ...manifest.voice.map((v) => v.id)])
}

const VOICE_RADIO = 'highpass=f=250,lowpass=f=3800,acompressor=threshold=-18dB:ratio=4:attack=5:release=60,alimiter=limit=0.9'

/** ffmpeg arguments that turn a downloaded FLAC/WAV into the manifest's mp3. Voice gets the radio band and compression. */
export function convertArgs(kind, input, output, filter = '') {
  const a = ['-y', '-hide_banner', '-loglevel', 'error', '-i', input]
  if (kind === 'voice') a.push('-af', filter ? `${filter},${VOICE_RADIO}` : VOICE_RADIO) // a speaker's own effect (an echo, a chorus) goes before the radio band
  a.push('-ac', kind === 'music' ? '2' : '1', '-ar', '44100', '-c:a', 'libmp3lame', '-q:a', kind === 'music' ? '5' : '4', output)
  return a
}

/** Return a copy of the manifest with `enabled` set for the entries named (by sound id, music state or voice id). */
export function withEnabled(manifest, ids, value = true) {
  const set = (list) => list.map((e) => ((e.id ?? e.state) && ids.has(e.id ?? e.state) ? { ...e, enabled: value } : e))
  return { ...manifest, sounds: set(manifest.sounds), music: set(manifest.music), voice: set(manifest.voice) }
}
