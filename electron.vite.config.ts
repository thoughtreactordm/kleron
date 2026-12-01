import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import ui from '@nuxt/ui/vite'
import { version } from './package.json'
import { THEME_COLORS, PALETTE_COLOR_MAP } from './src/shared/uiColors'
import {
  jsonSchemaMarkdownShim,
  jsonSchemaMarkdownShimDeps
} from './scripts/viteJsonSchemaMarkdownShim'
import { bundleReport } from './scripts/viteBundleReport'
import { iconSubset } from './scripts/viteIconSubset'

export default defineConfig(({ mode }) => {
  // `electron-vite dev` resolves mode 'development'; `electron-vite build`
  // (npm run build / prebuild) resolves 'production'. electron-builder.yml
  // has no `**/*.map` exclusion in its `files` list, so an unconditional
  // `sourcemap: true` would ship the ~2.7 MB main-process map inside every
  // packaged installer. Emit maps for dev only; production builds get none.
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
        externalizeDeps: false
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
        ui({
          // No vue-router: the renderer is one view (the Hub over the space's
          // grid), so ULink renders plain anchors.
          router: false,
          // Register the full chromatic Tailwind palette as theme colors so every
          // color-aware component (UBadge variants, etc.) accepts them via `color`.
          theme: {
            colors: THEME_COLORS
          },
          ui: {
            colors: {
              primary: 'amber',
              neutral: 'stone',
              // Each palette maps to itself → emits --ui-<name> / --ui-color-<name>-*
              ...PALETTE_COLOR_MAP
            },
            header: {
              slots: {
                title: 'text-md font-bold font-mono'
              }
            }
          }
        })
      ]
    }
  }
})
