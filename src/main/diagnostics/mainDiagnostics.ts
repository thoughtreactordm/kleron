// =============================================================================
// mainDiagnostics — Electron wiring for the diagnostics log.
// =============================================================================
// Three hooks, installed once from src/main/index.ts:
//
//   installMainDiagnostics()      tee main's console into the file, catch
//                                 process-level failures, enable source maps,
//                                 log main-process stalls over 100 ms
//   attachWindowDiagnostics(win)  forward a BrowserWindow's console and its
//                                 load / crash lifecycle
//   (ipc/diagnosticsHandlers.ts)  accept structured reports from the renderer
//
// Attach per BrowserWindow (from `browser-window-created`), not from
// `web-contents-created`: preview WebContentsViews and artifact views already
// own their crash handlers and would be double-handled.
// =============================================================================

import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import path from 'path'
import util from 'util'
import {
  createReportBudget,
  DIAG_CONSOLE_PREFIX,
  serializeError,
  truncateText,
  type DiagLevel
} from '@shared/diagnostics'
import {
  DiagnosticsLog,
  resolveDiagnosticsConfig,
  type ResolvedDiagnosticsConfig
} from './DiagnosticsLog'
import { settingsService } from '../services/SettingsService'

/**
 * The console as it was before the tee. Everything this module echoes to the
 * terminal goes through these so a forwarded renderer line can never loop back
 * into the file as a main-console entry.
 */
export const rawConsole = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  debug: console.debug.bind(console)
}

let singleton: DiagnosticsLog | null = null

/**
 * Effective resolved config for this process's lifetime (settings changes need
 * a restart — see the settings description). Defaults to "on" until
 * `installMainDiagnostics()` runs, which is always before any window or IPC
 * handler that reads it.
 */
let diagConfig: ResolvedDiagnosticsConfig = { enabled: true, consoleTee: true }

/**
 * Lazy: index.ts re-paths userData for dev builds at module top, and the log
 * must land in the same profile directory as everything else. `enabled`
 * mirrors the resolved diagnostics setting so a disabled log never touches
 * disk (no `logs/` dir created in a default packaged install).
 */
export function getDiagnosticsLog(): DiagnosticsLog {
  if (!singleton) {
    singleton = new DiagnosticsLog({
      filePath: path.join(app.getPath('userData'), 'logs', 'diagnostics.jsonl'),
      enabled: diagConfig.enabled
    })
  }
  return singleton
}

let installed = false

export function installMainDiagnostics(): void {
  if (installed) return
  installed = true

  // Main is built to out/main/index.js; with the map emitted (electron.vite.config)
  // this turns `index.js:105:9` in a stack into the TypeScript location. Kept
  // unconditional: with no map file in a production build this is a harmless
  // no-op, and it's still useful in dev regardless of the diagnostics setting.
  if (typeof process.setSourceMapsEnabled === 'function') process.setSourceMapsEnabled(true)

  // settingsService's persisted overrides are not loaded yet this early — its
  // `.load()` normally runs inside app.whenReady() (see index.ts), well after
  // this module-scope call. Load now (idempotent fs read; safe pre-ready,
  // exactly like the `app.getPath('userData')` dev re-path just above this
  // call in index.ts) so `enabled`/`consoleTee` reflect the user's actual
  // saved preference instead of silently falling back to defaults.
  // Guarded: this runs at module scope, BEFORE the uncaughtException handler
  // below is installed, so an unhandled throw here would kill startup with no
  // dialog and no log. Reading a diagnostics preference must never be able to
  // stop the app booting -- fall back to the "auto" defaults instead.
  try {
    settingsService.load()
    diagConfig = resolveDiagnosticsConfig(
      {
        mode: settingsService.get('diagnostics.mode'),
        consoleTee: settingsService.get('diagnostics.consoleTee')
      },
      app.isPackaged
    )
  } catch (err) {
    diagConfig = resolveDiagnosticsConfig({ mode: 'auto', consoleTee: true }, app.isPackaged)
    rawConsole.error(`${DIAG_CONSOLE_PREFIX} could not read diagnostics settings:`, err)
  }

  const diag = getDiagnosticsLog()
  if (diagConfig.consoleTee) teeConsole(diag)

  // The renderer can't read `app.isPackaged`; hand it the resolved flag over a
  // synchronous channel at preload init — same pattern as the pre-existing
  // `platform:windowsBuild` query (see src/main/ipc/windowHandlers.ts and
  // src/preload/index.ts), including the bare channel-name string on both
  // sides rather than a shared constant (preload cannot import main modules).
  ipcMain.on('diagnostics:enabled', (event) => {
    event.returnValue = diagConfig.enabled
  })

  process.on('uncaughtException', (err) => {
    diag.record({
      src: 'main',
      level: 'error',
      tag: 'process:uncaughtException',
      msg: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      data: { error: serializeError(err) }
    })
    rawConsole.error(`${DIAG_CONSOLE_PREFIX} main uncaughtException:`, err)
    // Installing this listener suppresses Electron's default error dialog; keep
    // the user-facing signal in packaged builds regardless of the diagnostics
    // setting — this is a crash safety net, not a diagnostics feature. In dev
    // the terminal is enough.
    if (app.isPackaged) {
      dialog.showErrorBox(
        'Kleron: unexpected error',
        err instanceof Error ? (err.stack ?? err.message) : String(err)
      )
    }
  })

  process.on('unhandledRejection', (reason) => {
    diag.record({
      src: 'main',
      level: 'error',
      tag: 'process:unhandledRejection',
      msg: reason instanceof Error ? `${reason.name}: ${reason.message}` : truncateText(reason),
      data: { reason: serializeError(reason) }
    })
    rawConsole.error(`${DIAG_CONSOLE_PREFIX} main unhandledRejection:`, reason)
  })

  if (!diagConfig.enabled) return

  diag.record({
    src: 'main',
    level: 'info',
    tag: 'startup',
    msg: 'diagnostics log opened',
    data: {
      pid: process.pid,
      packaged: app.isPackaged,
      version: app.getVersion(),
      electron: process.versions.electron,
      platform: process.platform,
      consoleTee: diagConfig.consoleTee
    }
  })
  rawConsole.log(`${DIAG_CONSOLE_PREFIX} log file: ${diag.filePath}`)
  installLoopStallProbe(diag)
}

// ── Main-process stalls ─────────────────────────────────────────────────────
// Electron's main process shares its thread with the browser UI, so a blocking
// call here (a sync spawn, a sync file read) freezes input in every window.
// A timer that measures its own lateness is the cheapest detector, and unlike
// `monitorEventLoopDelay`'s histogram it gives each stall a timestamp.

export const LOOP_PROBE_INTERVAL_MS = 250
export const LOOP_STALL_THRESHOLD_MS = 100

/**
 * One tick of the stall probe: how late the timer fired, or null when it was
 * on time. Pure so it can be tested without timers.
 */
export function loopStallMs(
  expectedAt: number,
  firedAt: number,
  thresholdMs: number = LOOP_STALL_THRESHOLD_MS
): number | null {
  const late = firedAt - expectedAt
  return late > thresholdMs ? Math.round(late) : null
}

function installLoopStallProbe(diag: DiagnosticsLog): void {
  const budget = createReportBudget(12, 60_000)
  let expectedAt = Date.now() + LOOP_PROBE_INTERVAL_MS
  const timer = setInterval(() => {
    const now = Date.now()
    const stalled = loopStallMs(expectedAt, now)
    expectedAt = now + LOOP_PROBE_INTERVAL_MS
    if (stalled === null || !budget(now)) return
    // record() directly, not console: the console tee would log it twice.
    diag.record({
      src: 'main',
      level: 'warn',
      tag: 'main:stall',
      msg: `main process blocked for ~${stalled} ms`,
      data: { ms: stalled }
    })
  }, LOOP_PROBE_INTERVAL_MS)
  timer.unref()
}

const CONSOLE_TEE: ReadonlyArray<[keyof typeof rawConsole, DiagLevel]> = [
  ['log', 'info'],
  ['info', 'info'],
  ['warn', 'warn'],
  ['error', 'error']
]

/** Every main-process `console.*` (debug excluded) also lands in the file. */
function teeConsole(diag: DiagnosticsLog): void {
  let inTee = false
  for (const [method, level] of CONSOLE_TEE) {
    const original = rawConsole[method]
    console[method] = (...args: unknown[]): void => {
      original(...args)
      if (inTee) return
      inTee = true
      try {
        diag.record({ src: 'main', level, tag: 'console', msg: util.format(...args) })
      } catch {
        // logging must never throw into the caller
      } finally {
        inTee = false
      }
    }
  }
}

type ChromiumConsoleLevel = 'info' | 'warning' | 'error' | 'debug' | number

function toDiagLevel(level: ChromiumConsoleLevel): DiagLevel {
  switch (level) {
    case 'error':
    case 3:
      return 'error'
    case 'warning':
    case 2:
      return 'warn'
    case 'debug':
    case 0:
      return 'debug'
    default:
      return 'info'
  }
}

function shortSource(sourceId: string | undefined): string {
  if (!sourceId) return '?'
  const noQuery = sourceId.split('?')[0]
  const idx = noQuery.lastIndexOf('/src/')
  return idx >= 0 ? noQuery.slice(idx + 1) : noQuery.slice(-60)
}

export function attachWindowDiagnostics(win: BrowserWindow): void {
  const wc = win.webContents
  const diag = getDiagnosticsLog()
  const record = (
    level: DiagLevel,
    tag: string,
    msg: string,
    data?: Record<string, unknown>
  ): void => {
    diag.record({ src: 'window', wc: wc.id, level, tag, msg, ...(data ? { data } : {}) })
  }

  // The renderer→main console-message tee. Attached only while diagnostics is
  // enabled at all; within that, `consoleTee` (the volume knob) governs only
  // whether the line is written to the log file — the warn/error terminal
  // echo stays regardless, since that's the only path these ever hit a
  // terminal and consoleTee is about file volume, not that signal.
  if (diagConfig.enabled) {
    wc.on('console-message', (details) => {
      const message = details.message ?? ''
      // Structured reports already carry this; skip the renderer's own re-log.
      if (message.startsWith(DIAG_CONSOLE_PREFIX)) return
      const level = toDiagLevel(details.level)
      if (level === 'debug') return
      if (diagConfig.consoleTee) {
        record(level, 'console', message, { source: details.sourceId, line: details.lineNumber })
      }
      if (level === 'warn' || level === 'error') {
        rawConsole[level](
          `[renderer:${wc.id}] ${truncateText(message, 600)}  (${shortSource(details.sourceId)}:${details.lineNumber})`
        )
      }
    })
  }

  wc.on('render-process-gone', (_event, gone) => {
    record('error', 'window:render-process-gone', `renderer process ended: ${gone.reason}`, {
      reason: gone.reason,
      exitCode: gone.exitCode,
      url: wc.getURL()
    })
    rawConsole.error(
      `[renderer:${wc.id}] renderer process ended: ${gone.reason} (${gone.exitCode})`
    )
  })

  wc.on('unresponsive', () => {
    record('warn', 'window:unresponsive', 'renderer stopped responding')
    rawConsole.warn(`[renderer:${wc.id}] unresponsive`)
  })
  wc.on('responsive', () => record('info', 'window:responsive', 'renderer responding again'))

  wc.on('preload-error', (_event, preloadPath, error) => {
    record('error', 'window:preload-error', error.message, {
      preloadPath,
      error: serializeError(error)
    })
    rawConsole.error(`[renderer:${wc.id}] preload error in ${preloadPath}:`, error)
  })

  wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* ERR_ABORTED: a navigation we replaced */) return
    record('error', 'window:did-fail-load', `${description} (${code})`, { url })
    rawConsole.error(`[renderer:${wc.id}] failed to load ${url}: ${description} (${code})`)
  })

  // A main-frame, non-same-document navigation is a page reload: the Vite
  // full-reload path, `webContents.reload()`, or a crash-recovery reload.
  // Everything renderer-side (Pinia, the streaming bubble) is gone after this.
  wc.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    record('info', 'window:navigation', 'main frame navigation started', { url: details.url })
    rawConsole.log(`[renderer:${wc.id}] page load started: ${details.url}`)
  })

  wc.on('did-finish-load', () => record('info', 'window:did-finish-load', wc.getURL()))

  record('info', 'window:created', wc.getURL() || '(not loaded yet)')
}
