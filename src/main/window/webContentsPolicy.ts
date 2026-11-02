/**
 * App-level guards for every webContents on the default session (WS33-8).
 * See permissionPolicy.ts for the decision itself.
 *
 *   • Catch-all popup policy: each webContents gets a default window-open
 *     handler at construction. The main window, popouts and artifact views set
 *     their own afterwards and override it. This is what covers Preview views,
 *     which have none of their own.
 *   • Permission grants scoped to Kleron's own renderer instead of the session.
 *
 * A denial is expected behaviour, so there is no toast. Denials to non-Kleron
 * origins go to the diagnostics log at debug level, once per origin and
 * permission, so a user whose dev app has no mic can find out why.
 */

import { app, session, shell, type WebContents } from 'electron'
import { getMainWindow } from './WindowManager'
import { getPopoutWindows } from './PopoutWindowManager'
import { rendererOrigin } from '../services/widgets/widgetProtocol'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import {
  decidePermission,
  isRendererOrigin,
  originLabel,
  shouldOpenPopupExternally,
  type WebContentsKind
} from './permissionPolicy'

function sameContents(wc: WebContents, win: Electron.BrowserWindow | null | undefined): boolean {
  return !!win && !win.isDestroyed() && win.webContents.id === wc.id
}

function kindOf(wc: WebContents | null): WebContentsKind {
  if (!wc) return 'other'
  if (sameContents(wc, getMainWindow())) return 'kleron'
  for (const { win } of getPopoutWindows().values()) {
    if (sameContents(wc, win)) return 'kleron'
  }
  return 'other'
}

const loggedDenials = new Set<string>()
const MAX_LOGGED_DENIALS = 200

function decide(
  wc: WebContents | null,
  permission: string,
  requestingUrl: string | undefined,
  isMainFrame: boolean | undefined
): boolean {
  const origin = rendererOrigin()
  const allowed = decidePermission({
    permission,
    kind: kindOf(wc),
    requestingUrl,
    isMainFrame,
    rendererOrigin: origin
  })
  if (!allowed && !isRendererOrigin(requestingUrl, origin)) {
    const label = originLabel(requestingUrl)
    const key = `${label} ${permission}`
    if (!loggedDenials.has(key) && loggedDenials.size < MAX_LOGGED_DENIALS) {
      loggedDenials.add(key)
      getDiagnosticsLog().record({
        src: 'main',
        level: 'debug',
        tag: 'permission:denied',
        msg: `Denied '${permission}' to ${label}: only Kleron's own windows get it`,
        data: { permission, origin: label }
      })
    }
  }
  return allowed
}

let installed = false

/** Install once at app-ready, before the first window is created. */
export function installWebContentsPolicy(): void {
  if (installed) return
  installed = true

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (shouldOpenPopupExternally(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
  })

  // getUserMedia triggers both a request and a synchronous check, so both
  // handlers must approve 'media'. 'clipboard-sanitized-write' is what
  // navigator.clipboard.writeText() checks; it only backs the fallback tier in
  // utils/clipboard.ts (the primary path is main-process IPC). Clipboard reads
  // stay denied: terminal paste goes through that same IPC bridge.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(decide(wc, permission, details.requestingUrl, details.isMainFrame))
  })
  session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin, details) =>
    decide(wc, permission, details.requestingUrl ?? requestingOrigin, details.isMainFrame)
  )
}
