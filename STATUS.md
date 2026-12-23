# Project Vanguard STATUS

Rewrite this file at the end of every milestone; do not append. `ls` every path before claiming it exists.

**As of:** 2026-12-22 | **Milestone:** M5 done (the hangar: parts, power cap, pilot skills, the SKIRMISHER kit, Story / Pilot / Ace); M6 (sound and story) next, not started | **Last commit:** see `git log -1`

## What works now
| Area | State | Evidence |
|---|---|---|
| Movement (M2b, owner 2026-12-22) | Walk to skate after a 0.3 s spool, skids on release or reversal, skating turns in an arc, heavy air control, a takeoff squat, a landing stomp with a skid, chained quick boosts that carry into a skate, legs apart from the torso (MOVE-5..9, DASH-5); state v3, v2 saves upgrade and continue | unit `frame.test.ts` (MOVE-1..8, DASH-2/5); e2e `M2b movement`, `SAV-1 (M2b)`; sim 50/50, mean 43.7 s (was 44.6 s): balance unchanged |
| Frame feel (FRM-1..6) | 10 new clips (skate, brake, land, takeoff, brace, pivot, four quick-boost leans) posed from `gait`; the rifle arm aims over any gait; the chest twists from the legs; inertia springs; directional quick-boost jets, heel boosters, sparks, grit, dust rings; the camera trails a quick boost and widens with speed | e2e `M2b movement`; `?gallery` (31 clips) |
| Boost and blade moves (FRM-2a, FRM-7) | Eight keyed quick-boost moves (dive, charge, recoil, hop, bank, cross-step) that alternate when chained, with a full-body spin on the third; six blade moves in four combos picked from the situation (standing, skating, airborne), each arc drawn in its own plane, a blade trail, glints and a camera punch | e2e `FRM-7 / FRM-2a` |
| Enemies that punish kiting (M2b, owner 2026-12-22) | Five new kinds: the Stalker (faster than the frame, flanks, crouches, lunges, is open after), the Mortar (lobs shells at where the frame will be, a ring marks the landing), the Bulwark (shielded in front, turns slowly, slams; flank it or break the shield with the blade or beam), the Weaver (lays creep that slows the frame and stops it skating), the Skimmer (flies, fires down, dives on a frame in the air), and nests that spawn Spores until destroyed. Lancers fire led bursts; some Spores pounce. Stagger on both sides (the blade opens enemies; heavy blows stagger the frame). A director sends mixed packs from ahead, behind and both flanks and lets only four attack at once; close and blade kills feed Overdrive; the rifle falls off with range. Off-screen tells show as edge chevrons. State v4 (v2 and v3 saves upgrade) | unit `challenge.test.ts` (14 rule tests); sim (SIM-2): **fight pilot 45/50 wins, 59 armour left; kite-only pilot 14/50** (the target, D19); 0 invariant failures |
| The hangar (M5, owner D18) | In the carrier: **HANGAR** fits one part per slot (20 parts across six slots, common / rare / prototype, bought with salvage on the first fit) under the kit's power cap, with the power bar and the frame's numbers against stock; **PILOT** spends points from pilot xp on a three-branch skill tree (gunnery, blade, reactor); the **SKIRMISHER** kit (A2: lighter, faster, one more quick boost, half the missiles, vane boosters for cannons) comes aboard with the first win; **DIFFICULTY** cycles Story / Pilot / Ace on the sortie card. Campaign save v2 (v1 upgrades) | unit `hangar.test.ts` (7) and `campaign.test.ts` (7); e2e `M5 (HNG-1..6)`; sim flags `--kit --parts --skills --difficulty` (Kessler, 40 games: Pilot 37, Ace 25, kite on Ace 4, SKIRMISHER 32); `validate:data` checks every hangar mod |
| The campaign (M4, owner D17) | **CARRIER** on the title opens the hub: the frame turning on a lit rack in the hangar bay, the three sorties in order (Kessler Yard; the new **Foundry Line**, destroy four nests that turn light fire and breed Stalkers; the Brood Mound), each with its briefing, objective, threats and best time; REFIT picks the drones. A won sortie pays salvage, opens the next and records a best time; RETURN TO CARRIER from the after-action. The campaign save `pv-campaign` is separate from the sortie save and survives reloads; a damaged one is set aside with its reason | unit `campaign.test.ts` (4); e2e `M4 (CMP-1, CMP-3, CMP-5)` (win, reload, refit, next sortie flies the refit); sim `--mission m3-foundry`: fight 19/20, kite 8/20 |
| The hive boss (M3, owner D16) | Sortie 03 in the carrier: the Brood Mound, a 14 m domed hive on six legs. Four armour plates cover its quarters (light fire barely scratches them, the blade cracks them); three egg sacs spawn Spores; it crawls at you, stamps, and lobs spore-mortar barrages. Enraged (phase 2, at 66% or two plates gone) it charges down a shown lane and calls Stalkers and Skimmers; with the core exposed (phase 3) it sends double shockwave rings you boost over. A boss bar with phase marks and part counts; plate breaks, phase changes and its death have their own effects | unit `boss.test.ts` (8 rule tests); `npm run sim -- --mission m2-hive`: fight pilot 19/20 (mean 92 s, 82 armour left), kite pilot 4/20; e2e `M3 (HIV-8)` |
| Touch aim (TCH-7) | Holding RIFLE, BEAM or MSL and dragging the same thumb turns the camera; the held weapon never slides onto another button | e2e `TCH-7` |
| Engine | Spec sections 0-15, 8b and 8c. M1, plus: Overdrive (gauge, 12 s, auto Phase Step on every hit, free arsenal, the Break), back beam cannons (charge, pierce), shoulder missiles (paint up to 8, homing, splash), the Arc meter with Wing Storm and Blade Rush, the Pike and Aegis drones; state v2 | `npm test`: 176 tests by rule id; `npm run sim` (fight) and `npm run sim -- --kite` |
| Owner bugs fixed in M2 | **Rifle never hit** (GUN-3): rounds started at the frame and flew parallel to the crosshair, 3.6 m under it, so they missed at 8-15 m and 60 m. Now the crosshair ray starts at the camera (`PilotInput.aimFrom`) and rounds converge on what it is on. **Blade felt off** (MEL-3): the arc was drawn before the lunge moved the frame, and two of the three arcs faced the wrong way. Now a `strike` event fires at the hit moment, the arc is drawn there in front of the frame, and hits get hit-stop, a white flash and jolt on the enemy, ichor and chitin shards, sparks, light and rumble | unit `heavies.test.ts` (aim at 8/15/40/60 m, fails without the fix); e2e `GUN-3 (owner bug)` (fails without the fix); `docs/screenshots/m2-blade.jpg` |
| Frame | Rigged GLB from the A3 concept: 17 bones, 31 clips (dash, guard, overdrive in M2; the movement set in M2b), chosen from the engine Frame; effect pieces on bones; stand-in only on a failed load (rule 26) | `?gallery`; e2e `M2 gallery`; `docs/screenshots/m2-gallery.jpg`, `m2-fight.jpg`; `docs/figures.md` 3-4 |
| Client | Reactor-sync HUD with the Overdrive ring, the Arc meter, the arms panel (beam charge, missile count, painted, drones), paint markers; beam, missile, explosion, Overdrive, Break, shield and Storm effects; drone views | browser checks in this milestone |
| Save/Continue (rule 22) | Yes; save envelope v2, an M1 save is refused with its reason | e2e `rule 22: ...` (4 tests) |
| Touch (D9, TCH-1..6) | Yes, with BEAM, MSL, STORM, RUSH and OVR/BREAK buttons; the arms panel and callouts placed clear of the armour stack, the reactor and every button in portrait and landscape | e2e `tests/e2e/touch.spec.ts` (8 tests, incl. `M2 HUD at phone size`: no HUD block overlaps another or a button, with the Overdrive callout up) |
| Rules 21, 24, 26 | Yes | e2e `rule 21`, `rule 24`, `M2 gallery` |
| AI | CPU autopilot uses Overdrive, the heavies and both drones | sim; e2e `M2: a mission on autopilot ...` |
| Art | 1 GLB (the frame); the Bloom (8 kinds, each with its own tells and an open ring when staggered) and the arena procedural; GPU models for the new kinds and the boss are queued (D15; the boss concept is in `art/concepts/boss-brood-mound.jpg`) | `public/models/vanguard.glb` |
| Audio | None yet (M6); pad rumble only | |

## Gates (run before every commit)
`npm run typecheck` | `npm test` (176) | `npm run validate:data` | `npm run sim` (50 games, fight), `npm run sim -- --kite`, `npm run sim -- --mission m2-hive` | `npm run e2e` (28 tests) | after a new GLB: `npm run models:optimize`

## Open
| Item | Owner of the decision | Default in use |
|---|---|---|
| Difficulty | owner after playtest | The autopilot wins 50/50 with 99.3 armour left in 44.6 s. Too easy for the autopilot, but tuning waits for the owner's play (rule 30). |
| Storm and Break go unused by the autopilot | engine, M3 | 0 storms and 0 breaks per sim game, so the sim does not test their balance; teach the autopilot or add a sim mode that forces them. |
| Title | owner (D7) | Keep the codename; the rigged frame is now on screen to decide with. |

## Known gaps (left alone on purpose)
- Hunyuan turned the upright beam cannons into fixed forward-pointing cannons, so they no longer swing between carry and level; the charge glow sits at their muzzles.
- Feel is judged in the browser and by eye; no automated check says the movement "feels" heavy. The owner's play decides the tuning (rule 30).
- The camera pulls in for pillars, not for the boundary containers.
- No sound. Frame rate on a real phone not measured.

## Next
1. M2b part 2: enemies that punish kiting (Lancers lead their shots, pouncing Spores, Stalker, Mortar, Bulwark, Weaver, Skimmer), stagger on both sides, an encounter director, objectives; a kite-only autopilot should lose most sorties.
2. M3 per `PLAN.md`.
