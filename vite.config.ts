import { defineConfig } from 'vitest/config'

// The production base must match the GitHub Pages project path; the dev server stays at the root.
export default defineConfig(({ mode }) => ({
  base: mode === 'production' ? '/project-vanguard/' : '/',
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three')) return 'three'
          return undefined
        },
      },
    },
  },
  test: { environment: 'node', include: ['tests/unit/**/*.test.ts'], testTimeout: 30000 }, // whole autopilot games run past 5 s on the CI runner
}))
