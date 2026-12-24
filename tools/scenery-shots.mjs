// Scenery screenshots for the art pass: each sortie from four chase-camera headings, HUD hidden.
// node tools/scenery-shots.mjs <outDir> [baseUrl] [mission ...]   (needs the dev server, `npm run dev`)
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
const [out = 'tools/out/shots', base = 'http://localhost:5340/', ...only] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const missions = only.length ? only : ['m1-yard', 'm3-foundry', 'm2-hive']
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
for (const m of missions) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('console', (msg) => { if (msg.type() === 'error') console.log(m, msg.text().slice(0, 400)) })
  await page.goto(`${base}?mission=${m}&seed=7&calm&audio=none`)
  await page.waitForFunction(() => window.__pv && window.__pv.screen() === 'title', null, { timeout: 90000 })
  await page.evaluate(() => window.__pv.action('new'))
  await page.waitForFunction(() => window.__pv.screen() === 'play', null, { timeout: 90000 })
  await page.evaluate(() => { window.__pv.freeze(true); document.getElementById('ui').style.visibility = 'hidden' })
  await page.waitForTimeout(2500) // models load
  for (const [i, yaw] of [0, 1.57, 3.14, 4.71].entries()) {
    await page.evaluate((y) => window.__pv.look(y, 0.12), yaw)
    await page.screenshot({ path: `${out}/${m}-${i}.jpg`, quality: 82 })
  }
  await page.close()
}
await browser.close()
