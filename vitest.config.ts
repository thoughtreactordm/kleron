import { resolve } from 'path'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { jsonSchemaMarkdownShim } from './scripts/viteJsonSchemaMarkdownShim'
import { nuxtUiOptions } from './scripts/nuxtUiOptions'

// Root unit-test config for the renderer/shared sources, as two projects:
//
// - `unit`: the renderer is a plain Vue 3 SPA, so its stores and utils run in a
//   node environment with a stubbed `window.api` (see vitest.setup.ts) — no DOM
//   or Electron runtime required.
// - `dom`: mounted `.vue` tests (`*.dom.test.ts`, WS49-6) under happy-dom with
//   the same Vue + Nuxt UI plugins the renderer builds with, so `UButton` and
//   friends resolve exactly as in the app. Helpers live in
//   `src/renderer/src/__tests__/mount.ts`.
//
// The `packages/*` workspaces keep their own vitest configs and are not picked up here.
// `@nuxt/ui/vite` is ESM-only and this config is bundled as CJS (the package has
// no "type": "module"), so it is loaded with a dynamic import.
export default defineConfig(async () => {
  const { default: ui } = await import('@nuxt/ui/vite')
  return {
    plugins: [jsonSchemaMarkdownShim()],
    resolve: {
      alias: {
        '@renderer': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    test: {
      setupFiles: [resolve(__dirname, 'vitest.setup.ts')],
      server: {
        deps: {
          // `codemirror-json-schema` ships bundler-only ESM: its dist uses
          // extensionless relative imports, which Vite's node resolver cannot
          // follow. Inlining routes it through the same transform the app build
          // uses. (Same reason for `json-schema-library`, which it imports as CJS.)
          inline: ['codemirror-json-schema', 'json-schema-library']
        }
      },
      projects: [
        {
          extends: true,
          test: {
            name: 'unit',
            environment: 'node',
            include: ['src/**/*.{test,spec}.ts'],
            exclude: ['src/**/*.dom.test.ts']
          }
        },
        {
          extends: true,
          // Rooted where electron-vite roots the renderer: the plugin writes its
          // generated theme types to `<root>/node_modules/.nuxt-ui`, and a copy
          // at the repo root would change what tsconfig.web's `#build/ui` reads.
          plugins: [vue(), ui({ ...nuxtUiOptions, root: resolve(__dirname, 'src/renderer') })],
          define: { __APP_VERSION__: JSON.stringify('0.0.0-test') },
          test: {
            name: 'dom',
            environment: 'happy-dom',
            include: ['src/renderer/**/*.dom.test.ts'],
            server: {
              deps: {
                // Nuxt UI's components import `.vue`/css that only the Vite
                // transform understands.
                inline: ['@nuxt/ui', 'codemirror-json-schema', 'json-schema-library']
              }
            }
          }
        }
      ]
    }
  }
})
