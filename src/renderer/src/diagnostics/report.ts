// =============================================================================
// diagnostics/report — pure builders for the renderer's structured reports.
// =============================================================================
// No DOM, no Vue, no IPC: every function here takes plain values and returns a
// DiagReport, so the shape of what lands in the log is unit-tested without a
// browser. `install.ts` is the thin layer that wires these to real events.
// =============================================================================

import { serializeError, truncateText, type DiagReport } from '@shared/diagnostics'

export interface DiagContext {
  /** Fresh random id per document load. */
  epoch: string
  /** Vite updates absorbed by this document so far. */
  hmr: number
}

function stamp(ctx: DiagContext): Pick<DiagReport, 'epoch' | 'hmr'> {
  return { epoch: ctx.epoch, hmr: ctx.hmr }
}

export function vueErrorReport(
  err: unknown,
  info: string,
  component: string | null,
  ctx: DiagContext
): DiagReport {
  const error = serializeError(err)
  return {
    level: 'error',
    tag: 'vue:error',
    msg: `${error.name}: ${error.message} (in <${component ?? '?'}> during ${info})`,
    data: { info, component, error },
    ...stamp(ctx)
  }
}

export function vueWarnReport(
  message: string,
  component: string | null,
  trace: string,
  ctx: DiagContext
): DiagReport {
  return {
    level: 'warn',
    tag: 'vue:warn',
    msg: message,
    data: { component, trace: truncateText(trace, 1500) },
    ...stamp(ctx)
  }
}

export interface WindowErrorLike {
  message?: string
  filename?: string
  lineno?: number
  colno?: number
  error?: unknown
}

export function windowErrorReport(ev: WindowErrorLike, ctx: DiagContext): DiagReport {
  const error = ev.error !== undefined ? serializeError(ev.error) : undefined
  return {
    level: 'error',
    tag: 'window:error',
    msg: ev.message ?? error?.message ?? 'unknown error',
    data: {
      filename: ev.filename,
      line: ev.lineno,
      column: ev.colno,
      ...(error ? { error } : {})
    },
    ...stamp(ctx)
  }
}

export function rejectionReport(reason: unknown, ctx: DiagContext): DiagReport {
  const error = serializeError(reason)
  return {
    level: 'error',
    tag: 'window:unhandledrejection',
    msg: `${error.name}: ${error.message}`,
    data: { reason: error },
    ...stamp(ctx)
  }
}

// ── Error toasts (WS26-1) ───────────────────────────────────────────────────
// Uncaught errors are also shown to the user. These decide which ones and with
// what copy; the logging above is unaffected.

/** Browser noise that says nothing went wrong for the user. */
const BENIGN_MESSAGE =
  /ResizeObserver loop (completed with undelivered notifications|limit exceeded)/

/**
 * True for failures that should not toast: aborted or cancelled fetches
 * (`AbortError`) and the ResizeObserver loop notices. A window `error` event for
 * the latter carries no Error, only `message`, so that is checked too.
 */
export function isBenignError(err: unknown, message?: string): boolean {
  const error = serializeError(err)
  if (error.name === 'AbortError') return true
  return BENIGN_MESSAGE.test(error.message) || (!!message && BENIGN_MESSAGE.test(message))
}

export interface ErrorToastCopy {
  title: string
  description: string
}

const TOAST_DESCRIPTION_MAX = 240

function clip(text: string): string {
  return text.length > TOAST_DESCRIPTION_MAX ? `${text.slice(0, TOAST_DESCRIPTION_MAX)}…` : text
}

/** `TypeError: x is undefined`, or just the message for a plain `Error`. */
function errorSummary(err: unknown, fallback?: string): string {
  if ((err === undefined || err === null) && fallback) return fallback
  const { name, message } = serializeError(err)
  if (!message) return fallback || name
  return name === 'Error' || name === 'string' ? message : `${name}: ${message}`
}

/** An uncaught script error or unhandled rejection; `fallback` is the event's message. */
export function uncaughtErrorToast(err: unknown, fallback?: string): ErrorToastCopy {
  return { title: 'Unexpected error', description: clip(errorSummary(err, fallback)) }
}

/**
 * A Vue component error. Production builds pass `info` as an error-reference
 * URL rather than the hook name, which tells the user nothing, so it is dropped.
 */
export function vueErrorToast(
  err: unknown,
  info: string,
  component: string | null
): ErrorToastCopy {
  const during = info && !info.startsWith('http') ? ` (during ${info})` : ''
  return {
    title: component ? `Error in <${component}>` : 'Unexpected error in a component',
    description: clip(`${errorSummary(err)}${during}`)
  }
}

export interface HmrUpdateLike {
  type?: string
  updates?: Array<{ type?: string; path?: string; acceptedPath?: string }>
}

/** Max distinct module paths kept per update entry; a store edit touches ~80 files. */
export const HMR_PATHS_KEPT = 25

export function hmrUpdateReport(payload: HmrUpdateLike, ctx: DiagContext): DiagReport {
  const updates = payload.updates ?? []
  const js = updates.filter((u) => u.type === 'js-update').length
  const css = updates.length - js
  const distinct = [...new Set(updates.map((u) => u.path).filter((p): p is string => !!p))]
  return {
    level: 'info',
    tag: 'hmr:update',
    msg: `${updates.length} module update(s): ${js} js, ${css} css`,
    data: {
      count: updates.length,
      js,
      css,
      paths: distinct.slice(0, HMR_PATHS_KEPT),
      ...(distinct.length > HMR_PATHS_KEPT
        ? { pathsOmitted: distinct.length - HMR_PATHS_KEPT }
        : {})
    },
    ...stamp(ctx)
  }
}

export interface FullReloadLike {
  path?: string
  triggeredBy?: string
}

export function fullReloadReport(
  payload: FullReloadLike | undefined,
  ctx: DiagContext
): DiagReport {
  const path = payload?.path
  return {
    level: 'warn',
    tag: 'hmr:full-reload',
    msg: path ? `full page reload triggered by ${path}` : 'full page reload',
    data: { path, triggeredBy: payload?.triggeredBy },
    ...stamp(ctx)
  }
}

export interface ViteErrorLike {
  err?: { message?: string; stack?: string; id?: string; frame?: string; plugin?: string }
}

export function viteErrorReport(payload: ViteErrorLike, ctx: DiagContext): DiagReport {
  const err = payload.err ?? {}
  return {
    level: 'error',
    tag: 'vite:error',
    msg: err.message ?? 'vite error',
    data: { id: err.id, plugin: err.plugin, stack: err.stack, frame: err.frame },
    ...stamp(ctx)
  }
}

export interface DockHealthCounts {
  /** `.panel-host` elements — 1 when the workspace is mounted, 0 on Welcome. */
  panelHost: number
  /** `.dv-dockview` inside the panel host. */
  docks: number
  /** Dockview panel content containers inside the host. */
  contentContainers: number
  /** Content containers with no child element — a mounted panel that rendered nothing. */
  emptyContentContainers: number
  /** Direct children of `#app`. 0 means the Vue root is gone. */
  appChildren: number
  /** Rough "is anything painted" signal. */
  bodyTextChars: number
  /** Results of probes registered via `window.__kleronDiag.registerProbe`. */
  probes?: Record<string, unknown>
}

export interface DockHealthAssessment {
  healthy: boolean
  reasons: string[]
}

/**
 * Decide whether the dock survived. `before` is the sample taken when the HMR
 * update began; a workspace that had no dock before (Welcome screen) is not
 * expected to have one after, so absence is only a failure when it is a loss.
 */
export function assessDockHealth(
  before: DockHealthCounts | null,
  after: DockHealthCounts
): DockHealthAssessment {
  const reasons: string[] = []
  const expectDock = (before?.panelHost ?? 0) > 0
  if (after.appChildren === 0) reasons.push('#app has no children')
  if (expectDock && after.panelHost === 0) reasons.push('.panel-host unmounted')
  if (after.panelHost > 0) {
    if (after.docks === 0) reasons.push('.panel-host has no .dv-dockview')
    else if (after.contentContainers === 0) reasons.push('dock has no panel content containers')
    else if (after.emptyContentContainers === after.contentContainers)
      reasons.push(`all ${after.contentContainers} panel content containers are empty`)
    else if (before && after.contentContainers < before.contentContainers)
      reasons.push(
        `panel content containers dropped ${before.contentContainers} → ${after.contentContainers}`
      )
  }
  return { healthy: reasons.length === 0, reasons }
}

export interface AutoReloadDecision {
  reload: boolean
  /** Next value to persist for the cap — 0 resets it. */
  nextCount: number
}

/**
 * Pure decision for the dock-health auto-reload guard, extracted so it is
 * testable without `document`/`sessionStorage`/`location.reload` (install.ts
 * owns those side effects — see its `maybeAutoReload`). Only an HMR-update
 * probe (not the post-mount baseline) can trigger a reload: a broken *mount*
 * means the code itself is broken, and reloading into the same broken code
 * would just loop. Capped at `maxReloads` in a row so a genuinely broken edit
 * can't reload-loop forever — the count resets the moment a probe is healthy.
 */
export function decideAutoReload(
  reason: string,
  level: DiagReport['level'],
  currentCount: number,
  maxReloads: number
): AutoReloadDecision {
  if (level !== 'error') return { reload: false, nextCount: 0 }
  if (reason !== 'hmr update') return { reload: false, nextCount: currentCount }
  if (currentCount >= maxReloads) return { reload: false, nextCount: currentCount }
  return { reload: true, nextCount: currentCount + 1 }
}

export interface LongTaskSample {
  /** `performance.now()` offset of the task start. */
  startTime: number
  duration: number
  /** What the entry was about, e.g. `keydown on TEXTAREA` for slow input. */
  label?: string
}

/** A burst this long in any one task is worth a warning, not just a note. */
export const LONG_TASK_WARN_MS = 200

/**
 * One report for a burst of timing samples. `context` is sampled once at
 * flush time: what was focused, which panel was active, and whatever the
 * registered probes say (e.g. streaming count).
 */
function burstReport(
  tag: string,
  noun: string,
  samples: readonly LongTaskSample[],
  context: Record<string, unknown>,
  ctx: DiagContext
): DiagReport {
  const durations = samples.map((s) => Math.round(s.duration))
  const maxMs = Math.max(0, ...durations)
  const totalMs = durations.reduce((a, b) => a + b, 0)
  const top = [...samples]
    .sort((a, b) => b.duration - a.duration)
    .slice(0, 3)
    .map((s) => ({
      atMs: Math.round(s.startTime),
      ms: Math.round(s.duration),
      ...(s.label ? { what: s.label } : {})
    }))
  return {
    level: maxMs >= LONG_TASK_WARN_MS ? 'warn' : 'info',
    tag,
    msg: `${samples.length} ${noun}${samples.length === 1 ? '' : 's'}, max ${maxMs} ms, total ${totalMs} ms`,
    data: {
      count: samples.length,
      maxMs,
      totalMs,
      firstAtMs: Math.round(samples[0]?.startTime ?? 0),
      top,
      context
    },
    ...stamp(ctx)
  }
}

/** A burst of long tasks (the browser's ≥50 ms threshold). */
export function longTaskReport(
  samples: readonly LongTaskSample[],
  context: Record<string, unknown>,
  ctx: DiagContext
): DiagReport {
  return burstReport('perf:longtask', 'long task', samples, context, ctx)
}

/** A burst of keystrokes that took too long to reach the screen (Event Timing). */
export function slowInputReport(
  samples: readonly LongTaskSample[],
  context: Record<string, unknown>,
  ctx: DiagContext
): DiagReport {
  return burstReport('perf:input', 'slow keystroke', samples, context, ctx)
}

/**
 * A burst of slow Vue component renders and patches (dev `app.config.performance`
 * measures). Adds per-component totals, since per-keystroke lag is usually
 * one component re-rendering many times rather than one slow render.
 */
export function slowRenderReport(
  samples: readonly LongTaskSample[],
  context: Record<string, unknown>,
  ctx: DiagContext
): DiagReport {
  const byComponent = new Map<string, { count: number; totalMs: number }>()
  for (const s of samples) {
    const key = s.label ?? '?'
    const agg = byComponent.get(key) ?? { count: 0, totalMs: 0 }
    agg.count += 1
    agg.totalMs += s.duration
    byComponent.set(key, agg)
  }
  const report = burstReport('perf:vue', 'slow component render', samples, context, ctx)
  report.data = {
    ...report.data,
    byComponent: [...byComponent.entries()]
      .sort((a, b) => b[1].totalMs - a[1].totalMs)
      .slice(0, 8)
      .map(([what, agg]) => ({ what, count: agg.count, totalMs: Math.round(agg.totalMs) }))
  }
  return report
}

/** Where one long animation frame spent its time (Long Animation Frames API). */
export interface LongFrameParts {
  /** Script run by all attributed callbacks in the frame. */
  scriptMs: number
  /** Style and layout forced synchronously by those scripts (e.g. reading `scrollHeight`). */
  forcedLayoutMs: number
  /** Rendering at the end of the frame: rAF callbacks, style, layout, paint prep. */
  renderMs: number
  /** Style and layout alone within `renderMs`. */
  styleLayoutMs: number
  /** Attributed scripts, e.g. `event-listener TEXTAREA.oninput → onInput (Chat.vue)`. */
  scripts: Array<{ what: string; ms: number }>
}

/**
 * A burst of long animation frames (≥50 ms from input or task start to paint).
 * Unlike long tasks, these include the rendering work at the end of the frame,
 * and split script time from style and layout, so lag that Vue render timing
 * can't see (layout of a large page, a forced reflow) is attributed.
 */
export function longFrameReport(
  samples: ReadonlyArray<LongTaskSample & { parts: LongFrameParts }>,
  context: Record<string, unknown>,
  ctx: DiagContext
): DiagReport {
  const split = { scriptMs: 0, forcedLayoutMs: 0, renderMs: 0, styleLayoutMs: 0 }
  const byScript = new Map<string, { count: number; totalMs: number }>()
  for (const { parts } of samples) {
    split.scriptMs += parts.scriptMs
    split.forcedLayoutMs += parts.forcedLayoutMs
    split.renderMs += parts.renderMs
    split.styleLayoutMs += parts.styleLayoutMs
    for (const s of parts.scripts) {
      const agg = byScript.get(s.what) ?? { count: 0, totalMs: 0 }
      agg.count += 1
      agg.totalMs += s.ms
      byScript.set(s.what, agg)
    }
  }
  const report = burstReport('perf:frame', 'long frame', samples, context, ctx)
  report.data = {
    ...report.data,
    split: Object.fromEntries(Object.entries(split).map(([k, v]) => [k, Math.round(v)])),
    byScript: [...byScript.entries()]
      .sort((a, b) => b[1].totalMs - a[1].totalMs)
      .slice(0, 8)
      .map(([what, agg]) => ({ what, count: agg.count, totalMs: Math.round(agg.totalMs) }))
  }
  return report
}

export function dockHealthReport(
  reason: string,
  before: DockHealthCounts | null,
  after: DockHealthCounts,
  ctx: DiagContext
): DiagReport {
  const assessment = assessDockHealth(before, after)
  return {
    level: assessment.healthy ? 'info' : 'error',
    tag: 'dock:health',
    msg: assessment.healthy
      ? `dock healthy after ${reason}`
      : `dock unhealthy after ${reason}: ${assessment.reasons.join('; ')}`,
    data: { reason, before, after, reasons: assessment.reasons },
    ...stamp(ctx)
  }
}
