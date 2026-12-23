# 10 - Rules Spec (Project Vanguard, v0.1: M1 built, M2 specified)

**The spec is the product** (KB rule 2): the engine implements exactly this, tests are named by these ids, and every ambiguity found while building is logged in the last section as `RULING: <id> | <what we did> | <why>` with a status word instead of blocking. Where this spec and the design brief disagree, this spec wins. Every number in `code` is a key in `src/data/tuning.json` (default shown) or `src/data/missions.json`; the engine reads numbers only from data, and **the JSON wins** over the prose when they disagree. First guesses are *(tune)*; a change to one needs a `sim` result (rule 30).

Units are metres, seconds and radians. `y` is up, the ground is `y = 0`. A yaw of 0 faces `+z`; forward for yaw `a` is `(sin a, 0, cos a)`, right is `(-cos a, 0, sin a)` (three.js is right-handed with `y` up, so looking along `+z` the screen's right is `-x`). Turning right lowers the yaw.

Source documents: `docs/research/02-design-brief.md` sections 2, 3, 5 and 7 (owner decisions D1-D4, 2026-12-22); KB `recipe.md` section 11 (real-time variant).

Status per section: **M1** = built and tested now; **M2** = specified, not built.

---

## 0. Engine contract (ARCH) - M1
- **ARCH-1** `createGame(setup) -> State`. `setup = { missionId, seed: number, tuning?: Partial<Tuning> }` (`tuning` is a shallow-per-group override used by tests and the tuning panel).
- **ARCH-2** *(real-time variant)* `step(state, input) -> { state, events }` advances exactly one fixed tick of `dt` (1/60 s). Pure: never mutates its input, never throws on a bad input; a malformed input is sanitised (non-finite numbers become 0, sticks are clamped to length 1, missing booleans are false).
- **ARCH-3** *(real-time variant)* Every `PilotInput` is legal. An input that cannot act (dash with no charges, fire while venting) is ignored for that tick and emits nothing; `query.hud` explains why the action is unavailable (`dashReady`, `gunReady`). There is no empty-action dead end because time always advances.
- **ARCH-3a** `advance(state, inputOrPilot, seconds) -> { state, events }` runs `round(seconds / dt)` ticks. `inputOrPilot` is a fixed input or a function `(state) => PilotInput` called before every tick. It is the deterministic test hook (recipe section 11).
- **ARCH-4** `query.*` computes every number the UI shows (`query.hud`, `query.lockCandidates`, `query.saveSummary`). The client never does rules maths.
- **ARCH-5** `view(state) -> State` is the identity: one player, no hidden information. The autopilot reads the same state the HUD does.
- **ARCH-6** State is **plain JSON**: no classes, Maps, Sets, functions or `undefined` values. `JSON.parse(JSON.stringify(s))` deep-equals `s` (the save snapshot is the state; rule 22).
- **ARCH-7** Randomness comes only from a seeded sfc32 RNG whose four-word state lives in `state.rng`. Same seed + same input sequence = same game, tick for tick.
- **ARCH-8** Every state change that matters emits an event (section 9). Damage events carry their full breakdown (source, base, final, target hp after).
- **ARCH-9** *(real-time variant)* `state.tick` counts ticks; `state.stats` keeps the counters a bug report needs. The per-tick input list is not stored (RULING below).

## 1. Input (IN) - M1
- **IN-1** `PilotInput = { moveX, moveY, camYaw, camPitch, boost, dash, melee, fire, lockCycle }`. `moveX`/`moveY` are the stick in camera space (`+moveY` = away from the camera). `camYaw` and `camPitch` are the camera's facing, owned by the client. `boost` and `fire` are held; `dash`, `melee` and `lockCycle` are presses this tick (the client keeps a per-frame taps set so a tap shorter than a frame still counts).
- **IN-2** World move direction = `moveY * forward(camYaw) + moveX * right(camYaw)`, with length clamped to 1.

## 2. Frame movement (MOVE) - M1
- **MOVE-1** Horizontal velocity approaches `wish * speed` exponentially at rate `frame.moveAccel` (10/s). `speed = frame.moveSpeed` (16 m/s) x `frame.boostSpeedScale` (1.25) while boosting x `gun.moveScale` (0.8) while firing x `heat.ventMoveScale` (0.45) while venting. *(tune)*
- **MOVE-2** Facing turns toward a target yaw at `frame.turnRate` (12 rad/s). The target yaw is, in priority: the aim direction while firing (GUN-3); the lock target while locked (LOCK-1); else the move direction while moving; else unchanged.
- **MOVE-3** **Boost:** while `boost` is held and the frame is not venting, vertical velocity is set to `frame.boostClimb` (9 m/s) until `y` reaches `frame.hoverMax` (14 m), where it holds; heat rises `frame.boostHeatPerSec` (26/s). Otherwise gravity `frame.gravity` (30 m/s²) pulls the frame down to `y = 0`. Gravity is paused during a dash.
- **MOVE-4** The frame stays inside the arena circle (`arena.radius` 70 m, less `frame.radius` 2 m) and outside every pillar cylinder (pillar `r` + `frame.radius`); overlap is resolved by pushing it out along the shortest axis each tick.

## 3. Heat (HEAT) - M1
- **HEAT-1** Heat runs 0..`heat.max` (100). Boost (MOVE-3), dash (DASH-2), gun shots (GUN-2) and the third melee step (MEL-5) add heat.
- **HEAT-2** Any heat gain resets a cool-down timer; after `heat.coolDelay` (0.5 s) with no gain, heat falls `heat.coolPerSec` (30/s) to 0.
- **HEAT-3** **Overheat:** when heat reaches `heat.max` the frame **vents** for `heat.ventTime` (2 s): heat falls linearly from max to 0 over the vent; boost, dash and the gun are unavailable; movement is slowed (MOVE-1). Melee still works. Emits `overheat`, then `vented` when it ends.
- **HEAT-4** Heat never exceeds `heat.max`; a gain past it is clipped and triggers HEAT-3 on that tick.

## 4. Dash and Phase Step (DASH, PHASE) - M1
- **DASH-1** The frame holds up to `dash.charges` (3) dash charges. While below the maximum, one charge is restored every `dash.rechargeSec` (1.1 s) of continuous recharge. *(tune)*
- **DASH-2** A `dash` press with at least one charge, while not venting and not already dashing, spends a charge, adds `dash.heat` (18) heat, and moves the frame at `dash.speed` (42 m/s) for `dash.time` (0.22 s) in the world move direction (IN-2), or straight back from the facing when the stick is centred. Altitude is held. Emits `dash`.
- **DASH-3** A dash grants invulnerability for `dash.invuln` (0.25 s) from its start. A hit that lands on an invulnerable frame does no damage and emits `dodged`.
- **DASH-4** A dash cancels a melee combo in progress (MEL-6).
- **PHASE-1** **Phase Step:** when an enemy hit (a Spore blast, SPR-4, or a Lancer bolt, LAN-4) lands on the frame within the first `phase.window` (0.15 s) of a dash, it becomes a Phase Step instead of a plain dodge.
- **PHASE-2** On a Phase Step: the hit does no damage; the frame blinks to `phase.behind` (4.5 m) behind the attacker (on the far side of the attacker from the frame, at the frame's altitude, then MOVE-4 resolves overlap) and turns to face it; the dash ends; invulnerability is extended to `phase.invulnSec` (0.5 s); `phase.refundCharges` (1) dash charge is restored (never past the max); `phase.heatVent` (15) heat is removed. A bolt whose Lancer is dead gives every effect except the blink. Emits `phaseStep`.
- **PHASE-3** **Slow motion:** for `phase.slowmoSec` (0.5 s of real time) after a Phase Step, enemies, enemy bolts, spawning and the surge timers advance at `phase.slowScale` (0.3) x `dt`; the frame and its shots advance at full `dt`. A new Phase Step restarts the timer; it does not stack.

## 5. Melee: wing blades (MEL) - M1
- **MEL-1** A `melee` press with no combo running starts combo step 0. The combo has three steps with durations `melee.stepTime` ([0.32, 0.32, 0.46] s).
- **MEL-2** **Lunge:** at the start of a step a lunge target is chosen: the lock target if alive and within `melee.lungeRange` (16 m), else the nearest enemy within that range and within `melee.lungeConeDeg` (70°) of the facing. Until the step's hit moment the frame moves toward it at `melee.lungeSpeed` (26 m/s), stopping `melee.lungeStop` (4 m) short, and faces it. Stick input is ignored during a step.
- **MEL-3** **Hit moment:** at `melee.hitAt` ([0.12, 0.12, 0.2] s) into the step, every enemy whose horizontal distance minus its radius is at most `melee.range` (7.5 m), whose bearing is within half of `melee.arcDeg` (150°) of the facing, and whose height difference is at most `melee.maxDy` (4.5 m) takes `melee.damage[step]` ([28, 28, 55]) and is knocked back at `melee.knockback[step]` ([5, 5, 12] m/s) away from the frame. Each enemy is hit at most once per step.
- **MEL-4** **Chaining:** a `melee` press from `melee.queueFrom` (0.08 s) into steps 0 or 1 queues the next step, which starts when the current one ends. Otherwise the combo ends after its step.
- **MEL-5** Step 2 (the finisher) adds `melee.heat[2]` (8) heat when it starts; steps 0 and 1 add none.
- **MEL-6** A dash press cancels the combo at once (DASH-4). Venting does not block melee (HEAT-3).

## 6. Main gun: rail rifle (GUN) - M1
- **GUN-1** While `fire` is held, not venting and not in a melee step, the rifle fires one round every `gun.interval` (0.11 s).
- **GUN-2** Each round adds `gun.heat` (2.2) heat and travels at `gun.speed` (160 m/s) for at most `gun.range` (90 m), from a muzzle `gun.muzzleUp` (3.2 m) up and `gun.muzzleRight` (1.3 m) right of the frame's position along its facing.
- **GUN-3** **Aim:** at the lock target's centre if one is alive; else at the enemy within `gun.assistConeDeg` (12°) of the camera's forward ray (`camYaw`, `camPitch`) and within range that has the smallest angle; else straight along the camera's forward ray.
- **GUN-4** A round that touches an enemy sphere (its `radius`, centred at its `y + radius`) deals `gun.damage` (9) and is removed. A round that enters a pillar or leaves the arena or its range is removed. Hits are tested along the segment travelled each tick, so a fast round cannot pass through a target.

## 7. Lock-on (LOCK) - M1
- **LOCK-1** A `lockCycle` press locks the next enemy in `query.lockCandidates`: living, emerged enemies within `lock.range` (80 m), ordered by the angle from the camera's forward ray. With no lock it picks the first; with a lock it picks the one after the current (wrapping), and clears the lock when there is no other candidate and the current is the only one.
- **LOCK-2** The lock clears when its target dies. The client turns the camera toward the lock target; the engine uses it for MOVE-2, MEL-2 and GUN-3.

## 8. The Bloom: swarm enemies (SPR, LAN, SWM) - M1
- **SWM-1** Every enemy has `kind`, `hp`, `hpMax`, `radius` and a behaviour state. It **emerges** from a vent for `<kind>.emergeSec`; while emerging it does not move, attack or appear in lock candidates, but it can be damaged.
- **SWM-2** Enemies push apart from each other (circles of their radii), are pushed out of pillars and the frame's circle (`frame.radius`), and stay inside the arena. The frame is never pushed by enemies.
- **SWM-3** At 0 hp an enemy dies (emits `kill` with the killing source). A dead enemy is removed the same tick.
- **SPR-1** **Spore** (`spore.*`): fast chaff, `hp` 20, `radius` 1.1, ground-bound.
- **SPR-2** It runs straight at the frame's ground position at `spore.speed` (9 m/s).
- **SPR-3** When the 3D distance from its centre to the frame's centre (`y + frame.hitHeight`) is at most `spore.triggerRange` (4 m) it stops and winds up for `spore.windupSec` (0.55 s), glowing (the client shows it).
- **SPR-4** At the end of the wind-up it bursts: if that distance is at most `spore.blastRadius` (5 m) the hit lands on the frame for `spore.blastDamage` (9) (or is dodged or Phase Stepped, DASH-3, PHASE-1). The Spore dies either way; a self-burst is not a kill for the frame. A Spore killed during its wind-up does not burst.
- **LAN-1** **Lancer** (`lancer.*`): ranged spitter, `hp` 70, `radius` 1.6.
- **LAN-2** It moves to hold `lancer.preferredRange` (28 m) ± `lancer.rangeBand` (6 m) from the frame at `lancer.speed` (6 m/s), strafing sideways at `lancer.strafeSpeed` (4 m/s) in a direction it picks at random when it emerges and flips after each shot.
- **LAN-3** Every `lancer.attackInterval` (3.2 s) plus a random 0..`lancer.attackJitter` (1 s) it winds up for `lancer.windupSec` (0.7 s), then fires a bolt from `lancer.aimHeight` (2.4 m) at the frame's centre as it is at that moment.
- **LAN-4** A bolt flies at `lancer.boltSpeed` (32 m/s) for `lancer.boltLife` (4 s). It lands on the frame when its sphere (`lancer.boltRadius` 0.8) touches the frame's sphere (`frame.hitRadius` 2.6 around the centre) for `lancer.boltDamage` (7), or is dodged or Phase Stepped. Pillars stop bolts.

## 9. Mission: one wave of surges (MIS) - M1
- **MIS-1** A mission (`missions.json`) has an arena (radius, player start, pillars, vents) and a list of **surges**, each a count of Spores and Lancers.
- **MIS-2** The first surge starts `mission.firstSurgeDelay` (2 s) after the game starts; each later one `mission.surgeDelay` (3 s) after the previous surge is fully cleared (spawn queue empty and no enemy alive). Emits `surge` when one starts.
- **MIS-3** A surge's enemies spawn one every `mission.spawnInterval` (0.35 s), Lancers after Spores, from the vents in turn (vent index = spawn count mod vents), offset by a random amount up to `mission.spawnJitter` (3 m) on each axis.
- **MIS-4** When the last surge is cleared the mission is **won** (`status: 'won'`, emits `missionComplete`). When the frame's armour reaches 0 it is **lost** (`status: 'lost'`, emits `missionFailed`). A finished game ignores further input; `step` only advances `tick`.
- **MIS-5** Armour: the frame has `frame.hpMax` (100) and no repair in M1.
- **MIS-6** Caps: at most `caps.projectiles` (400) projectiles (the oldest is dropped) and `caps.enemies` (80) living enemies (spawning waits).

## 10. Events (EVT) - M1
`EVT-1` The event union: `surge {index, of}`, `spawn {id, kind}`, `shot {from, to}`, `hit {target, source, base, final, hpAfter}` (target `"frame"` or an enemy id), `kill {id, kind, source}`, `burst {id, pos}`, `boltFired {id, from}`, `dash {dir}`, `dodged {source}`, `phaseStep {from, to, attackerId}`, `slash {step}`, `overheat`, `vented`, `lock {id | null}`, `missionComplete`, `missionFailed`.

## 11. Overdrive (OVD) - M2, not built
- **OVD-1** An Overdrive gauge runs 0..`overdrive.max` (100). It fills from damage dealt (`overdrive.perDamage` 0.12 per point *(tune)*), Phase Steps (`overdrive.perPhase` 12) and parts broken (M3). It does not drain while below max.
- **OVD-2** At max, pressing Overdrive (both stick clicks, or `Y`; keyboard `V`) starts it for `overdrive.duration` (12 s *(tune)*): no heat gain, dash charges refill at 3x, every hit that lands is turned into an automatic Phase Step (PHASE-2 without the window), and every weapon on the frame deploys (OVD-4).
- **OVD-3** **Overdrive Break:** pressing Overdrive again during it ends it early with a finisher whose damage is `overdrive.breakBase` (60) + `overdrive.breakPerSec` (10) per remaining second, in a `overdrive.breakRadius` (14 m) sphere, shaped by the equipped drones (DRN-4).
- **OVD-4** *Walking arsenal (D2):* during Overdrive the heavy groups fire without heat or ammo: shoulder missile grids volley every `overdrive.missileEvery` (1.5 s) at up to 8 targets; the back beam cannons fire on the lock target every 2 s.

## 12. Heavy weapon groups (WPN) - M2, not built
- **WPN-1** Four weapon groups on the pad (design brief section 7): melee (`X`), main gun (`RT`), heavies (`RB`: back beam cannons, charge and release), micro-missiles (`LT` hold to paint up to 8 targets, release to fire). Each has its own heat or ammo cost in `tuning.json`.
- **WPN-2** An Arc meter (0..100) fills from melee hits; two weapon skills spend it (bound to `LB + X` and `LB + RT`).

## 13. Drones (DRN) - M2, not built
- **DRN-1** Two drone slots. M2 ships **Lancer drone** (fires a tracking shot at the lock target every 1.2 s) and **Aegis drone** (a frontal shield that absorbs one hit, recharges in 8 s). *(The drone and the Bloom Lancer share a name in the brief; rename one in M2: RULING below.)*
- **DRN-2** Drones follow the frame at fixed offsets and are not targetable in M2.
- **DRN-3** Drone choice is part of the saved loadout.
- **DRN-4** Each drone shapes the Overdrive Break: Lancer adds a tracking volley, Aegis leaves a 3 s shield.

## 13b. Touch controls (TCH) - M1b, client
Owner D9, 2026-12-22. These rules live in the client (`src/client/touch.ts`), which turns touches into the same `PilotInput` [IN-1] that the pad and keyboard produce; the engine does not know which device was used.
- **TCH-1** **Move stick:** a touch that starts on the left half of the screen, and not on a button, places a floating stick under the thumb. Tilt is the offset from where it started, clamped to a radius of 58 px, with a dead zone of 14% of that radius. Up the screen is `+moveY`. When the thumb runs more than 1.35 radii past the rim, the base follows it. Lifting the thumb returns the stick to centre.
- **TCH-2** **Camera:** a drag that starts on the right half of the screen, not on a button, turns the camera, using the same sensitivity per pixel as the mouse.
- **TCH-3** **Buttons (right thumb):** RIFLE (held: `fire`), BLADE (press: `melee`), DASH (press: `dash`), BOOST (held: `boost`), LOCK (press: `lockCycle`), and a pause button. An OVERDRIVE slot is drawn but stays inert until M2 (OVD-2). A thumb that slides from one button onto another moves the press there (dash, then slide onto the rifle).
- **TCH-4** **Multi-touch:** every control tracks its own `pointerId` with pointer capture and ends on `pointerup`, `pointercancel` or `lostpointercapture`. The stick, the camera drag and any number of buttons can be held at once. Window `blur` and hiding the overlay release everything.
- **TCH-5** **When it shows:** during play, once the last input came from touch. A coarse pointer counts as touch before any input arrives. A key press, the mouse, or a pad button or stick hides it again.
- **TCH-6** **Phone layout:** with the overlay shown, nothing in the HUD sits under a thumb. The reactor ring and armour move to the top of the screen, and the canvas and the overlay carry `touch-action: none`. Rule 24 holds: no selection, callout or highlight on a long press.

## 14. Save (SAV) - M1
- **SAV-1** Envelope `{ game: "project-vanguard", version, savedAt, setup, seed, tick, summary, snapshot }` under the storage key `pv-save`. **The snapshot is what reopens** (rule 22).
- **SAV-2** *(real-time, adapted from per-action autosave)* Autosave when a game starts (before the first frame is drawn), every 5 s of play, when a surge starts, on pause, and when the page is hidden or closed. Continue names the mission, the surge, kills, armour and how long ago it was saved (`query.saveSummary`), and reopens on the same tick, paused.
- **SAV-3** An unreadable, foreign, wrong-version or unknown-mission save is refused with a reason and an offer to discard. Discard asks once more. Refused storage says that saving is off and why. A finished mission clears the save.

## 15. Invariants (INV) - checked by `sim` after every tick
- **INV-1** `0 <= frame.hp <= hpMax`; `0 <= heat <= heat.max`; `0 <= dashCharges <= dash.charges`; every enemy has `0 < hp <= hpMax` (dead ones are removed).
- **INV-2** Every position is finite; the frame and every enemy are inside the arena and outside every pillar (tolerance 0.05 m); `0 <= frame.y <= hoverMax`.
- **INV-3** `tick` rises by exactly 1 per step; `status` never leaves `won` or `lost`; `surge.index` never falls.
- **INV-4** `view` leaks nothing (identity, ARCH-5).
- **INV-5** Save then load (`JSON.parse(JSON.stringify(s))`) deep-equals the state.
- **INV-6** Projectile and enemy counts respect `caps`.

## 16. Rulings log
`RULING: <rule id> | <what we did> | <why>` and a status word. One per line, newest last.

- RULING: ARCH-9 | The per-tick input list is not stored in the state or the save | At 60 inputs per second it would grow by about 1 MB per 5 minutes; a bug report carries the seed, the tick and the snapshot instead | provisional
- RULING: SAV-2 | A real-time game autosaves on a 5 s timer and on pause/hide instead of "after every accepted action" | Rule 22 says real-time games save at checkpoints; a snapshot every few seconds is closer to "the same spot" than a per-wave checkpoint | provisional
- RULING: PHASE-1 | The Phase Step window is measured from the dash start (early dash), not either side of the hit | A dash pressed after a hit cannot undo the hit; the window rewards reading the wind-up | provisional
- RULING: DRN-1 | The design brief uses "Lancer" for both a drone and a Bloom enemy | The enemy keeps the name in M1; the drone is renamed when M2 builds it | open
- RULING: GUN-1 | The main gun in M1 is the rail rifle as an automatic (9 rounds/s) | The swarm needs a hose; the charged rail shot becomes a heavy in WPN-1 | provisional
- RULING: IN-1 | camPitch is positive looking up; the camera ray starts at the frame's centre (pos.y + frame.hitHeight) for aim assist and lock ordering | The spec gives no sign or origin; three.js pitch convention | provisional
- RULING: MEL-2 | A melee press during a dash is ignored; the lunge ends and the frame's horizontal velocity is zeroed at the hit moment | A dash is a commitment (ARCH-3); zeroing stops the frame sliding through the target | provisional
- RULING: MEL-3 | "Height difference" is |enemy.pos.y - frame.pos.y| (ground positions) | Enemies are ground-bound, so a boosting frame above maxDy cannot melee | provisional
- RULING: SWM-2 | Knockback velocity decays at rate frame.moveAccel; a hovering frame (feet above the enemy's top) does not push enemies | No dedicated tuning key exists; reuse an existing rate | provisional
- RULING: MOVE-4 | Pillars are infinite columns for the frame and enemies (INV-2 has no height); rounds and bolts respect pillar height h | Keeps INV-2 simple and checkable | provisional
- RULING: GUN-4 | A round also dies when it goes below y = 0; the hit sphere is enemy radius + gun.radius | Rounds aimed downward must not fly under the floor; gun.radius exists in tuning | provisional
- RULING: GUN-3 | Aim assist considers every living enemy (emerging ones can be damaged) within gun.range | Matches GUN-4 | provisional
- RULING: HEAT-3 | Heat removal from a Phase Step is ignored while venting | Heat is driven by the vent timer then | provisional
- RULING: PHASE-3 | During slow motion an enemy hit lands later in real time, so it is usually past the phase window and becomes a plain dodge | The window is real time from the dash start | provisional
- RULING: EVT-1 | boltFired.id is the bolt's projectile id (the Lancer is projectile.sourceId) | Matches shot.id | provisional
- RULING: MIS-4 | If armour reaches 0 on the same tick the last enemy dies, the mission is lost | Loss is checked first | provisional
- RULING: IN-2 | Right for yaw a is (-cos a, 0, sin a) (coordinator correction): at yaw 0, moveX=+1 moves toward -x and turning right lowers the yaw | three.js is right-handed with y up | provisional

## Sources
`docs/research/02-design-brief.md` (2026-12-22, sections 2, 3, 5, 7); the owner's decisions D1-D4 of 2026-12-22; 3d-game-generation `rules.md`, `recipe.md` section 11; tabletop-kb `virtually-off.md`.
