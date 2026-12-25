# Story mode: design (D30)

Owner, 2026-12-25: "I don't like the vampire survivors theme where you're just in an arena. Let's make missions where
there are concrete objectives with side objectives instead, that lead down the story of the game. Create the first 10
levels and make sure they're fully featured with graphics and enemy intelligence."

Answers (PLAN D30): linked zones; escort and defend, destroy and sabotage, rescue and extract, elites and bosses; carrier
briefings, the radio cast and a camera fly-in with a title card; the three sorties reworked into the story, wave survival
kept as an optional Survival mode; the arc pushes to the hive heart; side objectives pay salvage, some unlock a part or
skill, every level ends with a rank; two bosses plus named elites.

The rules go into `docs/spec/10-rules.md` section 24 (LVL, OBJ, ALY, NAV, CHK, RNK, ELT) as they are built. This file is
the plan and the story; the spec is the product.

## The premise

The Bloom came down on the Kessler colony belt in the night. The carrier *Meridian* (Cmdr Vale, deck engineer Rook) has
one frame aboard that can fight it on the ground: VANGUARD, flown through its reactor-sync, SYNC. The belt's cities are
falling one by one. Vale's plan: hold a landing ground, get the survivors out, cut what feeds the swarm, then put the
frame into the hive heart under the Scar and kill the thing that thinks for it.

## How a level works

- **Zones and links.** A level is 3 to 5 zones (circles or rectangles, 40 to 70 m across) joined by links (corridors 14
  to 24 m wide). The frame walks the union of the open zones and links; a link can be **gated** until a zone's
  objectives are done (a shutter, a chitin membrane, a collapsed span cleared by a charge). Pillars and boxes inside a
  zone are cover, exactly as in the arenas.
- **Objectives.** Each zone runs a short script, one step at a time: `reach`, `clear`, `destroy` (nests, spore towers,
  artillery), `defend` (an ally holds for N seconds while waves come), `escort` (an ally moves along a path and stops
  when it is threatened), `rescue` (reach a crash site, hold until the dropship lifts them), `sabotage` (plant charges at
  points, then leave the zone before the blast), `boss`. The HUD shows the step's text and progress, and a marker points
  at where to go, at the screen edge when it is off screen.
- **Allies.** Relays, convoy carriers, survivor shelters, dropships and an engineer walker have armour. Enemies the
  director assigns to an ally go for it instead of the frame; an ally that dies fails the level.
- **Side objectives.** Two or three per level, optional, placed off the main line: rescue a stranded crew, burn
  extra nests, recover flight recorders, finish under a par time, keep an ally above half armour. Each pays salvage;
  some unlock a part or a skill point.
- **Checkpoints.** Finishing a zone saves a checkpoint. Dying offers RETRY FROM CHECKPOINT (armour refilled) or abandon.
- **Rank.** S, A, B or C from time against par, armour lost, side objectives done and retries.
- **Enemy intelligence.** Enemies path between zones through the links (a zone graph), not into walls. Shooters keep
  cover between themselves and the frame and move after they fire; Stalkers flank in pairs from opposite sides; packs
  pick a target (the frame or an ally) and some peel off to hit an exposed ally; damaged Spores flee to a nest. Named
  **elites** are a kind with more armour, a colour, a name plate and one extra move (a Stalker that cloaks between
  pounces, a Bulwark that shield-charges, a Mortar that fires a creeping barrage, a Weaver that seeds mines, a Skimmer
  queen that calls a flock).

## The ten levels

| # | Level | Theme | Main line | Side objectives | Boss / elites |
|---|---|---|---|---|---|
| 1 | **Landfall** (Kessler Yard) | yard | Drop in; clear the landing bays; reach the relay mast; defend the relay while it calls the carrier down | Rescue the dockworkers in a container stack; burn two nests by the dock | none: the bays are a quiet start with Spores only (OBJ-14) |
| 2 | **Evacuation Road** | highway | Escort three evac carriers down the transit road through four zones; clear the blocked overpass | Save the bus-depot survivors; keep every carrier above half armour | elite Bulwark *Ironjaw* |
| 3 | **The Foundry Line** | foundry | Burn the four nests on the line; plant charges at the furnace vents and get out before it blows | Recover the foreman's data core; par time | elite Mortar *Thunderhead* |
| 4 | **Lumen Spaceport** | spaceport | Reach two downed dropship crews; hold each crash site until the rescue lifter takes them | Recover three flight recorders; no crew lost | elite Skimmer *Kitewing* |
| 5 | **The Brood Mound** | hive | Push through the choked district; break the three spore towers that shield the mound; kill the Brood Mound | Burn the egg fields; finish with 50% armour | **boss: the Brood Mound** |
| 6 | **The Reservoir** | pumps | Cut what feeds the swarm: destroy three pump stations the Bloom has rooted in, against the clock, while Weavers creep the channels | Protect Rook's repair crew; par time | elite Weaver *Broodmother* |
| 7 | **Signal Hill** | ridge | Escort the engineer walker up the hill; defend the long-range relay through three charge stages | Burn the skimmer roosts; relay above 75% | elite Skimmer queen *Shriek* |
| 8 | **The Burrows** | mines | Down the mine tunnels: destroy the egg chambers; rescue the trapped miners and cover their lift | Recover the survey charges; no miner lost | elite Stalker pair *Twins* |
| 9 | **The Scar** | scar | Breach the chitin wall (four wall nodes); escort the siege bore to the hive's throat and defend it while it cuts | Burn the brood pits; par time | elites *Ironjaw* returns, *Thunderhead* returns |
| 10 | **The Hive Heart** | heart | Descend through the heart's chambers; break the three ganglia; kill the Bloom Sovereign | Finish without a retry | **boss: the Bloom Sovereign** |

## Build order (milestones S1-S6)

**Where it stands (2026-12-25):** S1 and S2 are done, and the ten levels are in with their themes dressed from the
three scenery kits, procedural ally models, elites that rage (ELT-2), 47 radio lines and the per-level balance
(SIM-4, SIM-5: person-like pilot 50% and every first zone, fight 96%, kite 50%; tuned after the owner died in seconds, OBJ-14). Still to come: Gemini concepts and Hunyuan models for the allies and the destroy
targets, a Sovereign model of its own (it is the Brood Mound's model, larger and lit violet), cover and flank
behaviour beyond the director's (S5), and every level end to end in the e2e (level 1 is).

1. **S1 engine:** zones, links and gates in the walk collision; the zone graph for enemy paths; the script runner for
   every step kind; allies; side objectives; checkpoints; rank; the story autopilot (follows the objective marker, so
   the sim and the e2e can play a level). Unit tests by rule id.
2. **S2 client:** zone scenery built from the level data (walls along the union's edge, gates that open), the
   objective HUD and markers, the fly-in and title card, the story list in the carrier with briefings, checkpoint retry,
   the rank screen, Survival mode for the old sorties.
3. **S3 levels 1-5** with the highway and spaceport themes, the ally models (Gemini concepts, Hunyuan), radio lines.
4. **S4 levels 6-10** with the pumps, ridge, mines, scar and heart themes, the Bloom Sovereign.
5. **S5 intelligence and balance:** elites, cover and flank behaviour, ally targeting; a per-level sim (a fighting
   pilot wins about 4 in 5, a kite-only pilot loses most); every level played end to end on autopilot in the e2e.
6. **S6:** polish, the KB entry, the deploy after each batch of five.
