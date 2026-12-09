/**
 * Who may use the permissions Kleron grants on the default session (WS33-8).
 *
 * Dev-server Preview pages and `kleron-widget://` iframes share the default
 * session with Kleron's own renderer, so a session-wide grant would hand the
 * user's untrusted page the camera, the mic and clipboard write with no prompt.
 * A grant therefore needs both factors:
 *
 *   • the asking webContents is Kleron's own: the main window or a popout
 *     (Preview views and anything else count as `other`), and
 *   • the asking frame's origin is the renderer origin, so a widget iframe
 *     inside the main window is still refused.
 *
 * Electron-free on purpose so vitest can reach it (WindowManager cannot be).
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
 * Policy for `will-navigate` on Kleron's own windows (main + popouts), which
 * carry the preload script.
 *
 * - Same-origin `http:` / `https:` (Vite dev server) is allowed.
 * - Cross-origin `http:` / `https:` is prevented inside Electron and opened in
 *   the system browser.
 * - Everything else — including `file://`, `javascript:`, `data:`, and
 *   malformed URLs — is blocked outright so a dragged file or injected link
 *   cannot navigate a preload-bearing window onto local files.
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
