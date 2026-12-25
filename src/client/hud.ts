// The reactor-sync cockpit HUD (docs/presentation-concept.md). Every number comes from query.hud [ARCH-4, rule 8].
// No native tooltips anywhere.
import type { Hud } from '../engine/types.ts'

/** [OBJ-10] Where the objective marker and the tags sit on screen this frame (main.ts projects them). */
export interface StoryScreen {
  marker: { x: number; y: number; on: boolean; angle: number; dist: number } | null
  tags: { x: number; y: number; name: string; frac: number; ally: boolean }[]
}
import tuning from '../data/tuning.json' with { type: 'json' }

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
  private qbArc: SVGPathElement
  private qbPips: SVGRectElement[] = []
  private surge: HTMLElement
  private contacts: HTMLElement
  private callout: HTMLElement
  private calloutT = 0
  private lock: HTMLElement
  private lockArc: SVGCircleElement
  private crosshair: HTMLElement
  private hitMark: HTMLElement
  private hitT = 0
  private killT = 0
  private hurtT = 0
  private hurtEl!: HTMLElement
  private hurtArc!: HTMLElement
  private altitude: HTMLElement
  private hint: HTMLElement
  private clock: HTMLElement
  private flash: HTMLElement
  // M2
  private odArc: SVGPathElement
  private odLabel: HTMLElement
  private arcFill: SVGRectElement
  private beamFill: HTMLElement
  private beamRow: HTMLElement
  private mslNum: HTMLElement
  private mslRow: HTMLElement
  private droneRows: HTMLElement[] = []
  private droneBox: HTMLElement
  private paintMarks: HTMLElement[] = []
  // M2b [DIR-2]: attacks from off screen show as red chevrons on the screen edge, pointing at them
  private threatMarks: HTMLElement[] = []
  private alertEl!: HTMLElement
  private alertT = 0
  // D30 story mode [OBJ-10]
  private storyEl!: HTMLElement
  private storyZone!: HTMLElement
  private storyText!: HTMLElement
  private storyProg!: HTMLElement
  private storyAllies!: HTMLElement
  private storySides!: HTMLElement
  private markerEl!: HTMLElement
  private markerDist!: HTMLElement
  private tagEls: HTMLElement[] = []
  private lastText = ''

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud', parent)
    this.root.dataset.testid = 'hud'

    // top strip: mission clock, surge, contacts
    const top = el('div', 'hud-top', this.root)
    this.surge = el('div', 'hud-surge', top)
    this.contacts = el('div', 'hud-contacts', top)
    this.clock = el('div', 'hud-clock', top)

    // [OBJ-10] the story objective panel (top right), the marker and the ally and elite tags
    this.storyEl = el('div', 'hud-story', this.root)
    this.storyEl.dataset.testid = 'story'
    this.storyZone = el('div', 'hud-story-zone', this.storyEl)
    this.storyText = el('div', 'hud-story-text', this.storyEl)
    this.storyProg = el('div', 'hud-story-prog', this.storyEl)
    this.storyAllies = el('div', 'hud-story-allies', this.storyEl)
    this.storySides = el('div', 'hud-story-sides', this.storyEl)
    this.markerEl = el('div', 'hud-marker', this.root)
    el('div', 'hud-marker-gem', this.markerEl)
    this.markerDist = el('div', 'hud-marker-dist', this.markerEl)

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
    // [DASH-1] the heat the next quick boost would add, ghosted on the ring past the heat; red when it would overheat
    this.qbArc = document.createElementNS(SVGNS, 'path')
    this.qbArc.setAttribute('d', arcPath(RING_R))
    this.qbArc.setAttribute('class', 'ring-qb')
    this.qbArc.setAttribute('stroke-dasharray', '0 999')
    svg.appendChild(this.qbArc)
    // the quick boosts of the current chain, one pip each
    for (let i = 0; i < 5; i++) {
      const cell = document.createElementNS(SVGNS, 'rect')
      cell.setAttribute('x', String(-27 + i * 11))
      cell.setAttribute('y', '27')
      cell.setAttribute('width', '10')
      cell.setAttribute('height', '6')
      cell.setAttribute('class', 'qb-pip')
      svg.appendChild(cell)
      this.qbPips.push(cell)
    }
    // Overdrive gauge: a second, outer 270-degree filament around the reactor [OVD-1]
    const odTrack = document.createElementNS(SVGNS, 'path')
    odTrack.setAttribute('d', arcPath(RING_R + 9))
    odTrack.setAttribute('class', 'od-track')
    svg.appendChild(odTrack)
    this.odArc = document.createElementNS(SVGNS, 'path')
    this.odArc.setAttribute('d', arcPath(RING_R + 9))
    this.odArc.setAttribute('class', 'od-fill')
    this.odArc.setAttribute('stroke-dasharray', '0 999')
    svg.appendChild(this.odArc)
    // Arc meter under the dash cells, with a notch at one skill's cost [ARC-1]
    const arcTrack = document.createElementNS(SVGNS, 'rect')
    arcTrack.setAttribute('x', '-27'); arcTrack.setAttribute('y', '40'); arcTrack.setAttribute('width', '54'); arcTrack.setAttribute('height', '3')
    arcTrack.setAttribute('class', 'arc-track')
    svg.appendChild(arcTrack)
    this.arcFill = document.createElementNS(SVGNS, 'rect')
    this.arcFill.setAttribute('x', '-27'); this.arcFill.setAttribute('y', '40'); this.arcFill.setAttribute('width', '0'); this.arcFill.setAttribute('height', '3')
    this.arcFill.setAttribute('class', 'arc-fill')
    svg.appendChild(this.arcFill)
    const notch = document.createElementNS(SVGNS, 'rect')
    notch.setAttribute('x', '-0.5'); notch.setAttribute('y', '38.5'); notch.setAttribute('width', '1'); notch.setAttribute('height', '6')
    notch.setAttribute('class', 'arc-notch')
    svg.appendChild(notch)
    this.heatNum = el('div', 'hud-heat-num', reactor)
    this.heatLabel = el('div', 'hud-heat-label', reactor, 'REACTOR')
    this.odLabel = el('div', 'hud-od-label', reactor)

    // right: the heavy groups and drones [BEAM, MSL, DRN]
    const arms = el('div', 'hud-arms', this.root)
    this.beamRow = el('div', 'arm-row', arms)
    el('span', 'arm-name', this.beamRow, 'BEAM')
    const bb = el('div', 'arm-bar', this.beamRow)
    this.beamFill = el('div', 'arm-bar-fill', bb)
    this.mslRow = el('div', 'arm-row', arms)
    el('span', 'arm-name', this.mslRow, 'MSL')
    this.mslNum = el('span', 'arm-num', this.mslRow)
    this.droneBox = el('div', 'arm-drones', arms)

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
    for (let i = 0; i < 8; i++) {
      const m = el('div', 'hud-paint', this.root)
      m.style.display = 'none'
      this.paintMarks.push(m)
    }
    this.hint = el('div', 'hud-hint', this.root)
    this.flash = el('div', 'hud-flash', this.root)
    this.hurtEl = el('div', 'hud-hurt', this.root) // [VFX-6] red at the edges when the frame is hit
    this.hurtArc = el('div', 'hud-hurt-arc', this.root) // and an arc on the side the blow came from
    this.alertEl = el('div', 'hud-alert', this.root)
    // [HIV-8] the boss bar
    this.bossEl = el('div', 'hud-boss', this.root)
    this.bossName = el('div', 'hud-boss-name', this.bossEl)
    const bossBar = el('div', 'hud-boss-bar', this.bossEl)
    this.bossFill = el('div', 'hud-boss-fill', bossBar)
    this.bossMarks = [el('div', 'hud-boss-mark', bossBar), el('div', 'hud-boss-mark', bossBar)]
    this.bossParts = el('div', 'hud-boss-parts', this.bossEl)
  }
  private bossEl!: HTMLElement
  private bossName!: HTMLElement
  private bossFill!: HTMLElement
  private bossMarks!: HTMLElement[]
  private bossParts!: HTMLElement

  say(text: string, hot = false): void {
    this.callout.textContent = text
    this.callout.classList.toggle('hot', hot)
    this.callout.classList.remove('show')
    void this.callout.offsetWidth
    this.callout.classList.add('show')
    this.calloutT = 2.5
  }

  /** A short, loud word in the middle of the view: OPEN, STAGGERED, SHIELD BROKEN. */
  alert(text: string, sec = 1.2): void {
    this.alertEl.textContent = text
    this.alertEl.classList.toggle('bad', text === 'STAGGERED')
    this.alertEl.classList.remove('show')
    void this.alertEl.offsetWidth
    this.alertEl.classList.add('show')
    this.alertT = sec
  }

  /** [DIR-2] Edge chevrons for incoming attacks off screen: each `{x, y}` is the clamped edge point, `angle` its bearing. */
  threats(list: { x: number; y: number; angle: number; k: number }[]): void {
    while (this.threatMarks.length < list.length) { const m = el('div', 'hud-threat', this.root); this.threatMarks.push(m) }
    this.threatMarks.forEach((m, i) => {
      const t = list[i]
      m.style.display = t ? 'block' : 'none'
      if (!t) return
      m.style.transform = `translate(${t.x}px, ${t.y}px) translate(-50%, -50%) rotate(${t.angle}rad)`
      m.style.opacity = String(0.55 + 0.45 * t.k)
    })
  }

  hitmarker(): void {
    this.hitT = 0.12
  }

  /** [VFX-7] A kill: the hit marker opens wide in the Bloom's cyan for a moment. */
  killmarker(): void {
    this.hitT = 0.22
    this.killT = 0.22
  }

  /** [VFX-6] The frame was hit from `bearing` radians off the view (0 ahead, positive to the right); `k` 0..1. */
  hurt(bearing: number, k: number): void {
    this.hurtT = Math.max(this.hurtT, 0.35 + 0.45 * k)
    this.hurtArc.style.transform = `translate(-50%, -50%) rotate(${bearing}rad)`
  }

  setHint(text: string): void {
    this.hint.textContent = text
  }

  update(h: Hud, dt: number, lockScreen: { x: number; y: number } | null, flash: number, painted: { x: number; y: number }[] = []): void {
    if (this.alertT > 0 && (this.alertT -= dt) <= 0) this.alertEl.classList.remove('show')
    const b = h.boss
    this.bossEl.classList.toggle('show', !!b)
    if (b) {
      this.bossName.textContent = `${b.name} · ${b.phase === 1 ? 'ARMOURED' : b.phase === 2 ? 'ENRAGED' : 'CORE EXPOSED'}`
      this.bossFill.style.width = `${(b.hp / b.hpMax) * 100}%`
      this.bossFill.classList.toggle('rage', b.phase >= 2)
      this.bossMarks.forEach((m, i) => { m.style.left = `${b.marks[i] * 100}%` })
      this.bossParts.textContent = `PLATES ${b.plates} · SACS ${b.sacs}`
    }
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
    const qbFrac = h.venting ? 0 : Math.max(0, Math.min(1, (h.heat + h.dashHeatNext) / h.heatMax) - heatFrac)
    this.qbArc.setAttribute('stroke-dasharray', `0 ${(RING_LEN * heatFrac).toFixed(1)} ${(RING_LEN * qbFrac).toFixed(1)} 999`)
    this.qbArc.classList.toggle('hot', h.dashOverheats)
    this.qbPips.forEach((c, i) => { c.classList.toggle('lit', i < h.dashChain); c.classList.toggle('hot', h.dashOverheats) })

    if (h.story) this.surge.textContent = `${h.story.level.toUpperCase()}  ·  ZONE ${Math.min(h.story.zones, h.story.zoneIndex + 1)} OF ${h.story.zones}`
    else this.surge.textContent = h.surgeIndex < 0
      ? `${h.missionName.toUpperCase()}  ·  SWARM INBOUND ${h.nextSurgeIn.toFixed(0)}`
      : h.nextSurgeIn > 0
        ? `SURGE ${h.surgeIndex + 1} OF ${h.surgeCount} CLEARED  ·  NEXT ${h.nextSurgeIn.toFixed(0)}`
        : `SURGE ${h.surgeIndex + 1} OF ${h.surgeCount}`
    this.contacts.textContent = h.story ? `CONTACTS ${h.enemiesLeft}` : h.objective ? `${h.objective}  ·  CONTACTS ${h.enemiesLeft}` : `CONTACTS ${h.enemiesLeft}`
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

    // Overdrive
    const odFrac = h.odActive ? h.odLeft / tuning.overdrive.duration : h.od / h.odMax
    this.odArc.setAttribute('stroke-dasharray', `${((RING_LEN + (RING_LEN * 9) / RING_R) * Math.min(1, odFrac)).toFixed(1)} 999`)
    this.odArc.classList.toggle('ready', h.odReady)
    this.odArc.classList.toggle('active', h.odActive)
    this.odLabel.textContent = h.odActive ? `OVERDRIVE ${h.odLeft.toFixed(1)}${h.breakReady ? ' · BREAK' : ''}` : h.odReady ? 'OVERDRIVE READY' : ''
    this.root.classList.toggle('od', h.odActive)
    this.arcFill.setAttribute('width', (54 * Math.min(1, h.arc / h.arcMax)).toFixed(1))
    this.arcFill.classList.toggle('ready', h.stormReady)
    // heavies
    this.beamFill.style.width = `${(h.beamCharge01 > 0 ? h.beamCharge01 : h.beamCooldownFrac) * 100}%`
    this.beamRow.classList.toggle('charging', h.beamCharge01 > 0)
    this.beamRow.classList.toggle('armed', h.beamArmed)
    this.beamRow.classList.toggle('cold', !h.beamReady && h.beamCharge01 === 0)
    this.mslNum.textContent = h.odActive ? 'FREE' : `${h.missileAmmo}${h.painted.length ? ` · ${h.painted.length} PAINTED` : ''}`
    this.mslRow.classList.toggle('cold', !h.missilesReady)
    while (this.droneRows.length < h.drones.length) this.droneRows.push(el('div', 'arm-drone', this.droneBox))
    h.drones.forEach((d, i) => {
      const r = this.droneRows[i]
      r.textContent = `${d.kind === 'pike' ? 'PIKE' : 'AEGIS'} ${d.ready ? (d.kind === 'aegis' ? 'UP' : 'READY') : `${Math.round(d.frac * 100)}%`}`
      r.classList.toggle('ready', d.ready)
    })
    this.paintMarks.forEach((m, i) => {
      const p = painted[i]
      if (!p) { m.style.display = 'none'; return }
      m.style.display = 'block'
      m.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%) rotate(45deg)`
    })

    this.calloutT -= dt
    if (this.calloutT <= 0) this.callout.classList.remove('show')
    this.hitT -= dt
    this.hitMark.classList.toggle('show', this.hitT > 0)
    this.killT -= dt
    this.hitMark.classList.toggle('kill', this.killT > 0)
    this.hurtT = Math.max(0, this.hurtT - dt)
    this.hurtEl.style.opacity = String(Math.min(1, this.hurtT * 1.6))
    this.hurtArc.style.opacity = String(Math.min(1, this.hurtT * 2.2))
    this.flash.style.opacity = String(flash * 0.6)
    this.root.classList.toggle('slowmo', h.slowmo)
  }

  /** [OBJ-10] The story panel, the marker and the tags. */
  story(h: Hud, sc: StoryScreen | null): void {
    const st = h.story
    this.storyEl.classList.toggle('show', !!st)
    if (!st || !sc) { this.markerEl.style.display = 'none'; for (const t of this.tagEls) t.style.display = 'none'; return }
    this.storyZone.textContent = st.zone.toUpperCase()
    if (st.text !== this.lastText) { this.lastText = st.text; this.storyText.textContent = st.text; this.storyEl.classList.remove('new'); void this.storyEl.offsetWidth; this.storyEl.classList.add('new') }
    this.storyProg.textContent = st.progress
    this.storyProg.classList.toggle('urgent', /LEFT|GET CLEAR/.test(st.progress))
    this.storyAllies.textContent = ''
    for (const a of st.allies) {
      if (a.state === 'dead') continue
      const row = el('div', 'hud-story-ally', this.storyAllies)
      el('span', '', row, a.name.toUpperCase())
      const bar = el('div', 'hud-story-bar', row)
      const fill = el('div', 'hud-story-fill', bar)
      fill.style.width = `${(a.hp / a.hpMax) * 100}%`
      fill.classList.toggle('low', a.hp / a.hpMax <= 0.35)
      if (a.state === 'blocked') el('span', 'held', row, 'HELD')
    }
    const sides = st.sides
    this.storySides.textContent = sides.length ? `SIDE ${sides.filter((x) => x.state === 'done').length} / ${sides.length}` : ''
    // the marker: a diamond with the distance on screen, a chevron on the edge when it is off screen
    const m = sc.marker
    this.markerEl.style.display = m ? 'block' : 'none'
    if (m) {
      this.markerEl.classList.toggle('edge', !m.on)
      this.markerEl.style.transform = `translate(${m.x}px, ${m.y}px) translate(-50%, -50%)`
      ;(this.markerEl.firstChild as HTMLElement).style.transform = m.on ? 'rotate(45deg)' : `rotate(${m.angle}rad)`
      this.markerDist.textContent = `${Math.round(m.dist)} M`
    }
    while (this.tagEls.length < sc.tags.length) {
      const t = el('div', 'hud-tag', this.root)
      el('div', 'hud-tag-name', t)
      const bar = el('div', 'hud-tag-bar', t)
      el('div', 'hud-tag-fill', bar)
      this.tagEls.push(t)
    }
    this.tagEls.forEach((t, i) => {
      const g = sc.tags[i]
      if (!g) { t.style.display = 'none'; return }
      t.style.display = 'block'
      t.classList.toggle('elite', !g.ally)
      t.style.transform = `translate(${g.x}px, ${g.y}px) translate(-50%, -100%)`
      ;(t.children[0] as HTMLElement).textContent = g.name.toUpperCase()
      ;((t.children[1] as HTMLElement).firstChild as HTMLElement).style.width = `${Math.max(0, Math.min(1, g.frac)) * 100}%`
    })
  }
}
