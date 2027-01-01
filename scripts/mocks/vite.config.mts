// Mock build: real Nuxt UI + the app's theme, bundled into one HTML file per mock.
// Mirrors the renderer section of electron.vite.config.ts (plugins, aliases, ui colours).
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
const __dirname = dirname(fileURLToPath(import.meta.url))
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import ui from '@nuxt/ui/vite'
import { THEME_COLORS, PALETTE_COLOR_MAP } from '../../src/shared/uiColors.ts'
import { NUXT_UI_ICONS } from '../nuxtUiOptions.ts'

const repo = resolve(__dirname, '../..')
const mock = process.env.MOCK ?? 'squad'
const mockDir = process.env.MOCK_DIR ?? resolve(__dirname, mock)

export default defineConfig({
  root: mockDir,
  base: './',
  define: { __APP_VERSION__: JSON.stringify('mock') },
  resolve: {
    alias: {
      '@renderer': resolve(repo, 'src/renderer/src'),
      '@shared': resolve(repo, 'src/shared'),
      '@mocks': resolve(__dirname, '_shared')
    }
  },
  plugins: [
    vue(),
    ui({
      router: false,
      theme: { colors: THEME_COLORS },
      ui: {
        colors: { primary: 'amber', neutral: 'stone', ...PALETTE_COLOR_MAP },
        icons: { ...NUXT_UI_ICONS },
        header: { slots: { title: 'text-md font-bold font-mono' } }
      }
    })
  ],
  build: {
    outDir: resolve(__dirname, 'dist', mock),
    emptyOutDir: true,
    target: 'chrome140',
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: { output: { codeSplitting: false } }
  }
})
