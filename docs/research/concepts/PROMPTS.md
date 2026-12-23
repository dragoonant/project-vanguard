# Main frame concepts: prompts (2026-12-22)

Made in the Gemini web app (Nano Banana 3, default "Auto" mode) through Claude in Chrome on the Windows PC. No API calls. One fresh chat per concept.

Saved files are viewer screenshots at 1342x757 for review, not Gemini's full-size downloads. Download the full-size image of the chosen concept before it becomes a reference.

Every prompt shares the same frame:

> Generate an image: a mechanical design concept sheet for an original giant combat robot, the hero machine of a science-fiction action game where it fights an invading alien swarm. Landscape 16:9. Two full-body views of the SAME machine side by side, front three-quarter view facing left: on the left its normal combat mode, on the right its overdrive mode. [design] Style: highly detailed hard-surface mechanical concept art, crisp panel lines, realistic metal weathering, serious mood, soft studio lighting, plain light grey background. No text, no labels, no logos, no frames, no watermark.

**Wording to change next time:** 3d-game-generation rule 15 bans "robot" and "mecha" in figure prompts, so say "armoured war machine" instead.

| File | Design part of the prompt (summary) | Result |
|---|---|---|
| (refused) | VANGUARD v1: about 7 head-heights, single amber visor slit, two swept-back blade antennae, pearl white with cobalt blue panels and amber trim, rail rifle, forearm blade, folding thruster wings | Gemini refused with no image ("I'm having a hard time fulfilling your request"). A white and blue scheme with head antennae likely reads too close to a known franchise. |
| `a-vanguard.png` | VANGUARD v2 (reworded, fresh chat): rounded helmet with a wraparound amber visor band and two cylindrical side sensor pods, slate blue-grey and ivory with burnt amber trim, rail rifle, forearm blade, folding thruster wings; overdrive opens the shoulder, chest and calf plates to amber vents and a chest core | OK |
| `b-bulwark.png` | BULWARK: about 6 heads, wide and heavy, small dome head with 6 red-orange lenses, gunmetal with safety orange and hazard stripes, pile-driver gauntlet, shield with a built-in cannon, exhaust stacks; overdrive shows molten heat sinks and fire from the stacks | OK. Gemini drew a gatling in place of the shotgun on the shield. |
| `c-kestrel.png` | KESTREL: about 8 heads, slender with digitigrade legs, wedge raptor-skull head with a split violet visor and a back fin, matte black and crimson, twin reverse-grip sabres, a fan of 6 blade drones; overdrive sends the drones into orbit with violet trails | OK |
| `d-halberd.png` | HALBERD: about 7 heads, top-heavy with reverse-jointed legs and heel stabiliser spikes, flat sensor block with one big teal lens, sand and olive with teal, gatling, twin folding back cannons, hip missile pods; overdrive digs in the spikes and charges the cannons | OK on the second try. The first chat stalled in a background tab and was lost; the resend said "giant armoured war machine piloted from inside" instead of "robot" and finished in under a minute in the foreground tab. |

Lesson: image generation in background Gemini tabs stalled or was slow, while the foreground tab finished in under a minute. Run one chat at a time in the front tab.

Contact sheet: `sheet-1-main-frame.jpg` (2x2, labelled).

## Round 2 (2026-12-22): VANGUARD made offence-first (owner D2)
These were follow-up edits in the VANGUARD v2 chat, each one editing the latest image.
- `a2-vanguard-armed-1.png`: "Edit this image: keep exactly the same machine, head, colours, proportions and layout ... far more offensive and heavily armed". Adds:
  - long back beam cannons that swing over the shoulders
  - shoulder box missile launchers
  - a left-forearm gatling pod
  - two hip sub-arms with short energy blades
  - the rail rifle
  - calf micro-missile hatches

  Overdrive deploys every weapon at once and blows open the chest and shoulder plates. Result: more weapons, same silhouette.
- `a3-vanguard-armed-2.png`: "push the armament much further so it reads as a walking arsenal". Adds:
  - a thick outer weapons shell
  - 3x4 missile grids in the shoulders
  - a second pair of back cannons
  - forearm weapon binders with gatling barrels and blade emitters
  - hip twin beam guns on swivel arms
  - knee grenade launchers
  - wing blades that double as long swords

  Result: the shoulder missile blocks, forearm gatlings and wing blades came through. The silhouette is only somewhat wider than asked; the follow-up edit held the design well.
- Sheet: `sheet-2-vanguard-armed.jpg`.

## Boss: the Brood Mound (M3, 2026-12-22)
Saved as `art/concepts/boss-brood-mound.jpg` (resized to 1600 px, metadata stripped). Gemini web app, a new chat, first try:
> Create an image: concept art for an original science-fiction video game boss called the Brood Mound. A building-sized alien hive creature that crawls on six thick, armoured legs, about 30 metres long and 14 metres tall, shown in three-quarter view on a ruined colony cargo yard at dusk, with a 6-metre grey-blue war machine standing in the foreground for scale. Its body is a domed mound of wet pearl-white chitin over dark iron-black ribs. Four large separate armour plates bolt over its front-left, front-right, back-left and back-right quarters, each plate a cracked slab with glowing cyan seams. Three swollen translucent egg sacs hang along its flanks, glowing cyan from inside with silhouettes of small creatures. A deep vertical slit in the dome shows a hot cyan core behind ribs. A wide crushing claw at the front. Painterly, detailed, serious tone, muted palette of slate, ivory and amber with the cyan glow as the only cold colour. No text.

