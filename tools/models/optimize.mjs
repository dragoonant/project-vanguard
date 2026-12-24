// Optimises public/models/*.glb in place: dedup + prune + weld, textures to WebP (<= 1024 px; see SIZES), meshopt geometry.
// Skins and animation clips are kept (weld only merges identical vertices). The client's GLTFLoader sets the meshopt
// decoder; without it every GLB silently falls back to the stand-in (KB gotcha).
// The raw export is copied to tools/out/models/raw first (gitignored), and a file already meshopt-compressed is skipped,
// so re-running never re-encodes the lossy textures. --force redoes a file from its raw copy.
// Every `extras` block is dropped: generators write local file paths into them.
//   npm run models:optimize [-- --size 1024 --quality 80 --force]
// Adapted from Dead-of-winner tools/models/optimize.mjs (same owner).
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { NodeIO } from '@gltf-transform/core'
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import sharp from 'sharp'

const args = process.argv.slice(2)
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt }
const SIZE = Number(opt('size', 1024))
// the VANGUARD is built from 12 rigid parts whose textures share one 2048 atlas (tools/rig/parts_fit.py, D21)
const SIZES = { 'vanguard.glb': 2048 }
const QUALITY = Number(opt('quality', 80))
const FORCE = args.includes('--force')
const DIR = resolve('public/models')
const RAW = resolve('tools/out/models/raw')

const optimised = (buf) => {
  const len = buf.readUInt32LE(12)
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'))
  return (json.extensionsUsed ?? []).includes('EXT_meshopt_compression')
}

await MeshoptEncoder.ready
await MeshoptDecoder.ready
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder })
await mkdir(RAW, { recursive: true })

for (const f of (await readdir(DIR)).filter((f) => f.endsWith('.glb')).sort()) {
  const p = join(DIR, f)
  const raw = join(RAW, f)
  let buf = await readFile(p)
  if (optimised(buf)) {
    if (!FORCE || !existsSync(raw)) { console.log(`${f.padEnd(24)} already optimised`); continue }
    buf = await readFile(raw)
  } else await copyFile(p, raw)
  const doc = await io.readBinary(new Uint8Array(buf))
  // drop every `extras`: the generators leave local file paths there (a home-folder temp path, 2026-12-22)
  const root = doc.getRoot()
  root.setExtras({})
  for (const list of [root.listScenes(), root.listNodes(), root.listMeshes(), root.listMaterials(), root.listTextures(), root.listSkins(), root.listAnimations(), root.listAccessors(), root.listBuffers()])
    for (const x of list) x.setExtras({})
  for (const m of root.listMeshes()) for (const pr of m.listPrimitives()) pr.setExtras({})
  await doc.transform(
    dedup(),
    prune({ keepAttributes: true }),
    weld(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [SIZES[f] ?? SIZE, SIZES[f] ?? SIZE], quality: QUALITY }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  )
  const out = await io.writeBinary(doc)
  await writeFile(p, out)
  const r = doc.getRoot()
  console.log(`${f.padEnd(24)} ${(buf.length / 1024).toFixed(0).padStart(6)} KB -> ${(out.byteLength / 1024).toFixed(0).padStart(5)} KB, ` +
    `${r.listSkins().length} skin, ${r.listAnimations().length} clips (${r.listAnimations().map((a) => a.getName()).join(', ')})`)
}
