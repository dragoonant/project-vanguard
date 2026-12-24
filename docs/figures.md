# Figures: the VANGUARD frame and the Bloom

Rules 7, 13, 15 and 23 of the 3d-game-generation KB. Art direction is set once here and gated per item against the reference image, never against the prompt.

## 1. Frame reference (owner D2, A3 picked 2026-12-22)
**Reference:** `docs/research/concepts/a3-vanguard-armed-2.png` (left half = normal mode, right half = Overdrive). The saved file is a 1342x757 viewer screenshot; download Gemini's full-size image of this concept before it becomes the image-to-3D input.

Measured from the reference (left figure):
- About **6.5 head-heights**; the helmet is about 15% of the height.
- Shoulders (with the missile blocks) about **3.4 head-widths** across; torso about 2 head-widths.
- Legs about 45% of the height; heavy shins and wide flat feet.
- Finish: matte painted metal with worn edges. Panels **slate blue-grey** (#5d6b7a), **ivory** sub-plates (#d8d2bf), **burnt amber** trim (#c8862c), gunmetal weapons (#3a3f45). One wraparound **amber visor band**, two cylindrical side sensor pods on the helmet.
- Weapons (the walking arsenal): a 3x4 missile grid in each shoulder block; two back beam cannons over the shoulders; a long rail rifle in the right hand; a forearm gatling binder on the left arm; a wing blade on the back that doubles as a long sword; hip guns.
- Overdrive look: chest core, shoulder and calf vents glow amber-white; every weapon deploys; the wing blades fan out.

## 2. Prompt wording (rules 15 and 23)
- Never say "robot" or "mecha" in an image prompt. Say **"armoured war machine"** or **"piloted walker"**. The kickoff prompts in `research/concepts/PROMPTS.md` used "robot"; later prompts must not.
- Describe figures in head-heights, shares of height, widths and materials only. The banned word list is KB rule 23 and is not copied here.
- No franchise names, marks or colour schemes in any prompt (rules 18, 29); a white and blue scheme with head antennae was refused once and reads as a known property.

## 3. In-game frame (M2) and the stand-in
`public/models/vanguard.glb` (3.7 MB after `models:optimize`; since D21 built from 12 rigid parts, section 4 step 6) is the frame in play: 17 bones, 31 clips (idle, walk, jump, fly, melee, shoot, hit, destroyed, dash, guard, overdrive; M2b: skate, brake, land, takeoff, brace, pivot, quick boosts qb_f/b/l/r and their variants qb_f2/b2/l2/r2, blade moves slash_dd/ru/fh/bh/oh/th), about 6.2 m to the helmet top. *(M2b)* The legs pose from the engine's `gait` and the chest twists from `legYaw` to `yaw`; firing lays the shoot clip's aim key over the rifle arm instead of playing the clip; springs add inertia; quick-boost jets and heel boosters sit on bones (spec FRM-1..6). `src/client/vanguard.ts` picks the clip from the engine's Frame each drawn frame: walk scales with speed, each blade move (spec FRM-7) is driven so its strike key lands when the engine's `strike` event fires, shoot holds the aim and kicks on each round, Storm spins the whole model, and the chest turns toward the aim while firing. The effect pieces (rifle muzzle, thrusters, drawn blade, cannon-tip, missile-cell and vent glows) sit on bones at measured body-frame points.

The primitive stand-in (about 6.3 m, the reference colours) shows only if the GLB fails to load; nothing shows while it loads (rule 26). The loader sets the meshopt decoder.

## 4. Pipeline (M2, owner D10 and D11), as run on 2026-12-22
1. **Re-pose** in the original Gemini chat ("Mech Concept Art", whose last image is A3), so the design carries over. Prompt, in measurements and materials only: the same machine in normal mode, about 6.5 head-heights, legs about 45% of the height, shoulder blocks about 3.4 head-widths across, the same weapons; a neutral front-facing rigging pose with feet at shoulder width, arms about 30 degrees out with space at the torso, the rifle upright beside the right leg, cannons up, wing blade folded flat; square, plain white background. Result: `art/concepts/a3-rigpose-v1.jpg` (2048 px), passed the gate first time.
2. **Hunyuan3D** image job on the local studio (seed 1234, 50 steps, octree 384, 60k faces, 1024 texture): about 3 minutes. Hunyuan turned the upright cannons into forward-pointing cannons over the shoulders (the beam's firing pose). Since D21 this mesh only measures the parts' places; the parts build has the cannons upright, as in the concept.
3. **Rig** with `tools/rig/rig_machine.py vanguard` (Hunyuan 2.1 venv, bpy). The joints and the claims are in `tools/rig/rigs.json`: the rifle is its own `weapon_R` bone on the right hand, the gatling binder follows the left forearm, and the shoulder pods, cannons and back pack ride the chest. Melee swings the left arm (the blade side); the rifle arm aims. `--inspect` renders the joints, the weights and every key pose for checking by eye. The script adds dash, guard and overdrive to the donor clips, and (M2b) the movement set: skate, brake, land, takeoff, brace, pivot and four quick-boost leans.
4. **`npm run models:optimize`** (dedup, prune, weld, WebP 1024, meshopt): 6.0 MB to 2.2 MB, skin and clips kept.
5. **`?gallery`** check: the model loads rigged, a button per clip, a slow turntable (`docs/screenshots/m2-gallery.jpg`); e2e `M2 gallery`.
6. **Rigid parts (D21, 2026-12-23).** The single Hunyuan mesh stayed soft at any face count, so the frame in play is now built from parts (`docs/parts-test.md`):
   - One concept per part in the same Gemini chat, with the A3 rig-pose image attached each time: 12 parts alone on white, in three-quarter view (`art/concepts/parts/`). The left parts are mirrored copies of the right.
   - One Hunyuan job per part on the High preset (octree 512, 50 steps, seed 1234; 4k-10k faces each), run one at a time by `tools/models/parts-queue.sh`.
   - `rig_machine.py vanguard` weights the old whole-body mesh only to measure where each bone's armour sits. `tools/rig/parts_fit.py` then turns, scales and places each part there: limbs on their joint lines, left parts as mirrored copies of the right. It gives every vertex a weight of 1 on its bone, packs the 12 textures into one 2048 atlas and joins everything into one skinned mesh. The parts entries are in `rigs.json` under `vanguard.parts`.
   - `models:optimize` keeps the atlas at 2048 for this file only.
   - `tools/rig/render_glb.py` renders clay or textured sheets of any GLB, posed at a frame of any clip, for checking.

## 5. The Bloom (enemy look)
Wet pearl-white chitin over dark iron ribs with bioluminescent cores; sector 1's accent is cold cyan (#5ff3e0). M1 stand-ins: **Spore** (a ribbed bulb about 2 m across on short legs, core swells and flares during its wind-up) and **Lancer** (a 4 m stalk with a glowing sac that pulses before it spits).
M2b kinds, procedural in `src/client/bloom.ts`, each with its own tell pose and an amber ring while it is open: **Stalker** (long, low, four blade legs), **Mortar** (squat, a tube that tilts and recoils), **Bulwark** (a curved shield slab in front), **Weaver** (a soft body that trails creep), **Skimmer** (a flier with beating wings), **nest** (a ribbed mound ringed with sacs).
M3 boss, the **Brood Mound** (concept `art/concepts/boss-brood-mound.jpg`): a domed hive about 14 m tall on six piled iron legs, a crushing two-jaw claw in front, a cyan slit over the core that widens when the core is exposed; four iron armour plates with cyan seams on its quarters and three translucent sacs on its flanks and tail, each its own enemy.

### 5a. The Bloom models (D15, 2026-12-23)
Every kind but the boss's plates and sacs is a Hunyuan model: `public/models/bloom_<kind>.glb` for spore, lancer, stalker, mortar, bulwark, weaver, skimmer, nest and hive. The concepts are in `art/concepts/<kind>.jpg` (the hive body without its plates and sacs: `hive-body.jpg`), made in the "Brood Mound Concept Art" Gemini chat so the swarm shares one look; each prompt gives size in metres, the body plan and the glowing organ, then "one organism only, three-quarter front view from slightly above, plain pure white background, wordless". Gemini errored twice (Lancer, Bulwark); "Try again" worked both times.
1. `node tools/models/hunyuan-job.mjs <kind> art/concepts/<kind>.jpg --faces 30000` (studio on 7860, one job at a time, about 3.3 min each; the studio wants raw base64 of a PNG, not a data URL).
2. `tools/models/bloom_prep.py <kind> --inspect` renders top, front and side with compass marks; every model came out facing -Y (yaw 0) except the Stalker, which faced -X (yaw 90). Then `bloom_prep.py <kind>` turns, stands it on the ground, scales it to `src/data/bloom-models.json` (`size` along `fit`) and decimates it to its triangle budget (Spores 6k, the hive 36k), then `npm run models:optimize -- --size 512`.
3. In game (`src/client/bloom.ts`) the model replaces the procedural shapes once loaded; the Bulwark's shield and the nest's sacs stay procedural, because they are readouts (the shield breaks, the sacs swell before a brood). The models are static (rule 15): the tells move the whole body, and a glow mask built at load from the texture's bright, saturated pixels (the cyan, acid-green and amber organs) is the emissive map, pulsing with every wind-up, charge and stagger. The plates and sacs of the boss stay procedural, placed by the engine.

## 6. The SKIRMISHER (HNG-4, D15)
Concept `art/concepts/a2-rigpose-v1.jpg`, made in the original "Mech Concept Art" chat from its second image (A2): the same line, slimmer (about 7 head-heights, legs about 48% of the height, shoulders about 2.6 head-widths), dark gunmetal with ivory sub-plates and burnt amber trim, the back beam cannons, shoulder box launchers, left forearm gatling and blade, hip sub-arm blades and the rail rifle, in the rigging pose. Pipeline as for the VANGUARD (section 4): Hunyuan, `rig_machine.py skirmisher` with its joints in `tools/rig/rigs.json`, `models:optimize`. In game the kit swaps the model on the same 17-bone skeleton and clip set; its effect points are `src/client/skirmisher-fx.ts`.

## Sources
Owner D2 (2026-12-22) and the A3 pick (batch 1, 2026-12-22); `docs/research/02-design-brief.md` 3, 5, 6, 8; `docs/research/concepts/PROMPTS.md`; KB rules 7, 13, 15, 23, 26.
