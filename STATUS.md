# Project Vanguard STATUS

Rewrite this file at the end of every milestone; do not append. `ls` every path before claiming it exists.

**As of:** 2026-12-22 | **Milestone:** M2 (Overdrive, drones, heavy weapons, rigged frame) | **Last commit:** see `git log -1`

## What works now
| Area | State | Evidence |
|---|---|---|
| Engine | Spec sections 0-15. M1, plus: Overdrive (gauge, 12 s, auto Phase Step on every hit, free arsenal, the Break), back beam cannons (charge, pierce), shoulder missiles (paint up to 8, homing, splash), the Arc meter with Wing Storm and Blade Rush, the Pike and Aegis drones; state v2 | `npm test`: 132 tests by rule id; `npm run sim`: 50/50 wins, 0 invariant failures |
| Owner bugs fixed in M2 | **Rifle never hit** (GUN-3): rounds started at the frame and flew parallel to the crosshair, 3.6 m under it, so they missed at 8-15 m and 60 m. Now the crosshair ray starts at the camera (`PilotInput.aimFrom`) and rounds converge on what it is on. **Blade felt off** (MEL-3): the arc was drawn before the lunge moved the frame, and two of the three arcs faced the wrong way. Now a `strike` event fires at the hit moment, the arc is drawn there in front of the frame, and hits get hit-stop, a white flash and jolt on the enemy, ichor and chitin shards, sparks, light and rumble | unit `heavies.test.ts` (aim at 8/15/40/60 m, fails without the fix); e2e `GUN-3 (owner bug)` (fails without the fix); `docs/screenshots/m2-blade.jpg` |
| Frame | Rigged GLB from the A3 concept: 17 bones, 11 clips (dash, guard, overdrive added), chosen from the engine Frame; effect pieces on bones; stand-in only on a failed load (rule 26) | `?gallery`; e2e `M2 gallery`; `docs/screenshots/m2-gallery.jpg`, `m2-fight.jpg`; `docs/figures.md` 3-4 |
| Client | Reactor-sync HUD with the Overdrive ring, the Arc meter, the arms panel (beam charge, missile count, painted, drones), paint markers; beam, missile, explosion, Overdrive, Break, shield and Storm effects; drone views | browser checks in this milestone |
| Save/Continue (rule 22) | Yes; save envelope v2, an M1 save is refused with its reason | e2e `rule 22: ...` (4 tests) |
| Touch (D9, TCH-1..6) | Yes, with BEAM, MSL, STORM, RUSH and OVR/BREAK buttons; the arms panel and callouts placed clear of the armour stack, the reactor and every button in portrait and landscape | e2e `tests/e2e/touch.spec.ts` (8 tests, incl. `M2 HUD at phone size`: no HUD block overlaps another or a button, with the Overdrive callout up) |
| Rules 21, 24, 26 | Yes | e2e `rule 21`, `rule 24`, `M2 gallery` |
| AI | CPU autopilot uses Overdrive, the heavies and both drones | sim; e2e `M2: a mission on autopilot ...` |
| Art | 1 GLB (the frame); Bloom and arena procedural | `public/models/vanguard.glb` |
| Audio | None yet (M6); pad rumble only | |

## Gates (run before every commit)
`npm run typecheck` | `npm test` (132) | `npm run validate:data` | `npm run sim` (50 games) | `npm run e2e` (21 tests) | after a new GLB: `npm run models:optimize`

## Open
| Item | Owner of the decision | Default in use |
|---|---|---|
| Difficulty | owner after playtest | The autopilot wins 50/50 with 99.3 armour left in 44.6 s. Too easy for the autopilot, but tuning waits for the owner's play (rule 30). |
| Storm and Break go unused by the autopilot | engine, M3 | 0 storms and 0 breaks per sim game, so the sim does not test their balance; teach the autopilot or add a sim mode that forces them. |
| Title | owner (D7) | Keep the codename; the rigged frame is now on screen to decide with. |

## Known gaps (left alone on purpose)
- Hunyuan turned the upright beam cannons into fixed forward-pointing cannons, so they no longer swing between carry and level; the charge glow sits at their muzzles.
- The rifle is held upright when walking (the rig pose); it levels only in the shoot clip.
- The camera pulls in for pillars, not for the boundary containers.
- No sound. Frame rate on a real phone not measured.

## Next
1. M3 per `PLAN.md`.
