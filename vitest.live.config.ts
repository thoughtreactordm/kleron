import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

// Live probes against a real Antigravity language server (WS21-14). Kept out of
// the default config on purpose: these spend real model quota and create
// cascades, so they only run when invoked explicitly via `npm run probe:cascade`.
// The default include (`src/**/*.{test,spec}.ts`) never matches `*.live.ts`.
export default defineConfig({
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  test: {
    environment: 'node',
    // `npm run probe:claude` covers the Claude CLI probes under services.
    include: [
      'src/main/adapters/antigravity/__live__/**/*.live.ts',
      'src/main/services/__live__/**/*.live.ts'
    ],
    // Probes run one at a time: they share the language server and a real
    // model, and concurrent cascades would muddy timing measurements.
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 600_000,
    hookTimeout: 120_000
  }
})
