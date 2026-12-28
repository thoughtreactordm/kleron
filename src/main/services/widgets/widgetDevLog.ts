// widgetDevLog: widget dev mode's console capture and frame reload.
import { recordDiagnostic } from '../../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'

const devLogDrops = createRepeatCollapser(60_000)
import { app, webContents, type WebContents, type WebFrameMain } from 'electron'
import { WIDGET_SCHEME, widgetOrigin } from '../../../shared/widgets'
import { settingsService } from '../SettingsService'
import { widgetRegistry } from './WidgetRegistryService'

export type WidgetLogLevel = 'debug' | 'info' | 'warning' | 'error'
export type WidgetLogSource = 'ui' | 'backend'

export interface WidgetLogEntry {
  seq: number
  ts: number
  level: WidgetLogLevel

  source: WidgetLogSource
  message: string

  location?: string
}

export const WIDGET_LOG_CAP = 300

/** One message longer than this is cut, so a dumped blob can't fill the buffer. */
export const WIDGET_LOG_MESSAGE_MAX = 4000

const logs = new Map<string, WidgetLogEntry[]>()
let seq = 0

const ORIGIN_PREFIX = `${WIDGET_SCHEME}://`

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
    return false
  }
}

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

export function recordWidgetBackendLog(
  widgetId: string,
  level: WidgetLogLevel,
  message: string
): WidgetLogEntry | null {
  if (!devModeOn()) return null
  return recordWidgetLog(widgetId, { level, message, source: 'backend' })
}

export function readWidgetLogs(widgetId: string, afterSeq = 0): WidgetLogEntry[] {
  return (logs.get(widgetId) ?? []).filter((e) => e.seq > afterSeq)
}

export function clearWidgetLogs(widgetId: string): void {
  logs.delete(widgetId)
}

export function widgetLogCursor(): number {
  return seq
}

/**
 * `kleron-widget://<id>/app.js` → `/app.js`, keeping the line. A line the SDK printed names no
 * source: in dev mode the SDK's console wrapper makes the call, so Chromium would name the
 * wrapper, not the widget code that logged.
 */
export function sourceOf(sourceId: string, line: number): string | undefined {
  if (!sourceId) return undefined
  let path = sourceId
  try {
    const url = new URL(sourceId)
    if (url.protocol === `${WIDGET_SCHEME}:`) path = url.pathname
  } catch (err) {
    const { report, repeats } = devLogDrops('source-url', Date.now())
    if (report) {
      recordDiagnostic({
        level: 'debug',
        tag: 'widgets:dev-log',
        msg: 'a log source id is not a URL; using it as the path',
        data: { sourceId, ...(repeats ? { repeats } : {}), error: serializeError(err) }
      })
    }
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

export function installWidgetDevLog(): void {
  if (installed) return
  installed = true
  app.on('web-contents-created', (_event, contents) => attach(contents))
}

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
    } catch (err) {
      const { report, repeats } = devLogDrops('frames', Date.now())
      if (report) {
        recordDiagnostic({
          level: 'debug',
          tag: 'widgets:dev-log',
          msg: 'listing widget frames failed; returning what was collected',
          data: { ...(repeats ? { repeats } : {}), error: serializeError(err) }
        })
      }
    }
  }
  return frames
}

export function reloadWidgetFrames(id: string): number {
  let count = 0
  for (const frame of widgetFrames(id)) {
    try {
      if (frame.reload()) count++
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'widgets',
        msg: 'could not reload a widget frame',
        data: { widgetId: id, error: serializeError(err) }
      })
    }
  }
  return count
}
