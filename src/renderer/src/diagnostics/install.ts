// =============================================================================
// diagnostics/install — renderer half of the crash / reload diagnostics.
// =============================================================================
// Installed once per document from main.ts, before `app.mount`. It:
//   - reports Vue errors (and, in dev, Vue warnings) with the component name
//   - reports window `error` / `unhandledrejection`
//   - reports every Vite HMR update, full reload, ws drop and compile error
//   - after each HMR update, probes the DOM to say whether the dock survived
//   - exposes `window.__kleronDiag` for manual poking from DevTools
//
// Transport is `window.electron.ipcRenderer.send`, and a send to an
// unregistered channel is dropped rather than thrown, so the renderer never
// fails because of logging. The one preload addition is `window.api.
// diagnosticsEnabled` — main resolves `diagnostics.mode` against
// `app.isPackaged` (the renderer has no way to read that itself) and hands
// over the boolean synchronously at preload init; it gates the dock health
// probe and its auto-reload below.
//
// Deliberately imports nothing from stores or components. Anything imported
// here joins main.ts's HMR chain, and main.ts cannot accept updates, so every
// edit to that import would become a full page reload.
// =============================================================================

import type { App, ComponentPublicInstance } from 'vue'
import type { ElectronAPI } from '@electron-toolkit/preload'
import {
  DIAG_CHANNELS,
  DIAG_CONSOLE_PREFIX,
  serializeError,
  type DiagDump,
  type DiagReport
} from '@shared/diagnostics'
import {
  decideAutoReload,
  dockHealthReport,
  fullReloadReport,
  hmrUpdateReport,
  rejectionReport,
  viteErrorReport,
  vueErrorReport,
  vueWarnReport,
  windowErrorReport,
  type DiagContext,
  type DockHealthCounts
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
  warned: new Set<string>()
}

function ctx(): DiagContext {
  return { epoch: state.epoch, hmr: state.hmr }
}

function ipc(): ElectronAPI['ipcRenderer'] | undefined {
  return (window as { electron?: ElectronAPI }).electron?.ipcRenderer
}

/**
 * Resolved `diagnostics.mode` from main (see mainDiagnostics.ts's
 * `resolveDiagnosticsConfig`). Defaults to enabled when the bridge is
 * unavailable (e.g. a test environment) so existing behavior doesn't
 * silently change there.
 */
function diagnosticsEnabled(): boolean {
  return (window as { api?: { diagnosticsEnabled?: boolean } }).api?.diagnosticsEnabled ?? true
}

function remember(report: DiagReport): void {
  state.ring.push(report)
  if (state.ring.length > LOCAL_RING) state.ring.splice(0, state.ring.length - LOCAL_RING)
}

function send(report: DiagReport): void {
  remember(report)
  try {
    ipc()?.send(DIAG_CHANNELS.REPORT, report)
  } catch {
    // never let logging throw into the caller
  }
}

/** Only for the entry immediately before the document goes away. */
function sendSync(report: DiagReport): void {
  remember(report)
  try {
    ipc()?.sendSync(DIAG_CHANNELS.REPORT_SYNC, report)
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
    bodyTextChars: document.body?.innerText?.length ?? 0
  }
  if (state.probes.size > 0) {
    const probes: Record<string, unknown> = {}
    for (const [name, probe] of state.probes) {
      try {
        probes[name] = probe()
      } catch (err) {
        probes[name] = { probeError: serializeError(err).message }
      }
    }
    counts.probes = probes
  }
  return counts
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

function installGlobals(kind: 'app' | 'popout'): void {
  if (state.globalsInstalled) return
  state.globalsInstalled = true

  window.addEventListener('error', (ev) => send(windowErrorReport(ev, ctx())))
  window.addEventListener('unhandledrejection', (ev) => send(rejectionReport(ev.reason, ctx())))
  window.addEventListener('pagehide', () =>
    sendSync({ level: 'info', tag: 'page:unload', msg: kind, ...ctx() })
  )

  const hot = import.meta.hot
  if (hot) {
    hot.on('vite:beforeUpdate', (payload) => {
      state.hmr += 1
      if (kind === 'app') state.beforeCounts = collectDockCounts()
      send(hmrUpdateReport(payload, ctx()))
    })
    hot.on('vite:afterUpdate', () => {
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
      const api = ipc()
      if (!api) throw new Error('ipcRenderer unavailable')
      return (await api.invoke(DIAG_CHANNELS.DUMP, limit)) as DiagDump
    },
    logPath: async () => {
      const api = ipc()
      if (!api) throw new Error('ipcRenderer unavailable')
      return (await api.invoke(DIAG_CHANNELS.LOG_PATH)) as string
    },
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
}

export function installRendererDiagnostics(app: App, opts: { kind: 'app' | 'popout' }): void {
  installGlobals(opts.kind)

  app.config.errorHandler = (err, instance, info) => {
    const name = componentName(instance)
    // Vue stops printing once a handler is set; keep DevTools useful. The
    // prefix tells the main-side console forwarder this is already reported.
    console.error(`${DIAG_CONSOLE_PREFIX} vue error in <${name ?? '?'}> during ${info}:`, err)
    send(vueErrorReport(err, info, name, ctx()))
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
