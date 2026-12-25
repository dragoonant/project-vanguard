// M4: the campaign (spec section 17). The campaign module is client code over localStorage; a Map stands in for it.
import { beforeEach, describe, expect, it } from 'vitest'
import { advance, createGame } from '../../src/engine/index.ts'
import { autopilot } from '../../src/engine/autopilot.ts'
import { CAMPAIGN_KEY, CAMPAIGN_ORDER, CAMPAIGN_VERSION, STORY_ORDER, applySortie, fitPart, frameLoadout, freshCampaign, isOpen, kitOpen, pointsLeft, readCampaign, toggleSkill, writeCampaign } from '../../src/client/campaign.ts'
import { loadoutStats } from '../../src/engine/loadout.ts'
import tuning from '../../src/data/tuning.json' with { type: 'json' }
import levelsJson from '../../src/data/levels.json' with { type: 'json' }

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
    expect(r.c).toMatchObject({ v: CAMPAIGN_VERSION, done: ['m1-yard'], salvage: 700, loadout: { drones: ['aegis'] }, kit: 'vanguard', kits: ['vanguard', 'skirmisher'], difficulty: 'pilot' })
    expect(r.c.xp).toBeGreaterThan(0)
  })

  // D30 story mode (spec CMP-8)
  const wonLevel = (id: string, sidesDone: number[]) => {
    const s = createGame({ missionId: id, seed: 1 })
    s.status = 'won'
    s.level!.time = 100
    for (const i of sidesDone) s.level!.sides[i].state = 'done'
    return s
  }

  it('CMP-8 the ten story levels open one after another; Survival opens by its own order or with its story level', () => {
    const c = freshCampaign()
    expect(STORY_ORDER.length).toBe(10)
    expect(STORY_ORDER[0]).toBe('s01-landfall')
    expect(STORY_ORDER.map((id) => isOpen(c, id))).toEqual([true, false, false, false, false, false, false, false, false, false])
    c.done.push('s01-landfall', 's02-evac-road')
    expect(isOpen(c, 's03-foundry-line')).toBe(true)
    expect(isOpen(c, 's04-lumen')).toBe(false)
    expect(isOpen(c, 'm3-foundry')).toBe(false)
    c.done.push('s03-foundry-line')
    expect(isOpen(c, 'm3-foundry')).toBe(true) // the story visited the Foundry Line
    expect(isOpen(c, 'm2-hive')).toBe(false)
  })

  it('CMP-8 a won level pays its rank and each side once; a part reward goes into the hangar; it opens the next level', () => {
    const c = freshCampaign()
    const L = 's02-evac-road'
    const r = applySortie(c, wonLevel(L, [0, 1]))
    expect(r.rank).toBeDefined()
    expect(r.opened).toBe('s03-foundry-line')
    expect(r.sidesNew).toBe(2)
    expect(c.done).toContain(L)
    expect(c.ranks[L]).toBe(r.rank)
    const lv = (levelsJson.levels as { id: string; sides: { id: string; reward: { salvage: number; part?: string } }[] }[]).find((x) => x.id === L)!
    const part = lv.sides.slice(0, 2).map((d) => d.reward.part).find(Boolean)
    if (part) { expect(c.owned).toContain(part); expect(r.parts).toContain(part) }
    expect(r.paid).toBeGreaterThan(tuning.story.baseSalvage)
    const salvage = c.salvage
    const again = applySortie(c, wonLevel(L, [0, 1])) // a replay: no side pays twice, nothing new opens
    expect(again.sidesNew).toBe(0)
    expect(again.opened).toBeNull()
    expect(again.paid).toBeLessThan(r.paid)
    expect(c.salvage).toBe(salvage + again.paid)
  })

  it('CMP-8 the sides paid and the best rank survive a save and a reload', () => {
    const c = freshCampaign()
    applySortie(c, wonLevel('s01-landfall', [1]))
    writeCampaign(c)
    const r = readCampaign()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.c.v).toBe(CAMPAIGN_VERSION)
    expect(r.c.sides['s01-landfall']).toEqual(c.sides['s01-landfall'])
    expect(r.c.ranks['s01-landfall']).toBe(c.ranks['s01-landfall'])
    expect(r.c.done).toContain('s01-landfall')
  })
})
