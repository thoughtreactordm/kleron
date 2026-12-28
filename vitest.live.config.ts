import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

// Live probes against real agent CLIs spend real model quota, so they run only through `npm run
// probe:claude`. The default include never matches files ending in .live.ts, which keeps them out
// of the default config.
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
