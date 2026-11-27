import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

// Live probes against real agent CLIs. Kept out of the default config on
// purpose: these spend real model quota, so they only run when invoked
// explicitly via `npm run probe:claude`. The default include
// (`src/**/*.{test,spec}.ts`) never matches `*.live.ts`.
export default defineConfig({
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  test: {
    environment: 'node',
    include: ['src/main/services/__live__/**/*.live.ts'],
    // Probes run one at a time: they share a real model, and concurrent runs
    // would muddy timing measurements.
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 600_000,
    hookTimeout: 120_000
  }
})
