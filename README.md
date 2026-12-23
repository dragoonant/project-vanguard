# Project Vanguard (codename)

An original third-person war-frame action game for the browser: controller first on desktop, with touch controls on phones. You pilot VANGUARD, a heavily armed prototype frame, against the Bloom: a bio-mechanical swarm that eats metal. Made by **evilgouki**.

**Play:** https://dragoonant.github.io/project-vanguard/

![Mid-fight: blade drawn, lock on a Spore](docs/screenshots/m1-fight.png)

## Status: M1, the first playable arena
- One arena (Sortie 01: Kessler Yard) and one wave of three surges of Spores (exploding chaff) and Lancers (ranged spitters).
- VANGUARD as a procedural stand-in modelled on the A3 concept (`docs/research/concepts/a3-vanguard-armed-2.png`).
- What the frame does:
  - move and boost-hover
  - reactor heat that vents at the redline
  - 3 dash charges
  - a **Phase Step**: dash just before a hit lands to blink behind the attacker in slow motion
  - a three-hit wing-blade combo with a lunge
  - the rail rifle with aim assist
  - lock-on
- Autosave and Continue: it reopens on the same tick, paused.
- Overdrive, drones and the heavy weapon groups are specified for M2 (`docs/spec/10-rules.md` sections 11-13) but not built.

## Controls
| | Controller (Xbox layout) | Keyboard and mouse |
|---|---|---|
| Move / camera | Left stick / right stick | WASD / mouse (click to capture) or arrows |
| Rail rifle | RT (hold) | Left button or J |
| Wing blade | X (press again to chain) | Right button or F |
| Dash / Phase Step | B or RB | Shift |
| Boost | A (hold) | Space |
| Lock on | LB or R3 | Tab, R or middle button |
| Pause | Menu | Esc or P |

**Touch (phones):** a floating move stick appears under your left thumb, and a drag on the right half turns the camera. The right thumb has RIFLE (hold), BLADE, DASH, BOOST (hold) and LOCK; OVR is reserved for Overdrive in M2. II pauses. Several thumbs work at once. The overlay shows on touch and hides when a pad or keyboard is used.

## Develop
```
npm install
npm run dev            # http://localhost:5173
npm run typecheck
npm test               # engine tests, named by spec rule id
npm run validate:data
npm run sim            # 50 headless autopilot games, invariants after every tick
npm run e2e            # Playwright: smoke, autopilot mission, save/Continue, rules 21, 22, 24, touch at phone size
```
The engine (`src/engine/`) is pure: fixed 60 Hz `step(state, input)`, plain-JSON state, seeded RNG, every number in `src/data/tuning.json`. The client (`src/client/`, `src/main.ts`) is plain three.js. `window.__pv.advance(sec)` and `window.__pv.autopilot(true)` drive the game deterministically for tests.

## Docs
- `docs/spec/10-rules.md`: the rules spec. **The spec is the product.**
- `PLAN.md` holds the decisions and milestones; `STATUS.md` says what works now.
- `docs/presentation-concept.md` describes the look (reactor-sync cockpit); `docs/figures.md` covers the frame and the Bloom.
- `docs/research/` holds the research on the reference game (mechanics only) and the design brief.

## Inspiration
Inspired by the genre of high-mobility third-person mech action and by a 2027 game in it (researched for mechanics only; see `docs/research/01-research.md`). All names, designs, art and text here are original; no names, marks, designs or story from any franchise are used.
