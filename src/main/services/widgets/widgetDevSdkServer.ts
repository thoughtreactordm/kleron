// =============================================================================
// widgetDevSdkServer — ephemeral loopback HTTP bridge for Vite HMR dev widgets.
// =============================================================================
// Chromium blocks cross-scheme redirects from `http://localhost:<port>/__kleron.js`
// to `kleron-widget://<id>/__kleron.js` (`ERR_UNSAFE_REDIRECT`). When
// `widgets.devMode` is on and at least one Vite HMR dev link is active, this
// server binds strictly to `127.0.0.1:0` and serves `/<id>/__kleron.{js,css,d.ts}`
// over standard HTTP so `onBeforeRequest` can use a same-scheme `http:` → `http:`
// redirect. Kept electron-free so `widgetHandlers.ts` stays decoupled from
// `widgetProtocol.ts` and `@electron-toolkit/utils`.
// =============================================================================

import * as http from 'http'
import { WIDGET_SCHEME } from '../../../shared/widgets'
import { widgetRegistry } from './WidgetRegistryService'

export type DevSdkRequestHandler = (widgetUrl: string) => Response

let serveHandler: DevSdkRequestHandler | null = null
let devModeCheck: (() => boolean) | null = null
let devSdkServer: http.Server | null = null
let devSdkOrigin: string | null = null
let devSdkStartPromise: Promise<string | null> | null = null

/** Register the `serveWidgetRequest` implementation (called by `widgetProtocol.ts`). */
export function registerDevSdkHandler(
  handler: DevSdkRequestHandler,
  isDevMode: () => boolean
): void {
  serveHandler = handler
  devModeCheck = isDevMode
}

/** Current loopback HTTP origin serving `/__kleron.*` for active Vite dev links, or null. */
export function devSdkServerOrigin(): string | null {
  return devSdkOrigin
}

/**
 * Start the ephemeral loopback HTTP dev-SDK server when `hasViteLinks` is true,
 * or close it when no Vite dev links remain (or dev mode is off).
 */
export function syncDevSdkServer(hasViteLinks: boolean): void {
  if (!hasViteLinks || !serveHandler || (devModeCheck && !devModeCheck())) {
    stopDevSdkServer()
    return
  }
  if (devSdkServer || devSdkStartPromise) return
  const server = http.createServer((req, res) => {
    void handleDevSdkHttpRequest(req, res)
  })
  devSdkServer = server
  devSdkStartPromise = new Promise<string | null>((resolve) => {
    server.once('error', (err) => {
      console.warn('[widgets] dev SDK loopback server failed', err)
      if (devSdkServer === server) {
        devSdkServer = null
        devSdkOrigin = null
        devSdkStartPromise = null
      }
      resolve(null)
    })
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (addr && typeof addr === 'object') {
        devSdkOrigin = `http://127.0.0.1:${addr.port}`
        resolve(devSdkOrigin)
      } else {
        resolve(null)
      }
    })
    server.unref()
  })
}

/** Wait for any in-flight dev-SDK loopback server startup to finish binding its port. */
export async function waitForDevSdkServer(): Promise<string | null> {
  if (devSdkOrigin) return devSdkOrigin
  if (devSdkStartPromise) return devSdkStartPromise
  return null
}

/** Stop the ephemeral loopback HTTP dev-SDK server immediately. */
export function stopDevSdkServer(): void {
  const server = devSdkServer
  devSdkServer = null
  devSdkOrigin = null
  devSdkStartPromise = null
  if (server) {
    try {
      server.close()
    } catch {
      // server already closed
    }
  }
}

async function handleDevSdkHttpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  if (!serveHandler || (devModeCheck && !devModeCheck())) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Widget dev mode is disabled')
    return
  }
  const url = req.url ?? '/'
  const match = /^\/([a-z][a-z0-9-]*)\/(__kleron\.(?:js|css|d\.ts))(?:\?.*)?$/.exec(url)
  if (!match) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }
  const [, id, file] = match
  const link = widgetRegistry.devLinkOf(id)
  if (!link || link.mode !== 'vite') {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('No active Vite dev link for widget')
    return
  }
  const response = serveHandler(`${WIDGET_SCHEME}://${id}/${file}`)
  const headers: Record<string, string> = {}
  response.headers.forEach((value, key) => {
    headers[key] = value
  })
  const body = Buffer.from(await response.arrayBuffer())
  res.writeHead(response.status, headers)
  res.end(body)
}
