import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import ui from '@nuxt/ui/vite'
import { version } from './package.json'
import { THEME_COLORS, PALETTE_COLOR_MAP } from './src/shared/uiColors'

export default defineConfig({
  main: {
    build: {
      // Main runs with `process.setSourceMapsEnabled(true)` (mainDiagnostics), so
      // stack traces in the terminal and the diagnostics log point at the .ts
      // source instead of out/main/index.js.
      sourcemap: true,
      rollupOptions: {
        external: ['node-pty', 'better-sqlite3', '@vue/compiler-sfc']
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
      sourcemap: true,
      externalizeDeps: false
    }
  },
  renderer: {
    root: resolve('src/renderer'),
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
      ]
    },
    plugins: [
      vue(),
      ui({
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
})
