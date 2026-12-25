# Project Vanguard PLAN

Codename; the title is open (Q4). Credited to **evilgouki**. Owner decisions carry the owner's words and a date (rule 14); the recommended default for every open question is written here and work continues on it (rule 20). Rewrite, do not append.

**Status:** M1 and M1b (touch controls) done and live on Pages, 2026-12-22. M2 (Overdrive, drones, heavy weapons, the rigged frame) done 2026-12-22.

## 1. Decisions
| # | Topic | Decision | Who / when | Source |
|---|---|---|---|---|
| D1 | Structure | **Mission campaign**: hub, brief, deploy, arenas to a boss, story beat, refit. No roguelite runs, no 1-of-3 picks, no run map. Boss part drops, hangar, power cap, rarity and pilot tree stay. | owner, 2026-12-22 ("Mission campaign") | `docs/research/02-design-brief.md` 7 |
| D2 | Main frame | **VANGUARD, offence-first, a walking arsenal**: "Let's go with vanguard, but I'd like to see it more offensively focused. I want to see a ton of weapons on it". Reference image **A3** (`docs/research/concepts/a3-vanguard-armed-2.png`), picked 2026-12-22. In Overdrive every weapon deploys and fires. | owner, 2026-12-22; A3 pick 2026-12-22 (batch 1) | brief 7; `docs/figures.md` |
| D3 | Platform and stack | **3D, desktop browser, controller first.** Vite + plain three.js + TypeScript strict + Vitest + Playwright; fixed 60 Hz sim, no React in the loop (recipe 11). | owner, 2026-12-22 | brief 6, 7 |
| D4 | Hosting | **Public GitHub repo with Pages** ("Public repo + Pages"). | owner, 2026-12-22 | brief 7 |
| D5 | Presentation concept (rule 21) | **Reactor-sync cockpit**: the UI is the frame's own reactor telemetry. | owner, 2026-12-22 (batch 1) | `docs/presentation-concept.md` |
| D6 | Keyboard and mouse | **Mouse-look**: click to capture the mouse; mouse turns the camera, left button fires, right button or F melee, WASD, Shift dash, Space boost. | owner, 2026-12-22 (batch 1) | spec IN-1 |
| D7 | Title | **Keep the codename** "Project Vanguard" until M2; decide with the rigged frame on screen. | owner, 2026-12-22 (batch 1) | |
| D9 | Phone touch controls | **Touch controls on phones, before M2**: "There's no touch controls for mobile.  Add them". This widens D3: phones must work too (the pad stays first on desktop). A floating stick on the left half, a camera drag on the right half, and right-thumb buttons for rifle, blade, dash, boost and lock, plus a slot for Overdrive (M2). Shown on the first touch, or on a coarse pointer; hidden when a pad or keyboard is used. | owner, 2026-12-22 (relayed by the starting session) | spec TCH |
| D10 | Frame model route (rule 15) | **Full pipeline in M2**: re-pose A3 in Gemini (Claude in Chrome), Hunyuan3D shape and paint on the local studio, rig on the assembly-forge 17-bone skeleton with extra dash, guard and overdrive clips, checked in `?gallery`. | owner, 2026-12-22 (batch 2) | `docs/figures.md` 4 |
| D11 | GPU runs (rule 10) | **Approved for M2's frame model**: announce each job and run it without waiting, one job at a time, stop the studio after. Other GPU work still asks. | owner, 2026-12-22 (batch 2) | |
| D12 | Drone name | The tracking drone is **Pike**; the Bloom enemy keeps "Lancer". | owner, 2026-12-22 (batch 2) | spec DRN-1 |
| D13 | Difficulty | **One tuned difficulty until M5**; Story / Pilot / Ace arrive with the hangar. | owner, 2026-12-22 (batch 2) | |
| D14 | M2b before the boss | Owner: the animations are dull, the frame should move with the weight and speed of the genre's heavy war machines, and the enemies only make you kite. **M2b: movement first, then enemies that punish kiting.** Movement: walk to skate, skids, chained quick boosts with carry, heavy air control, takeoff squat, landing stomp, legs apart from the torso (spec MOVE-5..9, DASH-5, FRM). | owner, 2026-12-22 | |
| D15 | Overnight run to M5 | Owner, going to bed: continue through M5. Authorised: GPU studio runs through M5 (one job at a time, stopped after), Gemini concept art in the owner's Chrome with downloads, a push to Pages at the end of each milestone. New choices get a default logged here as a decision. | owner, 2026-12-22 | GPU models built 2026-12-23 (owner: "Build the GPU models"): 9 Bloom + the SKIRMISHER; Bloom stay static meshes, the boss plates and sacs, Bulwark shield and nest pods stay game pieces over them |
| D16 | M3 boss: the crawling hive | A building-sized hive: armour plates that break off, egg sacs that spawn Spores; phase 2 enrages (charges, a spore mortar barrage); phase 3 exposes the core. | owner, 2026-12-22 | |
| D17 | M4 hub: a menu hub | A hangar screen with the frame on display; briefings and refit are panels (phone friendly). | owner, 2026-12-22 | |
| D18 | M5 second frame: the A2 skirmisher | Lighter and faster: more boost and quick-boost charges, less armour, fewer heavies. | owner, 2026-12-22 | |
| D19 | Challenge target | On Pilot difficulty a kite-only pilot loses most sorties; one that boosts, flanks, dodges tells and uses the blade wins about 80% (sim: kite and fight autopilots). | owner, 2026-12-22 | |
| D20 | Overnight defaults (owner D19: pick and log): parts are bought with salvage on their first fit (no separate shop); the SKIRMISHER kit comes aboard with the first won sortie and flies the VANGUARD rig, slimmed and refinished, until its own model is built; skill points come from pilot xp (one per 250); Story / Pilot / Ace sit on the sortie card; the third sortie is the boss and the new second sortie is the Foundry Line (nests). Overturn any of these. | default, 2026-12-23 | |
| D21 | The VANGUARD built from rigid parts | The frame model is 12 separately generated parts (one Gemini concept and one Hunyuan High job each) fitted rigidly to the 17-bone rig, one skinned mesh, one 2048 atlas, the same 31 clips; it replaces the single-mesh model, whose edges stayed soft at three times the faces (`docs/detail-test.md`, `docs/parts-test.md`). | owner, 2026-12-23 | |
| D22 | Sound and story from the local Audio Studio | Effects (Stable Audio Open), music (ACE-Step 1.5) and three designed radio voices (Qwen3-TTS: Cmdr Vale at carrier ops, Rook the deck engineer, SYNC the frame's own system) are generated locally by `npm run audio:gen`, levelled by `npm run audio:measure`, and enabled in the game straight away so the owner can play with sound; they stay "not verified by ear" until the owner listens on `sounds.html` and the game. ElevenLabs stays the upgrade path for the voices (its CLI onboarding needs the owner in the browser). The back cannons fold forward onto the pods to fire (FRM-8). | owner, 2026-12-23 ("do both, keep going until you finish m6"); default for the voices | |
| D23 | Themed scenery for each sortie, built in code from a merged kit, textured from Flux | Owner 2026-12-23: "the block and circley blobs are making me go crazy. This doesn't look polished at all." Hard surfaces built procedurally (crisp edges, real metre sizes, pillars kept to their collision cylinders) rather than image-to-3D, which gives soft lumpy architecture; Flux klein for seamless textures and three skies (planet cleared from the mirrored half by an edit); about 6 GPU minutes. Nothing solid stands where the engine does not collide (ART-2). | owner, 2026-12-23 | |
| D24 | Hold dash to slide (DASH-6) | Owner 2026-12-23: "hold the button down so they can continuously dash around". A held quick boost slides at 27 m/s with a wide drift and 14 heat/s; the autopilot does not use it, so the sim is unchanged. | owner, 2026-12-23 | |
| D25 | Hits and deaths (VFX-1..9) | Owner 2026-12-23: "Enemies and hit effects." Sparks become streaks, smoke and fire become cloud puffs, every hit flashes a star flare; chunks that bounce and sink, ichor splats and scorches on the ground; bodies shoved by each blow, leaning into turns; killed Bloom fall, topple or flip by kind and sink instead of vanishing; a hurt edge and arc, a kill marker. Client only: the engine and balance are unchanged (sim 0 invariant failures, hit rate 69.8%). | owner, 2026-12-23 | |
| D26 | The carrier hangar and the menus (HUB-1..6) | Owner 2026-12-23: "carrier hub and menus afterwards". The hangar is rebuilt from the scenery kit: a maintenance cradle with catwalks, an open bay door onto the colony world from orbit, a ceiling crane, pod pallets and containers, light beams, dust and a welding torch. On short phone screens the hub panel narrows and the radio box keeps clear; the pause and end screens hide the HUD and the radio box; the end report fits a phone on its side; panels slide in. | owner, 2026-12-23 | |
| D27 | A skyline with depth and a dark hive floor (ART-8, ART-9) | Owner 2026-12-24: "fix the flat skyline and pale hive floor". The skyline becomes three rings of varied towers, cranes, stacks and spires, hazed toward the sky behind them with distance and rimmed with sky light; the mound's membrane is dark and wet with grooved glowing veins, and rough enough to drop the sun glare that made it pale. Visual only; no new textures, no GPU. Ambient occlusion left out (a screen-space pass costs too much on phones for this pass). | owner, 2026-12-24 | |
| D28 | Boost cancels and the double dash (DASH-1, DASH-7..10, MEL-7, FRM-9) | Owner 2026-12-24: "Build the plan" (dash cancels and double dashes, from a reference clip of the genre's melee cancel). Dash charges are gone: each quick boost costs 16 heat plus 5 for each boost already in the chain (0.8 s window), so four in a row reach 94 and the fifth overheats. A melee press in a boost breaks into a lunge; a boost in a blade step cancels it (before the hit: no hit, no damage); a boost out of a lunge keeps its speed and, with the stick centred, its line; a chained boost snaps onto its new line; a press inside chainFrom (now 0.1 s) is held, so two quick taps both count; a boost drops a beam charge or a missile paint. The lunge reaches 30 m at 50 m/s and the step waits while it flies in. Cancels cut the pose, flash and leave afterimages. Sim (40 games each, before -> after; 0 invariant failures): Kessler fight 37 -> 35, kite 7 -> 9, Ace fight 25 -> 36, Ace kite 4 -> 2; Foundry fight 39 -> 40, kite 16 -> 16, Ace fight 34 -> 38, Ace kite 3 -> 4; Mound fight 34 -> 39, kite 12 -> 6, Ace fight 27 -> 36, Ace kite 3 -> 1. Kiting still loses everywhere; Ace got much easier for a pilot who fights (flagged, enemies not retuned). | owner, 2026-12-24 | |
| D8 | Save key (rule 22) | `pv-save`; real-time autosave every 5 s, on surge start, pause and page hide (spec SAV-2). | default | spec SAV |

## 2. Open questions (each with a default; never blocks work)
| # | Question | Recommended default (in use) | Asked | Answer |
|---|---|---|---|---|
| Q1 | Frame reference A2 or A3 | A3 | 2026-12-22, batch 1 | A3 (D2) |
| Q2 | Presentation concept | Reactor-sync cockpit | 2026-12-22, batch 1 | yes (D5) |
| Q3 | KB+mouse camera | Mouse-look | 2026-12-22, batch 1 | yes (D6) |
| Q4 | Title | Keep the codename | 2026-12-22, batch 1 | codename until M2 (D7) |
| Q5 | Rig route for the frame (rule 15) | Re-pose A3, Hunyuan shape and paint, rig on the assembly-forge 17-bone skeleton, add dash/guard/overdrive clips | 2026-12-22, batch 2 | Full pipeline now (D10) |
| Q6 | GPU approval (rule 10) | Ask before each run | 2026-12-22, batch 2 | Approve M2 runs now (D11) |
| Q7 | Drone name clash (spec DRN-1) | The enemy keeps "Lancer"; the drone becomes "Pike" | 2026-12-22, batch 2 | Drone becomes Pike (D12) |
| Q8 | Difficulty | One tuned difficulty in M1; Story / Pilot / Ace in M5 | 2026-12-22, batch 2 | One difficulty until M5 (D13) |

Questions go through the multiple-choice UI, two batches of at most 4, recommended option first (rule 12).

## 3. Standing rules adopted
KB rules 1, 2, 6, 8-13, 19-30 apply without re-asking. Adapted:
- **22:** a real-time game snapshots on a timer and on pause/hide instead of per action (spec SAV-2).
- **25 (tile picking):** not applicable; there are no tiles in a third-person action game.
- **27 (mouse map for 3D boards):** replaced by the owner's mouse-look choice (D6); there is no board.
- **26 (preload models):** applied in M2: the frame GLB preloads at boot, nothing shows while it loads, the stand-in only on a failed load.

## 4. Milestones
| # | Milestone | Done when | Status | Date | Tokens (actual) |
|---|---|---|---|---|---|
| M0 | Scaffold, PLAN, spec with rule ids, presentation concept | Docs in place, `npm run build` green | done | 2026-12-22 | |
| M1 | One arena, VANGUARD stand-in: move, heat, dash, Phase Step, melee, main gun, one wave of Spores and Lancers, save and Continue | Playable on Pages with a screenshot; gates green; autopilot e2e | done | 2026-12-22 | engine agent about 0.21M |
| M1b | Touch controls for phones (D9) | Phone-size e2e: stick, each button, two fingers at once, a mission on touch input | done | 2026-12-22 | |
| M2 | Overdrive plus 2 drones and the heavy weapon groups; the rigged frame GLB in place | Overdrive in sim and e2e; GLB through `?gallery` | done | 2026-12-22 | sim 50/50, e2e 21/21, `?gallery` |
| M2b | Movement feel (MOVE-5..9, FRM), then enemies that punish kiting: smarter Lancers and Spores, five new roles, stagger, an encounter director, objectives | Movement: e2e drives every gait; enemies: a kite-only autopilot loses most sorties, a fighting one wins about 80% | done: kite 14/50, fight 45/50 | 2026-12-22 | |
| M3 | First hive boss with breakable parts and an enraged phase | Boss beaten by autopilot in sim | done: 19/20, mean 92 s (kite 4/20) | 2026-12-22 | |
| M4 | Mission layer: carrier hub, briefings, 3 missions, refit between them | Campaign save across missions | done: e2e win, reload, refit carries | 2026-12-23 | |
| M5 | Hangar: parts, rarity, power cap, pilot tree, 2nd frame kit | Loadout changes stats in sim | done: sim flies any loadout; unit HNG-1 | 2026-12-23 | |
| M6 | Story beats, voices, music, polish | `sounds.html` judged by ear | built; not yet judged by ear (owner) | 2026-12-23 | |

## 5. Out of scope for now
Co-op; a second frame as a character (other concepts return as frame kits, rivals or allies).

## Sources
Owner kickoff decisions 2026-12-22 (relayed by Project-Starter; `docs/research/02-design-brief.md` 7); batch 1 answers 2026-12-22; 3d-game-generation `rules.md`, `recipe.md`; tabletop-kb `virtually-off.md`.
