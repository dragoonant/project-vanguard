// M4: the campaign (spec section 17). The campaign module is client code over localStorage; a Map stands in for it.
import { beforeEach, describe, expect, it } from 'vitest'
import { advance, createGame } from '../../src/engine/index.ts'
import { autopilot } from '../../src/engine/autopilot.ts'
import { CAMPAIGN_KEY, CAMPAIGN_ORDER, applySortie, fitPart, frameLoadout, freshCampaign, isOpen, kitOpen, pointsLeft, readCampaign, toggleSkill, writeCampaign } from '../../src/client/campaign.ts'
import { loadoutStats } from '../../src/engine/loadout.ts'
import tuning from '../../src/data/tuning.json' with { type: 'json' }

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  ;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
})

const won = (missionId: string) => {
  const s = createGame({ missionId, seed: 1 })
  return advance(s, (st) => autopilot(st), 240).state
}

describe('M4 campaign', () => {
  it('CMP-1 the sorties open in order', () => {
    const c = freshCampaign()
    expect(CAMPAIGN_ORDER).toEqual(['m1-yard', 'm3-foundry', 'm2-hive'])
    expect(CAMPAIGN_ORDER.map((id) => isOpen(c, id))).toEqual([true, false, false])
    c.done.push('m1-yard')
    expect(CAMPAIGN_ORDER.map((id) => isOpen(c, id))).toEqual([true, true, false])
  })

  it('CMP-2 / CMP-4 / CMP-7 a won sortie pays salvage, is marked done, opens the next and records a best; a replay pays less', () => {
    const s = won('m1-yard')
    expect(s.status).toBe('won')
    const c = freshCampaign()
    const r = applySortie(c, s)
    const kills = s.stats.kills
    expect(r).toMatchObject({ paid: tuning.campaign.salvageWin + tuning.campaign.salvagePerKill * kills, opened: 'm3-foundry', firstClear: true, best: true })
    expect(c.done).toEqual(['m1-yard'])
    expect(c.best['m1-yard'].timeSec).toBeGreaterThan(0)
    const again = applySortie(c, s)
    expect(again.paid).toBe(Math.round(r.paid * tuning.campaign.replayMul))
    expect(again.opened).toBeNull()
    expect(c.done).toEqual(['m1-yard'])
  })

  it('CMP-2 the Foundry Line is won when every nest is dead', () => {
    const s = won('m3-foundry')
    expect(s.status).toBe('won')
    expect(s.stats.nests).toBe(4)
  })

  it('CMP-3 the campaign save round-trips; a damaged or unknown-version save is refused with its reason', () => {
    const c = freshCampaign()
    c.done = ['m1-yard']; c.salvage = 420; c.loadout.drones = ['aegis']
    expect(writeCampaign(c)).toBe(true)
    const r = readCampaign()
    expect(r.ok && r.c).toMatchObject({ done: ['m1-yard'], salvage: 420, loadout: { drones: ['aegis'] } })
    store.set(CAMPAIGN_KEY, '{not json')
    expect(readCampaign()).toMatchObject({ ok: false })
    store.set(CAMPAIGN_KEY, JSON.stringify({ ...c, v: 99 }))
    const old = readCampaign()
    expect(old.ok).toBe(false)
    expect(!old.ok && old.reason).toMatch(/version 99/)
    store.delete(CAMPAIGN_KEY)
    expect(readCampaign()).toMatchObject({ ok: true, c: { done: [], salvage: 0 } })
  })

  it('HNG-2 / CMP-4 the hangar: a part costs salvage by rarity, is owned once bought, and a fit over the cap is refused', () => {
    const c = freshCampaign()
    expect(fitPart(c, 'ap3')).toMatch(/costs 450 salvage; you have 0/)
    c.salvage = 1500
    expect(fitPart(c, 'ap3')).toBeNull()
    expect(c.salvage).toBe(1050)
    expect(loadoutStats(frameLoadout(c)).armour).toBe(125)
    expect(fitPart(c, 'ap1')).toBeNull() // stock: free, always owned
    expect(fitPart(c, 'ap3')).toBeNull() // owned: no second charge
    expect(c.salvage).toBe(1050)
    expect(fitPart(c, 'ap1')).toBeNull()
    c.salvage = 5000
    expect(fitPart(c, 'pxc')).toBeNull() // 108 - 18 + 30 = 120: exactly the cap
    expect(fitPart(c, 'pxl')).toMatch(/Over the power cap: 130 of 120/)
    expect(c.owned).not.toContain('pxl') // a refused fit is not bought
    expect(c.salvage).toBe(4000)
  })

  it('HNG-3 / HNG-4 pilot xp buys skills in order; the SKIRMISHER kit opens with the first win', () => {
    const c = freshCampaign()
    expect(toggleSkill(c, 'g1')).toMatch(/needs 1 point/)
    expect(kitOpen(c, 'skirmisher')).toBe(false)
    const r = applySortie(c, won('m1-yard'))
    expect(r.kitOpened).toBe(true)
    expect(kitOpen(c, 'skirmisher')).toBe(true)
    expect(c.xp).toBeGreaterThanOrEqual(250)
    const pts = pointsLeft(c)
    expect(toggleSkill(c, 'g2')).toMatch(/needs the skill before it/)
    expect(toggleSkill(c, 'g1')).toBeNull()
    expect(pointsLeft(c)).toBe(pts - 1)
  })

  it('CMP-3 a version 1 campaign upgrades: its sorties, salvage and drones kept, the kit and xp earned', () => {
    store.set(CAMPAIGN_KEY, JSON.stringify({ v: 1, done: ['m1-yard'], salvage: 700, loadout: { drones: ['aegis'] }, best: {}, savedAt: 1 }))
    const r = readCampaign()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.c).toMatchObject({ v: 2, done: ['m1-yard'], salvage: 700, loadout: { drones: ['aegis'] }, kit: 'vanguard', kits: ['vanguard', 'skirmisher'], difficulty: 'pilot' })
    expect(r.c.xp).toBeGreaterThan(0)
  })
})
