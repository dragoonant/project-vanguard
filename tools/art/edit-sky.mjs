// Clears the planet or sun from a sky candidate with a Flux klein edit, for the mirrored half of the panorama.
// node tools/art/edit-sky.mjs <id-k> "<prompt>"  ->  tools/out/art/raw/<id-k>-clear.png
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { REPO_ROOT, runJob } from '../lib/studio.mjs'
const [name, prompt] = process.argv.slice(2)
const src = path.join(REPO_ROOT, 'tools/out/art/raw', `${name}.png`)
const image = `data:image/png;base64,${readFileSync(src).toString('base64')}`
const r = await runJob('http://localhost:7880', { model: 'klein', mode: 'edit', prompt, aspect: '16:9', megapixels: 2, batch: 1, seed: 5, images: [image] }, { want: 1 })
writeFileSync(path.join(REPO_ROOT, 'tools/out/art/raw', `${name}-clear.png`), r.files[0].data)
console.log(`${name}: cleared in ${r.seconds.toFixed(0)} s`)
