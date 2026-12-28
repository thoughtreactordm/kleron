/**
 * Preview pages and `kleron-widget://` iframes share the default session with Kleron's renderer, so a
 * session-wide grant would hand an untrusted page the camera, mic and clipboard write with no prompt.
 * A grant needs both: the webContents is the main window or a popout, and the asking frame's origin is
 * the renderer's, which refuses a widget iframe inside the main window.
 * Electron-free so vitest can reach it (WindowManager cannot be).
 */

/** Permissions Kleron's own renderer needs: dictation (`media`) and the copy-button fallback. */
export const KLERON_RENDERER_PERMISSIONS: ReadonlySet<string> = new Set([
  'media',
  'clipboard-sanitized-write'
])

export type WebContentsKind = 'kleron' | 'other'

export interface PermissionAsk {
  permission: string
  /** `other` covers Preview views, unknown views, and a null webContents. */
  kind: WebContentsKind
  /** `requestingUrl` (request handler) or `requestingOrigin` (check handler). */
  requestingUrl: string | undefined
  /** `false` when an iframe asks. Undefined means Electron did not say. */
  isMainFrame?: boolean
  /** `rendererOrigin()`: `file://` in production, the vite dev origin in development. */
  rendererOrigin: string
}

/**
 * True when `url` is on the renderer's origin. A `file:` URL's origin
 * serialises as `"null"`, so production matches on the scheme instead.
 */
export function isRendererOrigin(url: string | undefined, rendererOrigin: string): boolean {
  if (!url) return false
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    // unparseable URL is never the renderer origin
    return false
  }
  if (rendererOrigin === 'file://') return parsed.protocol === 'file:'
  return parsed.origin === rendererOrigin
}

export function decidePermission(ask: PermissionAsk): boolean {
  if (!KLERON_RENDERER_PERMISSIONS.has(ask.permission)) return false
  if (ask.kind !== 'kleron') return false
  if (ask.isMainFrame === false) return false
  return isRendererOrigin(ask.requestingUrl, ask.rendererOrigin)
}

/** A short label for a denial log line: the origin, or the scheme for opaque ones. */
export function originLabel(url: string | undefined): string {
  if (!url) return '(unknown)'
  try {
    const parsed = new URL(url)
    return parsed.origin === 'null' ? `${parsed.protocol}//` : parsed.origin
  } catch {
    // unparseable URL: label it as such in the denial log line
    return '(unparseable)'
  }
}

/** The catch-all popup policy: http(s) goes to the system browser, nothing opens a window. */
export function shouldOpenPopupExternally(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    // unparseable URL: never open it externally
    return false
  }
}

export type NavigationDecision = 'allow' | 'open-external' | 'block'

/**
 * Policy for `will-navigate` in Kleron's own preload windows. Same-origin http(s) is allowed;
 * cross-origin http(s) opens in the system browser. Everything else, including file:, javascript:
 * and data:, is blocked so no link can load local files into a preload window.
 */
export function decideWindowNavigation(targetUrl: string, currentUrl: string): NavigationDecision {
  let target: URL
  try {
    target = new URL(targetUrl)
  } catch {
    // unparseable URL: block navigation
    return 'block'
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return 'block'
  }
  if (currentUrl) {
    try {
      const current = new URL(currentUrl)
      if (
        (current.protocol === 'http:' || current.protocol === 'https:') &&
        target.origin === current.origin
      ) {
        return 'allow'
      }
    } catch {
      // unparseable currentUrl: treat http(s) target as external
    }
  }
  return 'open-external'
}
