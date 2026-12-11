// widgets.ts — the widget dev loop tools (WS3-21, spec-widget-sdk-inspectors
// §4.6 item 4): reload a custom widget and read what it logged, so an agent can
// check its own widget work as the kleron_preview_* tools let it check an app.
// Both follow Settings → Widgets → Widget dev mode (`widgets.devMode`), which is
// also what turns the console capture on (services/widgets/widgetDevLog.ts).

import { z } from 'zod'
import { WIDGET_ID_PATTERN, type WidgetManifest } from '../../shared/widgets'
import { scanWidgets } from '../ipc/widgetHandlers'
import { stableStringify } from '../services/projectModel/query'
import {
  clearWidgetLogs,
  readWidgetLogs,
  reloadWidgetFrames,
  widgetLogCursor,
  type WidgetLogEntry
} from '../services/widgets/widgetDevLog'
import { widgetRegistry } from '../services/widgets/WidgetRegistryService'
import { broadcast } from '../services/windowBroadcast'
import { defineTool, textResult } from './core'
import { gateWidgetDev } from './gate'

/** How long a reload waits before reporting what the widget logged. */
export const RELOAD_SETTLE_MS = 1500
/** Entries kleron_widget_logs returns by default (the newest ones). */
const LOGS_DEFAULT = 100

const ID_ARG = z
  .string()
  .describe('The widget id: its folder name under ~/.kleron/widgets/ and its manifest "id"')

/** `12:04:31.207 [ui] error Uncaught TypeError: … (/app.js:12)` */
export function formatLogEntry(entry: WidgetLogEntry): string {
  const time = new Date(entry.ts).toISOString().slice(11, 23)
  const where = entry.location ? ` (${entry.location})` : ''
  return `${time} [${entry.source}] ${entry.level} ${entry.message}${where}`
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function knownIds(): string {
  const ids = scanWidgets().map((r) => r.id)
  return ids.length > 0 ? ids.join(', ') : 'none'
}

export const widgetReload = defineTool({
  name: 'kleron_widget_reload',
  description:
    'Reload a custom widget after editing its files, then report what it logged while starting: ' +
    'console output, uncaught errors and unhandled rejections. A changed manifest.json is re-read ' +
    'first. kleron_widget_logs reads the full log.',
  inputSchema: { id: ID_ARG },
  gate: gateWidgetDev,
  handler: async ({ id }) => {
    if (typeof id !== 'string' || !WIDGET_ID_PATTERN.test(id)) {
      return textResult(
        `"${String(id)}" isn't a widget id: lowercase letters, digits and "-".`,
        true
      )
    }
    const before: WidgetManifest | undefined = widgetRegistry.get(id)
    const result = scanWidgets().find((r) => r.id === id)

    if (result && (!result.ok || !result.manifest)) {
      return textResult(
        `${id} failed validation, so Kleron won't load it: ${result.error ?? 'unknown error'}. ` +
          'Fix manifest.json, then reload again.',
        true
      )
    }
    if (result?.approval && result.approval.state !== 'approved') {
      const asks = result.approval.diff.added.join(', ') || 'its permissions'
      return textResult(
        `${id} is waiting for the user to approve ${asks} in Settings → Widgets. ` +
          'Ask them to turn it on there, then reload again.',
        true
      )
    }
    if (!result && !widgetRegistry.has(id)) {
      return textResult(`No widget "${id}". Custom widgets: ${knownIds()}.`, true)
    }

    const cursor = widgetLogCursor()
    const after = widgetRegistry.get(id)
    const manifestChanged = stableStringify(before) !== stableStringify(after)
    let how: string
    if (manifestChanged) {
      // The renderer re-registers every custom widget from the new manifests.
      broadcast('widgets:rediscover')
      how = `Re-read the manifest of ${id} and restarted it`
    } else {
      const frames = reloadWidgetFrames(id)
      if (frames === 0) {
        return textResult(
          `${id} isn't running: it is turned off in Settings → Widgets, or Kleron's window is closed.`,
          true
        )
      }
      how = `Reloaded ${id} (${frames === 1 ? '1 frame' : `${frames} frames`})`
    }

    await sleep(RELOAD_SETTLE_MS)
    const entries = readWidgetLogs(id, cursor)
    const errors = entries.filter((e) => e.level === 'error').length
    const lines = [
      `${how}.`,
      entries.length === 0
        ? `Nothing logged in the first ${RELOAD_SETTLE_MS / 1000} s.`
        : `Logged since the reload (${entries.length}, ${errors === 1 ? '1 error' : `${errors} errors`}):`,
      ...entries.map(formatLogEntry)
    ]
    return textResult(lines.join('\n'))
  }
})

export const widgetLogs = defineTool({
  name: 'kleron_widget_logs',
  description:
    "Read a custom widget's unified dev log: iframe console output/errors (source: ui) and " +
    'companion backend stderr/stdout/lifecycle events (source: backend), oldest first. ' +
    'Recorded only while widget dev mode is on; reload the widget to capture its start-up.',
  inputSchema: {
    id: ID_ARG,
    level: z
      .enum(['all', 'warning', 'error'])
      .optional()
      .describe('"error" for errors only, "warning" for warnings and errors (default all)'),
    source: z
      .enum(['all', 'ui', 'backend'])
      .optional()
      .describe(
        '"ui" for iframe logs only, "backend" for companion process logs only (default all)'
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(300)
      .optional()
      .describe(`The newest entries to return (default ${LOGS_DEFAULT})`),
    clear: z.boolean().optional().describe('Empty the log after reading it')
  },
  gate: gateWidgetDev,
  handler: async ({ id, level = 'all', source = 'all', limit = LOGS_DEFAULT, clear = false }) => {
    if (typeof id !== 'string' || !WIDGET_ID_PATTERN.test(id)) {
      return textResult(
        `"${String(id)}" isn't a widget id: lowercase letters, digits and "-".`,
        true
      )
    }
    const all = readWidgetLogs(id)
    if (clear) clearWidgetLogs(id)
    const wanted = all.filter(
      (e) =>
        (source === 'all' || e.source === source) &&
        (level === 'all' || e.level === 'error' || (level === 'warning' && e.level === 'warning'))
    )
    if (wanted.length === 0) {
      const what = level === 'all' ? 'log entries' : level === 'error' ? 'errors' : 'warnings'
      const known = widgetRegistry.has(id)
        ? ''
        : ` "${id}" isn't a running widget (custom widgets: ${knownIds()}).`
      return textResult(
        `No ${what} for ${id}.${known} Kleron records while widget dev mode is on: ` +
          'kleron_widget_reload captures its start-up.'
      )
    }
    const shown = wanted.slice(-(limit as number))
    const head =
      shown.length < wanted.length
        ? `${id}: the newest ${shown.length} of ${wanted.length} entries`
        : `${id}: ${wanted.length === 1 ? '1 entry' : `${wanted.length} entries`}`
    return textResult(
      [`${head}${clear ? ' (log cleared)' : ''}`, ...shown.map(formatLogEntry)].join('\n')
    )
  }
})
