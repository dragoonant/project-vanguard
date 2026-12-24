# VANGUARD built from rigid parts (2026-12-23, adopted as D21)

This follows the detail test (`docs/detail-test.md`). That test found that more faces did not give the frame hard edges, and that building it from separate rigid parts was the most likely fix. The parts build was first a test beside the live model, on a local branch. The owner compared the three models and chose it ("finish the parts build and swap it in"). It is now `public/models/vanguard.glb`. The test model files and the three-way `?gallery&compare` view stayed on the local `parts-test` branch; this report keeps their numbers and screenshots.

## Adopted build (what changed after the test)

- **One mesh, one texture.** The 12 part textures are packed into one 2048 atlas: the torso gets a quarter of it, the other parts a sixteenth each, and mirrored twins share their cell. Every vertex has a weight of 1 on its part's bone, so the parts stay rigid. The parts are joined into one skinned mesh: one draw call, as before. GPU texture memory is about 22 MB (it was about 67 MB as 12 textures; the old single-mesh model used 5.6 MB). The file is 3.7 MB, and the model has 101,000 triangles.
- **Limbs on their joints.** The old whole-body mesh's forearms leaked toward the body, so the part forearms sat about 4.5 cm inboard. Limbs and the rifle are now centred on their bone's joint line and lean along it.
- **The wrist split works.** In the test, each whole forearm rode on the hand bone. Each vertex now gets its bone directly: the forearm on the forearm bone, the hand past the wrist on the hand bone.
- **The gatling** fits the old model's gatling box, at nearly the old size and place (`outline-overlay`: grey is both models, red the old model only, blue the parts only).
- **Effect points re-measured** on the new model (`FRAME_FX.vanguard` in `src/client/vanguard.ts`): the rifle muzzle, the missile cells, the chest vents, the thrusters under the back pack, the drawn blade at the left hand, and the cannon-tip glows. The tip glows now sit on top of the upright cannons.
- **Checked in every big move.** `clips-slash-boost.jpg` shows all six slashes at the strike, two wind-ups, the four quick-boost leans, overdrive, guard, skate and the destroyed pose. No part comes loose and no gap opens.
- **Kept as they are:**
  - The back cannons stand upright, as in the A3 concept. The old model had them folded forward over the shoulders. The beam now leaves from their tops.
  - The legs are a little slimmer than the old model's lumpy legs.
  - The paint is bluer, with fewer off-white panels than the A3 sheet.

## The test, as reported to the owner

## How it was made

1. **Concepts, one per part.** Each part was made in the Gemini web app (Claude in Chrome, the "Mech Concept Art" chat), with the A3 rig-pose image attached to every prompt. Each picture shows one part alone on plain white, in three-quarter view, in the A3 colours, materials and panel lines. There are 12 concepts, in `art/concepts/parts/`: head, torso, back pack, pelvis, shoulder pod, upper arm, forearm with hand, thigh, shin, foot, rifle, and the gatling. Left parts are mirrored copies of the right parts. Chrome was available, so the Flux klein fallback was **not** used.
2. **Hunyuan, High preset.** Each part was one job: octree 512, 50 steps, seed 1234, 1024 texture. Each had its own face budget: head 5k, torso 10k, pelvis 7k, back pack 10k, pod 5k, upper arm 4k, forearm 5k, thigh 5k, shin 6k, foot 4k, rifle 6k, gatling 5k. The jobs ran through `tools/models/parts-queue.sh`.
3. **Fitting.** `tools/rig/parts_fit.py` is called by `rig_machine.py` when an entry in `rigs.json` has a `parts` list; the entry was `vanguard_parts` in the test and is `vanguard` now.
   - The whole-body mesh is weighted as before, but only to measure where each bone's armour sits.
   - Each part is then fitted to that region. It is turned to face front: centre parts by a mirror-symmetry search, limbs and guns by first standing their long axis upright. It is scaled to the region (long parts scale evenly to their bone length). Then it is parented rigidly to its bone, with no skin weights.
   - Each forearm is split at the wrist into a hand piece on the hand bone.
   - Every part is oversized by 4% (the upper arms by 50%), so neighbouring parts overlap at the joints.
   - The whole-body mesh is deleted at the end. The armature and the 31 clips are unchanged.

## Numbers

| | Current (live) | High detail | Rigid parts |
|---|---|---|---|
| Triangles | 60,000 | 180,000 | 101,000 (20 rigid pieces) |
| Meshes / draw calls for the frame | 1 | 1 | 18 |
| Skinning | 41,906 skinned vertices | 113,999 skinned vertices | none (rigid, bone-parented) |
| Textures | 1 x 1024 | 1 x 2048 | 12 x 1024 |
| GPU texture memory (RGBA with mips) | about 5.6 MB | about 22 MB | about 67 MB |
| File after `models:optimize` | 2.3 MB | 5.8 MB | 4.3 MB |
| Clips | 31 | 31 | 31 (the same clips) |

**Frame time** comes from `__pv.bench(150)` with one model shown, walking. It was measured on this PC's desktop GPU. The phone row is phone resolution, not a real phone.

| | Current | High detail | Rigid parts |
|---|---|---|---|
| Desktop 1024 x 768, full body | 1.3-2.5 ms | 1.75 ms | 1.46 ms |
| Phone size 375 x 812, game distance | 1.33 ms | (not run) | 1.43 ms |

The differences are within this machine's noise. On a real phone, two costs would count: the 12 textures (about 60 MB more texture memory than now) and 18 draw calls instead of 1. Packing the parts into one or two texture atlases, or using 512 textures for the small parts, would bring memory near the high-detail model's.

**GPU time:**
- 12 part jobs, 226-271 s each, 3,012 s in all (about 50 minutes).
- Two jobs (thigh and rifle) also failed with GPU out-of-memory, about 7 minutes. Two of my queues had started at the same time; the jobs were rerun one at a time.
- Total about 57 GPU minutes. The studio is stopped.

## Does it look crisper and more like a machine?

**Yes, clearly.** It is a much bigger step than the high-detail test. Compare `clay-chest.jpg`, `clay-legs.jpg` and `clay-full-three-quarter.jpg`: they use the same camera and light, with no texture.
- The parts have flat faces, straight panel lines, sharp corners, real bolts and vents.
- The missile pods are boxes with clean cells, where they used to be lumpy pillows.
- The shins, knees and feet show machined plates and piston joints, where they used to be melted shapes.
- Because each part is a separate mesh, the seams between parts are real gaps and edges, not painted lines.

In the game (`ingame-closeup-current-vs-parts.jpg`), it reads as hard armour even at chase distance. At phone size (`ingame-phone-375.jpg`) the difference is smaller but still visible in the pods and legs.

## Colour and style consistency

- All 12 concepts came from one chat with the same reference image attached, so the paint is consistent: steel blue with off-white panels, orange trim and dark gunmetal joints.
- No part stands out as a different style.
- Next to the live model, the parts version is **bluer and less white**. Gemini gave the parts fewer off-white panels than the A3 sheet has, mostly on the arms and shins.
- The rifle and gatling are darker gunmetal than the frame.
- The baked lighting from the 2.0 painter is still there in every part, as it is in the live model.

## What is not right yet

- **The proportions changed a little.**
  - The shoulder pods came out larger than on the live model.
  - The upper arms are short: their region on the live mesh is tiny, so they needed the 50% oversize, and the arm still shows a gap under the pods.
  - The legs look slightly thinner.
  - Choosing each part's size from a hand-set box instead of the live mesh would fix all three.
- **The back cannons stand upright**, as in the A3 concept. The live model has them folded back. That matches the concept better, but it changes the silhouette.
- **Joints in motion.** I checked walking only (`ingame-walk-two-frames.jpg`): the collars hold and no gaps show. The other 30 clips are in the file and play, but I did not check each of them for gaps. The wide slashes and quick boosts swing the arms furthest, so they are the ones to check.
- **Cost on phones:** the texture memory and draw calls described above. An atlas would fix it.

## What the test points to

If the owner chooses the parts build, the remaining steps are:
1. Size each part from its own box, not from the live mesh, to restore the live proportions.
2. Pack the textures into an atlas.
3. Check gaps in the slash and boost clips.
4. Then swap it in for `vanguard.glb`.

The same method would suit the SKIRMISHER. It would suit the Bloom less: the creatures are organic, and their soft shapes are fine.

## Files

- `tools/rig/parts_fit.py` (new), `tools/rig/rig_machine.py` (the `parts` hook), `tools/rig/rigs.json` (`vanguard.parts`)
- `tools/rig/render_glb.py`: untextured clay or textured contact sheets
- `tools/models/take-part.py`, `tools/models/parts-queue.sh`: concept intake and the one-at-a-time GPU queue
- `art/concepts/parts/*.jpg`: the 12 part concepts
- `public/models/vanguard.glb`: the adopted model (the test copy `vanguard_parts.glb` stayed on the `parts-test` branch)
- `docs/screenshots/parts-test/`: the clay sheets, the textured sheet, and the in-game shots (full body, close-up, game distance, walk, phone)
