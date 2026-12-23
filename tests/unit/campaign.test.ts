// M4: the campaign (spec section 17). The campaign module is client code over localStorage; a Map stands in for it.
import { beforeEach, describe, expect, it } from 'vitest'
import { advance, createGame } from '../../src/engine/index.ts'
import { autopilot } from '../../src/engine/autopilot.ts'
import { CAMPAIGN_KEY, CAMPAIGN_ORDER, applySortie, freshCampaign, isOpen, readCampaign, writeCampaign } from '../../src/client/campaign.ts'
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
})
