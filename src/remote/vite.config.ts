import { resolve } from 'path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { nuxtUiOptions } from '../../scripts/nuxtUiOptions'
import { jsonSchemaMarkdownShim } from '../../scripts/viteJsonSchemaMarkdownShim'
import { version } from '../../package.json'

/**
 * The remote client's build (spec-kleron-remote D12, D16).
 *
 * A standalone Vite config, not a fourth `electron.vite.config.ts` target: this
 * bundle is a web app that happens to live in this repo, it targets an Android
 * WebView rather than the Electron we ship, and it has no main or preload
 * process of its own to build alongside.
 *
 *   npm run dev:remote     → desktop Chrome, against a gateway on loopback
 *   npm run build:remote   → out/remote/, which the Capacitor shell bundles
 *
 * `@nuxt/ui/vite` is ESM-only and this config is bundled as CJS (the package has
 * no "type": "module"), so it is loaded with a dynamic import — the same shape
 * `vitest.config.ts` already uses for the same reason.
 */
export default defineConfig(async () => {
  const { default: ui } = await import('@nuxt/ui/vite')
  return {
    root: __dirname,
    base: './',
    build: {
      outDir: resolve(__dirname, '../../out/remote'),
      emptyOutDir: true,
      // Android System WebView trails Electron's Chromium by a few majors (152-3
      // against 156 at the time of writing), so this is NOT `chromeTarget` from
      // the desktop config. Bump it against the WebView floor, not Electron's.
      target: 'chrome120'
    },
    define: {
      __APP_VERSION__: JSON.stringify(version),
      // `src/preload/index.ts` branches on this to decide between the real
      // contextBridge and a global assignment. In a browser there is no context
      // isolation and no `process`, so the branch is resolved at build time and
      // the stubbed bridge does the assignment.
      'process.contextIsolated': 'false',
      // Read once, for `api.platform`. The renderer uses it for key labels and
      // path separators; 'android' is honest and matches what Capacitor reports.
      'process.platform': JSON.stringify('android')
    },
    resolve: {
      alias: {
        // The one that matters: every `import ... from 'electron'` under
        // src/preload resolves to the HTTP/SSE shim (see shim/electron.ts).
        electron: resolve(__dirname, 'src/shim/electron.ts'),
        '@remote': resolve(__dirname, 'src'),
        '@renderer': resolve(__dirname, '../renderer/src'),
        '@shared': resolve(__dirname, '../shared')
      }
    },
    plugins: [
      jsonSchemaMarkdownShim(),
      vue(),
      ui({ ...nuxtUiOptions, root: resolve(__dirname, '../renderer') })
    ]
  }
})
