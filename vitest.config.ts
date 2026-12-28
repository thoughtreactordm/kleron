import { resolve } from 'path'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { jsonSchemaMarkdownShim } from './scripts/viteJsonSchemaMarkdownShim'
import { nuxtUiOptions } from './scripts/nuxtUiOptions'

// Root unit-test config for renderer and shared sources. `unit` runs them in node with a stubbed
// `window.api`; `dom` runs `.dom.test.ts` files in happy-dom with the app's Vue and Nuxt UI
// plugins. ESM-only `@nuxt/ui/vite` loads by dynamic import because this config is CJS.
export default defineConfig(async () => {
  const { default: ui } = await import('@nuxt/ui/vite')
  return {
    plugins: [jsonSchemaMarkdownShim()],
    resolve: {
      alias: {
        '@renderer': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared'),
        '@kleron/widget-testing': resolve(__dirname, 'packages/widget-testing/src/index.ts')
      }
    },
    test: {
      // Parallel Windows runs contend on CPU and real git processes, and Vitest's 5s default flakes.
      testTimeout: 20_000,
      // Vitest blanks CSS it doesn't process, `?raw` imports included. Main serves the widget UI
      // kit as raw text, so let it through.
      css: { include: [/kleron-widget\.css/] },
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
            // Workspace package tests run here too, so CI covers them.
            include: [
              'src/**/*.{test,spec}.ts',
              // Build-time helpers the Vite configs import (scripts/*.ts).
              'scripts/**/*.{test,spec}.ts',
              'packages/widget-testing/test/**/*.test.ts',
              'packages/vite-plugin-source-map/test/**/*.test.ts',
              'docs/widgets/examples/*/test/**/*.test.ts'
            ],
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
            // The remote client mounts the renderer's own components through
            // the same harness, so its mounted tests run in this project too.
            include: ['src/renderer/**/*.dom.test.ts', 'src/remote/**/*.dom.test.ts'],
            server: {
              deps: {
                // Nuxt UI's components import `.vue`/css that only the Vite
                // transform understands.
                inline: [
                  '@nuxt/ui',
                  'codemirror-json-schema',
                  'dockview-vue',
                  'json-schema-library'
                ]
              }
            }
          }
        }
      ]
    }
  }
})
