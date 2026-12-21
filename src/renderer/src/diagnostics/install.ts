// =============================================================================
// diagnostics/install — renderer half of the crash / reload diagnostics.
// =============================================================================
// Installed once per document from main.ts, before `app.mount`. It:
//   - reports Vue errors (and, in dev, Vue warnings) with the component name
//   - reports window `error` / `unhandledrejection`
//   - reports every Vite HMR update, full reload, ws drop and compile error
//   - after each HMR update, probes the DOM to say whether the dock survived
//   - reports main-thread long tasks (≥50 ms) and keystrokes slow to reach the
//     screen (≥100 ms), with what was going on at the time
//   - exposes `window.__kleronDiag` for manual poking from DevTools
//
// Transport goes through typed `window.api.diag*` methods exposed by preload
// (no raw `ipcRenderer` is exposed to the renderer). `window.api.
// diagnosticsEnabled` is resolved synchronously at preload init from
// `diagnostics.mode` against `app.isPackaged` (the renderer has no way to read
// that itself); it gates the dock health probe and its auto-reload below.
//
// Uncaught errors, unhandled rejections and Vue errors also toast through
// `notifyError` (WS26-1), at most TOAST_BURST_LIMIT different ones per
// TOAST_BURST_WINDOW_MS, never for benign noise and never during an HMR update.
// Toasts raised before mount wait in Nuxt UI's toast state and show once
// `UApp` mounts its toaster.
//
// Deliberately imports nothing from stores or components. Anything imported
// here joins main.ts's HMR chain, and main.ts cannot accept updates, so every
// edit to that import would become a full page reload. `notifyError` and
// `clipboard` are leaf utilities, so they are safe to import.
// =============================================================================

import type { App, ComponentPublicInstance } from 'vue'
import {
  createRepeatCollapser,
  createReportBudget,
  DIAG_CONSOLE_PREFIX,
  serializeError,
  type DiagDump,
  type DiagLevel,
  type DiagReport
} from '@shared/diagnostics'
import { errorMessage } from '@shared/errorStrategy'
import { copyToClipboard } from '../utils/clipboard'
import { notifyError, type NotifyErrorAction } from '../utils/notifyError'
import {
  decideAutoReload,
  dockHealthReport,
  fullReloadReport,
  hmrUpdateReport,
  isBenignError,
  longFrameReport,
  longTaskReport,
  slowInputReport,
  slowRenderReport,
  rejectionReport,
  uncaughtErrorToast,
  viteErrorReport,
  vueErrorReport,
  vueErrorToast,
  vueWarnReport,
  windowErrorReport,
  type DiagContext,
  type ErrorToastCopy,
  type DockHealthCounts,
  type LongFrameParts,
  type LongTaskSample
} from './report'

export type DiagProbe = () => unknown

export interface KleronDiag {
  readonly epoch: string
  readonly kind: 'app' | 'popout'
  readonly hmr: number
  /** Send an ad-hoc report. */
  report: (report: DiagReport) => void
  /** Reports this document has sent (last 200). */
  dump: () => DiagReport[]
  /** The main process's in-memory tail of the full log. */
  dumpMain: (limit?: number) => Promise<DiagDump>
  logPath: () => Promise<string>
  /** Run the dock probe now and return what it would report. */
  health: (reason?: string) => DiagReport
  /**
   * Add a named value to every dock health probe. Stores register here rather
   * than being imported by this module (see header). Returns an unregister fn.
   */
  registerProbe: (name: string, probe: DiagProbe) => () => void
}

declare global {
  interface Window {
    __kleronDiag?: KleronDiag
  }
}

const LOCAL_RING = 200
/** Debounce after the last `vite:afterUpdate` before sampling the DOM. */
const PROBE_SETTLE_MS = 500
/** Baseline probe after mount; long enough for the workspace to restore. */
const MOUNT_PROBE_MS = 3000

const state = {
  epoch: Math.random().toString(16).slice(2, 10),
  hmr: 0,
  ring: [] as DiagReport[],
  probes: new Map<string, DiagProbe>(),
  beforeCounts: null as DockHealthCounts | null,
  probeTimer: null as ReturnType<typeof setTimeout> | null,
  globalsInstalled: false,
  warned: new Set<string>(),
  /** Error toasts stay quiet until this time (ms epoch); set around HMR updates. */
  toastsQuietUntil: 0
}

function ctx(): DiagContext {
  return { epoch: state.epoch, hmr: state.hmr }
}

/**
 * Resolved `diagnostics.mode` from main (see mainDiagnostics.ts's
 * `resolveDiagnosticsConfig`). Defaults to enabled when the bridge is
 * unavailable (e.g. a test environment) so existing behavior doesn't
 * silently change there.
 */
function diagnosticsEnabled(): boolean {
  return window.api?.diagnosticsEnabled ?? true
}

function remember(report: DiagReport): void {
  state.ring.push(report)
  if (state.ring.length > LOCAL_RING) state.ring.splice(0, state.ring.length - LOCAL_RING)
}

function send(report: DiagReport): void {
  remember(report)
  try {
    window.api?.diagReport(report)
  } catch {
    // never let logging throw into the caller
  }
}

const globalErrorFold = createRepeatCollapser(60_000)

function topFrame(stack: string | undefined): string {
  if (!stack) return ''
  for (const line of stack.split('\n')) {
    const m = line.match(/\(?([^\s()]+:\d+:\d+)\)?/)
    if (m) return m[1]
  }
  return ''
}

export function globalFoldKey(tag: string, err: unknown): string {
  const s = serializeError(err)
  return `${tag}\u0000${s.name}\u0000${s.message}\u0000${topFrame(s.stack)}`
}

function sendFoldedError(report: DiagReport, err: unknown): void {
  const { report: first, repeats } = globalErrorFold(globalFoldKey(report.tag, err), Date.now())
  if (!first) return
  const withProbes: DiagReport =
    report.tag === 'vue:error' ||
    report.tag === 'window:error' ||
    report.tag === 'window:unhandledrejection'
      ? { ...report, data: { ...(report.data ?? {}), probes: runProbes() } }
      : report
  send(repeats ? { ...withProbes, data: { ...(withProbes.data ?? {}), repeats } } : withProbes)
}

/** Only for the entry immediately before the document goes away. */
function sendSync(report: DiagReport): void {
  remember(report)
  try {
    window.api?.diagReportSync(report)
  } catch {
    // ignore
  }
}

function componentName(instance: ComponentPublicInstance | null): string | null {
  const type = instance?.$?.type as { name?: string; __name?: string; __file?: string } | undefined
  if (!type) return null
  if (type.name) return type.name
  if (type.__name) return type.__name
  if (type.__file) return type.__file.split(/[\\/]/).pop() ?? null
  return null
}

function collectDockCounts(): DockHealthCounts {
  const q = (selector: string): NodeListOf<Element> => document.querySelectorAll(selector)
  const containers = [...q('.panel-host .dv-content-container')]
  const counts: DockHealthCounts = {
    panelHost: q('.panel-host').length,
    docks: q('.panel-host .dv-dockview').length,
    contentContainers: containers.length,
    emptyContentContainers: containers.filter((el) => el.childElementCount === 0).length,
    appChildren: document.getElementById('app')?.childElementCount ?? 0,
    // textContent, not innerText: innerText forces a full layout of the page.
    bodyTextChars: document.body?.textContent?.length ?? 0
  }
  if (state.probes.size > 0) counts.probes = runProbes()
  return counts
}

function runProbes(): Record<string, unknown> {
  const probes: Record<string, unknown> = {}
  for (const [name, probe] of state.probes) {
    try {
      probes[name] = probe()
    } catch (err) {
      probes[name] = { probeError: serializeError(err).message }
    }
  }
  return probes
}

// ── Long tasks ──────────────────────────────────────────────────────────────
// Records main-thread stalls of 50 ms or more (the browser's own threshold) so
// input lag can be matched to what the app was doing. The observer callback
// only buffers; context is sampled once per flush, so nothing runs per keystroke.

/** Quiet period after the last sample before a burst is reported. */
const BURST_FLUSH_MS = 2000
const longTaskBudget = createReportBudget(12, 60_000)
const slowInputBudget = createReportBudget(12, 60_000)
const longFrameBudget = createReportBudget(12, 60_000)

/** Keystroke events whose key-to-paint delay is worth reporting. */
const INPUT_EVENT_NAMES = new Set(['keydown', 'keypress', 'keyup', 'beforeinput', 'input'])
/** Report keystrokes that took this long to reach the screen. */
const SLOW_INPUT_MS = 100

function longTaskContext(): Record<string, unknown> {
  const el = document.activeElement as HTMLElement | null
  const typing =
    !!el &&
    (el.tagName === 'TEXTAREA' ||
      el.tagName === 'INPUT' ||
      el.isContentEditable ||
      el.closest('.cm-editor') !== null)
  return {
    focus: el?.tagName ?? null,
    typing,
    jsHeapUsed:
      (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ??
      null,
    hidden: document.visibilityState === 'hidden',
    // Page size: layout and style cost scale with it (sampled once per report).
    domElements: document.getElementsByTagName('*').length,
    // WS31-10: recent startup spans, so a long-task/long-frame burst can be
    // correlated with the milestone running at its `atMs` offsets.
    startupSpans: startupSpanLog.slice(-8),
    ...runProbes()
  }
}

// ── Startup spans (WS31-10) ──────────────────────────────────────────────────
// Named durations for the startup suspects (worktree hydrate, chat mount,
// dock restore, settings/layout/chat init). Long tasks carry no attribution
// of their own, so these spans are the correlation record: each perf burst
// report includes the recent spans, and a span of 50 ms or more (the long-task
// threshold) also reports itself as `perf:startup-span`.

export interface StartupSpan {
  label: string
  /** `performance.now()` offset of the span start. */
  startMs: number
  durationMs: number
}

const MAX_STARTUP_SPANS = 32
/** Spans at or above the browser's long-task threshold report themselves. */
const STARTUP_SPAN_REPORT_MS = 50
const startupSpanLog: StartupSpan[] = []

/** The startup spans recorded so far, oldest first. */
export function startupSpans(): readonly StartupSpan[] {
  return startupSpanLog
}

/**
 * Start a named startup span; call the returned function to end it (extra
 * data rides the self-report). Ending twice records once.
 */
export function startStartupSpan(label: string): (data?: Record<string, unknown>) => void {
  const start = performance.now()
  let ended = false
  return (data) => {
    if (ended) return
    ended = true
    const durationMs = performance.now() - start
    startupSpanLog.push({
      label,
      startMs: Math.round(start),
      durationMs: Math.round(durationMs)
    })
    if (startupSpanLog.length > MAX_STARTUP_SPANS) {
      startupSpanLog.splice(0, startupSpanLog.length - MAX_STARTUP_SPANS)
    }
    if (durationMs >= STARTUP_SPAN_REPORT_MS) {
      diagEvent('perf:startup-span', label, {
        atMs: Math.round(start),
        ms: Math.round(durationMs),
        ...data
      })
    }
  }
}

/** A sustained burst is reported in parts: at this many samples... */
const BURST_MAX_SAMPLES = 200
/** ...or once the burst has run this long, whichever comes first. */
const BURST_MAX_SPAN_MS = 10_000

/**
 * Buffer performance entries of one type and hand each burst to `report` once
 * `BURST_FLUSH_MS` passes with no new entry. The observer callback only
 * buffers, so the cost per entry stays negligible. A burst that never goes
 * quiet (a long streaming turn, a held key during lag) is flushed early by
 * sample count or span, so it is reported while it lasts and the buffer
 * stays bounded.
 */
function observeBursts<S extends LongTaskSample>(
  init: PerformanceObserverInit & { durationThreshold?: number },
  toSample: (entry: PerformanceEntry) => S | null,
  budget: (now: number) => boolean,
  report: (samples: S[], context: Record<string, unknown>) => DiagReport
): void {
  if (typeof PerformanceObserver === 'undefined') return
  if (!init.type || !PerformanceObserver.supportedEntryTypes?.includes(init.type)) return
  let pending: S[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = (): void => {
    timer = null
    const samples = pending
    pending = []
    if (samples.length === 0 || !budget(Date.now())) return
    // Wall-clock start of the burst, comparable with main:stall's `ts`; the
    // entry's own `ts` is the flush time, 2 s or more later.
    const firstAt = new Date(performance.timeOrigin + samples[0].startTime).toISOString()
    send(report(samples, { firstAt, ...longTaskContext() }))
  }
  new PerformanceObserver((list) => {
    let added = false
    for (const entry of list.getEntries()) {
      const sample = toSample(entry)
      if (!sample) continue
      pending.push(sample)
      added = true
    }
    if (!added) return
    if (timer !== null) clearTimeout(timer)
    const span = pending[pending.length - 1].startTime - pending[0].startTime
    if (pending.length >= BURST_MAX_SAMPLES || span >= BURST_MAX_SPAN_MS) {
      flush()
      return
    }
    timer = setTimeout(flush, BURST_FLUSH_MS)
  }).observe(init)
}

function installLongTaskObserver(): void {
  observeBursts(
    { type: 'longtask', buffered: true },
    (entry) => ({ startTime: entry.startTime, duration: entry.duration }),
    longTaskBudget,
    (samples, context) => longTaskReport(samples, context, ctx())
  )
}

/** The Long Animation Frames entry shape (not yet in TypeScript's DOM lib). */
interface LongFrameEntry extends PerformanceEntry {
  renderStart: number
  styleAndLayoutStart: number
  scripts: ReadonlyArray<{
    duration: number
    forcedStyleAndLayoutDuration: number
    invoker: string
    invokerType: string
    sourceURL: string
    sourceFunctionName: string
  }>
}

/** `https://host/src/components/chat/Chat.vue?t=1` → `Chat.vue`. */
function sourceFile(url: string): string {
  const path = url.split(/[?#]/)[0]
  return path.slice(path.lastIndexOf('/') + 1) || url
}

/** Split one long animation frame into script, forced layout and rendering time. */
function longFrameParts(entry: LongFrameEntry): LongFrameParts {
  const end = entry.startTime + entry.duration
  let scriptMs = 0
  let forcedLayoutMs = 0
  const scripts: LongFrameParts['scripts'] = []
  for (const s of entry.scripts) {
    scriptMs += s.duration
    forcedLayoutMs += s.forcedStyleAndLayoutDuration
    const fn = s.sourceFunctionName || '(anonymous)'
    const file = s.sourceURL ? ` (${sourceFile(s.sourceURL)})` : ''
    scripts.push({ what: `${s.invokerType} ${s.invoker} → ${fn}${file}`, ms: s.duration })
  }
  return {
    scriptMs,
    forcedLayoutMs,
    renderMs: entry.renderStart > 0 ? end - entry.renderStart : 0,
    styleLayoutMs: entry.styleAndLayoutStart > 0 ? end - entry.styleAndLayoutStart : 0,
    scripts
  }
}

/**
 * Long animation frames (≥50 ms). Long tasks miss the rendering at the end of a
 * frame, so a keystroke delayed by style, layout or paint shows up as slow input
 * with no long task and no slow Vue render. This splits each frame's time and
 * names the scripts that ran, in production builds too (WS25-18).
 */
function installLongFrameObserver(): void {
  observeBursts(
    { type: 'long-animation-frame', buffered: true },
    (entry) => ({
      startTime: entry.startTime,
      duration: entry.duration,
      parts: longFrameParts(entry as LongFrameEntry)
    }),
    longFrameBudget,
    (samples, context) => longFrameReport(samples, context, ctx())
  )
}

/**
 * Keystroke-to-paint latency (Event Timing API). This catches lag made of
 * many short tasks per keystroke, which never trips the 50 ms long-task line.
 */
function installSlowInputObserver(): void {
  observeBursts(
    { type: 'event', buffered: true, durationThreshold: SLOW_INPUT_MS },
    (entry) => {
      if (!INPUT_EVENT_NAMES.has(entry.name) || entry.duration < SLOW_INPUT_MS) return null
      const target = (entry as PerformanceEntry & { target?: Element | null }).target
      return {
        startTime: entry.startTime,
        duration: entry.duration,
        label: `${entry.name}${target ? ` on ${target.tagName}` : ''}`
      }
    },
    slowInputBudget,
    (samples, context) => slowInputReport(samples, context, ctx())
  )
}

const slowRenderBudget = createReportBudget(12, 60_000)
/** Component renders/patches at least this long are recorded (dev only). */
const SLOW_RENDER_MS = 2

/**
 * Dev-only: names the Vue components doing the work behind slow keystrokes.
 * `app.config.performance` makes Vue emit a `measure` per component render and
 * patch (named like `<Chat> render`); this buffers the slow ones per burst.
 */
function installSlowRenderObserver(app: App): void {
  app.config.performance = true
  observeBursts(
    { type: 'measure', buffered: false },
    (entry) =>
      entry.name.startsWith('<') && entry.duration >= SLOW_RENDER_MS
        ? { startTime: entry.startTime, duration: entry.duration, label: entry.name }
        : null,
    slowRenderBudget,
    (samples, context) => slowRenderReport(samples, context, ctx())
  )
}

/** sessionStorage key for the auto-reload cap — survives the reload it triggers. */
const AUTO_RELOAD_KEY = '__kleronDiagAutoReloads'
/** Give up and leave the window grey (loudly) after this many in a row. */
const MAX_AUTO_RELOADS = 2

function autoReloadCount(): number {
  try {
    return Number(sessionStorage.getItem(AUTO_RELOAD_KEY) ?? '0')
  } catch {
    return 0
  }
}

function setAutoReloadCount(n: number): void {
  try {
    if (n <= 0) sessionStorage.removeItem(AUTO_RELOAD_KEY)
    else sessionStorage.setItem(AUTO_RELOAD_KEY, String(n))
  } catch {
    // sessionStorage unavailable — fail open (no cap persisted) rather than
    // throwing into the diagnostics path.
  }
}

/**
 * An HMR patch that leaves the dock unhealthy has been observed to never
 * self-heal (confirmed against the diagnostics log on 2026-09-16 — several
 * "dock has no panel content containers" and "#app has no children" reports
 * in a row, none recovering until a full reload), while a full reload is
 * already proven safe: TurnJournal replays the active turn, no data lost.
 * Auto-reload rather than leave the window silently grey until someone
 * notices — dev-only. The actual go/no-go call is `decideAutoReload` in
 * report.ts (pure, tested); this is just its side-effecting wrapper.
 */
function maybeAutoReload(reason: string, report: DiagReport): void {
  if (!import.meta.env.DEV || !diagnosticsEnabled()) return
  const before = autoReloadCount()
  const decision = decideAutoReload(reason, report.level, before, MAX_AUTO_RELOADS)
  setAutoReloadCount(decision.nextCount)
  if (decision.reload) {
    console.warn(
      `${DIAG_CONSOLE_PREFIX} dock unhealthy after HMR update — auto-reloading to recover (${decision.nextCount}/${MAX_AUTO_RELOADS})`
    )
    window.location.reload()
  } else if (report.level === 'error' && reason === 'hmr update' && before >= MAX_AUTO_RELOADS) {
    console.error(
      `${DIAG_CONSOLE_PREFIX} dock still unhealthy after ${before} auto-reload(s) — giving up, reload manually`
    )
  }
}

function runProbe(reason: string): DiagReport {
  const report = dockHealthReport(reason, state.beforeCounts, collectDockCounts(), ctx())
  send(report)
  if (report.level === 'error') console.error(`${DIAG_CONSOLE_PREFIX} ${report.msg}`)
  maybeAutoReload(reason, report)
  return report
}

function scheduleProbe(reason: string, delayMs: number): void {
  if (state.probeTimer !== null) clearTimeout(state.probeTimer)
  state.probeTimer = setTimeout(() => {
    state.probeTimer = null
    // Two frames so Vue's post-update flush and Dockview's own layout have run.
    requestAnimationFrame(() => requestAnimationFrame(() => runProbe(reason)))
  }, delayMs)
}

// ── Error toasts ────────────────────────────────────────────────────────────

/** At most this many different error toasts... */
const TOAST_BURST_LIMIT = 3
/** ...per this window. Identical repeats are already deduped by notifyError. */
const TOAST_BURST_WINDOW_MS = 10_000
const toastBudget = createReportBudget(TOAST_BURST_LIMIT, TOAST_BURST_WINDOW_MS)
/** Quiet time after `vite:afterUpdate`, while patched components re-render. */
const HMR_TOAST_GRACE_MS = 1000
/** Upper bound if an update never reports `vite:afterUpdate`. */
const HMR_TOAST_MAX_MS = 10_000

function logPath(): Promise<string> {
  if (!window.api?.diagLogPath) return Promise.reject(new Error('diagnostics bridge unavailable'))
  return window.api.diagLogPath()
}

/** Open the log in the external editor (or the OS default); else copy its path. */
async function openDiagnosticsLog(): Promise<void> {
  let path: string | undefined
  try {
    path = await logPath()
    const result = await window.api?.editorOpenExternal(path)
    if (result?.ok) return
    throw new Error(result?.error ?? 'the external editor bridge is unavailable')
  } catch (err) {
    const copied = path !== undefined && (await copyToClipboard(path))
    notifyError({
      title: "Couldn't open the diagnostics log",
      error: err,
      description: copied
        ? `${errorMessage(err)}. Its path is on the clipboard: ${path}`
        : `${errorMessage(err)}. Run window.__kleronDiag.logPath() in DevTools to find it.`
    })
  }
}

const OPEN_LOG_ACTION: NotifyErrorAction = {
  label: 'Open log',
  icon: 'i-lucide-file-text',
  // openDiagnosticsLog reports its own failures.
  onClick: () => void openDiagnosticsLog()
}

function toastError(copy: ErrorToastCopy, error?: unknown): void {
  if (Date.now() < state.toastsQuietUntil) return
  notifyError({ ...copy, error, reportable: true, actions: [OPEN_LOG_ACTION], budget: toastBudget })
}

function installGlobals(kind: 'app' | 'popout'): void {
  if (state.globalsInstalled) return
  state.globalsInstalled = true

  window.addEventListener('error', (ev) => {
    sendFoldedError(windowErrorReport(ev, ctx()), ev.error ?? ev.message)
    if (!isBenignError(ev.error, ev.message))
      toastError(uncaughtErrorToast(ev.error, ev.message), ev.error)
  })
  window.addEventListener('unhandledrejection', (ev) => {
    sendFoldedError(rejectionReport(ev.reason, ctx()), ev.reason)
    if (!isBenignError(ev.reason)) toastError(uncaughtErrorToast(ev.reason), ev.reason)
  })
  window.addEventListener('pagehide', () =>
    sendSync({ level: 'info', tag: 'page:unload', msg: kind, ...ctx() })
  )

  const hot = import.meta.hot
  if (hot) {
    hot.on('vite:beforeUpdate', (payload) => {
      state.hmr += 1
      state.toastsQuietUntil = Date.now() + HMR_TOAST_MAX_MS
      if (kind === 'app' && diagnosticsEnabled()) state.beforeCounts = collectDockCounts()
      send(hmrUpdateReport(payload, ctx()))
    })
    hot.on('vite:afterUpdate', () => {
      state.toastsQuietUntil = Date.now() + HMR_TOAST_GRACE_MS
      if (kind === 'app' && diagnosticsEnabled()) scheduleProbe('hmr update', PROBE_SETTLE_MS)
    })
    hot.on('vite:beforeFullReload', (payload) => sendSync(fullReloadReport(payload, ctx())))
    hot.on('vite:error', (payload) => send(viteErrorReport(payload, ctx())))
    hot.on('vite:invalidate', (payload) =>
      send({
        level: 'info',
        tag: 'hmr:invalidate',
        msg: payload.message ? `${payload.path} — ${payload.message}` : payload.path,
        ...ctx()
      })
    )
    hot.on('vite:ws:disconnect', () =>
      send({ level: 'warn', tag: 'hmr:ws', msg: 'dev server connection lost', ...ctx() })
    )
    hot.on('vite:ws:connect', () =>
      send({ level: 'info', tag: 'hmr:ws', msg: 'dev server connected', ...ctx() })
    )
  }

  const handle: KleronDiag = {
    epoch: state.epoch,
    kind,
    get hmr() {
      return state.hmr
    },
    report: send,
    dump: () => [...state.ring],
    dumpMain: async (limit) => {
      if (!window.api?.diagDump) throw new Error('diagnostics bridge unavailable')
      return await window.api.diagDump(limit)
    },
    logPath,
    health: (reason = 'manual') => runProbe(reason),
    registerProbe: (name, probe) => {
      state.probes.set(name, probe)
      return () => {
        if (state.probes.get(name) === probe) state.probes.delete(name)
      }
    }
  }
  window.__kleronDiag = handle

  send({
    level: 'info',
    tag: 'page:load',
    msg: kind,
    data: { href: window.location.href, dev: import.meta.env.DEV },
    ...ctx()
  })
  if (kind === 'app' && diagnosticsEnabled()) scheduleProbe('mount', MOUNT_PROBE_MS)
  if (diagnosticsEnabled()) {
    installLongTaskObserver()
    installLongFrameObserver()
    installSlowInputObserver()
  }
}

/**
 * Record one line in `diagnostics.jsonl` for a user flow that otherwise leaves
 * no trace (a confirm's outcome, a switch). Does nothing when diagnostics is
 * off, and never throws into the caller.
 */
export function diagEvent(
  tag: string,
  msg: string,
  data?: Record<string, unknown>,
  level: DiagLevel = 'info'
): void {
  if (!diagnosticsEnabled() && level !== 'warn' && level !== 'error') return
  send({ level, tag, msg, ...(data ? { data } : {}), ...ctx() })
}

export function installRendererDiagnostics(app: App, opts: { kind: 'app' | 'popout' }): void {
  installGlobals(opts.kind)

  app.config.errorHandler = (err, instance, info) => {
    const name = componentName(instance)
    // Vue stops printing once a handler is set; keep DevTools useful. The
    // prefix tells the main-side console forwarder this is already reported.
    console.error(`${DIAG_CONSOLE_PREFIX} vue error in <${name ?? '?'}> during ${info}:`, err)
    sendFoldedError(vueErrorReport(err, info, name, ctx()), err)
    if (!isBenignError(err)) toastError(vueErrorToast(err, info, name), err)
  }

  if (import.meta.env.DEV && opts.kind === 'app' && diagnosticsEnabled()) {
    installSlowRenderObserver(app)
  }

  if (import.meta.env.DEV) {
    app.config.warnHandler = (msg, instance, trace) => {
      console.warn(`${DIAG_CONSOLE_PREFIX} [Vue warn]: ${msg}${trace}`)
      // The same warning fires on every re-render; one entry per document is enough.
      const key = msg.slice(0, 200)
      if (state.warned.has(key)) return
      state.warned.add(key)
      send(vueWarnReport(msg, componentName(instance), trace, ctx()))
    }
  }
}
