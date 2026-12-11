// =============================================================================
// widgetDevLog — widget dev mode's console capture and frame reload (WS3-21).
// =============================================================================
// spec-widget-sdk-inspectors §4.6 item 4: `kleron_widget_logs` returns what a
// widget printed, its uncaught errors and its unhandled rejections, and
// `kleron_widget_reload` reloads it, so an agent can check its own widget work.
//
// Widget iframes are cross-origin to the shell, but they belong to the shell's
// webContents, whose `console-message` event fires for every frame and names it.
// Chromium logs uncaught errors ("Uncaught Error: …") and unhandled rejections
// ("Uncaught (in promise) …") there too, as well as syntax errors in a bundle
// that never got as far as loading the SDK. So the capture lives here, keyed by
// the frame's `kleron-widget://<id>` origin, and needs no message from the
// widget. Nothing is recorded while `widgets.devMode` is off.
// =============================================================================

import { app, webContents, type WebContents, type WebFrameMain } from 'electron'
import { WIDGET_SCHEME, widgetOrigin } from '../../../shared/widgets'
import { settingsService } from '../SettingsService'
import { widgetRegistry } from './WidgetRegistryService'

export type WidgetLogLevel = 'debug' | 'info' | 'warning' | 'error'
export type WidgetLogSource = 'ui' | 'backend'

export interface WidgetLogEntry {
  /** Monotonic per process, so a reader can ask for what came after an entry. */
  seq: number
  ts: number
  level: WidgetLogLevel
  /** Where the entry originated: the widget iframe (`ui`) or companion process (`backend`). */
  source: WidgetLogSource
  message: string
  /** `<path>:<line>` inside the widget, when Chromium names one. */
  location?: string
}

/** Entries kept per widget; the oldest go first. */
export const WIDGET_LOG_CAP = 300
/** One message longer than this is cut, so a dumped blob can't fill the buffer. */
export const WIDGET_LOG_MESSAGE_MAX = 4000

const logs = new Map<string, WidgetLogEntry[]>()
let seq = 0

const ORIGIN_PREFIX = `${WIDGET_SCHEME}://`

/** The widget id an origin like `kleron-widget://<id>` (or a dev-linked Vite origin) names, else null. */
export function widgetIdOfOrigin(origin: string | undefined | null): string | null {
  if (!origin) return null
  if (origin.startsWith(ORIGIN_PREFIX)) {
    const id = origin.slice(ORIGIN_PREFIX.length).replace(/\/.*$/, '')
    return id || null
  }
  return widgetRegistry.devLinkByOrigin(origin)?.id ?? null
}

function devModeOn(): boolean {
  try {
    return settingsService.get('widgets.devMode') === true
  } catch {
    // settings not readable yet (early boot or tests): dev mode is off by default
    return false
  }
}

/** Record one console or backend line for a widget. Exported for tests. */
export function recordWidgetLog(
  widgetId: string,
  entry: {
    level: WidgetLogLevel
    message: string
    source?: WidgetLogSource
    location?: string
    ts?: number
  }
): WidgetLogEntry {
  const message =
    entry.message.length > WIDGET_LOG_MESSAGE_MAX
      ? `${entry.message.slice(0, WIDGET_LOG_MESSAGE_MAX)}… (+${entry.message.length - WIDGET_LOG_MESSAGE_MAX} chars)`
      : entry.message
  const record: WidgetLogEntry = {
    seq: ++seq,
    ts: entry.ts ?? Date.now(),
    level: entry.level,
    source: entry.source ?? 'ui',
    message,
    ...(entry.location ? { location: entry.location } : {})
  }
  const list = logs.get(widgetId) ?? []
  list.push(record)
  if (list.length > WIDGET_LOG_CAP) list.splice(0, list.length - WIDGET_LOG_CAP)
  logs.set(widgetId, list)
  return record
}

/**
 * Record one companion-backend line (stderr, non-protocol stdout, or lifecycle
 * event) tagged `source: 'backend'`. Only records while `widgets.devMode` is on,
 * matching iframe console capture.
 */
export function recordWidgetBackendLog(
  widgetId: string,
  level: WidgetLogLevel,
  message: string
): WidgetLogEntry | null {
  if (!devModeOn()) return null
  return recordWidgetLog(widgetId, { level, message, source: 'backend' })
}

/** A widget's entries, oldest first, optionally only those after `afterSeq`. */
export function readWidgetLogs(widgetId: string, afterSeq = 0): WidgetLogEntry[] {
  return (logs.get(widgetId) ?? []).filter((e) => e.seq > afterSeq)
}

export function clearWidgetLogs(widgetId: string): void {
  logs.delete(widgetId)
}

/** The newest sequence number handed out, to read "what came after now" later. */
export function widgetLogCursor(): number {
  return seq
}

/**
 * `kleron-widget://<id>/app.js` → `/app.js`, keeping the line. A line the SDK
 * printed names no source: in dev mode the SDK's console wrapper makes the call,
 * so Chromium would name the wrapper, not the widget code that logged.
 */
export function sourceOf(sourceId: string, line: number): string | undefined {
  if (!sourceId) return undefined
  let path = sourceId
  try {
    const url = new URL(sourceId)
    if (url.protocol === `${WIDGET_SCHEME}:`) path = url.pathname
  } catch {
    // not a URL (an inline script's empty id was handled above): keep it as is
  }
  if (path === '/__kleron.js') return undefined
  return line > 0 ? `${path}:${line}` : path
}

function attach(contents: WebContents): void {
  contents.on('console-message', (event) => {
    let origin: string | undefined
    try {
      origin = event.frame?.origin
    } catch {
      // the frame was torn down before the message was handled: nothing to attribute it to
      return
    }
    const id = widgetIdOfOrigin(origin)
    if (!id || !devModeOn()) return
    recordWidgetLog(id, {
      level: event.level,
      source: 'ui',
      message: event.message,
      location: sourceOf(event.sourceId, event.lineNumber)
    })
  })
}

let installed = false

/** Install once at app-ready, before the first window is created. */
export function installWidgetDevLog(): void {
  if (installed) return
  installed = true
  app.on('web-contents-created', (_event, contents) => attach(contents))
}

/** Every live frame that shows widget `id`, across all windows. */
function widgetFrames(id: string): WebFrameMain[] {
  const origin = widgetOrigin(id)
  const devLink = widgetRegistry.devLinkOf(id)
  const viteOrigin = devLink?.mode === 'vite' ? devLink.devServerUrl : undefined
  const frames: WebFrameMain[] = []
  for (const contents of webContents.getAllWebContents()) {
    if (contents.isDestroyed()) continue
    try {
      for (const frame of contents.mainFrame.framesInSubtree) {
        if (frame.origin === origin || (viteOrigin && frame.origin === viteOrigin)) {
          frames.push(frame)
        }
      }
    } catch {
      // the contents went away mid-walk (a closing window): it has no frames to reload
    }
  }
  return frames
}

/** Reload every frame showing widget `id`. Returns how many reloaded. */
export function reloadWidgetFrames(id: string): number {
  let count = 0
  for (const frame of widgetFrames(id)) {
    try {
      if (frame.reload()) count++
    } catch (err) {
      console.warn('[widgets] could not reload a widget frame', { widgetId: id }, err)
    }
  }
  return count
}
