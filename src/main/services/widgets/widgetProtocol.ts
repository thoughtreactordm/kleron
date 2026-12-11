// =============================================================================
// widgetProtocol — the privileged `kleron-widget://` scheme.
// =============================================================================
// Replaces the old `srcdoc` + `allow-scripts` iframes (opaque origin, no CSP,
// postMessage to '*'). Serves external widget bytes from
// `~/.kleron/widgets/<id>/` on a real, per-id security origin so the iframe can
// use `allow-same-origin` storage while staying cross-origin to the shell.
//
//   kleron-widget://<id>/            entry document (index.html or a wrapper)
//   kleron-widget://<id>/__kleron.js the injected SDK (widgetSdk.ts)
//   kleron-widget://<id>/__kleron.css the widget UI kit (kleron-widget.css)
//   kleron-widget://<id>/__kleron.d.ts the SDK's types (packages/widget-testing)
//   kleron-widget://<id>/assets/...  confined static assets
//
// The id is the URL host (Chromium lowercases it for standard schemes; widget
// ids are minted lowercase for exactly that reason). Every read goes through
// resolveWidgetAsset, which confines to the widget dir. Each response carries a
// manifest-derived CSP (widgetRegistry.cspFor).
// =============================================================================

import { nativeTheme, protocol, session as electronSession, type Session } from 'electron'
import { devRendererUrl } from '../../window/rendererUrl'
import * as fs from 'fs'
import { WIDGET_SCHEME } from '../../../shared/widgets'
import { widgetRegistry } from './WidgetRegistryService'
import { isValidWidgetId, resolveWidgetAsset } from './widgetPaths'
import { widgetSdkSource } from './widgetSdk'
import { settingsService } from '../SettingsService'
import {
  devSdkServerOrigin,
  registerDevSdkHandler,
  stopDevSdkServer,
  syncDevSdkServer,
  waitForDevSdkServer
} from './widgetDevSdkServer'
import widgetKitCss from './kleron-widget.css?raw'
import widgetSdkTypes from '../../../../packages/widget-testing/kleron-widget.d.ts?raw'

export { devSdkServerOrigin, stopDevSdkServer, syncDevSdkServer, waitForDevSdkServer }

/**
 * Declare the scheme as privileged. MUST run before `app.whenReady()` —
 * Chromium locks its scheme registry at startup.
 */
export function registerWidgetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: WIDGET_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true
      }
    }
  ])
}

const DEV_SDK_PATHS = new Set(['/__kleron.js', '/__kleron.css', '/__kleron.d.ts'])

/**
 * If `url` is a request for `/__kleron.js`, `/__kleron.css`, or `/__kleron.d.ts`
 * from an active Vite dev-linked widget's loopback origin (while `widgets.devMode`
 * is on), return the redirect URL (the loopback HTTP dev-SDK bridge when active,
 * or `kleron-widget://<id>/...` as fallback); else null.
 * Strictly scoped to registered loopback dev links — production requests are untouched.
 */
export function resolveDevServerSdkRedirect(
  url: string,
  sdkHttpOrigin: string | null = devSdkServerOrigin()
): string | null {
  if (!widgetDevMode()) return null
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    // malformed URL: ignore
    return null
  }
  if (!DEV_SDK_PATHS.has(parsed.pathname)) return null
  const link = widgetRegistry.devLinkByOrigin(parsed.origin)
  if (!link) return null
  if (sdkHttpOrigin) return `${sdkHttpOrigin}/${link.id}${parsed.pathname}`
  return `${WIDGET_SCHEME}://${link.id}${parsed.pathname}`
}

/**
 * Enforce fail-closed framing for localhost subframes hosted inside Kleron's own
 * renderer window: `index.html` allows `http://localhost:*` / `http://127.0.0.1:*`
 * in `frame-src` so live Vite HMR widgets can load without a restart, and main
 * cancels every renderer subframe to localhost unless `widgets.devMode` is on
 * and the exact origin matches an active Vite dev link. Preview `WebContentsView`
 * subframes have a different top frame and are never touched.
 */
export function shouldCancelRendererSubframe(
  url: string,
  resourceType: string,
  topFrameOrigin: string | undefined,
  topFrameUrl: string | undefined
): boolean {
  if (resourceType !== 'subFrame') return false
  const appOrigin = rendererOrigin()
  const fromRenderer =
    appOrigin === 'file://'
      ? Boolean(topFrameUrl?.startsWith('file://'))
      : topFrameOrigin === appOrigin
  if (!fromRenderer) return false
  if (!widgetDevMode()) return true
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    // malformed URL fails closed
    return true
  }
  return !widgetRegistry.devLinkByOrigin(parsed.origin)
}

let devSdkBridgeInstalled = false

/** Install the handler on the default session after app-ready. */
export function registerWidgetProtocolHandler(session?: Session): void {
  const target = session ? session.protocol : protocol
  if (!target.isProtocolHandled(WIDGET_SCHEME)) {
    target.handle(WIDGET_SCHEME, (request) => serveWidgetRequest(request.url))
  }
  if (devSdkBridgeInstalled) return
  const targetSession = session ?? electronSession?.defaultSession
  if (!targetSession?.webRequest) return
  devSdkBridgeInstalled = true
  // Gate renderer localhost subframes to active Vite dev links only, and
  // redirect `/__kleron.{js,css,d.ts}` on a dev-linked Vite server to the
  // widget's SDK endpoints without altering production `kleron-widget://` CSP.
  targetSession.webRequest.onBeforeRequest(
    { urls: ['http://localhost/*', 'http://127.0.0.1/*'] },
    (details, callback) => {
      if (
        shouldCancelRendererSubframe(
          details.url,
          details.resourceType,
          details.frame?.top?.origin,
          details.frame?.top?.url
        )
      ) {
        callback({ cancel: true })
        return
      }
      const redirectURL = resolveDevServerSdkRedirect(details.url)
      callback(redirectURL ? { redirectURL } : {})
    }
  )
}

/**
 * The renderer's origin, so the injected SDK can post to its parent with an
 * explicit targetOrigin. `file://` in production (loadFile), the vite dev
 * server origin in development.
 */
export function rendererOrigin(): string {
  const devUrl = devRendererUrl()
  if (devUrl) {
    try {
      return new URL(devUrl).origin
    } catch {
      /* fall through */
    }
  }
  return 'file://'
}

/** Resolve a widget URL to a Response. Exported for tests. */
export function serveWidgetRequest(url: string): Response {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    // surfaced: answered as an HTTP 400 to the widget frame
    return text(400, 'Malformed widget URL')
  }

  const id = parsed.hostname
  if (!isValidWidgetId(id)) return text(400, 'Invalid widget id')
  if (!widgetRegistry.has(id)) return text(404, 'Unknown widget')
  // A project widget whose folder changed since it was trusted is revoked here
  // (W4): not one byte of the new content is served.
  if (!widgetRegistry.verify(id)) return text(403, 'Widget changed since it was trusted')

  const csp = widgetRegistry.cspFor(id)
  let rel: string
  try {
    rel = decodeURIComponent(parsed.pathname).replace(/^\/+/, '')
  } catch {
    // A malformed escape (`%E0%A4%A`) would otherwise throw out of the handler.
    return text(400, 'Malformed widget URL')
  }

  const devLink = widgetDevMode() ? widgetRegistry.devLinkOf(id) : undefined
  const viteCorsOrigin =
    devLink?.mode === 'vite' && devLink.devServerUrl ? devLink.devServerUrl : undefined

  if (rel === '__kleron.js') {
    // `themeSource` tracks `appearance.colorMode` (window:setNativeColorMode),
    // so this matches the mode the renderer resolved.
    const mode = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
    const apiVersion = widgetRegistry.get(id)?.apiVersion ?? 1
    return code(
      widgetSdkSource(id, rendererOrigin(), mode, apiVersion, widgetDevMode()),
      'text/javascript; charset=utf-8',
      csp,
      viteCorsOrigin
    )
  }
  if (rel === '__kleron.css') {
    return code(widgetKitCss, 'text/css; charset=utf-8', csp, viteCorsOrigin)
  }
  if (rel === '__kleron.d.ts') {
    return code(widgetSdkTypes, 'text/plain; charset=utf-8', csp, viteCorsOrigin)
  }

  if (rel === '' || rel === 'index.html') {
    return serveEntryDocument(id, csp)
  }

  const abs = resolveWidgetAsset(id, rel)
  if (!abs) return text(400, 'Path traversal rejected')
  const bytes = readFile(abs)
  if (!bytes) return text(404, 'Not found')
  return bytesResponse(bytes, mimeFor(abs), csp)
}

/**
 * Serve the widget's entry document. An `index.html` on disk is served as-is
 * (the author includes `<script src="/__kleron.js">` themselves). Otherwise the
 * manifest's JS entry (default `index.js`) is wrapped in a minimal HTML shell
 * that loads the SDK first — the same convenience the old `srcdoc` path gave.
 * The shell links the UI kit (`__kleron.css`), whose base styles read the theme
 * vars the SDK applies, so an unstyled widget already looks like a panel; a
 * custom `index.html` links the kit itself.
 */
function serveEntryDocument(id: string, csp: string): Response {
  const htmlPath = resolveWidgetAsset(id, 'index.html')
  if (htmlPath) {
    const html = readFile(htmlPath)
    if (html) return bytesResponse(html, 'text/html; charset=utf-8', csp)
  }

  const entry = widgetRegistry.get(id)?.entry || 'index.js'
  const html = [
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">',
    '<style>*{margin:0;padding:0;box-sizing:border-box}html,body{height:100%}</style>',
    '<link rel="stylesheet" href="/__kleron.css">',
    '<script src="/__kleron.js"></script>',
    '</head><body>',
    `<script src="/${escapeAttr(entry)}"></script>`,
    '</body></html>'
  ].join('\n')
  return code(html, 'text/html; charset=utf-8', csp)
}

/** `widgets.devMode`, read per SDK serve so a reload picks a change up. */
function widgetDevMode(): boolean {
  try {
    return settingsService.get('widgets.devMode') === true
  } catch {
    // settings not readable yet (early boot or tests): dev mode is off by default
    return false
  }
}

function readFile(abs: string): Buffer | null {
  try {
    const stat = fs.statSync(abs)
    if (!stat.isFile()) return null
    return fs.readFileSync(abs)
  } catch {
    // asset missing or unreadable: the caller answers 404
    return null
  }
}

function bytesResponse(bytes: Buffer, mime: string, csp: string): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: baseHeaders(mime, csp)
  })
}

function code(body: string, mime: string, csp: string, corsOrigin?: string): Response {
  const headers = baseHeaders(mime, csp)
  if (corsOrigin) headers['access-control-allow-origin'] = corsOrigin
  return new Response(body, { status: 200, headers })
}

function baseHeaders(mime: string, csp: string): Record<string, string> {
  return {
    'content-type': mime,
    'content-security-policy': csp,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  }
}

function text(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'content-security-policy': "default-src 'none'",
      'x-content-type-options': 'nosniff'
    }
  })
}

function escapeAttr(value: string): string {
  return value.replace(/[<>"']/g, '')
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
}

function mimeFor(abs: string): string {
  const dot = abs.lastIndexOf('.')
  const ext = dot >= 0 ? abs.slice(dot).toLowerCase() : ''
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
}

registerDevSdkHandler(serveWidgetRequest, widgetDevMode)
