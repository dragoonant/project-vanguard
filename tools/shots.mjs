// Saves the README/milestone screenshots: node tools/shots.mjs [baseUrl]. Needs a running server (npm run dev).
import { chromium } from '@playwright/test'

const base = process.argv[2] ?? 'http://localhost:5340/'
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
await page.goto(base + '?seed=3')
await page.evaluate(() => localStorage.removeItem('pv-save'))
await page.reload()
await page.waitForFunction(() => !!window.__pv)
await page.waitForTimeout(1500)
await page.screenshot({ path: 'docs/screenshots/m1-title.png' })
await page.evaluate(() => { window.__pv.action('new'); window.__pv.autopilot(true); window.__pv.advance(39) })
await page.screenshot({ path: 'docs/screenshots/m1-fight.png' })
await page.evaluate(() => window.__pv.advance(2.5))
await page.screenshot({ path: 'docs/screenshots/m1-fight-2.png' })
await browser.close()
console.log('saved docs/screenshots/m1-*.png')
