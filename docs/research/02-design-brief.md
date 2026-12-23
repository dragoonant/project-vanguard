# Design brief 02: our own mecha action game (draft for the owner)

Drafted 2026-12-22 from [01-research.md](01-research.md). Inspiration, stated openly (3d-game-generation rules 3, 18 and 29): the reference game in [01-research.md](01-research.md) (a 2027 third-person mecha action game from a well-known franchise) for the combat, overdrive, drones, frame building and part-breaking bosses. **We own the genre, not the franchise.** No names, suits, marks, colour schemes or story from it, and no names or marks from any other franchise either. All names below are placeholders.

## 1. One-line pitch
One prototype war-frame and its pilot, the last thing standing between a ruined colony belt and a bio-mechanical swarm that eats metal. You build the frame between sorties, and when the reactor is redlined you can push it into **Overdrive**.

## 2. What the reference does, and what we change
| Reference (01-research.md) | Our version | Why |
|---|---|---|
| Mission campaign of about 10 hours, launched from a ship hub | **Sortie runs** (default): a branching sector map of 6-8 fights ending in a hive boss. Between fights you pick 1 of 3 upgrades. Between runs, the hangar unlocks parts for good. A short story arc runs across the first few runs. | The owner's "rogue" brief; replay value from a small content budget; runs end in a clear result the sim can test |
| One melee weapon per loadout with 2 skills on a shared meter | Same shape: one **signature weapon** per frame, 2 weapon skills on a shared **Arc meter**, plus a sidearm | Proven, readable, cheap to build |
| Boost gauge that overheats | **Heat gauge**: boost, dash, charged attacks and skills add heat. At 100 the frame vents: slow and open for 2 s *(tune)* | Turns movement into a decision; punishes mashing |
| Dodge charges plus a perfect-dodge warp ("Shift") | 3 **dash charges** *(tune)*. A dash within 0.15 s *(tune)* of a hit becomes a **Phase Step**: a blink behind the attacker plus 0.5 s of slow-motion | The most praised feel in the previews |
| Over-Rise: gauge fills from combat; free boost, fast skill refill, auto-dodge; ends early with an AP-U burst | **Overdrive**: the gauge fills from damage dealt, Phase Steps and parts broken. For 12 s *(tune)*: no heat, Arc refills 3x, auto Phase Step on hit. Armour opens and the frame glows (every concept already shows its overdrive look). **Overdrive Break** ends it early with a finisher shaped by the equipped drones | The owner asked for overdrive; the early-end finisher is a good risk-reward choice |
| 2 AP-U drone slots (attack drone, shield drone) | 2 **drone slots**: Lancer (tracking shots), Aegis (shield), Hook (pulls enemies in), Mender (slow repair), and more | Gives builds a second axis beyond the weapon |
| Head, torso, arms, legs, thruster and weapon under a generator cap | Same slots under a **reactor power cap**. Parts carry stats and a power cost; rarity tiers grey, blue, gold and **Overclocked** (one special trait) | Armoured Core-style trade-offs; the cap stops "max everything" |
| No pilot skills | **Pilot skill tree** (added): 3 short branches (Aggression, Evasion, Engineering) bought with run XP | Extra progression the reference lacks; a second meta axis |
| Part-breaking alien bosses with weak points and an enraged phase | Same: breakable limbs stagger the boss and change its moves; breaking the shell exposes the **core** (about 10x damage *(tune)*); an enraged phase with a punish window after it | The best-received part of the previews |
| Trivial rank-and-file enemies (criticised) | Swarm enemies come in roles that combine: chaff, flankers, spitters, shield-bearers, brutes. **Elites** carry one mutation | Fixes the weak spot the reviewers named |

## 3. The enemy: an original alien race (placeholder name "the Bloom")
A spreading bio-mechanical organism that absorbs metal and copies what it eats, so later sectors field enemies grown from salvaged war machines, which makes the rival frames part of the story. Look: wet pearl-white chitin over dark iron ribs, with bioluminescent cores in one accent colour per sector. Tiers:
- **Spores:** fast chaff that explodes.
- **Lancers:** ranged spitters.
- **Wardens:** shield-bearers.
- **Brutes:** heavies with breakable arms.
- **Hive bosses:** one per sector, 3-4 breakable parts each.

## 4. Characters (placeholders)
- **The pilot:** a test pilot pulled out of cryo who is the only person the frame's reactor will sync with. Calm and dry, deliberately not smug (the preview cast's lead was called smug).
- **The cockpit AI:** a voice, not a mascot robot. It gives the hint lines and the overdrive call-outs.
- **The carrier captain:** runs the hangar and the sector map.
- **The salvager:** a scavenger who sells parts for alien salvage, i.e. the in-run shop.
- **The rival:** a black frame the Bloom grew from a lost sister unit. The final boss of the arc.

## 5. The main mecha: four directions (made with Gemini, 2026-12-22)
Each concept shows normal mode on the left and Overdrive on the right. The images are in [concepts/](concepts/) and the prompts in [concepts/PROMPTS.md](concepts/PROMPTS.md).

| File | Name (placeholder) | Role | Signature weapon | Overdrive look |
|---|---|---|---|---|
| `a-vanguard.png` | VANGUARD | All-rounder | Rail rifle + forearm blade | Amber vents and chest core, wings fan out |
| `b-bulwark.png` | BULWARK | Close-combat brawler | Pile-driver gauntlet + shield gun | Molten heat sinks, exhaust stacks on fire |
| `c-kestrel.png` | KESTREL | Speed striker | Twin sabres + 6 blade drones | Drones orbit with violet trails |
| `d-halberd.png` | HALBERD | Artillery support | Gatling + twin back cannons | Stabilisers dig in, cannons charge teal |

**Recommendation:** pick one as **the** frame (the story machine), and let the other three come back as alternate **frame kits** for it. A kit swaps the weapon, the 2 weapon skills and the armour silhouette, much as the reference's weapon loadouts reshape its one suit. Four kits give four play styles without four characters.

## 6. How we'd build it here
**Kind: `3d`** (3d-game-generation KB, recipe section 11, the real-time variant).
- **Closest sibling: Virtually Off** (tabletop-kb `virtually-off.md`), a real-time 3D arena mech fighter on a controller. From it we reuse:
  - the fixed-step 60 Hz sim
  - the `advance(sec)` test hook
  - the CPU autopilot used as e2e and balance bench
  - the additive-effects lessons
- **Rigging donor: assembly-forge.** Its machines are rigged on a 17-bone shared skeleton with 8 clips (idle, walk, jump, fly, melee, shoot, hit, destroyed). We would extend that with clips for dash, guard and overdrive.
- **Stack:** Vite, plain three.js and TypeScript strict, with no React in the game loop. Vitest runs the sim and Playwright the e2e tests. Save and resume come in the first playable (rule 22).
- **Pipeline for the frame:**
  1. Lock the concept.
  2. Re-pose it into the rig pose: arms out, weapon upright (assembly-forge `docs/figures.md`, "Rig pose").
  3. Hunyuan3D shape and paint.
  4. Rig on the shared skeleton.
  5. `models:optimize`.

  Parts customisation in the first playable means stat swaps plus recolours. Swapping each part's mesh is a later milestone (separate part GLBs on the same bones).
- **Controls:** Xbox pad first, keyboard and mouse second. Phone touch is not in the first playable: a third-person 3D brawler on a phone is a project of its own.
- **Art and sound:** concepts from Gemini through Claude in Chrome, never the API. Arenas and props from Flux plus Hunyuan. Music, effects and voices from the local Audio Studio, judged by ear on `sounds.html`.
- **Hosting:** a private Artifact playtest (rule 28), or a repo with Pages if the owner says so.

### Milestones (suggested)
| M | What ends playable |
|---|---|
| M0 | Scaffold, PLAN, spec with rule ids, presentation concept |
| M1 | One arena with the frame as a stand-in mesh: move, heat, dash, Phase Step, melee, sidearm, against a wave of Spores |
| M2 | Overdrive plus 2 drones; the rigged frame GLB in place; save and resume |
| M3 | First hive boss with breakable parts and an enraged phase |
| M4 | Run layer: sector map, 1-of-3 upgrades, the salvager shop, run end |
| M5 | Hangar: parts, rarity, power cap, pilot tree, 2nd frame kit |
| M6 | Story beats, voices, music, polish |

## 7. Owner decisions (2026-12-22, kickoff questions; do not re-ask)
| # | Decision | Owner's answer |
|---|---|---|
| D1 | Structure | **Mission campaign** ("Mission campaign"). This overrides section 2's sortie-run default. Missions are launched from a hangar or carrier hub: brief, deploy, fight through arenas to a boss, story beat, refit. The 1-of-3 upgrade picks and run map are dropped. Part drops from bosses, the hangar, the power cap, rarity and the pilot tree stay. |
| D2 | Main frame | **VANGUARD, made offence-first and heavily armed**: "Let's go with vanguard, but I'd like to see it more offensively focused. I want to see a ton of weapons on it", naming a heavily armed suit from a well-known franchise as the feel. Rules 18 and 29 apply: take the idea of a walking arsenal, never that design, its name or its marks. Candidates are `concepts/a2-vanguard-armed-1.png` and `concepts/a3-vanguard-armed-2.png` (sheet `concepts/sheet-2-vanguard-armed.jpg`). The default is A3: shoulder missile blocks, back beam cannons, forearm gatling binders, hip guns on sub-arms, and wing blades that double as swords. In Overdrive every weapon deploys and fires at once. |
| D3 | Platform | **3D, desktop browser, controller first** (3d-game-generation KB, recipe section 11). |
| D4 | Hosting | **Public GitHub repo with Pages** ("Public repo + Pages"). This is the owner's say-so for creating the remote. |
| D5 | Title | Open; `project-vanguard` is the codename folder. |

Design consequence of D2: with many weapons on one frame, the **weapon wheel** becomes the core verb. Suggested shape: 4 weapon groups on the pad (melee, main gun, shoulder and back heavies, micro-missiles), each with its own heat or ammo cost, and the Arc-meter skills bound to them. Overdrive fires everything at once, then ends with the Overdrive Break. The other three concepts can return as alternate frame kits or as rival and ally frames.

## 8. Note on the concept prompts
The four prompts used the word "robot". 3d-game-generation rule 15 records that the owner banned "mecha" and "robot" in figure prompts. Later prompts say "armoured war machine" or "piloted walker" instead, and the new project's `docs/figures.md` should record this.
