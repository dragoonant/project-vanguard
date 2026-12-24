// One image-to-3D job on the local Hunyuan Studio (port 7860), one at a time (KB rules 10, 17).
//   node tools/models/hunyuan-job.mjs <id> <concept.png|jpg> [--faces 40000] [--seed 1234] [--tex 1024] [--octree 384]
// Writes shape.glb, textured.glb and cutout.png to ~/Hunyuan3D-2/outputs/pv_<id>/ (where tools/rig/rig_machine.py
// reads them). Refuses to submit while the studio is busy.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import sharp from 'sharp'

const [id, img, ...rest] = process.argv.slice(2)
if (!id || !img) { console.error('usage: hunyuan-job.mjs <id> <image> [--faces N] [--seed N] [--tex N] [--octree N]'); process.exit(2) }
const opt = (n, d) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? Number(rest[i + 1]) : d }
const API = 'http://127.0.0.1:7860/api'
const get = async (p) => (await fetch(API + p)).json()

const st = await get('/local').catch(() => null)
if (st && (st.busy || st.queued)) { console.error(`studio busy (running ${st.running}, queued ${st.queued})`); process.exit(3) }

// the studio writes the body's base64 straight to input.png: send raw base64 of a PNG
const image = (extname(img).toLowerCase() === '.png' ? await readFile(img) : await sharp(img).png().toBuffer()).toString('base64')
const res = await fetch(`${API}/jobs`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ mode: 'image', name: `pv_${id}`, image, params: { seed: opt('seed', 1234), steps: 50, octree: opt('octree', 384), faceCount: opt('faces', 40000), texture: true, texRes: opt('tex', 1024) } }),
})
let job = await res.json()
if (!res.ok) { console.error('submit failed:', job); process.exit(1) }
console.log(`job ${job.id} submitted for ${id}`)
const t0 = Date.now()
let last = ''
while (!['completed', 'failed', 'cancelled'].includes(job.status)) {
  await new Promise((r) => setTimeout(r, 5000))
  job = await get(`/jobs/${job.id}`)
  const line = `${job.status} ${job.stage ?? ''} ${job.progress ?? ''}`
  if (line !== last) { console.log(`${Math.round((Date.now() - t0) / 1000)}s ${line}`); last = line }
}
if (job.status !== 'completed') { console.error(`job ${job.status}:`, (job.log ?? []).slice(-8).join('\n')); process.exit(1) }
const out = join(homedir(), 'Hunyuan3D-2', 'outputs', `pv_${id}`)
await mkdir(out, { recursive: true })
for (const f of ['shape.glb', 'textured.glb', 'cutout.png']) {
  const r = await fetch(`${API}/jobs/${job.id}/files/${f}`)
  if (r.ok) { await writeFile(join(out, f), Buffer.from(await r.arrayBuffer())); console.log(`saved pv_${id}/${f}`) }
}
console.log(`done in ${Math.round((Date.now() - t0) / 1000)} s`)
