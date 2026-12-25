// The radio (spec STORY-1): one line at a time with a subtitle box (speaker and text), played through the audio engine
// when the line has audio and shown for its reading time when it has none. Beats queue and always play; barks are
// dropped when the radio is busy or one was said in the last 6 s.
import { audioEngine, voiceLine } from './audio/engine.ts'

const SPEAKERS: Record<string, string> = { vale: 'MERIDIAN · CMDR VALE', rook: 'DECK · ROOK', sync: 'VANGUARD · SYNC', ada: 'VANGUARD · ADA', mirren: 'MERIDIAN · DR MIRREN', dax: 'PROGRAM BAND', sovereign: 'PROGRAM BAND' }
const BARK_GAP_MS = 6000

export class Comms {
  readonly root: HTMLElement
  private who: HTMLElement
  private text: HTMLElement
  private queue: string[] = []
  private busyUntil = 0
  private lastBark = -Infinity
  private timer = 0
  /** ids said, newest last (tests) */
  readonly said: string[] = []

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div')
    this.root.className = 'comms'
    this.root.setAttribute('aria-live', 'polite')
    this.who = document.createElement('div')
    this.who.className = 'comms-who'
    this.text = document.createElement('div')
    this.text.className = 'comms-text'
    this.root.append(this.who, this.text)
    parent.appendChild(this.root)
  }

  /** Say a line: a beat waits its turn; a bark is dropped if the radio is busy. */
  say(id: string, bark = false): void {
    if (!voiceLine(id)) return
    const now = performance.now()
    if (bark) {
      if (now < this.busyUntil || this.queue.length || now - this.lastBark < BARK_GAP_MS) return
      this.lastBark = now
    }
    this.queue.push(id)
    if (now >= this.busyUntil) this.next()
  }

  /** Drop everything (leaving a sortie or the hub). */
  clear(): void {
    this.queue = []
    this.busyUntil = 0
    clearTimeout(this.timer)
    this.root.classList.remove('show')
  }

  /** [STY-7] Cut the line on air if it is this one (a boss's warning starts): its voice stops and the next plays. */
  cut(id: string): void {
    if (!this.root.classList.contains('show') || this.said[this.said.length - 1] !== id) return
    audioEngine.stopVoice()
    clearTimeout(this.timer)
    this.busyUntil = 0
    this.next()
  }

    busy(): boolean {
    return performance.now() < this.busyUntil || this.queue.length > 0
  }

  private next(): void {
    const id = this.queue.shift()
    if (!id) { this.root.classList.remove('show'); return }
    const v = voiceLine(id)!
    this.who.textContent = SPEAKERS[v.speaker] ?? v.speaker.toUpperCase()
    this.text.textContent = v.text
    this.root.dataset.speaker = v.speaker
    this.root.classList.add('show')
    this.said.push(id)
    const read = Math.max(2.2, v.text.length * 0.065) // reading time when there is no audio
    this.busyUntil = performance.now() + read * 1000
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.next(), read * 1000 + 350)
    void audioEngine.voice(id).then((sec) => {
      if (sec <= 0 || this.said[this.said.length - 1] !== id) return
      const hold = Math.max(sec + 0.6, 1.6)
      this.busyUntil = performance.now() + hold * 1000
      clearTimeout(this.timer)
      this.timer = window.setTimeout(() => this.next(), hold * 1000 + 250)
    })
  }
}
