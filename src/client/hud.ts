// The reactor-sync cockpit HUD (docs/presentation-concept.md). Every number comes from query.hud [ARCH-4, rule 8].
// No native tooltips anywhere.
import type { Hud } from '../engine/types.ts'

const SVGNS = 'http://www.w3.org/2000/svg'
const RING_R = 54
const RING_LEN = Math.PI * 2 * RING_R * 0.75 // a 270° ring

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  parent.appendChild(e)
  return e
}

export class HudView {
  root: HTMLElement
  private armourFill: HTMLElement
  private armourNum: HTMLElement
  private heatArc: SVGPathElement
  private heatNum: HTMLElement
  private heatLabel: HTMLElement
  private dashCells: SVGRectElement[] = []
  private dashRecharge: SVGRectElement[] = []
  private surge: HTMLElement
  private contacts: HTMLElement
  private callout: HTMLElement
  private calloutT = 0
  private lock: HTMLElement
  private lockArc: SVGCircleElement
  private crosshair: HTMLElement
  private hitMark: HTMLElement
  private hitT = 0
  private altitude: HTMLElement
  private hint: HTMLElement
  private clock: HTMLElement
  private flash: HTMLElement

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud', parent)
    this.root.dataset.testid = 'hud'

    // top strip: mission clock, surge, contacts
    const top = el('div', 'hud-top', this.root)
    this.surge = el('div', 'hud-surge', top)
    this.contacts = el('div', 'hud-contacts', top)
    this.clock = el('div', 'hud-clock', top)

    // left: armour stack
    const left = el('div', 'hud-armour', this.root)
    el('div', 'hud-label', left, 'ARMOUR')
    const bar = el('div', 'hud-armour-bar', left)
    this.armourFill = el('div', 'hud-armour-fill', bar)
    this.armourNum = el('div', 'hud-num', left)
    this.altitude = el('div', 'hud-alt', left)

    // centre-bottom: reactor ring with heat arc and dash cells
    const reactor = el('div', 'hud-reactor', this.root)
    const svg = document.createElementNS(SVGNS, 'svg')
    svg.setAttribute('viewBox', '-70 -70 140 140')
    reactor.appendChild(svg)
    const arcPath = (r: number) => {
      // 270° arc from 135° to 405° (gap at the bottom)
      const a0 = (135 * Math.PI) / 180
      const a1 = (405 * Math.PI) / 180
      return `M ${Math.cos(a0) * r} ${Math.sin(a0) * r} A ${r} ${r} 0 1 1 ${Math.cos(a1) * r} ${Math.sin(a1) * r}`
    }
    const track = document.createElementNS(SVGNS, 'path')
    track.setAttribute('d', arcPath(RING_R))
    track.setAttribute('class', 'ring-track')
    svg.appendChild(track)
    // redline tick at 75%
    const red = document.createElementNS(SVGNS, 'path')
    red.setAttribute('d', arcPath(RING_R))
    red.setAttribute('class', 'ring-redline')
    red.setAttribute('stroke-dasharray', `0 ${RING_LEN * 0.75} ${RING_LEN * 0.25} 999`)
    svg.appendChild(red)
    this.heatArc = document.createElementNS(SVGNS, 'path')
    this.heatArc.setAttribute('d', arcPath(RING_R))
    this.heatArc.setAttribute('class', 'ring-heat')
    this.heatArc.setAttribute('stroke-dasharray', `0 999`)
    svg.appendChild(this.heatArc)
    for (let i = 0; i < 3; i++) {
      const x = -27 + i * 19
      const cell = document.createElementNS(SVGNS, 'rect')
      cell.setAttribute('x', String(x))
      cell.setAttribute('y', '26')
      cell.setAttribute('width', '16')
      cell.setAttribute('height', '7')
      cell.setAttribute('class', 'dash-cell')
      svg.appendChild(cell)
      this.dashCells.push(cell)
      const rc = document.createElementNS(SVGNS, 'rect')
      rc.setAttribute('x', String(x))
      rc.setAttribute('y', '35')
      rc.setAttribute('height', '1.6')
      rc.setAttribute('width', '0')
      rc.setAttribute('class', 'dash-recharge')
      svg.appendChild(rc)
      this.dashRecharge.push(rc)
    }
    this.heatNum = el('div', 'hud-heat-num', reactor)
    this.heatLabel = el('div', 'hud-heat-label', reactor, 'REACTOR')

    this.callout = el('div', 'hud-callout', this.root)
    this.crosshair = el('div', 'hud-crosshair', this.root)
    this.hitMark = el('div', 'hud-hitmark', this.root)
    this.lock = el('div', 'hud-lock', this.root)
    const lsvg = document.createElementNS(SVGNS, 'svg')
    lsvg.setAttribute('viewBox', '-30 -30 60 60')
    this.lock.appendChild(lsvg)
    for (const [x, y, sx, sy] of [[-26, -26, 1, 1], [26, -26, -1, 1], [-26, 26, 1, -1], [26, 26, -1, -1]]) {
      const p = document.createElementNS(SVGNS, 'path')
      p.setAttribute('d', `M ${x} ${y + sy * 9} L ${x} ${y} L ${x + sx * 9} ${y}`)
      p.setAttribute('class', 'lock-corner')
      lsvg.appendChild(p)
    }
    this.lockArc = document.createElementNS(SVGNS, 'circle')
    this.lockArc.setAttribute('r', '20')
    this.lockArc.setAttribute('class', 'lock-arc')
    lsvg.appendChild(this.lockArc)
    this.hint = el('div', 'hud-hint', this.root)
    this.flash = el('div', 'hud-flash', this.root)
  }

  say(text: string, hot = false): void {
    this.callout.textContent = text
    this.callout.classList.toggle('hot', hot)
    this.callout.classList.remove('show')
    void this.callout.offsetWidth
    this.callout.classList.add('show')
    this.calloutT = 2.5
  }

  hitmarker(): void {
    this.hitT = 0.12
  }

  setHint(text: string): void {
    this.hint.textContent = text
  }

  update(h: Hud, dt: number, lockScreen: { x: number; y: number } | null, flash: number): void {
    const armourPct = Math.round((h.hp / h.hpMax) * 100)
    this.armourFill.style.height = `${(h.hp / h.hpMax) * 100}%`
    this.armourFill.classList.toggle('low', armourPct <= 30)
    this.armourNum.textContent = `${armourPct}%`
    this.altitude.textContent = h.altitude > 0.3 ? `ALT ${h.altitude.toFixed(1)} M` : 'GROUNDED'

    const heatFrac = Math.min(1, h.heat / h.heatMax)
    this.heatArc.setAttribute('stroke-dasharray', `${(RING_LEN * heatFrac).toFixed(1)} 999`)
    this.heatArc.classList.toggle('red', heatFrac >= 0.75 || h.venting)
    this.heatArc.classList.toggle('venting', h.venting)
    this.heatNum.textContent = h.venting ? `VENT ${h.ventLeft.toFixed(1)}` : `${Math.round(h.heat)}`
    this.heatNum.classList.toggle('red', h.venting)
    this.heatLabel.textContent = h.venting ? 'OVERHEAT' : h.boosting ? 'BOOST' : 'REACTOR'
    this.dashCells.forEach((c, i) => c.classList.toggle('full', i < h.dashCharges))
    this.dashRecharge.forEach((c, i) => c.setAttribute('width', i === h.dashCharges ? (16 * h.dashRechargeFrac).toFixed(1) : '0'))

    this.surge.textContent = h.surgeIndex < 0
      ? `${h.missionName.toUpperCase()}  ·  SWARM INBOUND ${h.nextSurgeIn.toFixed(0)}`
      : h.nextSurgeIn > 0
        ? `SURGE ${h.surgeIndex + 1} OF ${h.surgeCount} CLEARED  ·  NEXT ${h.nextSurgeIn.toFixed(0)}`
        : `SURGE ${h.surgeIndex + 1} OF ${h.surgeCount}`
    this.contacts.textContent = `CONTACTS ${h.enemiesLeft}`
    const m = Math.floor(h.timeSec / 60)
    const s = Math.floor(h.timeSec % 60)
    this.clock.textContent = `T+${m}:${String(s).padStart(2, '0')}  ·  KILLS ${h.stats.kills}`

    if (lockScreen && h.lockId !== null) {
      this.lock.style.display = 'block'
      this.lock.style.transform = `translate(${lockScreen.x}px, ${lockScreen.y}px) translate(-50%, -50%)`
      const frac = h.lockHp !== null && h.lockHpMax ? h.lockHp / h.lockHpMax : 0
      const circ = 2 * Math.PI * 20
      this.lockArc.setAttribute('stroke-dasharray', `${(circ * frac).toFixed(1)} 999`)
    } else this.lock.style.display = 'none'

    this.calloutT -= dt
    if (this.calloutT <= 0) this.callout.classList.remove('show')
    this.hitT -= dt
    this.hitMark.classList.toggle('show', this.hitT > 0)
    this.flash.style.opacity = String(flash * 0.6)
    this.root.classList.toggle('slowmo', h.slowmo)
  }
}
