# Presentation concept (rule 21 worksheet)

Owner, 2026-10-30: "The look and feel is too much like Lorecannae. I wanted it to be unique look and feel for each game." A template supplies the structure, never the skin. Owner's yes on this concept: 2026-12-22 (batch 1, PLAN D5).

## 1. One-line concept (tied to the game's own world)
**Reactor-sync cockpit.** The pilot is the only person the frame's reactor will sync with, so every screen is that reactor's own telemetry: burnt-amber filament lines drawn on smoked dark glass, heat shown as a reactor ring that redlines, and the Bloom's cold cyan as the only other colour in the frame.

## 2. Must not look like
| Name | Why it is a risk | What we do differently |
|---|---|---|
| The starter template (3d-game-generation `templates/`) | Neutral grey panels, default system font | No panels with borders and drop shadows; thin filament lines on glass, no boxes |
| Virtually Off ("orbital proving ground") | The last real-time mech game: arena-sport scoreboards, bright training colours | No scoreboard or versus framing; one pilot's instruments, dim and warm |
| IRON BASIN (walker tactics, hangar) | The other mech game: military stencil, olive drab, tactical cards | No stencils, no olive, no cards; curved instrument arcs and live readouts |
| The reference game's interface (research 01) | The franchise's UI look and marks | No franchise names, logos, white/blue/red tricolour or its HUD layout; nothing copied from its screens |

## 3. Tokens, rewritten from nothing
| Surface | Decision |
|---|---|
| Palette (named roles) | `--glass` #0b0d10 at 72% (smoked glass), `--filament` #e0a347 (burnt amber, every line and label), `--filament-dim` #7a5a2a, `--redline` #ff5a36 (heat past 75, armour low), `--bloom` #5ff3e0 (enemy only: lock, threat), `--ivory` #e8e2cf (numbers) |
| Typefaces (display, body, numerals) | Display: wide-tracked uppercase in the system's condensed sans (`"Bahnschrift", "DIN Alternate", "Arial Narrow", sans-serif`), letter-spacing 0.3em; numerals tabular (`font-variant-numeric: tabular-nums`). No web fonts in M1 |
| Frame shapes, corners, ornaments | No boxes. Hairline (1 px) amber strokes, open corner ticks, arcs; nothing has a filled background except smoked glass |
| Title screen and menu | The reactor coming up to sync: a pulsing amber ring behind the codename, a sync percentage counting to 100, menu items as filament lines that ignite on focus |
| HUD | Left: armour as a vertical filament stack. Centre-bottom: the reactor ring (heat); the next quick boost's heat ghosted on the ring past the heat (red when it would overheat), with five pips for the boosts of the current chain (D28). Top: surge strip and contact count. Lock: a cyan bracket on the target with its integrity arc |
| Event feed / log | One line of cockpit-AI callouts above the reactor ring, fading after 2.5 s ("PHASE STEP", "VENTING", "SURGE 2 INBOUND") |
| Unit cards | None in M1; the lock bracket shows the target's integrity arc |
| Prompts and modals | Pause and end screens as a full-screen smoked-glass layer with a centred filament column |
| Icons | Line icons only, drawn in CSS/SVG strokes (no icon font) |
| Transitions and stingers | Ignite (opacity plus a short amber bloom) and a white-amber flash on Phase Step; slow-motion desaturates the world for its 0.5 s |
| Music and voice | Not in M1. M6: low reactor drone plus percussion from Audio Studio; the cockpit AI voice is calm and dry |
| End screen | "SYNC HELD" (won) or "SYNC LOST" (lost) with the after-action numbers from `query.hud` and a Copy report button |

## 4. Kept from the template (structure only, rule 16)
Title -> Continue / New sortie -> play -> pause -> end flow; one save slot; the `advance(sec)` test hook and autopilot from Virtually Off (structure only, none of its look).

## 5. Checks before the first playable ships
- [ ] Screenshots of the title and a mid-game view placed beside Virtually Off's; neither could be mistaken for the other.
- [ ] `tests/e2e` greps the built stylesheet for Virtually Off's palette colours and font stack (0 hits).
- [x] Owner's yes recorded in `PLAN.md` (D5, 2026-12-22).

## Sources
Owner batch 1 answer 2026-12-22; KB rules 16 and 21; `docs/research/02-design-brief.md`.
