import { describe, expect, it } from 'vitest'
import { advance, autopilot, createGame, idleInput } from '../../src/engine/index.ts'

describe('autopilot and replay', () => {
  it('ARCH-7 determinism: same seed and autopilot for 60 s gives an identical state', () => {
    const a = advance(createGame({ missionId: 'm1-yard', seed: 11 }), autopilot, 60)
    const b = advance(createGame({ missionId: 'm1-yard', seed: 11 }), autopilot, 60)
    expect(a.state).toEqual(b.state)
    expect(a.events).toEqual(b.events)
  })

  it('golden: seed 1, autopilot, 30 s', () => {
    const r = advance(createGame({ missionId: 'm1-yard', seed: 1 }), autopilot, 30).state
    expect({ tick: r.tick, kills: r.stats.kills, hp: r.frame.hp, shots: r.stats.shots, status: r.status, surge: r.surge.index }).toMatchInlineSnapshot(`
      {
        "hp": 73,
        "kills": 26,
        "shots": 108,
        "status": "playing",
        "surge": 1,
        "tick": 1800,
      }
    `)
  })

  it('the autopilot wins the mission most of the time and an idle pilot does not', () => {
    let wins = 0
    for (let seed = 1; seed <= 8; seed++) {
      if (advance(createGame({ missionId: 'm1-yard', seed }), autopilot, 200).state.status === 'won') wins++
    }
    expect(wins).toBeGreaterThanOrEqual(6) // D28: 35 of 40 in the sim (was 37); the owner's target is about 4 in 5 (D19)
    for (let seed = 1; seed <= 3; seed++) {
      expect(advance(createGame({ missionId: 'm1-yard', seed }), idleInput(0), 200).state.status).toBe('lost')
    }
  })

  it('the autopilot Phase Steps now and then', () => {
    let phase = 0
    for (let seed = 1; seed <= 30; seed++) phase += advance(createGame({ missionId: 'm1-yard', seed, loadout: { drones: [] } }), autopilot, 200).state.stats.phaseSteps
    expect(phase).toBeGreaterThan(0)
  })
})
