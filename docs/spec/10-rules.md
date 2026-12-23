# 10 - Rules Spec (Project Vanguard, v0.2: M1 built, M2 specified for building)

**The spec is the product** (KB rule 2): the engine implements exactly this, tests are named by these ids, and every ambiguity found while building is logged in the last section as `RULING: <id> | <what we did> | <why>` with a status word instead of blocking. Where this spec and the design brief disagree, this spec wins. Every number in `code` is a key in `src/data/tuning.json` (default shown) or `src/data/missions.json`; the engine reads numbers only from data, and **the JSON wins** over the prose when they disagree. First guesses are *(tune)*; a change to one needs a `sim` result (rule 30).

Units are metres, seconds and radians. `y` is up, the ground is `y = 0`. A yaw of 0 faces `+z`; forward for yaw `a` is `(sin a, 0, cos a)`, right is `(-cos a, 0, sin a)` (three.js is right-handed with `y` up, so looking along `+z` the screen's right is `-x`). Turning right lowers the yaw.

Source documents: `docs/research/02-design-brief.md` sections 2, 3, 5 and 7 (owner decisions D1-D4, 2026-12-22); KB `recipe.md` section 11 (real-time variant).

Status per section: **M1** = built and tested; **M2** = specified 2026-12-22 for building now (owner: "start M2: Overdrive, drones and heavy weapons", 2026-12-22; batch 2 answers D10-D13 in PLAN).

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
- **IN-1** `PilotInput = { moveX, moveY, camYaw, camPitch, boost, dash, melee, fire, lockCycle, beam, missiles, overdrive, skill1, skill2 }`. `moveX`/`moveY` are the stick in camera space (`+moveY` = away from the camera). `camYaw` and `camPitch` are the camera's facing, owned by the client. `boost`, `fire`, `beam` and `missiles` are held; `dash`, `melee`, `lockCycle`, `overdrive`, `skill1` and `skill2` are presses this tick (the client keeps a per-frame taps set so a tap shorter than a frame still counts). A missing M2 field is false (ARCH-2), so an M1-shaped input is still legal. `aimFrom` (M2 fix, owner report 2026-12-22) is the camera's world position, where the crosshair ray starts; `null` or a malformed value means the frame's centre (the M1 behaviour, used by the autopilot).
- **IN-1a** *(M2, client)* Device map. Pad: left stick move, right stick camera, `A` boost, `B` dash, `X` blade, `RT` rifle, `RB` beam cannons (hold to charge, release), `LT` missiles (hold to paint, release), `Y` or both stick clicks Overdrive, `RS` click lock, `LB + X` Wing Storm, `LB + RT` Blade Rush (while `LB` is held, `X` and `RT` give the skill instead of the blade and the rifle). Keyboard and mouse: as D6, plus `E` beam (hold), `Q` missiles (hold), `V` Overdrive, `1` Wing Storm, `2` Blade Rush, lock on `Tab`, `R` or the middle button. Touch: section 13b.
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
- **MEL-3** **Hit moment:** at `melee.hitAt` ([0.12, 0.12, 0.2] s) into the step, every enemy whose horizontal distance minus its radius is at most `melee.range` (7.5 m), whose bearing is within half of `melee.arcDeg` (150°) of the facing, and whose height difference is at most `melee.maxDy` (4.5 m) takes `melee.damage[step]` ([28, 28, 55]) and is knocked back at `melee.knockback[step]` ([5, 5, 12] m/s) away from the frame. Each enemy is hit at most once per step. The hit moment emits `strike {step, pos, yaw, hits}` with the frame's position and facing *at that moment* (after the lunge) and each enemy hit; the client draws the blade arc and the impacts from it, not from `slash` (which marks the step's start for the animation). *(added 2026-12-22 after the owner's report that the swing did not land where it was drawn)*
- **MEL-4** **Chaining:** a `melee` press from `melee.queueFrom` (0.08 s) into steps 0 or 1 queues the next step, which starts when the current one ends. Otherwise the combo ends after its step.
- **MEL-5** Step 2 (the finisher) adds `melee.heat[2]` (8) heat when it starts; steps 0 and 1 add none.
- **MEL-6** A dash press cancels the combo at once (DASH-4). Venting does not block melee (HEAT-3).

## 6. Main gun: rail rifle (GUN) - M1
- **GUN-1** While `fire` is held, not venting and not in a melee step, the rifle fires one round every `gun.interval` (0.11 s).
- **GUN-2** Each round adds `gun.heat` (2.2) heat and travels at `gun.speed` (160 m/s) for at most `gun.range` (90 m), from a muzzle `gun.muzzleUp` (3.2 m) up and `gun.muzzleRight` (1.3 m) right of the frame's position along its facing.
- **GUN-3** **Aim** *(rewritten 2026-12-22 after the owner's report that rounds never hit: the old ray ran parallel to the crosshair, 3.6 m under and 1.9 m left of it, so it met the crosshair's target only between about 25 and 40 m)*. The **crosshair ray** starts at `aimFrom` (else the frame's centre) and runs along (`camYaw`, `camPitch`). Rounds fly from the muzzle (GUN-2) toward the aim point, so they converge on what the crosshair is on. The aim point is, in priority: the lock target's centre if one is alive; else the centre of the enemy, within `gun.range` of the frame, with the smallest angle off the crosshair ray measured from its start if that angle is within `gun.assistConeDeg` (12°); else the first thing the crosshair ray touches (an enemy sphere, a pillar, or the ground) beyond the frame; else the point on the ray `gun.range` past the frame.
- **GUN-4** A round that touches an enemy sphere (its `radius`, centred at its `y + radius`) deals `gun.damage` (9) and is removed. A round that enters a pillar or leaves the arena or its range is removed. Hits are tested along the segment travelled each tick, so a fast round cannot pass through a target.

## 7. Lock-on (LOCK) - M1
- **LOCK-1** A `lockCycle` press locks the next enemy in `query.lockCandidates`: living, emerged enemies within `lock.range` (80 m) of the frame, ordered by the angle off the crosshair ray (GUN-3: from `aimFrom`, else the frame's centre). With no lock it picks the first; with a lock it picks the one after the current (wrapping), and clears the lock when there is no other candidate and the current is the only one.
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

`EVT-2` *(M2)* Added: `strike {step, pos, yaw, hits}` (MEL-3, ARC-3 uses step `'rush'`), `overdriveStart`, `overdriveEnd {broken}`, `overdriveBreak {pos, radius, damage}`, `beam {from, to, charge01, hits}`, `paint {id}`, `volley {count, targets}`, `explode {pos}`, `pike {id, targetId}`, `shielded {source}`, `skill {kind}`. `hit` and `kill` sources widen to OVD-7's list.

## 11. Overdrive (OVD) - M2
Owner D2: "a ton of weapons on it"; in Overdrive every weapon deploys and fires.
- **OVD-1** **Gauge:** `frame.od` runs 0..`overdrive.max` (100). While Overdrive is not running it fills by `overdrive.perDamage` (0.12) per point of damage the frame's weapons deal (every source in OVD-5 except the Break itself), and by `overdrive.perPhase` (12) per Phase Step (PHASE-2). It is clipped at max and never drains on its own. *(tune)*
- **OVD-2** **Start:** an `overdrive` press with the gauge at max and Overdrive not running starts it for `overdrive.duration` (12 s of frame time; slow motion does not stretch it). On start: any vent ends and heat goes to 0; the gauge is spent to 0 and does not fill until it ends. Emits `overdriveStart`.
- **OVD-3** **While running:**
  - heat does not rise (every heat gain is ignored);
  - dash charges recharge `overdrive.dashRechargeScale` (3) times as fast, and Arc gains are multiplied by `overdrive.arcScale` (3);
  - frame speed (MOVE-1) is multiplied by `overdrive.speedScale` (1.15) and every point of damage the frame's weapons deal by `overdrive.damageScale` (1.2);
  - missiles cost no ammo (MSL-1) and the beam cannons charge `overdrive.beamChargeScale` (2) times as fast;
  - **auto Phase Step:** every enemy hit that lands on the frame (not already dodged by invulnerability) becomes a Phase Step: PHASE-2 applies in full, but slow motion (PHASE-3) does not start and the gauge does not fill.
- **OVD-4** **Walking arsenal (D2):** while running, every `overdrive.missileEvery` (1.5 s) the shoulder grids fire a free volley of one missile at each of the first `overdrive.missileTargets` (8) lock candidates (LOCK-1 order, using the input's camera), and every `overdrive.beamEvery` (2 s) the back cannons fire a full-charge beam (BEAM-2, no heat) at the lock target, or at the first lock candidate when there is no lock. Each timer starts at its full interval. No candidate means that shot is skipped and its timer restarts.
- **OVD-5** **Overdrive Break:** an `overdrive` press while running, at least `overdrive.breakMinSec` (0.5 s) after the start, ends it with a finisher: every living enemy whose centre is within `overdrive.breakRadius` (14 m, 3D) of the frame's centre takes `overdrive.breakBase` (60) + `overdrive.breakPerSec` (10) x the whole seconds left (rounded down), and is knocked back at `overdrive.breakKnockback` (16 m/s). The equipped drones shape it (DRN-5). Emits `overdriveBreak {pos, radius, damage}` then `overdriveEnd {broken: true}`.
- **OVD-6** When the timer runs out Overdrive ends with no finisher: `overdriveEnd {broken: false}`. Either way the gauge stays at 0 and starts filling again.
- **OVD-7** Damage sources the frame deals (for `hit`, `kill` and the stats): `gun`, `melee`, `beam`, `missile`, `pike`, `storm`, `rush`, `break`.

## 12. Heavy weapon groups (BEAM, MSL, ARC) - M2
**WPN-1** Four weapon groups (design brief section 7): the wing blades (MEL), the rail rifle (GUN), the back beam cannons (BEAM) and the shoulder missile grids (MSL), plus two Arc skills (ARC). None of BEAM, MSL or ARC can start during a melee step, a skill, or a dash; firing one cancels nothing else. **WPN-2** BEAM, MSL and GUN all aim with GUN-3.

- **BEAM-1** **Charge:** while `beam` is held, not venting and not in a melee step or a skill, and the cannon cooldown is 0, `frame.beamCharge` rises by `dt` (x OVD-3's scale) up to `beam.chargeMax` (1.2 s), adding `beam.chargeHeatPerSec` (20/s) heat. Frame speed is multiplied by `beam.moveScale` (0.6) while charging. Venting, a melee press, or a skill drops the charge to 0 without firing.
- **BEAM-2** **Release:** when `beam` is let go with `beamCharge >= beam.minCharge` (0.35 s), the cannons fire a straight beam from `beam.muzzleUp` (6.6 m) above the frame's position toward the GUN-3 aim point, `beam.range` (100 m) long and `beam.radius` (1.2 m) wide. It stops at the first pillar (pillar height counts, MOVE-4 RULING) and **pierces** every enemy it touches before that. Each takes `beam.damageMin` (40) + (`beam.damageMax` (120) - `damageMin`) x `(charge - minCharge) / (chargeMax - minCharge)`. A release below `minCharge` fires nothing. A shot adds `beam.fireHeat` (22) heat and sets the cooldown to `beam.cooldown` (2.5 s). The beam is instant (one tick). Emits `beam {from, to, charge01, hits}`. *(tune)*
- **MSL-1** **Paint:** while `missiles` is held (not venting, not in a melee step or a skill), every `missiles.paintEvery` (0.16 s), starting the tick the hold begins, the first lock candidate (LOCK-1 order) within `missiles.range` (70 m) that is not already painted is added to `frame.painted`, up to `missiles.maxTargets` (8) and, outside Overdrive, no more than `frame.missileAmmo`. Painted enemies that die are dropped from the list. Emits `paint {id}`.
- **MSL-2** **Fire:** letting go of `missiles` fires one missile at each painted enemy (still alive), then clears the list; with nothing painted it fires nothing. Each missile costs 1 ammo (not in Overdrive) and adds `missiles.heat` (3) heat. Missiles leave from `missiles.muzzleUp` (7.2 m) above the frame, alternating shoulders `missiles.muzzleSide` (1.8 m) either side, with a first velocity of `missiles.speed` (48 m/s) pointing up and out (half up, half toward the target). Emits `volley {count, targets}`.
- **MSL-3** **Flight:** a missile turns its velocity toward its target's centre at up to `missiles.turnRate` (5 rad/s) and keeps its speed; if the target is gone it flies straight. It lives `missiles.life` (3 s). It explodes on touching any enemy sphere (`missiles.radius` 0.5 added), a pillar, or the ground: the enemy touched takes `missiles.damage` (22) and every other enemy within `missiles.splash` (3.5 m) of the explosion takes `missiles.splashDamage` (10). Emits `explode {pos}`. Missiles feel no slow motion (they are the frame's).
- **MSL-4** **Ammo:** `missiles.ammo` (16) rounds. While not painting, one round comes back every `missiles.reloadSec` (0.6 s).
- **ARC-1** **Arc meter:** `frame.arc` runs 0..`arc.max` (100) and fills `arc.perMeleeHit` (8) for every enemy a blade step hits (MEL-3) and `arc.perSkillHit` (3) for every enemy a skill hits, multiplied in Overdrive (OVD-3).
- **ARC-2** **Wing Storm** (`skill1`): costs `arc.stormCost` (50). The frame spins its wing blades for `arc.stormTime` (0.45 s): on the press tick every enemy within `arc.stormRadius` (9 m, horizontal, minus its radius) and `melee.maxDy` height takes `arc.stormDamage` (45) and is knocked back at `arc.stormKnockback` (14 m/s). The frame is invulnerable for the spin and cannot move, fire or melee during it. Emits `skill {kind: 'storm'}`.
- **ARC-3** **Blade Rush** (`skill2`): costs `arc.rushCost` (50) and needs a target: the lock target if alive within `arc.rushRange` (30 m), else the nearest emerged enemy within that range; with none the press does nothing and spends nothing. The frame flies at it at `arc.rushSpeed` (60 m/s), invulnerable, until it is within `melee.lungeStop` (4 m) of the target or `arc.rushTime` (0.5 s) passes, then strikes once: the target and every enemy that MEL-3's range, arc and height would hit take `arc.rushDamage` (70), knocked back at `melee.knockback[2]`. Emits `skill {kind: 'rush'}`.
- **ARC-4** A skill press during a dash, a melee step or another skill is ignored; a dash press cancels nothing in a skill (skills are commitments).

## 13. Drones (DRN) - M2
Owner D12 (2026-12-22): the drone is **Pike**; the Bloom enemy keeps "Lancer".
- **DRN-1** **Loadout:** `setup.loadout = { drones: DroneKind[] }`, up to `drones.slots` (2) different kinds. Missing loadout = `["pike", "aegis"]`. An unknown kind or a duplicate is dropped (ARCH-2 spirit: sanitise, never throw). M2 ships two kinds.
- **DRN-2** Drones follow the frame (the client draws them at fixed offsets above the shoulders) and cannot be hit. Their shots leave from `drones.muzzleUp` (7.5 m) above the frame.
- **DRN-3** **Pike drone:** every `pike.interval` (1.2 s) it fires a homing shot at the lock target, or else the first lock candidate, within `pike.range` (60 m); with no target its timer waits at 0 and it fires the moment one appears. The shot flies like a missile (MSL-3) at `pike.speed` (70 m/s), turning `pike.turnRate` (7 rad/s), for `pike.life` (2.5 s), and deals `pike.damage` (12) with no splash. Emits `pike {id, targetId}`.
- **DRN-4** **Aegis drone:** holds one frontal shield. An enemy hit that lands on the frame (after dash invulnerability and Overdrive's auto Phase Step) from a point within half of `aegis.arcDeg` (140 deg) of the frame's facing, measured from the frame to the attacker for a burst or to the bolt for a bolt, is absorbed instead: no damage, the shield drops, and it comes back `aegis.rechargeSec` (8 s) later. Emits `shielded {source}`.
- **DRN-5** **Break shaping (OVD-5):** with Pike, the Break also fires `pike.breakVolley` (6) Pike shots, dealt round-robin to the lock candidates (none if there are none). With Aegis, the Break leaves the frame invulnerable for `aegis.breakShieldSec` (3 s) and restores the shield.
- **DRN-6** The loadout lives in `setup`, so it is in the save (SAV-1) and a hangar can change it later (M5).

## 13b. Touch controls (TCH) - M1b, client
Owner D9, 2026-12-22. These rules live in the client (`src/client/touch.ts`), which turns touches into the same `PilotInput` [IN-1] that the pad and keyboard produce; the engine does not know which device was used.
- **TCH-1** **Move stick:** a touch that starts on the left half of the screen, and not on a button, places a floating stick under the thumb. Tilt is the offset from where it started, clamped to a radius of 58 px, with a dead zone of 14% of that radius. Up the screen is `+moveY`. When the thumb runs more than 1.35 radii past the rim, the base follows it. Lifting the thumb returns the stick to centre.
- **TCH-2** **Camera:** a drag that starts on the right half of the screen, not on a button, turns the camera, using the same sensitivity per pixel as the mouse.
- **TCH-3** **Buttons (right thumb):** RIFLE (held: `fire`), BLADE (press: `melee`), DASH (press: `dash`), BOOST (held: `boost`), LOCK (press: `lockCycle`), and a pause button. OVERDRIVE (press: `overdrive`, lit when the gauge is full or Overdrive is running). *(M2)* BEAM (held: `beam`), MSL (held: `missiles`), and two skill buttons STORM (`skill1`) and RUSH (`skill2`) that light when the Arc meter can pay for them. A thumb that slides from one button onto another moves the press there (dash, then slide onto the rifle).
- **TCH-4** **Multi-touch:** every control tracks its own `pointerId` with pointer capture and ends on `pointerup`, `pointercancel` or `lostpointercapture`. The stick, the camera drag and any number of buttons can be held at once. Window `blur` and hiding the overlay release everything.
- **TCH-5** **When it shows:** during play, once the last input came from touch. A coarse pointer counts as touch before any input arrives. A key press, the mouse, or a pad button or stick hides it again.
- **TCH-6** **Phone layout:** with the overlay shown, nothing in the HUD sits under a thumb. The reactor ring and armour move to the top of the screen, and the canvas and the overlay carry `touch-action: none`. Rule 24 holds: no selection, callout or highlight on a long press.

## 14. Save (SAV) - M1
- **SAV-1** Envelope `{ game: "project-vanguard", version, savedAt, setup, seed, tick, summary, snapshot }` under the storage key `pv-save`. **The snapshot is what reopens** (rule 22). *(M2)* The state is `v: 2` and the envelope version is 2; an M1 save (version 1) is refused as an old version (SAV-3), which is allowed because a sortie lasts minutes.
- **SAV-2** *(real-time, adapted from per-action autosave)* Autosave when a game starts (before the first frame is drawn), every 5 s of play, when a surge starts, on pause, and when the page is hidden or closed. Continue names the mission, the surge, kills, armour and how long ago it was saved (`query.saveSummary`), and reopens on the same tick, paused.
- **SAV-3** An unreadable, foreign, wrong-version or unknown-mission save is refused with a reason and an offer to discard. Discard asks once more. Refused storage says that saving is off and why. A finished mission clears the save.

## 15. Invariants (INV) - checked by `sim` after every tick
- **INV-1** `0 <= frame.hp <= hpMax`; `0 <= heat <= heat.max`; `0 <= dashCharges <= dash.charges`; every enemy has `0 < hp <= hpMax` (dead ones are removed).
- **INV-2** Every position is finite; the frame and every enemy are inside the arena and outside every pillar (tolerance 0.05 m); `0 <= frame.y <= hoverMax`.
- **INV-3** `tick` rises by exactly 1 per step; `status` never leaves `won` or `lost`; `surge.index` never falls.
- **INV-4** `view` leaks nothing (identity, ARCH-5).
- **INV-5** Save then load (`JSON.parse(JSON.stringify(s))`) deep-equals the state.
- **INV-6** Projectile and enemy counts respect `caps`.
- **INV-7** *(M2)* `0 <= od <= overdrive.max`; `0 <= arc <= arc.max`; `0 <= missileAmmo <= missiles.ammo`; `painted` has at most `missiles.maxTargets` distinct ids; `0 <= beamCharge <= beam.chargeMax`; the gauge is 0 while Overdrive runs; at most `drones.slots` drones, no duplicate kinds.

## 16. Rulings log
`RULING: <rule id> | <what we did> | <why>` and a status word. One per line, newest last.

- RULING: ARCH-9 | The per-tick input list is not stored in the state or the save | At 60 inputs per second it would grow by about 1 MB per 5 minutes; a bug report carries the seed, the tick and the snapshot instead | provisional
- RULING: SAV-2 | A real-time game autosaves on a 5 s timer and on pause/hide instead of "after every accepted action" | Rule 22 says real-time games save at checkpoints; a snapshot every few seconds is closer to "the same spot" than a per-wave checkpoint | provisional
- RULING: PHASE-1 | The Phase Step window is measured from the dash start (early dash), not either side of the hit | A dash pressed after a hit cannot undo the hit; the window rewards reading the wind-up | provisional
- RULING: DRN-1 | The design brief uses "Lancer" for both a drone and a Bloom enemy | The enemy keeps the name; the drone is "Pike" (owner, batch 2, 2026-12-22) | settled
- RULING: GUN-1 | The main gun in M1 is the rail rifle as an automatic (9 rounds/s) | The swarm needs a hose; the charged rail shot becomes a heavy in WPN-1 | provisional
- RULING: IN-1 | camPitch is positive looking up; the camera ray starts at the frame's centre (pos.y + frame.hitHeight) for aim assist and lock ordering | The spec gives no sign or origin; three.js pitch convention | superseded 2026-12-22 by `aimFrom` (GUN-3): the frame-centre origin made the rifle miss what the crosshair was on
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
- RULING: OVD-1 | The gauge fills by the full damage dealt (after the x1.2 scale, overkill included), the same number damageDealt counts | Matches M1's damageDealt and keeps one source of truth | provisional
- RULING: OVD-2 | Starting Overdrive while venting also emits `vented`; the arsenal timers are set so the first volley and beam come a full interval after the start tick | The client needs the vent to end visibly; the arsenal stage counts down on the start tick | provisional
- RULING: OVD-5 | Break damage is not scaled by damageScale and does not fill the gauge (Overdrive has already ended when it lands); enemies still emerging take damage but no knockback | OVD-1 excludes the Break; matches MEL-3 | provisional
- RULING: OVD-3 | A real (dash-window) Phase Step during Overdrive still starts slow motion but adds no gauge | Only the auto Phase Step is exempt from slow motion; the gauge does not fill while running | provisional
- RULING: BEAM-1 | A beam or missile hold that begins during a dash starts when the dash ends; a charge already running continues through a dash; a melee press or a skill drops the charge, a skill or melee step pauses painting (the list is kept) while venting clears it | WPN-1 says they cannot start in those states; dropping a paint list on every blade press would punish combining weapons | provisional
- RULING: BEAM-2 | The beam is a capsule: an enemy is hit when its centre is within beam.radius + enemy radius of the beam line; the Overdrive arsenal beam sets no cooldown and adds no heat; the event's charge01 is charge / chargeMax | The spec gives no hit shape; the arsenal is free | provisional
- RULING: MSL-3 | Splash reaches an enemy when its surface (centre distance minus radius) is within missiles.splash of the explosion; `missileHits` counts every enemy a missile damaged, direct or splash; a missile that runs out of life vanishes without exploding; a pike shot hitting something emits `hit` but no `explode` | The swarm's radii make surface distance the fair test; a stat of damaged enemies shows the splash's value | provisional
- RULING: MSL-2 | Release with fewer rounds than painted fires only as many as the ammo allows (Overdrive ending mid-hold); the volley alternates shoulders starting on the right | Ammo can fall short only that way | provisional
- RULING: ARC-2 | Wing Storm and Blade Rush are not blocked by venting; Rush invulnerability ends at the strike (the unused part of rushTime is taken back); a rush whose target dies mid-flight strikes at once where the frame is; boost is ignored during a skill | Skills are commitments (ARC-4); the Rush's invulnerability is "until it strikes" | provisional
- RULING: ARC-3 | The Rush range test and the nearest-target search use horizontal distance (as MEL-2); the lock target need not be emerged | Enemies are ground-bound; LOCK-2 only drops dead targets | provisional
- RULING: DRN-3 | Pike picks the lock target if it is within pike.range of the frame's centre, else the first lock candidate (LOCK-1 order from the input's camera) within range; the `pike` event id is the shot's projectile id | Matches `shot.id` (EVT-1 RULING) | provisional
- RULING: DRN-4 | The Aegis arc is measured horizontally from the frame to the attacker's ground position (burst) or the bolt's position; a Break-shield dodge counts in `dodges` | One measure for both sources; the shield is plain invulnerability | provisional
- RULING: DRN-5 | The Break's Pike volley is fired after the Break damage, at the surviving lock candidates; it ignores pike.range and does not reset the drone's own timer | The spec gives no range for the volley | provisional
- RULING: INV-7 | The M1 tests' `game()` helper now defaults to no drones (an Aegis would absorb the hits they count); the autopilot test for Phase Steps also runs without drones | Keeps M1 rule tests about M1 rules | provisional
- RULING: GUN-3 | The assist cone and the target search use enemies within gun.range of the frame's centre, while the angle is measured from aimFrom; a ray hit closer to the camera than the frame's plane is ignored by starting the ray at the frame's plane; the ray's first-touch test uses the enemy radius (not the round's) and pillars' height | Spec 2026-12-22 fix; the camera is behind the frame so near hits are the frame or its own shots' view | provisional
- RULING: MEL-3 | `strike` is emitted at every hit moment even with no hits; the Blade Rush emits it with step `'rush'` | The client draws the blade arc from it | provisional

## Sources
`docs/research/02-design-brief.md` (2026-12-22, sections 2, 3, 5, 7); the owner's decisions D1-D4 of 2026-12-22; 3d-game-generation `rules.md`, `recipe.md` section 11; tabletop-kb `virtually-off.md`.
