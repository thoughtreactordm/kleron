import { resolve } from 'path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { nuxtUiOptions } from '../../scripts/nuxtUiOptions'
import { jsonSchemaMarkdownShim } from '../../scripts/viteJsonSchemaMarkdownShim'
import { GATEWAY_ROUTES, gatewayProxy } from '../../scripts/viteRemoteProxy'
import { version } from '../../package.json'

/**
 * The remote client's build (spec-kleron-remote D12, D16).
 *
 * A standalone Vite config, not a fourth `electron.vite.config.ts` target: this
 * bundle is a web app that happens to live in this repo, it targets an Android
 * WebView rather than the Electron we ship, and it has no main or preload
 * process of its own to build alongside.
 *
 *   npm run dev:remote     → loopback 127.0.0.1:5174 (reaches the gateway on
 *                            127.0.0.1:47821 and is ready for `tailscale serve
 *                            --bg http://127.0.0.1:5174` without exposing any
 *                            external interface)
 *   npm run dev:remote -- --host
 *                          → opt-in LAN binding (do not use on a public IP);
 *                            see the header strip in `server.proxy`
 *   npm run build:remote   → out/remote/, which the Capacitor shell bundles
 *
 * The proxy's target port is 47821, the `remote.port` default. The dev server
 * cannot read Kleron's settings, so a port changed there needs
 * `KLERON_REMOTE_PORT` set to match or the proxied routes answer 502.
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
    server: {
      // Strictly IPv4 loopback: avoids exposing the proxy on machines with a
      // public/static IP, avoids Vite's IPv6-only `[::1]` bind on Linux, and
      // gives `tailscale serve --bg http://127.0.0.1:5174` a stable target that
      // does not collide with `electron-vite dev` on 5173.
      host: '127.0.0.1',
      port: Number(process.env.KLERON_REMOTE_DEV_PORT ?? 5174),
      // Tailscale MagicDNS names. Vite's host check passes IP literals but
      // refuses an unknown hostname, which is exactly what Serve hands it.
      allowedHosts: ['.ts.net'],
      // Same-origin by proxy. The gateway's CORS allowlist is the Capacitor
      // origins plus loopback (dev builds only), so a page loaded from a LAN IP
      // or a tailnet name cannot call it cross-origin. Proxying its four routes
      // through this server means the client talks to its own origin and no
      // preflight is involved. `changeOrigin` stays off on purpose: the gateway
      // refuses a pinned device whose `Host` is loopback, so the browser's own
      // Host header has to survive the hop.
      // The gateway's four routes, proxied rather than called cross-origin.
      // The strip of `Tailscale-User-Login` for a non-loopback peer lives with
      // the helper, tested: it is what keeps `--host` from bypassing the pin.
      proxy: Object.fromEntries(
        GATEWAY_ROUTES.map((route) => [
          route,
          gatewayProxy(`http://127.0.0.1:${process.env.KLERON_REMOTE_PORT ?? 47821}`)
        ])
      )
    },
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
      'process.platform': JSON.stringify('android'),
      // Dev only, but fatal there. Vite's dev client replays these defines onto
      // `globalThis` for pre-bundled deps, so the two keys above create a real
      // `process` with no `env`. vscode-textmate (under Shiki) guards on
      // `typeof process !== 'undefined'` and then reads `process.env[...]` at
      // import, which threw and left `npm run dev:remote` a blank page. Defining
      // one key under `env` makes the replay create the object. A build is
      // unaffected either way: there the defines are inlined and no global exists.
      'process.env.VSCODE_TEXTMATE_DEBUG': 'false'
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
