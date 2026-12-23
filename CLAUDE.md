# project-vanguard - agent orientation

Template from 3d-game-generation `templates/CLAUDE.md`. An original 3D video game by **evilgouki** (never the owner's real name, email or home path; use `%USERPROFILE%`). Knowledge base: `C:/Claude Code Projects/3d-game-generation` (upstream: `C:/Claude Code Projects/tabletop-kb`). Read its `rules.md` first, `recipe.md` for the build order, and `gotchas.md` for the area you touch.

- **Orientation docs:** `PLAN.md` (decisions D#, open questions with defaults, milestones), `STATUS.md` (rewrite, never append), `docs/spec/10-rules.md` (rule ids; **the spec is the product**), `docs/presentation-concept.md` (rule 21).
- **Engine contract (frozen once tests exist):** pure `step`; `legalActions` never empty; `query.*` owns every number; `view(state, side)`; seeded RNG in the state; plain-JSON state. No DOM, three.js or React in `src/engine/`.
- **Every ambiguity** becomes `RULING: <id> | <what we did> | <why>` in the spec; never block on it.
- **Balance changes** need a `sim` or `bench:ai` result (rule 30).
- **Standing rules applied without re-asking:** 1, 2, 6, 8-13, 19-30 of the KB `rules.md`. In particular: save/Continue from the first playable (22), `base.css` and listeners (24), tile-only picking (25), preload models and `Suspense fallback={null}` (26), the mouse map (27), no native tooltips (8).
- **Questions** go through the multiple-choice UI in at most two batches of four, recommended option first; write the default into `PLAN.md` and keep building (12, 20).
- **Image prompts** describe figures in measurements and materials only; the banned word list is KB rule 23 and is not copied into this repo.
- **Studios:** announce GPU work, one GPU job at a time, never kill node by image name, stop the studios when done (10, 17).
- **Windows:** forward slashes in paths; check `git status` for stray folders.
- **Before every commit:** grep the staged diff for the real name and the home path (it must print nothing); commits end with the attribution lines the session provides.
- **Update the KB entry** `projects/project-vanguard.md` at the end of every milestone (rule 19).
- Gates: `npm run typecheck`, `npm test`, `npm run validate:data`, `npm run sim`, `npm run e2e`.

## Knowledge bases (attached by Project-Starter)
Primary KB for this project: `C:/Claude Code Projects/3d-game-generation`. All three are in this repo's `.claude/settings.json` so every session can read them:
- `C:/Claude Code Projects/arcade-kb`: original 2D arcade and action games, phone first.
- `C:/Claude Code Projects/tabletop-kb`: tabletop game ports; upstream for shared lessons, rules 1-35, studio APIs.
- `C:/Claude Code Projects/3d-game-generation`: original 3D video games.
Start with the primary KB's README "Where to start", then its `rules.md` and `recipe.md`.
