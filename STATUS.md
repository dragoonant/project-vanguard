# Project Vanguard STATUS

Rewrite this file at the end of every milestone; do not append. `ls` every path before claiming it exists.

**As of:** 2026-12-22 | **Milestone:** M1 + M1b (touch controls) | **Last commit:** see `git log -1`

## What works now
| Area | State | Evidence |
|---|---|---|
| Engine | Spec sections 0-10, 14 (saveSummary) and 15 implemented: input, movement, boost, heat and vent, dash, Phase Step with slow motion, 3-step blade combo with lunge, rail rifle with aim assist, lock-on, Spores, Lancers, surges, win/lose | `npm test`: 81 tests by rule id; `npm run sim`: 50/50 autopilot wins, 0 invariant failures; idle input loses 10/10 |
| Client | Title (codename, sync ring, Continue/New/Controls/Discard), play, pause, controls, confirm, end screen with Copy report; reactor-sync HUD (armour stack, heat ring with dash cells, surge strip, cyan lock bracket, callouts, hit marker) | `docs/screenshots/m1-title.png`, `m1-fight.png`, `m1-fight-2.png` |
| Frame | Procedural A3 stand-in, posed from the engine (stride from distance, lean, aim, blade swing, thrusters, heat glow) | `src/client/vanguard.ts` |
| Save/Continue (rule 22) | Yes: autosave at start, every 5 s, surge start, pause, page hide; Continue reopens the same tick, paused; damaged/old/missing-mission saves refused with reasons; refused storage announced; finished mission clears the save | e2e `rule 22: ...` (4 tests) |
| Touch (D9, spec TCH-1..6) | Yes: floating stick, right-half camera drag, RIFLE, BLADE, DASH, BOOST, LOCK, pause, inert OVR slot; multi-touch by pointerId; shows on touch, hides on pad or keyboard; HUD moves clear of thumbs; wider view in portrait | e2e `tests/e2e/touch.spec.ts` (7 tests: stick, camera, every button, two thumbs, a whole mission on touch input, HUD overlap, landscape); `docs/screenshots/m1b-touch-*.png` |
| Rule 24 | Yes | e2e `rule 24` at 390x844 |
| Rule 21 | Concept approved (D5); stylesheet check against Virtually Off | e2e `rule 21` |
| Rules 25, 27 | Not applicable (no tiles, no board); mouse-look per D6 | PLAN section 3 |
| AI | CPU autopilot `src/engine/autopilot.ts`, used by the sim and the e2e | sim |
| Art | 0 GLBs; procedural frame, Bloom, arena | |
| Audio | None yet (M6); pad rumble only | |

## Gates (run before every commit)
`npm run typecheck` | `npm test` (81) | `npm run validate:data` (8 expected warnings for M2 `overdrive.*` keys) | `npm run sim` (50 games) | `npm run e2e` (16 tests)

## Open
| Item | Owner of the decision | Default in use |
|---|---|---|
| Rig route and GPU approval (Q5, Q6) | owner, batch 2 | Ask before M2's first GPU run |
| Drone name clash (Q7) | owner, batch 2 | The drone becomes "Pike" |
| Difficulty for humans | owner after playtest | The autopilot wins 50/50 with about 93 armour left. A person aims worse, but the sortie is probably easy. Tune with sim after the owner plays (rule 30). |

## Known gaps (left alone on purpose)
- The autopilot almost never needs to dash (0.58 Phase Steps per game), so the sim does not exercise dodge timing much.
- The camera pulls in for pillars, but not for the boundary containers.
- No sound.
- Phones get a lower pixel-ratio cap (1.5) and a 1024 shadow map, but there are no quality tiers yet (M5). Frame rate on a real phone has not been measured.

## Next
1. M2: Overdrive, the heavy weapon groups, two drones, and the rigged frame GLB (ask batch 2 first).
