// =============================================================================
// mainDiagnostics — Electron wiring for the diagnostics log.
// =============================================================================
// Three hooks, installed once from src/main/index.ts:
//
//   installMainDiagnostics()      tee main's console into the file, catch
//                                 process-level failures, enable source maps,
//                                 log main-process stalls over 100 ms with
//                                 the IPC handlers that ran meanwhile
//   attachWindowDiagnostics(win)  forward a BrowserWindow's console and its
//                                 load / crash lifecycle
//   (ipc/diagnosticsHandlers.ts)  accept structured reports from the renderer
//
// Attach per BrowserWindow (from `browser-window-created`), not from
// `web-contents-created`: preview WebContentsViews and artifact views already
// own their crash handlers and would be double-handled.
// =============================================================================

import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { handleSyncIpc } from '../ipc/typedIpc'
import path from 'path'
import util from 'util'
import {
  createReportBudget,
  createRepeatCollapser,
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
import { recordDiagnostic, setDiagnosticsSink } from './record'
import { settingsService } from '../services/SettingsService'

export { recordDiagnostic }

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
let ipcFailuresRecorded = false
let ipcFailureFlush: (() => void) | null = null

export function getResolvedDiagnosticsConfig(): ResolvedDiagnosticsConfig {
  return diagConfig
}
const processStartCpu = process.cpuUsage()
const rejectionFold = createRepeatCollapser(60_000)

export function flushIpcFailureRepeats(): void {
  try {
    ipcFailureFlush?.()
  } catch {
    // quit-time drain must never block exit
  }
}

export function topFrameOf(stack: string | undefined): string {
  if (!stack) return ''
  for (const line of stack.split('\n')) {
    const m = line.match(/\(?([^\s()]+:\d+:\d+)\)?/)
    if (m) return m[1]
  }
  return ''
}

export function foldKeyFor(tag: string, err: unknown): string {
  const s = serializeError(err)
  return `${tag}\u0000${s.name}\u0000${s.message}\u0000${topFrameOf(s.stack)}`
}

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
    // surfaced: reported on the raw console just below (the tee isn't installed yet)
    diagConfig = resolveDiagnosticsConfig({ mode: 'auto', consoleTee: true }, app.isPackaged)
    rawConsole.error(`${DIAG_CONSOLE_PREFIX} could not read diagnostics settings:`, err)
  }

  const diag = getDiagnosticsLog()
  diag.setRotationHeader(() => ({
    pid: process.pid,
    version: app.getVersion(),
    packaged: app.isPackaged,
    electron: process.versions.electron,
    platform: process.platform
  }))
  if (diagConfig.consoleTee) teeConsole(diag)
  // Config is resolved: structured records (and any buffered before now) may land.
  setDiagnosticsSink((input) => diag.record(input))

  // The renderer can't read `app.isPackaged`; hand it the resolved flag over a
  // synchronous channel at preload init — same pattern as the pre-existing
  // `platform:windowsBuild` query (see src/main/ipc/windowHandlers.ts and
  // src/preload/index.ts), typed by src/shared/ipc/contract.ts.
  handleSyncIpc('diagnostics:enabled', () => diagConfig.enabled)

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
    const { report, repeats } = rejectionFold(
      foldKeyFor('process:unhandledRejection', reason),
      Date.now()
    )
    if (report) {
      diag.record({
        src: 'main',
        level: 'error',
        tag: 'process:unhandledRejection',
        msg: reason instanceof Error ? `${reason.name}: ${reason.message}` : truncateText(reason),
        data: { reason: serializeError(reason), ...(repeats ? { repeats } : {}) }
      })
    }
    rawConsole.error(`${DIAG_CONSOLE_PREFIX} main unhandledRejection:`, reason)
  })

  app.on?.('child-process-gone', (_event, details) => {
    diag.record({
      src: 'main',
      level: 'error',
      tag: 'process:child-process-gone',
      msg: 'child process ended',
      data: {
        name: details.name,
        type: details.type,
        reason: details.reason,
        exitCode: details.exitCode,
        serviceName: details.serviceName
      }
    })
  })

  if (!diagConfig.enabled) return

  diag.record({
    src: 'main',
    level: 'info',
    tag: 'startup',
    msg: 'diagnostics log opened',
    data: {
      pid: process.pid,
      uptimeMs: Math.round(process.uptime() * 1000),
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
// `monitorEventLoopDelay`'s histogram it gives each stall a timestamp. Each
// entry also carries the IPC handlers that ran during the late interval and
// any still pending, since the stall itself is only seen once it is over.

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

/** Channels listed per stall entry, busiest first. */
export const STALL_IPC_TOP = 5

export interface IpcChannelActivity {
  channel: string
  calls: number
  /** Synchronous time spent inside the handler (up to its first await). */
  syncMs: number
  maxSyncMs: number
}

export interface IpcPendingActivity {
  channel: string
  /** How long the handler's promise had been pending when the probe fired. */
  ageMs: number
}

export interface IpcActivitySummary {
  calls: number
  top: IpcChannelActivity[]
  pending: IpcPendingActivity[]
}

export interface IpcActivityTracker {
  /** Call on handler entry; the returned function ends the synchronous part, returning its ms. */
  begin(channel: string): () => number
  /**
   * Mark an async handler as pending until `settled` resolves or rejects.
   * `rejectionIsHandled`: true for `handle` (Electron consumes the promise);
   * false for `on`, whose rejections must still surface as unhandled.
   */
  trackPending(channel: string, settled: Promise<unknown>, rejectionIsHandled: boolean): void
  /** What ran since the last take (or is still pending), then reset the window. */
  take(): IpcActivitySummary | null
  /** Reset the activity window without building a summary. */
  drain(): void
}

const MAX_PENDING_TRACKED = 500

const round1 = (ms: number): number => Math.round(ms * 10) / 10

/**
 * IPC activity between two stall-probe ticks. The probe only learns of a stall
 * after the blocking work has finished, so it needs a record of what ran in the
 * meantime: handlers that ran (with their synchronous cost) and async handlers
 * still pending, whose awaited continuations may have done the blocking.
 */
export function createIpcActivityTracker(
  now: () => number = () => performance.now()
): IpcActivityTracker {
  let calls = 0
  const byChannel = new Map<string, IpcChannelActivity>()
  const pending = new Map<number, { channel: string; startedAt: number }>()
  let nextId = 0

  const drain = (): void => {
    calls = 0
    byChannel.clear()
  }

  return {
    begin(channel) {
      const startedAt = now()
      return () => {
        const ms = now() - startedAt
        calls++
        const entry = byChannel.get(channel)
        if (entry) {
          entry.calls++
          entry.syncMs += ms
          entry.maxSyncMs = Math.max(entry.maxSyncMs, ms)
        } else {
          byChannel.set(channel, { channel, calls: 1, syncMs: ms, maxSyncMs: ms })
        }
        return ms
      }
    },
    trackPending(channel, settled, rejectionIsHandled) {
      // A handler whose promise never settles must not grow this forever.
      if (pending.size >= MAX_PENDING_TRACKED) {
        const oldest = pending.keys().next().value
        if (oldest !== undefined) pending.delete(oldest)
      }
      const id = nextId++
      pending.set(id, { channel, startedAt: now() })
      const done = (): void => {
        pending.delete(id)
      }
      if (rejectionIsHandled) {
        settled.then(done, done)
      } else {
        // Nobody else awaits this promise: let a rejection stay unhandled so
        // the process:unhandledRejection hook still logs it.
        void settled.finally(done)
      }
    },
    drain,
    take() {
      const at = now()
      const top = [...byChannel.values()]
        .sort((a, b) => b.syncMs - a.syncMs || b.calls - a.calls)
        .slice(0, STALL_IPC_TOP)
        .map((e) => ({ ...e, syncMs: round1(e.syncMs), maxSyncMs: round1(e.maxSyncMs) }))
      const open = [...pending.values()]
        .map((p) => ({ channel: p.channel, ageMs: Math.round(at - p.startedAt) }))
        .sort((a, b) => b.ageMs - a.ageMs)
        .slice(0, STALL_IPC_TOP)
      const summary = calls || open.length ? { calls, top, pending: open } : null
      drain()
      return summary
    }
  }
}

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return typeof (value as { then?: unknown } | null)?.then === 'function'
}

// ── IPC handler failures ────────────────────────────────────────────────────
// Every `ipcMain.handle` failure is recorded here, once per cause: a throw or
// rejection as `ipc:handler-failed` (error), and a resolved `{ ok: false,
// error }` as `ipc:handler-error` (warn). Shapes like `{ ok: false, reason }`
// are expected outcomes (a claimed space, a cancelled pick) and stay quiet.
// Handlers keep their own contract: a throw still reaches the renderer as a
// rejection with the handler's readable message (WS26-4).

/** Electron's own line for a rejected handler; the structured record replaces it. */
const ELECTRON_HANDLER_ERROR_PREFIX = 'Error occurred in handler for '

const IPC_ARG_STRING_MAX = 120
const IPC_ARG_KEYS_MAX = 6

/**
 * A short, content-free picture of a handler's arguments: short strings (ids,
 * paths, branch names) verbatim, long ones (file contents, prompts) as their
 * length, objects as their keys.
 */
export function summarizeIpcArgs(args: readonly unknown[]): unknown[] {
  return args.map((arg) => {
    if (typeof arg === 'string') {
      return arg.length <= IPC_ARG_STRING_MAX ? arg : `string(${arg.length})`
    }
    if (arg === null || typeof arg !== 'object') {
      return typeof arg === 'function' ? 'function' : arg
    }
    if (Array.isArray(arg)) return `array(${arg.length})`
    if (ArrayBuffer.isView(arg)) return `bytes(${arg.byteLength})`
    const keys = Object.keys(arg)
    const shown = keys.slice(0, IPC_ARG_KEYS_MAX).join(',')
    return `{${shown}${keys.length > IPC_ARG_KEYS_MAX ? ',…' : ''}}`
  })
}

/** The `error` of a resolved `{ ok: false, error }`, else null. */
function refusedError(result: unknown): unknown {
  if (!result || typeof result !== 'object') return null
  const r = result as { ok?: unknown; error?: unknown }
  return r.ok === false && r.error !== undefined && r.error !== null ? r.error : null
}

function failureText(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  const message = (err as { message?: unknown } | null)?.message
  return typeof message === 'string' ? message : truncateText(err, 300)
}

export interface IpcFailureExtra {
  wc?: number
  syncMs?: number
}

export interface IpcFailureRecorder {
  /** The handler threw or its promise rejected. */
  failed(channel: string, args: readonly unknown[], err: unknown, extra?: IpcFailureExtra): void
  /** The handler resolved `{ ok: false, error }`. */
  refused(channel: string, args: readonly unknown[], error: unknown, extra?: IpcFailureExtra): void
  flush(): void
}

/** Repeats of one channel + message inside this window fold into a count. */
export const IPC_FAILURE_REPEAT_WINDOW_MS = 60_000

export function createIpcFailureRecorder(
  diag: Pick<DiagnosticsLog, 'record'>,
  now: () => number = () => Date.now()
): IpcFailureRecorder {
  const collapse = createRepeatCollapser(IPC_FAILURE_REPEAT_WINDOW_MS)
  const lastByKey = new Map<
    string,
    {
      level: DiagLevel
      tag: string
      channel: string
      message: string
      args: ReturnType<typeof summarizeIpcArgs>
      err: unknown
      extra?: IpcFailureExtra
    }
  >()
  const emit = (
    level: DiagLevel,
    tag: string,
    channel: string,
    args: ReturnType<typeof summarizeIpcArgs>,
    err: unknown,
    repeats: number,
    extra?: IpcFailureExtra,
    message?: string
  ): void => {
    const text = message ?? truncateText(failureText(err), 300)
    diag.record({
      src: 'main',
      level,
      tag,
      msg: `${channel}: ${text}`,
      data: {
        channel,
        args,
        ...(typeof extra?.wc === 'number' ? { wc: extra.wc } : {}),
        ...(typeof extra?.syncMs === 'number'
          ? { syncMs: Math.round(extra.syncMs * 10) / 10 }
          : {}),
        ...(repeats ? { repeats } : {}),
        ...(err instanceof Error ? { error: serializeError(err) } : {})
      }
    })
  }
  const report = (
    level: DiagLevel,
    tag: string,
    channel: string,
    args: readonly unknown[],
    err: unknown,
    extra?: IpcFailureExtra
  ): void => {
    const message = truncateText(failureText(err), 300)
    const key = `${tag}\u0000${channel}\u0000${message}`
    const summary = summarizeIpcArgs(args)
    if (!lastByKey.has(key) && lastByKey.size >= 256)
      lastByKey.delete(lastByKey.keys().next().value as string)
    lastByKey.set(key, { level, tag, channel, message, args: summary, err, extra })
    const { report: first, repeats } = collapse(key, now())
    if (!first) return
    emit(level, tag, channel, summary, err, repeats, extra, message)
  }
  return {
    failed: (channel, args, err, extra) =>
      report('error', 'ipc:handler-failed', channel, args, err, extra),
    refused: (channel, args, error, extra) =>
      report('warn', 'ipc:handler-error', channel, args, error, extra),
    flush: () => {
      for (const { key, repeats } of collapse.flush()) {
        const last = lastByKey.get(key)
        if (!last) continue
        lastByKey.delete(key)
        emit(
          last.level,
          last.tag,
          last.channel,
          last.args,
          last.err,
          repeats,
          last.extra,
          last.message
        )
      }
    }
  }
}

/**
 * Route every `ipcMain.handle` / `ipcMain.on` handler through the tracker,
 * and every `handle` failure through the failure recorder.
 * Installed before any handler registers (index.ts calls
 * installMainDiagnostics() at module scope; every register*Handlers runs later).
 */
function instrumentIpcMain(tracker: IpcActivityTracker, failures: IpcFailureRecorder): void {
  type Fn = (...args: unknown[]) => unknown
  const wrap = (channel: string, fn: Fn, isHandle: boolean): Fn =>
    function (this: unknown, ...args: unknown[]) {
      // args[0] is the IpcMainInvokeEvent; only the renderer's args are summarised.
      const callArgs = args.slice(1)
      const senderId = (args[0] as { sender?: { id?: unknown } } | undefined)?.sender?.id
      const extraFor = (syncMs: number): IpcFailureExtra => ({
        ...(typeof senderId === 'number' ? { wc: senderId } : {}),
        syncMs
      })
      const end = tracker.begin(channel)
      let syncMs = 0
      let result: unknown
      try {
        result = fn.apply(this, args)
      } catch (err) {
        syncMs = end()
        if (isHandle) failures.failed(channel, callArgs, err, extraFor(syncMs))
        throw err
      }
      syncMs = end()
      if (isPromiseLike(result)) {
        tracker.trackPending(channel, result, isHandle)
        if (isHandle) {
          // Observes only; Electron still awaits `result` and replies with it.
          result.then(
            (value) => {
              const error = refusedError(value)
              if (error !== null) failures.refused(channel, callArgs, error, extraFor(syncMs))
            },
            (err) => failures.failed(channel, callArgs, err, extraFor(syncMs))
          )
        }
      } else if (isHandle) {
        const error = refusedError(result)
        if (error !== null) failures.refused(channel, callArgs, error, extraFor(syncMs))
      }
      return result
    }

  const ipc = ipcMain as unknown as Record<string, Fn | undefined>
  const wrapped = new WeakMap<Fn, Fn>()
  // Not handleOnce / once: Electron and EventEmitter route those through
  // handle / on, so patching them too would wrap each listener twice.
  for (const method of ['handle', 'on'] as const) {
    const original = ipc[method]
    if (typeof original !== 'function') continue
    ipc[method] = function (this: unknown, channel: unknown, listener: unknown) {
      if (typeof channel !== 'string' || typeof listener !== 'function') {
        return original.call(this, channel, listener)
      }
      const fn = wrap(channel, listener as Fn, method === 'handle')
      wrapped.set(listener as Fn, fn)
      return original.call(this, channel, fn)
    }
  }
  // Keep removal by the caller's own function reference working.
  for (const method of ['removeListener', 'off'] as const) {
    const original = ipc[method]
    if (typeof original !== 'function') continue
    ipc[method] = function (this: unknown, channel: unknown, listener: unknown) {
      const fn = typeof listener === 'function' ? wrapped.get(listener as Fn) : undefined
      return original.call(this, channel, fn ?? listener)
    }
  }
}

function installLoopStallProbe(diag: DiagnosticsLog): void {
  const budget = createReportBudget(12, 60_000)
  const ipcActivity = createIpcActivityTracker()
  const failures = createIpcFailureRecorder(diag)
  ipcFailureFlush = () => failures.flush()
  instrumentIpcMain(ipcActivity, failures)
  ipcFailuresRecorded = true
  let expectedAt = Date.now() + LOOP_PROBE_INTERVAL_MS
  const timer = setInterval(() => {
    const now = Date.now()
    const stalled = loopStallMs(expectedAt, now)
    expectedAt = now + LOOP_PROBE_INTERVAL_MS
    // Always drain when not recording, so each stall reports only its own interval.
    if (stalled === null || !budget(now)) {
      ipcActivity.drain()
      return
    }
    const ipc = ipcActivity.take()
    const mem = process.memoryUsage()
    const cpu = process.cpuUsage(processStartCpu)
    // record() directly, not console: the console tee would log it twice.
    diag.record({
      src: 'main',
      level: 'warn',
      tag: 'main:stall',
      msg: `main process blocked for ~${stalled} ms`,
      data: {
        ms: stalled,
        ...(ipc ? { ipc } : {}),
        rss: mem.rss,
        heapUsed: mem.heapUsed,
        cpuUserMs: Math.round(cpu.user / 1000),
        cpuSystemMs: Math.round(cpu.system / 1000)
      }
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
      // Electron's own "Error occurred in handler for 'x':" line: the IPC
      // wrapper already recorded it as ipc:handler-failed, once per cause.
      if (
        ipcFailuresRecorded &&
        typeof args[0] === 'string' &&
        args[0].startsWith(ELECTRON_HANDLER_ERROR_PREFIX)
      ) {
        return
      }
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
