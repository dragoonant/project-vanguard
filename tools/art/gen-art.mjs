// Scenery art from the Flux studio (:7880): `batch` candidates per entry of tools/art/art.json into tools/out/art/raw.
// node tools/art/gen-art.mjs [--only id,id] [--batch 4] [--force] [--seed 11]     (start the studio first)
import { mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { REPO_ROOT, runJob, parseFlags, list, http } from '../lib/studio.mjs'

const BASE = 'http://localhost:7880'
const flags = parseFlags(process.argv.slice(2), { only: { type: 'string' }, batch: { type: 'string', default: '4' }, force: { type: 'boolean' }, seed: { type: 'string', default: '11' } })
const art = JSON.parse(readFileSync(path.join(REPO_ROOT, 'tools/art/art.json'), 'utf8'))
const out = path.join(REPO_ROOT, 'tools/out/art/raw')
mkdirSync(out, { recursive: true })
const only = list(flags.only)
const jobs = [
  ...Object.entries(art.textures).map(([id, p]) => ({ id, prompt: `${p}, ${art.suffix}`, aspect: '1:1', megapixels: 1 })),
  ...Object.entries(art.skies).map(([id, p]) => ({ id, prompt: `${p}, ${art.skySuffix}`, aspect: '16:9', megapixels: 2 })),
].filter((j) => !only.length || only.includes(j.id))
await http(BASE, 'POST', '/api/settings', { body: { freeAfter: false } }).catch(() => {})
for (const j of jobs) {
  if (!flags.force && existsSync(path.join(out, `${j.id}-0.png`))) { console.log(`skip ${j.id}`); continue }
  const n = Number(flags.batch)
  const r = await runJob(BASE, { model: 'klein', prompt: j.prompt, aspect: j.aspect, megapixels: j.megapixels, batch: n, seed: Number(flags.seed) }, { want: n })
  r.files.forEach((f, i) => writeFileSync(path.join(out, `${j.id}-${i}.png`), f.data))
  console.log(`${j.id}: ${r.files.length} images in ${r.seconds.toFixed(0)} s`)
}
await http(BASE, 'POST', '/api/settings', { body: { freeAfter: true } }).catch(() => {})
