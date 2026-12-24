// sounds.html (spec AUD-7): audition every effect, music track and radio line in src/data/audio.json. Not part of the game.
// Audio is "not verified by ear" until the owner has listened here (KB rule 9). Loudness comes from public/audio/measure.json.
import audio from './data/audio.json' with { type: 'json' }

interface Measure { peakDb?: number; rmsDb?: number; lufs?: number; crest?: number; seconds?: number }
const base = import.meta.env.BASE_URL
const root = document.getElementById('root') as HTMLElement
const css = document.createElement('style')
css.textContent = `
body.sounds { margin: 0; background: #0b0d10; color: #e8e2cf; font-family: 'Bahnschrift', 'Arial Narrow', sans-serif; }
#root { max-width: 980px; margin: 0 auto; padding: 28px 18px 60px; }
h1 { font-size: 24px; letter-spacing: 0.18em; color: #e0a347; margin: 0 0 6px; }
h2 { font-size: 15px; letter-spacing: 0.24em; color: #e0a347; margin: 28px 0 8px; border-bottom: 1px solid #7a5a2a; padding-bottom: 4px; }
.note { color: #b8b09a; font-size: 13px; line-height: 1.5; }
.sx { display: grid; grid-template-columns: 1fr auto; gap: 2px 12px; padding: 8px 0; border-bottom: 1px solid #1c1f24; }
.sx strong { letter-spacing: 0.08em; }
.dim { color: #8d8672; font-size: 12px; margin-left: 8px; }
.sx p { grid-column: 1 / -1; margin: 2px 0 0; font-size: 12px; color: #a59d88; line-height: 1.45; }
.sx .measure { color: #6fc9bd; }
.sx .flag { color: #ff8a66; }
button { font: inherit; letter-spacing: 0.14em; background: none; color: #e0a347; border: 1px solid #7a5a2a; padding: 5px 12px; cursor: pointer; }
button:disabled { color: #555; border-color: #333; cursor: default; }
.miss { color: #ff8a66; font-size: 11px; letter-spacing: 0.14em; margin-left: 10px; }
`
document.head.append(css)

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

async function exists(file: string): Promise<boolean> {
  try {
    const r = await fetch(base + file, { method: 'HEAD' })
    return r.ok && !(r.headers.get('content-type') ?? '').includes('text/html')
  } catch { return false }
}
async function loadMeasure(): Promise<Record<string, Measure>> {
  try {
    const r = await fetch(base + 'audio/measure.json')
    if (!r.ok || (r.headers.get('content-type') ?? '').includes('text/html')) return {}
    return ((await r.json()) as { files?: Record<string, Measure> }).files ?? {}
  } catch { return {} }
}

let current: HTMLAudioElement | null = null
function play(file: string): void {
  current?.pause()
  current = new Audio(base + file)
  void current.play().catch(() => undefined)
}

function row(parent: HTMLElement, file: string, title: string, meta: string, prompt: string, m: Measure | undefined, gunshot: boolean): void {
  const r = el('article', 'sx')
  const head = el('div')
  head.append(el('strong', undefined, title), el('span', 'dim', meta))
  const btn = el('button', undefined, 'PLAY')
  btn.type = 'button'
  btn.disabled = true
  btn.dataset.file = file
  btn.addEventListener('click', () => play(file))
  r.append(head, btn, el('p', undefined, prompt))
  if (m) {
    const bits = [m.seconds !== undefined && `${m.seconds.toFixed(2)} s`, m.peakDb !== undefined && `peak ${m.peakDb.toFixed(1)} dB`, m.lufs !== undefined && `${m.lufs.toFixed(1)} LUFS`, m.crest !== undefined && `crest ${m.crest.toFixed(1)}`].filter(Boolean)
    r.append(el('p', 'measure', bits.join(' · ')))
    if (gunshot && m.crest !== undefined && m.crest < 8) r.append(el('p', 'flag', 'Crest factor under 8: too flat for a gunshot.'))
  }
  void exists(file).then((ok) => {
    btn.disabled = !ok
    if (!ok) head.append(el('span', 'miss', 'NOT GENERATED'))
  })
  parent.append(r)
}

async function main(): Promise<void> {
  const measure = await loadMeasure()
  root.append(el('h1', undefined, 'PROJECT VANGUARD · SOUNDS'),
    el('p', 'note', 'Every effect, track and radio line the game plays, generated on the local Audio Studio (ACE-Step music, Stable Audio Open effects, Qwen3-TTS voices). Not verified by ear until the owner has listened here.'))
  const sfx = el('section')
  sfx.append(el('h2', undefined, `EFFECTS · ${audio.sounds.length}`))
  for (const s of audio.sounds)
    s.files.forEach((f, i) => row(sfx, f, s.files.length > 1 ? `${s.id} #${i + 1}` : s.id, `${s.event} · gain ${s.gain}${'loop' in s && s.loop ? ' · loop' : ''}`, s.prompt, measure[f], /rifle-shot|blade-hit|missile-blast/.test(s.id)))
  const mus = el('section')
  mus.append(el('h2', undefined, `MUSIC · ${audio.music.length}`))
  for (const m of audio.music) row(mus, m.file, m.state, `${m.bpm} bpm · ${m.key} · ${m.seconds} s`, m.prompt, measure[m.file], false)
  const voc = el('section')
  voc.append(el('h2', undefined, `RADIO · ${audio.voice.length}`))
  for (const v of audio.voice) row(voc, v.file, v.id, `${v.speaker} · ${v.event}`, `"${v.text}" (${v.voiceDesign})`, measure[v.file], false)
  root.append(sfx, mus, voc)
}
void main()
