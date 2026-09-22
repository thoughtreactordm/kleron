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
