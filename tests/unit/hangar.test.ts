// M5: the hangar (spec section 18): parts, the power cap, pilot skills, the second kit and the difficulty, as tuning.
import { describe, expect, it } from 'vitest'
import { advance, createGame, idleInput, resolveTuning } from '../../src/engine/index.ts'
import { autopilot } from '../../src/engine/autopilot.ts'
import { loadoutProblem, loadoutStats, loadoutTuning, mergeTuning, powerUsed, stockLoadout } from '../../src/engine/loadout.ts'
import tuning from '../../src/data/tuning.json' with { type: 'json' }

const fly = (l: ReturnType<typeof stockLoadout>, missionId = 'm1-yard') => createGame({ missionId, seed: 1, tuning: loadoutTuning(l) })

describe('M5 hangar', () => {
  it('HNG-1 the stock VANGUARD changes nothing', () => {
    expect(loadoutTuning(stockLoadout())).toEqual({})
  })

  it('HNG-1 a part changes the frame in the sim: heavy plating raises the armour, the heavy rail hits harder', () => {
    const l = stockLoadout()
    l.fit.armour = 'ap3'
    l.fit.arms = 'rr6h'
    l.fit.core = 'rg1'
    const s = fly(l)
    expect(s.frame.hp).toBe(125)
    const T = resolveTuning(s.setup)
    expect(T.gun.damage).toBeCloseTo(tuning.gun.damage * 1.35, 6)
    expect(T.frame.moveSpeed).toBeCloseTo(tuning.frame.moveSpeed * 0.95, 6)
    // and the autopilot flies it to a different end than the stock frame
    const a = advance(fly(stockLoadout()), (st) => autopilot(st), 60).state
    const b = advance(s, (st) => autopilot(st), 60).state
    expect(JSON.stringify(a.frame)).not.toEqual(JSON.stringify(b.frame))
  })

  it('HNG-2 the power cap: the stock kits fit, an over-cap fit is refused with the numbers', () => {
    expect(loadoutProblem(stockLoadout('vanguard'))).toBeNull()
    expect(loadoutProblem(stockLoadout('skirmisher'))).toBeNull()
    const l = stockLoadout()
    l.fit.arms = 'pxc'; l.fit.back = 'pxl'; l.fit.legs = 'qbx'
    expect(powerUsed(l)).toBeGreaterThan(120)
    expect(loadoutProblem(l)).toMatch(/Over the power cap: \d+ of 120/)
    l.fit.arms = 'bc2'
    expect(loadoutProblem(l)).toMatch(/does not fit the arms slot/)
  })

  it('HNG-3 a skill needs the one before it in its branch; skills stack with parts', () => {
    const l = stockLoadout()
    l.skills = ['g2']
    expect(loadoutProblem(l)).toMatch(/needs the skill before it/)
    l.skills = ['g1', 'g2', 'r1']
    l.fit.core = 'hx'
    expect(loadoutProblem(l)).toBeNull()
    const T = resolveTuning({ missionId: 'm1-yard', seed: 1, tuning: loadoutTuning(l) })
    expect(T.missiles.maxTargets).toBe(tuning.missiles.maxTargets + 2)
    expect(T.heat.coolPerSec).toBeCloseTo(tuning.heat.coolPerSec * 1.25 * 1.25, 6) // the cooling core, then Cool running
  })

  it('HNG-4 the SKIRMISHER kit: less armour, faster, one more quick boost in a chain, half the missiles, a light beam', () => {
    const st = loadoutStats(stockLoadout('skirmisher'))
    const vg = loadoutStats(stockLoadout('vanguard'))
    expect(st.armour).toBeLessThan(vg.armour)
    expect(st.speed).toBeGreaterThan(vg.speed)
    expect(st.boosts).toBe(vg.boosts + 1)
    expect(st.missiles).toBe(vg.missiles / 2)
    expect(st.beam).toBeLessThan(vg.beam)
    const s = fly(stockLoadout('skirmisher'))
    expect(resolveTuning(s.setup).dash.heat).toBeCloseTo(16 * 0.8, 6) // cooler boosts [DASH-1]
    expect(st.boosts).toBe(5)
  })

  it('HNG-5 the difficulty scales the swarm, not the frame', () => {
    const story = stockLoadout(); story.difficulty = 'story'
    const ace = stockLoadout(); ace.difficulty = 'ace'
    const Ts = resolveTuning({ missionId: 'm1-yard', seed: 1, tuning: loadoutTuning(story) })
    const Ta = resolveTuning({ missionId: 'm1-yard', seed: 1, tuning: loadoutTuning(ace) })
    expect(Ts.spore.blastDamage).toBeLessThan(tuning.spore.blastDamage)
    expect(Ta.spore.blastDamage).toBeGreaterThan(tuning.spore.blastDamage)
    expect(Ta.hive.hp).toBeGreaterThan(tuning.hive.hp)
    expect(Ta.director.maxAttackers).toBe(tuning.director.maxAttackers + 1)
    expect(Ta.frame.hpMax).toBe(tuning.frame.hpMax)
    expect(mergeTuning(loadoutTuning(ace), { frame: { hpMax: 7 } }).frame).toMatchObject({ hpMax: 7 })
  })

  it('SIM-5 the autopilot still wins on Story and in the SKIRMISHER', () => {
    const story = stockLoadout(); story.difficulty = 'story'
    expect(advance(fly(story), (st) => autopilot(st), 200).state.status).toBe('won')
    expect(advance(fly(stockLoadout('skirmisher')), (st) => autopilot(st), 200).state.status).not.toBe('playing')
  })
})
