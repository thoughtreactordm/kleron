import { resolve } from 'path'
import { defineConfig } from 'vitest/config'
import { jsonSchemaMarkdownShim } from './scripts/viteJsonSchemaMarkdownShim'

// Root unit-test config for the renderer/shared sources. The renderer is a
// plain Vue 3 SPA, so its stores and utils can be exercised in a node
// environment with a stubbed `window.api` (see vitest.setup.ts) — no DOM or
// Electron runtime required. The `packages/*` workspaces keep their own
// vitest configs and are not picked up here.
export default defineConfig({
  plugins: [jsonSchemaMarkdownShim()],
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  test: {
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
    setupFiles: ['./vitest.setup.ts'],
    server: {
      deps: {
        // `codemirror-json-schema` ships bundler-only ESM: its dist uses
        // extensionless relative imports, which Vite's node resolver cannot
        // follow. Inlining routes it through the same transform the app build
        // uses. (Same reason for `json-schema-library`, which it imports as CJS.)
        inline: ['codemirror-json-schema', 'json-schema-library']
      }
    }
  }
})
