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

## 3. In-game stand-in (M1)
Until the GLB lands, `src/client/vanguard.ts` builds the frame from primitives in the reference colours, about 9 m tall in world units: helmet with the amber visor band and side pods, shoulder missile blocks with 3x4 cell grids, two back cannons, a back wing blade, the rail rifle in the right hand, a left forearm gatling binder, ivory sub-plates. It animates procedurally (stride phase from distance travelled, lean, blade swing on melee, recoil). Rule 26 applies from the first GLB: preload, and the stand-in only for a failed load.

## 4. Pipeline (M2, pending batch 2 Q5 and Q6)
1. Re-pose A3 into the rig pose (arms out, weapons upright; assembly-forge `docs/figures.md`, "Rig pose"), in Gemini through Claude in Chrome, one foreground chat.
2. Hunyuan3D shape and paint (local studio; announce GPU work, one job at a time, stop the studio after).
3. Rig on the assembly-forge 17-bone shared skeleton; clips idle, walk, jump, fly (dash), melee, shoot, hit, destroyed, plus new dash, guard and overdrive.
4. `models:optimize` (meshopt; `GLTFLoader.setMeshoptDecoder`), then the `?gallery` close-up check against the reference.

## 5. The Bloom (enemy look)
Wet pearl-white chitin over dark iron ribs with bioluminescent cores; sector 1's accent is cold cyan (#5ff3e0). M1 stand-ins: **Spore** (a ribbed bulb about 2 m across on short legs, core swells and flares during its wind-up) and **Lancer** (a 4 m stalk with a glowing sac that pulses before it spits).

## Sources
Owner D2 (2026-12-22) and the A3 pick (batch 1, 2026-12-22); `docs/research/02-design-brief.md` 3, 5, 6, 8; `docs/research/concepts/PROMPTS.md`; KB rules 7, 13, 15, 23, 26.
