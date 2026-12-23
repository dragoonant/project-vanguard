import { defineConfig } from '@playwright/test'

const port = Number(process.env.PW_PORT ?? 5341)

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  workers: 1,
  outputDir: 'test-results',
  use: { baseURL: `http://localhost:${port}/project-vanguard/`, viewport: { width: 1280, height: 720 } },
  webServer: { command: `npm run build && npx vite preview --port ${port} --strictPort`, port, reuseExistingServer: false, timeout: 180_000 },
})
