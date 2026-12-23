# Project Vanguard (codename)

An original third-person war-frame action game for the browser: controller first on desktop, with touch controls on phones. You pilot VANGUARD, a heavily armed prototype frame, against the Bloom: a bio-mechanical swarm that eats metal. Made by **evilgouki**.

**Play:** https://dragoonant.github.io/project-vanguard/

![Mid-fight: blade drawn, lock on a Spore](docs/screenshots/m1-fight.png)

## Status: M5 done (the hangar: parts, power, pilot skills, a second kit, three difficulties), after M4's campaign
- One arena (Sortie 01: Kessler Yard) and one wave of three surges of Spores (exploding chaff) and Lancers (ranged spitters).
- VANGUARD is a rigged 3D model of the A3 concept (`docs/research/concepts/a3-vanguard-armed-2.png`), with 31 clips: eight quick-boost moves (two per direction), six blade moves in four combos, and the movement set. The procedural stand-in shows only if the model fails to load.
- What the frame does:
  - heavy, fast movement (M2b): a few heavy steps, then the leg boosters light and it skates; it skids when you let go or reverse, swings round in an arc, squats before it climbs, stomps when it lands, and its torso turns to fight while the legs carry it the other way
  - a swarm that punishes kiting (M2b): Stalkers that outrun you and lunge, Mortars that shell where you are going, shielded Bulwarks you have to flank, Weavers whose creep stops you skating, Skimmers that dive on you in the air, and nests you have to push in and destroy; Lancers lead their bursts and some Spores pounce. Hits stagger enemies open for the blade, heavy blows stagger you, and packs come from ahead, behind and both flanks
  - the first boss (M3, Sortie 03 in the carrier): the Brood Mound, a building-sized hive with four armour plates to break off, egg sacs that spawn Spores, charges down a marked lane when enraged, and shockwave rings to jump once its core is open
  - the campaign (M4, **CARRIER** on the title): a hangar hub with the frame on its rack, three sorties in order (Kessler Yard, the Foundry Line's nests, the Brood Mound) with briefings and best times, a refit for the drones, salvage, and a campaign save that survives reloads
  - the hangar (M5): fit 20 parts across six slots under a power cap (common, rare and prototype, bought with salvage), spend pilot xp on a three-branch skill tree, take out the lighter, faster SKIRMISHER kit after your first win, and pick Story, Pilot or Ace
  - reactor heat that vents at the redline
  - 3 **quick boosts** that chain, throw the frame into a lean with jets firing the other way and carry it on into a skate; a **Phase Step** when one lands just before a hit blinks it behind the attacker in slow motion
  - a three-hit wing-blade combo with a lunge, hit-stop and hit sparks
  - the rail rifle, which fires along the crosshair, with aim assist and lock-on
  - **back beam cannons**: hold to charge, release to fire a piercing beam
  - **shoulder missiles**: hold to paint up to 8 targets, release to fire homing missiles
  - **Arc skills**: Wing Storm (a spinning area cut) and Blade Rush (a dash strike)
  - **Overdrive**: fill the gauge by fighting, then 12 s of a faster frame, a free arsenal and a Phase Step on every hit; trigger it again to end early with a **Break** blast
  - two drones: **Pike** (homing shots at the lock) and **Aegis** (a frontal shield)
- Autosave and Continue: it reopens on the same tick, paused.
- `?gallery` shows the frame model close up with a button per clip.

## Controls
| | Controller (Xbox layout) | Keyboard and mouse |
|---|---|---|
| Move / camera | Left stick / right stick | WASD / mouse (click to capture) or arrows |
| Rail rifle | RT (hold) | Left button or J |
| Wing blade | X (press again to chain) | Right button or F |
| Quick boost / Phase Step | B | Shift |
| Boost (climb) | A (hold) | Space |
| Lock on | R3 | Tab, R or middle button |
| Beam cannons | RB (hold to charge, release) | E (hold, release) |
| Missiles | LT (hold to paint, release) | Q (hold, release) |
| Overdrive / Break | Y, or L3+R3 | V |
| Wing Storm / Blade Rush | LB+X / LB+RT | 1 / 2 |
| Pause | Menu | Esc or P |

**Touch (phones):** a floating move stick appears under your left thumb, and a drag on the right half turns the camera. The right thumb has RIFLE (hold), BLADE, DASH, BOOST (hold), LOCK, BEAM (hold), MSL (hold), STORM, RUSH and OVR (BREAK while Overdrive runs). II pauses. Several thumbs work at once. The overlay shows on touch and hides when a pad or keyboard is used.

## Develop
```
npm install
npm run dev            # http://localhost:5173
npm run typecheck
npm test               # engine tests, named by spec rule id
npm run validate:data
npm run sim            # 50 headless autopilot games, invariants after every tick
npm run e2e            # Playwright: smoke, autopilot mission, save/Continue, rules 21, 22, 24, touch at phone size, ?gallery
npm run models:optimize # meshopt + WebP for public/models/*.glb (raw exports kept in tools/out/models/raw)
```
The engine (`src/engine/`) is pure: fixed 60 Hz `step(state, input)`, plain-JSON state, seeded RNG, every number in `src/data/tuning.json`. The client (`src/client/`, `src/main.ts`) is plain three.js. `window.__pv.advance(sec)` and `window.__pv.autopilot(true)` drive the game deterministically for tests.

## Docs
- `docs/spec/10-rules.md`: the rules spec. **The spec is the product.**
- `PLAN.md` holds the decisions and milestones; `STATUS.md` says what works now.
- `docs/presentation-concept.md` describes the look (reactor-sync cockpit); `docs/figures.md` covers the frame and the Bloom.
- `docs/research/` holds the research on the reference game (mechanics only) and the design brief.

## Inspiration
Inspired by the genre of high-mobility third-person mech action and by a 2027 game in it (researched for mechanics only; see `docs/research/01-research.md`). All names, designs, art and text here are original; no names, marks, designs or story from any franchise are used.
