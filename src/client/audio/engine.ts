// The Web Audio runtime (spec AUD-1..AUD-5): one context, four buses (sfx, music, voice under a master), music ducked
// 6 dB under a voice line, music crossfades of 1.5 s and looping by an overlapped re-trigger (generated tracks do not loop
// cleanly), effects placed by distance and pan from the camera. The context is created on the first user gesture and
// resumed from touchend / pointerup / click / keydown (iOS). Entries not `enabled` in src/data/audio.json are never
// requested (`?audio=all` plays every entry whose file exists, `?audio=none` keeps the game silent). A missing file is
// skipped silently and remembered.
import audio from '../../data/audio.json' with { type: 'json' }

export type MusicState = 'hub' | 'battle' | 'boss' | 'victory' | 'defeat'
export interface Vec3 { x: number; y: number; z: number }
interface SoundEntry { id: string; files: string[]; enabled: boolean; gain: number; loop?: boolean }
interface MusicEntry { state: string; file: string; enabled: boolean; seconds: number }
interface VoiceEntry { id: string; file: string; enabled: boolean; text: string; speaker: string }

export interface AudioSettings { master: number; music: number; sfx: number; voice: number }
const SETTINGS_KEY = 'pv-audio'
const DEFAULTS: AudioSettings = { master: 1, music: 0.7, sfx: 1, voice: 1 }

const DUCK = 0.5 // -6 dB under a voice line
const FADE_S = 1.5
const LOOP_OVERLAP_S = 3 // a looping track starts its next copy this long before the end and crossfades
const STALE_MS = 400 // a one-shot whose file was still loading is dropped if it would start later than this
const MAX_SFX = 28 // voices at once across every effect
const MAX_PER_ID = 5

const params = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search)
const ALL = params.get('audio') === 'all'
const NONE = params.get('audio') === 'none'
const url = (file: string): string => (import.meta.env?.BASE_URL ?? '/') + file

const sounds = new Map((audio.sounds as SoundEntry[]).map((s) => [s.id, s]))
const music = new Map((audio.music as MusicEntry[]).map((m) => [m.state, m]))
const voices = new Map((audio.voice as VoiceEntry[]).map((v) => [v.id, v]))

export function loadSettings(): AudioSettings {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(SETTINGS_KEY)
    if (!raw) return { ...DEFAULTS }
    const j = JSON.parse(raw) as Partial<AudioSettings>
    const n = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d)
    return { master: n(j.master, DEFAULTS.master), music: n(j.music, DEFAULTS.music), sfx: n(j.sfx, DEFAULTS.sfx), voice: n(j.voice, DEFAULTS.voice) }
  } catch {
    return { ...DEFAULTS }
  }
}

/** Pick a variant in [0, n) that is not the last one picked for this id (when n > 1). */
export function nextVariant(last: number | undefined, n: number, r: number): number {
  if (n <= 1) return 0
  let k = Math.floor(r * n) % n
  if (k === last) k = (k + 1) % n
  return k
}

/** Distance gain and stereo pan for a sound at `at` heard from `ear` facing along `right` (unit, xz). */
export function placement(at: Vec3, ear: Vec3, right: { x: number; z: number }): { gain: number; pan: number } {
  const dx = at.x - ear.x, dy = at.y - ear.y, dz = at.z - ear.z
  const d = Math.hypot(dx, dy, dz)
  const gain = d < 14 ? 1 : Math.max(0, 1 / (1 + (d - 14) / 22) - (d > 120 ? 1 : 0))
  const pan = d < 1e-3 ? 0 : Math.max(-0.85, Math.min(0.85, (dx * right.x + dz * right.z) / Math.max(d, 8)))
  return { gain, pan }
}

class Engine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private bus: Record<'sfx' | 'music' | 'voice', GainNode> | null = null
  private duck: GainNode | null = null
  private buffers = new Map<string, Promise<AudioBuffer | null>>()
  private failed = new Set<string>()
  private lastVariant = new Map<string, number>()
  private live = new Map<string, number>()
  private liveTotal = 0
  private loops = new Map<string, { src: AudioBufferSourceNode; gain: GainNode; level: number; started: boolean }>()
  private musicNow: { state: MusicState; srcs: AudioBufferSourceNode[]; gain: GainNode; timer: number } | null = null
  private wantMusic: MusicState | null = null
  private voiceEnd = 0
  private voiceSrc: AudioBufferSourceNode | null = null
  private installed = false
  private ear: Vec3 = { x: 0, y: 0, z: 0 }
  private right = { x: 1, z: 0 }
  settings: AudioSettings = loadSettings()
  /** ids that played, newest last (tests and sounds.html) */
  readonly played: string[] = []

  on(e: { enabled: boolean } | undefined): boolean {
    return !!e && !NONE && (ALL || e.enabled)
  }
  anyEnabled(): boolean {
    if (NONE) return false
    return ALL || [...sounds.values(), ...music.values(), ...voices.values()].some((e) => e.enabled)
  }

  install(): void {
    if (this.installed || typeof window === 'undefined') return
    this.installed = true
    const kick = (): void => this.unlock()
    for (const t of ['touchend', 'pointerup', 'click', 'keydown'] as const) window.addEventListener(t, kick, { capture: true, passive: true })
  }

  /** Create or resume the context (only from a user gesture on iOS). */
  unlock(): void {
    if (!this.anyEnabled()) return
    const C = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) as typeof AudioContext | undefined
    if (!C) return
    try {
      if (!this.ctx) {
        const ctx = new C()
        this.ctx = ctx
        const master = ctx.createGain()
        master.connect(ctx.destination)
        const duck = ctx.createGain()
        duck.connect(master)
        const mk = (dest: AudioNode): GainNode => { const g = ctx.createGain(); g.connect(dest); return g }
        this.master = master
        this.duck = duck
        this.bus = { sfx: mk(master), music: mk(duck), voice: mk(master) }
        this.apply()
      }
      if (this.ctx.state !== 'running') void this.ctx.resume().then(() => this.resumeWanted(), () => undefined)
      else this.resumeWanted()
    } catch {
      /* no audio on this device: stay silent */
    }
  }

  private resumeWanted(): void {
    this.preload()
    if (this.wantMusic && !this.musicNow) this.setMusic(this.wantMusic, true)
  }
  running(): boolean {
    return !!this.ctx && this.ctx.state === 'running' && !!this.bus
  }
  contextState(): string {
    return this.ctx?.state ?? 'none'
  }

  // ---------------------------------------------------------------- settings
  set(p: Partial<AudioSettings>): void {
    this.settings = { ...this.settings, ...p }
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)) } catch { /* private mode: keep it for this visit */ }
    this.apply()
  }
  private apply(): void {
    const ctx = this.ctx
    if (!ctx || !this.bus || !this.master) return
    const t = ctx.currentTime
    this.master.gain.setTargetAtTime(this.settings.master, t, 0.03)
    this.bus.sfx.gain.setTargetAtTime(this.settings.sfx, t, 0.03)
    this.bus.music.gain.setTargetAtTime(this.settings.music, t, 0.03)
    this.bus.voice.gain.setTargetAtTime(this.settings.voice, t, 0.03)
  }

  /** Where the ear is (the camera) and its right vector in xz. */
  listen(pos: Vec3, right: { x: number; z: number }): void {
    this.ear = pos
    const l = Math.hypot(right.x, right.z) || 1
    this.right = { x: right.x / l, z: right.z / l }
  }

  // ---------------------------------------------------------------- loading
  private buffer(file: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx
    if (!ctx || this.failed.has(file)) return Promise.resolve(null)
    let p = this.buffers.get(file)
    if (!p) {
      p = fetch(url(file))
        .then((r) => {
          const type = r.headers.get('content-type') ?? ''
          if (!r.ok || type.includes('text/html')) throw new Error('missing')
          return r.arrayBuffer()
        })
        .then((b) => ctx.decodeAudioData(b))
        .catch(() => { this.failed.add(file); return null })
      this.buffers.set(file, p)
    }
    return p
  }
  /** Fetch and decode every enabled effect now, so the first shot is not late (call after unlock). */
  preload(): void {
    if (!this.running()) return
    for (const s of sounds.values()) if (this.on(s)) for (const f of s.files) void this.buffer(f)
  }
  failures(): string[] {
    return [...this.failed]
  }

  // ---------------------------------------------------------------- effects
  /** One-shot effect; `at` places it in the world (omitted: at the ear). `rate` shifts the pitch. */
  sfx(id: string, o: { at?: Vec3; gain?: number; rate?: number } = {}): void {
    const s = sounds.get(id)
    if (!this.on(s) || !s || !this.running() || !this.ctx || !this.bus) return
    if (this.liveTotal >= MAX_SFX || (this.live.get(id) ?? 0) >= MAX_PER_ID) return
    let place = { gain: 1, pan: 0 }
    if (o.at) place = placement(o.at, this.ear, this.right)
    if (place.gain < 0.03) return
    const k = nextVariant(this.lastVariant.get(id), s.files.length, Math.random())
    this.lastVariant.set(id, k)
    const asked = performance.now()
    void this.buffer(s.files[k]).then((buf) => {
      const ctx = this.ctx
      if (!buf || !ctx || !this.bus || performance.now() - asked > STALE_MS) return
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.playbackRate.value = (o.rate ?? 1) * (0.96 + Math.random() * 0.08)
      const g = ctx.createGain()
      g.gain.value = s.gain * (o.gain ?? 1) * place.gain
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null
      if (pan) { pan.pan.value = place.pan; src.connect(g).connect(pan).connect(this.bus.sfx) } else src.connect(g).connect(this.bus.sfx)
      this.live.set(id, (this.live.get(id) ?? 0) + 1)
      this.liveTotal++
      src.onended = () => { this.live.set(id, Math.max(0, (this.live.get(id) ?? 1) - 1)); this.liveTotal = Math.max(0, this.liveTotal - 1) }
      src.start()
      this.played.push(id)
      if (this.played.length > 400) this.played.splice(0, 200)
    })
  }

  /** A held sound (skate jets, beam charge, ambience): level 0 fades it out; any level above starts or rides it. */
  hold(id: string, level: number, rate = 1): void {
    const s = sounds.get(id)
    const cur = this.loops.get(id)
    if (!this.on(s) || !s || !this.running() || !this.ctx || !this.bus) return
    const ctx = this.ctx
    if (cur) {
      const rising = level > cur.level
      cur.level = level
      cur.gain.gain.setTargetAtTime(s.gain * level, ctx.currentTime, rising ? 0.05 : 0.12)
      cur.src.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.1)
      if (level <= 0.001) {
        if (cur.started) try { cur.src.stop(ctx.currentTime + 0.6) } catch { /* already stopped */ }
        this.loops.delete(id) // a hold still loading sees it is gone and never starts
      }
      return
    }
    if (level <= 0.001) return
    const entry = { src: ctx.createBufferSource(), gain: ctx.createGain(), level, started: false }
    this.loops.set(id, entry)
    void this.buffer(s.files[0]).then((buf) => {
      if (!buf || this.loops.get(id) !== entry || !this.bus) { if (this.loops.get(id) === entry) this.loops.delete(id); return }
      entry.src.buffer = buf
      entry.src.loop = !!s.loop
      entry.src.playbackRate.value = rate
      entry.gain.gain.value = 0
      entry.gain.gain.setTargetAtTime(s.gain * entry.level, ctx.currentTime, 0.05)
      entry.src.connect(entry.gain).connect(this.bus.sfx)
      entry.src.start()
      entry.started = true
      this.played.push(id)
    })
  }
  /** Stop every held sound (leaving a sortie). */
  stopHolds(): void {
    for (const id of [...this.loops.keys()]) this.hold(id, 0)
  }

  // ---------------------------------------------------------------- music
  setMusic(state: MusicState | null, force = false): void {
    if (!force && state === this.wantMusic) return
    this.wantMusic = state
    if (!this.running() || !this.ctx || !this.bus) return
    const ctx = this.ctx
    const fadeOld = (): void => {
      const old = this.musicNow // whatever is playing when the new track is ready (a second request may have started one)
      if (!old) return
      clearTimeout(old.timer)
      const t = ctx.currentTime
      old.gain.gain.cancelScheduledValues(t)
      old.gain.gain.setValueAtTime(old.gain.gain.value, t)
      old.gain.gain.linearRampToValueAtTime(0, t + FADE_S)
      for (const s of old.srcs) try { s.stop(t + FADE_S + 0.05) } catch { /* already stopped */ }
    }
    const entry = state ? music.get(state) : undefined
    if (!state || !entry || !this.on(entry)) { fadeOld(); this.musicNow = null; return }
    if (this.musicNow?.state === state) return
    void this.buffer(entry.file).then((buf) => {
      if (this.wantMusic !== state || !this.ctx || !this.bus || this.musicNow?.state === state) return
      fadeOld()
      if (!buf) { this.musicNow = null; return }
      const g = ctx.createGain()
      g.gain.setValueAtTime(0, ctx.currentTime)
      g.gain.linearRampToValueAtTime(1, ctx.currentTime + FADE_S)
      g.connect(this.bus.music)
      const now = { state, srcs: [] as AudioBufferSourceNode[], gain: g, timer: 0 }
      const loops = state !== 'victory' && state !== 'defeat'
      const play = (): void => {
        if (this.musicNow !== now || !this.ctx) return
        const src = ctx.createBufferSource()
        src.buffer = buf
        const sg = ctx.createGain()
        const t = ctx.currentTime
        const fadeIn = now.srcs.length ? LOOP_OVERLAP_S : 0.01
        sg.gain.setValueAtTime(0, t)
        sg.gain.linearRampToValueAtTime(1, t + fadeIn)
        if (loops) {
          sg.gain.setValueAtTime(1, t + buf.duration - LOOP_OVERLAP_S)
          sg.gain.linearRampToValueAtTime(0, t + buf.duration)
        }
        src.connect(sg).connect(g)
        src.start(t)
        now.srcs = [...now.srcs.slice(-1), src]
        if (loops) now.timer = window.setTimeout(play, Math.max(1000, (buf.duration - LOOP_OVERLAP_S) * 1000))
      }
      this.musicNow = now
      play()
      this.played.push('music:' + state)
    })
  }
  musicState(): MusicState | null {
    return this.musicNow?.state ?? null
  }

  // ---------------------------------------------------------------- voice
  /** Play a radio line now; resolves with its length in seconds (0 when it has no audio). Ducks the music under it. */
  async voice(id: string): Promise<number> {
    const v = voices.get(id)
    if (!this.on(v) || !v || !this.running() || !this.ctx || !this.bus || !this.duck) return 0
    const buf = await this.buffer(v.file)
    const ctx = this.ctx
    if (!buf || !ctx || !this.bus || !this.duck) return 0
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(this.bus.voice)
    const t = ctx.currentTime
    this.duck.gain.cancelScheduledValues(t)
    this.duck.gain.setTargetAtTime(DUCK, t, 0.05)
    this.voiceEnd = performance.now() + buf.duration * 1000
    src.onended = () => {
      if (!this.ctx || !this.duck || performance.now() < this.voiceEnd - 50) return
      this.duck.gain.setTargetAtTime(1, this.ctx.currentTime, 0.4)
    }
    src.start()
    this.voiceSrc = src
    this.played.push('voice:' + id)
    return buf.duration
  }
  /** [STY-1] Cut the line now playing (the pilot skipped or moved on) and bring the music back up. */
  stopVoice(): void {
    const src = this.voiceSrc
    this.voiceSrc = null
    if (!src) return
    try { src.stop() } catch { /* already ended */ }
    this.voiceEnd = 0
    if (this.ctx && this.duck) this.duck.gain.setTargetAtTime(1, this.ctx.currentTime, 0.2)
  }
}

export const audioEngine = new Engine()
export const voiceLine = (id: string): VoiceEntry | undefined => voices.get(id)
