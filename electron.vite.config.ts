import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import ui from '@nuxt/ui/vite'
import { nuxtUiOptions } from './scripts/nuxtUiOptions'
import { version } from './package.json'
import {
  jsonSchemaMarkdownShim,
  jsonSchemaMarkdownShimDeps
} from './scripts/viteJsonSchemaMarkdownShim'
import { bundleReport } from './scripts/viteBundleReport'
import { iconSubset } from './scripts/viteIconSubset'

export default defineConfig(({ mode }) => {
  // `electron-vite dev` resolves mode 'development'; `electron-vite build`
  // resolves 'production'. electron-builder.yml also excludes `**/*.map`, and
  // skipping production maps here keeps Vite builds faster and avoids writing
  // unused ~2.7 MB maps to `out/`.
  const sourcemap = mode !== 'production'

  // Pin syntax targets to the Electron we ship (45 → Node 24 / Chrome 156)
  // instead of electron-vite's lookup table, which maps unknown majors to
  // its newest known target. Bump these with the Electron version.
  const nodeTarget = 'node24'
  const chromeTarget = 'chrome156'

  return {
    main: {
      build: {
        target: nodeTarget,
        // Main runs with `process.setSourceMapsEnabled(true)` (mainDiagnostics)
        // unconditionally — with no map file (and no `sourceMappingURL` comment,
        // which `sourcemap: false` also drops) that call is a harmless no-op in
        // production, and it still gives readable stack traces in dev.
        sourcemap,
        rolldownOptions: {
          external: ['node-pty', 'better-sqlite3']
        }
      },
      resolve: {
        alias: {
          '@shared': resolve('src/shared')
        }
      }
    },
    preload: {
      build: {
        target: nodeTarget,
        sourcemap,
        externalizeDeps: false,
        rolldownOptions: {
          input: {
            index: resolve('src/preload/index.ts'),
            browserTab: resolve('src/preload/browserTab.ts')
          }
        }
      }
    },
    renderer: {
      root: resolve('src/renderer'),
      build: {
        target: chromeTarget
      },
      define: {
        __APP_VERSION__: JSON.stringify(version)
      },
      resolve: {
        alias: {
          '@renderer': resolve('src/renderer/src'),
          '@shared': resolve('src/shared')
        }
      },
      optimizeDeps: {
        include: [
          'jiti',
          'tinyglobby',
          '@nuxt/kit',
          'semver',
          '@nuxt/ui > prosemirror-state',
          '@nuxt/ui > prosemirror-transform',
          '@nuxt/ui > prosemirror-model',
          '@nuxt/ui > prosemirror-view',
          '@nuxt/ui > prosemirror-gapcursor'
        ],
        // The pre-bundle skips Vite plugins: give it the json-schema markdown shim too.
        rolldownOptions: { plugins: [jsonSchemaMarkdownShimDeps()] }
      },
      plugins: [
        jsonSchemaMarkdownShim(),
        // Production: simple-icons + devicon-plain trimmed to the names the source uses.
        iconSubset(),
        // Opt-in: `KLERON_BUNDLE_REPORT=1 npx electron-vite build`.
        ...(process.env.KLERON_BUNDLE_REPORT ? [bundleReport()] : []),
        vue(),
        ui(nuxtUiOptions)
      ]
    }
  }
})
