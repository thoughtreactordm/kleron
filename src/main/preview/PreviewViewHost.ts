// =============================================================================
// Preview Mode — PreviewViewHost
// =============================================================================
// Owns each preview session's embedded WebContentsView: mount into the parent
// window, the listeners wired onto it, the CDP debugger arm, bounds /
// visibility / zoom, and the strict detach → removeChildView → close teardown.
// PreviewSessionManager holds one and routes the surface calls through it;
// PreviewServerLifecycle mounts and disposes through it.
// =============================================================================

import { isMac, isPrimaryModifier } from '@shared/platform'
import { BrowserWindow, WebContentsView } from 'electron'
import { currentWindowChrome } from '../window/windowTheme'
import { clampPreviewZoom, stepPreviewZoom } from '@shared/preview/preview'
import { captureRetentionScreenshot } from './previewRetention'
import {
  PREVIEW_NAV_TIMEOUT_MS,
  type DebuggerAttachedEvent,
  type InternalPreviewSessionRecord,
  type PreviewSessionEvents
} from './previewSessionRecord'

type Bounds = { x: number; y: number; width: number; height: number }

/**
 * Browser-conventional zoom keys, matched on the physical key (`input.code`)
 * so macOS Option-modified characters (Option+= → "≠") and numpad keys resolve
 * the same way as the main-row keys.
 */
function zoomKeyFromCode(code: string): 'in' | 'out' | 'reset' | null {
  switch (code) {
    case 'Equal':
    case 'NumpadAdd':
      return 'in'
    case 'Minus':
    case 'NumpadSubtract':
      return 'out'
    case 'Digit0':
    case 'Numpad0':
      return 'reset'
    default:
      return null
  }
}

/** Renderer crashes inside the window that mark the session crashed (C8). */
const RENDER_CRASH_LIMIT = 3
const RENDER_CRASH_WINDOW_MS = 30_000
/** Chromium's net::ERR_CONNECTION_REFUSED: nothing is listening at the address. */
const ERR_CONNECTION_REFUSED = -102
/** Cap on each CDP domain enable while arming a debugger; the mount must not hang on one. */
const ARM_ENABLE_TIMEOUT_MS = 3_000

/** Chromium's net::ERR_ABORTED: the load was replaced by another navigation. */
const ERR_ABORTED = -3

/** True when `loadURL` rejected because another navigation replaced it. */
function isAbortedLoad(err: unknown): boolean {
  const e = err as { errno?: number; code?: string; message?: string }
  return e?.errno === ERR_ABORTED || e?.code === 'ERR_ABORTED'
}

/**
 * After an aborted first load, wait for the navigation that replaced it.
 * Resolves when it finishes, or after `timeoutMs` (a slow page is still a
 * page). Rejects, in `loadURL`'s wording, if it fails on the main frame or if
 * the webContents is destroyed mid-load.
 */
function waitForReplacementLoad(
  wc: WebContentsView['webContents'],
  timeoutMs: number
): Promise<void> {
  if (wc.isDestroyed()) return Promise.reject(new Error('webContents destroyed during load'))
  if (!wc.isLoading()) return Promise.resolve()
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (err?: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!wc.isDestroyed()) {
        wc.off('did-finish-load', onFinish)
        wc.off('did-fail-load', onFail)
        wc.off('destroyed', onDestroyed)
      }
      if (err) reject(err)
      else resolve()
    }
    const onFinish = (): void => done()
    const onDestroyed = (): void => done(new Error('webContents destroyed during load'))
    const onFail = (
      _event: unknown,
      errorCode: number,
      errorDescription: string,
      validatedURL: string,
      isMainFrame: boolean
    ): void => {
      // Yet another replacement (a second reload) keeps us waiting.
      if (!isMainFrame || errorCode === ERR_ABORTED) return
      done(
        new Error(`loadURL failed: ${errorDescription} (${errorCode}) loading '${validatedURL}'`)
      )
    }
    const timer = setTimeout(() => done(), timeoutMs)
    wc.on('did-finish-load', onFinish)
    wc.on('did-fail-load', onFail)
    wc.once('destroyed', onDestroyed)
  })
}

/** Reject with `${what} timed out` if `promise` hasn't settled within `ms`. */
function boundedWait<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** The origin of `url`, or null when it doesn't parse. */
function safeOrigin(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    // unparseable URL: the caller treats null as "no origin"
    return null
  }
}

/** Minimal Electron `Input` shape needed to decide whether to forward to the renderer. */
export interface PreviewKeyInputLike {
  key: string
  code?: string
  control: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

/**
 * Decide whether a keydown inside an embedded preview `WebContentsView` should
 * be forwarded to the parent renderer so Kleron's capture-phase shortcuts fire.
 * Uses the platform primary modifier (`Cmd` on macOS, `Ctrl` on Win/Linux) and
 * checks `input.code` so macOS Option dead keys (`Option+R` → `®`) still forward.
 */
export function shouldForwardPreviewInput(input: PreviewKeyInputLike): boolean {
  const key = input.key.toLowerCase()
  const code = input.code ?? ''
  const primary = isPrimaryModifier(input) && !(isMac() ? input.control : input.meta)
  return (
    // Mod+I — chat run / palette
    ((key === 'i' || code === 'KeyI') && primary && !input.alt && !input.shift) ||
    // Mod+K — chord leader (Mod+K Mod+P, Mod+K Mod+O, etc.)
    ((key === 'k' || code === 'KeyK') && primary && !input.alt && !input.shift) ||
    // Mod+Alt+R — preview reload
    ((key === 'r' || code === 'KeyR') && primary && input.alt && !input.shift) ||
    // Mod+Shift+. — pin selection as context card
    ((key === '>' || key === '.' || code === 'Period') && primary && !input.alt && input.shift) ||
    // Mod+Shift+Backspace — dismiss all context cards
    ((key === 'backspace' || code === 'Backspace') && primary && !input.alt && input.shift) ||
    // Escape — exit picker / dismiss diff modal
    (key === 'escape' && !input.control && !input.alt && !input.meta)
  )
}

/** Key code sent to `webContents.sendInputEvent` so macOS Option-rewritten keys still match. */
export function forwardedPreviewKeyCode(input: PreviewKeyInputLike): string {
  if (input.alt && input.code === 'KeyR') return 'r'
  if (input.shift && input.code === 'Period') return '.'
  return input.key
}

export class PreviewViewHost {
  /**
   * Parent window the embedded `WebContentsView`s attach into. Injected from
   * src/main/index.ts after the main `BrowserWindow` is created. Null until
   * then, in which case mount calls fail loudly so we never silently lose a
   * preview into the void.
   */
  private parentWindow: BrowserWindow | null = null
  /** Views currently running `armDebugger`, to prevent concurrent attach races. */
  private readonly armingViews = new WeakSet<WebContentsView>()

  constructor(private readonly events: PreviewSessionEvents) {}

  private isViewLive(record: InternalPreviewSessionRecord, view: WebContentsView): boolean {
    return record.view === view && !view.webContents.isDestroyed()
  }

  attachWindow(window: BrowserWindow): void {
    this.parentWindow = window
  }

  /** Push the renderer's latest rect onto the record's mounted view, if any. */
  applyBounds(record: InternalPreviewSessionRecord, bounds: Bounds): void {
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      view.setBounds(this.toWindowBounds(bounds))
    } catch {
      // setBounds throws if the view has been removed mid-call. Safe to swallow —
      // the next setBounds (or session teardown) will reconcile state.
    }
  }

  /** Show / hide the record's mounted view, if any. */
  applyVisible(record: InternalPreviewSessionRecord, visible: boolean): void {
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      view.setVisible(visible)
    } catch {
      // Same rationale as applyBounds — never throw past the IPC boundary.
    }
  }

  /** Clamp and store the record's zoom, push it onto the view, and announce a change. */
  setZoom(record: InternalPreviewSessionRecord, factor: number): void {
    const next = clampPreviewZoom(factor)
    const changed = Math.abs(next - record.session.zoomFactor) > 0.001
    record.session.zoomFactor = next
    this.applyZoom(record)
    if (changed) this.events.emitChanged(record.session)
  }

  /**
   * Renderer CSS px → window DIP, which is what `setBounds` takes.
   *
   * The renderer measures in CSS px, and the app's UI scale is the host
   * window's page zoom, so one CSS px is `zoomFactor` DIP. (Never
   * `devicePixelRatio`: DIP are already device-independent — see WS9-2.)
   * Rounded because Electron's setBounds requires integers.
   */
  private toWindowBounds(bounds: Bounds): Bounds {
    const host = this.parentWindow
    const zoom = host && !host.isDestroyed() ? host.webContents.getZoomFactor() : 1
    return {
      x: Math.round(bounds.x * zoom),
      y: Math.round(bounds.y * zoom),
      width: Math.round(bounds.width * zoom),
      height: Math.round(bounds.height * zoom)
    }
  }

  /**
   * Re-place every mounted view from its last reported rect. Called when the
   * host zoom changes: a panel whose CSS-px rect did not move still has new
   * window coordinates, and the renderer dedupes unchanged rects.
   */
  reapplyBounds(records: Iterable<InternalPreviewSessionRecord>): void {
    for (const record of records) {
      const view = record.view
      if (!view || !record.lastBounds || view.webContents.isDestroyed()) continue
      try {
        view.setBounds(this.toWindowBounds(record.lastBounds))
      } catch {
        // Removed mid-call; the next setBounds reconciles.
      }
    }
  }

  /** Push the record's zoom factor onto the mounted view, if any. */
  private applyZoom(record: InternalPreviewSessionRecord): void {
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      if (Math.abs(view.webContents.getZoomFactor() - record.session.zoomFactor) > 0.001) {
        view.webContents.setZoomFactor(record.session.zoomFactor)
      }
    } catch {
      // View torn down mid-call — the next mount re-applies from the record.
    }
  }

  /**
   * Create a `WebContentsView`, mount it into the parent window's contentView
   * tree, load the dev-server URL, and attach the Chrome DevTools Protocol
   * debugger at version 1.3. Called from the URL-detected callback in
   * start(); never called directly from the IPC layer.
   *
   * Security boundary (charter §5.3, WS-A §Risks): the preview hosts the
   * user's untrusted dev server. `sandbox: true`, `contextIsolation: true`,
   * and **no preload** so the page cannot reach into Kleron's preload
   * bridge. CDP commands originate from main, never from the preview's
   * page context.
   *
   * Teardown (detach → removeChildView → close) lives in dispose(). A mount
   * that fails part-way disposes its own view before rethrowing.
   */
  async mount(record: InternalPreviewSessionRecord, url: string): Promise<void> {
    if (!this.parentWindow || this.parentWindow.isDestroyed()) {
      throw new Error('parent BrowserWindow is not attached or has been destroyed')
    }
    if (record.view) {
      // Defensive: a previous mount somehow survived. Tear it down before
      // creating a new one so we never leak a debugger session.
      this.dispose(record)
    }

    const view = new WebContentsView({
      webPreferences: {
        // The preview is the user's untrusted dev server. Sandbox + isolation on.
        // No preload — see security note above.
        sandbox: true,
        contextIsolation: true,
        // Deliberate (WS18-11 F5): a hidden preview (CODE tab, collapsed slot)
        // is throttled like a background tab, so the user's app stops burning
        // rAF and timer CPU while nobody can see it. The cost is a possible
        // first-frame delay on re-show. Re-measure before flipping this off.
        backgroundThrottling: true,
        // Static sessions (WS14-4) mount on a dedicated partition (e.g.
        // `artifact:<id>`) so cookies / storage never leak into the app's
        // default session. Dev-server sessions leave this undefined and use the
        // default session. The caller registers protocol handlers + network
        // policy on `session.fromPartition(partition)` before start().
        ...(record.partition ? { partition: record.partition } : {})
      }
    })
    // Paint the panel surface so page reloads (HMR full-reload) don't flash
    // white through to the "Starting preview…" fallback.
    view.setBackgroundColor(currentWindowChrome().view)
    record.view = view

    try {
      this.parentWindow.contentView.addChildView(view)
    } catch (err) {
      // If addChildView fails the view is orphaned. Drop the reference so
      // failSession doesn't try to detach a debugger that was never attached.
      record.view = null
      throw new Error(`addChildView failed: ${(err as Error).message}`)
    }

    // A mount that fails part-way must not leave its view attached (C3) —
    // unless a newer mount already replaced it.
    try {
      await this.wireSessionView(record, view, url)
    } catch (err) {
      if (record.view === view) this.dispose(record)
      throw err
    }
  }

  /**
   * The second half of a mount: listeners, debugger arm, first load. The order
   * is load-bearing — input, zoom and CDP listeners go on before the debugger
   * arm and first load; the page-health listeners after it.
   */
  private async wireSessionView(
    record: InternalPreviewSessionRecord,
    view: WebContentsView,
    url: string
  ): Promise<void> {
    this.placeInitial(record, view)
    this.forwardShortcuts(record, view)
    this.trackZoomAndNavigation(record, view)
    this.fanOutCdp(record, view)
    await this.firstLoad(record, view, url)
    if (!this.isViewLive(record, view)) {
      throw new Error('webContents was disposed during mount')
    }
    this.watchPageHealth(record, view, url)
  }

  /**
   * Apply bounds + visibility from whatever the renderer has already told us.
   * Falls back to a 0x0 hidden view so the embed never flashes onto the chrome
   * before the canvas region has measured itself.
   */
  private placeInitial(record: InternalPreviewSessionRecord, view: WebContentsView): void {
    const initialBounds = record.lastBounds ?? { x: 0, y: 0, width: 0, height: 0 }
    try {
      view.setBounds(this.toWindowBounds(initialBounds))
      view.setVisible(record.lastVisible)
    } catch {
      // Non-fatal — bounds may not yet be valid; renderer will push an update.
    }
  }

  private forwardShortcuts(record: InternalPreviewSessionRecord, view: WebContentsView): void {
    // --- Keyboard shortcut forwarding ---
    // The WebContentsView is a separate web contents that captures all keyboard
    // events when focused. Shortcuts (Ctrl+I for picker, Escape) must be
    // forwarded to the main renderer so capture-phase listeners can fire. We
    // intercept the key on the preview side, focus the parent renderer, and
    // re-inject the keystroke via `sendInputEvent` so it arrives as a real
    // KeyboardEvent that the renderer can match.
    view.webContents.on('before-input-event', (event, input) => {
      if (!this.isViewLive(record, view)) return
      if (input.type !== 'keyDown') return
      const pw = this.parentWindow
      if (!pw || pw.isDestroyed()) return

      // Zoom keys — Ctrl/Cmd + = / - / 0 (Alt variants included so the
      // preview.zoom* shortcuts work while the page has focus) act on THIS
      // view. Handled here, not forwarded, so the default Electron menu's zoom
      // roles never reach the page and the session record stays authoritative.
      if (isPrimaryModifier(input)) {
        const zoomKey = zoomKeyFromCode(input.code)
        if (zoomKey) {
          event.preventDefault()
          const current = record.session.zoomFactor
          this.setZoom(record, zoomKey === 'reset' ? 1 : stepPreviewZoom(current, zoomKey))
          return
        }
      }

      if (shouldForwardPreviewInput(input)) {
        event.preventDefault()
        pw.webContents.focus()
        pw.webContents.sendInputEvent({
          type: 'keyDown',
          keyCode: forwardedPreviewKeyCode(input),
          modifiers: [
            ...(input.control ? (['control'] as const) : []),
            ...(input.shift ? (['shift'] as const) : []),
            ...(input.alt ? (['alt'] as const) : []),
            ...(input.meta ? (['meta'] as const) : [])
          ]
        })
      }
    })
  }

  private trackZoomAndNavigation(
    record: InternalPreviewSessionRecord,
    view: WebContentsView
  ): void {
    // --- Zoom ---
    // Ctrl+wheel: Electron surfaces the gesture as `zoom-changed` instead of
    // zooming. Step our ladder and apply on the next tick so the result lands
    // after anything Chromium might do with the same wheel event.
    view.webContents.on('zoom-changed', (_event, direction) => {
      if (!this.isViewLive(record, view)) return
      const next = stepPreviewZoom(record.session.zoomFactor, direction)
      setImmediate(() => {
        if (!this.isViewLive(record, view)) return
        this.setZoom(record, next)
      })
    })
    // Every committed navigation (HMR full reload, in-app links, agent
    // navigate) restores Chromium's per-origin zoom — re-assert ours. It also
    // replaces the document, so node-scoped state (the picker) must reset.
    view.webContents.on('did-navigate', (_event, navigatedUrl) => {
      if (!this.isViewLive(record, view)) return
      this.applyZoom(record)
      if (navigatedUrl === 'about:blank' && record.session.status !== 'ready') return
      this.emitNavigated(record, view, navigatedUrl)
    })
    // SPA / History-API navigations (pushState, replaceState, hashchange,
    // in-page back/forward) do not fire `did-navigate`. Forward main-frame
    // in-page navigations through the same `session:navigated` path so the
    // URL bar, history buttons, and main's session.url stay in sync.
    view.webContents.on('did-navigate-in-page', (_event, navigatedUrl, isMainFrame) => {
      if (!isMainFrame || !this.isViewLive(record, view)) return
      this.emitNavigated(record, view, navigatedUrl)
    })
  }

  private emitNavigated(
    record: InternalPreviewSessionRecord,
    view: WebContentsView,
    navigatedUrl: string
  ): void {
    if (navigatedUrl) {
      record.session.url = navigatedUrl
    }
    const history = view.webContents.navigationHistory
    this.events.emit('session:navigated', {
      sessionId: record.session.id,
      url: navigatedUrl,
      canGoBack: history?.canGoBack() ?? false,
      canGoForward: history?.canGoForward() ?? false
    })
  }

  private fanOutCdp(record: InternalPreviewSessionRecord, view: WebContentsView): void {
    // --- CDP plumbing ---
    // One fan-out per view into the session's listener set, so subscriptions
    // outlive this view and any re-attach (see onCdpEvent).
    view.webContents.debugger.on('message', (_event, method: string, params: unknown) => {
      if (!this.isViewLive(record, view)) return
      for (const listener of record.cdpListeners) {
        try {
          listener(method, params)
        } catch (err) {
          console.warn(
            `[PreviewSession ${record.session.id}] CDP listener threw on ${method}:`,
            err
          )
        }
      }
    })
    // Logged so we learn whether Electron really detaches on reload/HMR
    // (WS18-10 E1). did-finish-load re-attaches and re-arms either way.
    view.webContents.debugger.on('detach', (_event, reason: string) => {
      if (record.view !== view) return // our own disposeView
      console.warn(`[PreviewSession ${record.session.id}] CDP debugger detached: ${reason}`)
      if (record.session.debuggerAttached) {
        record.session.debuggerAttached = false
        this.events.emitChanged(record.session)
      }
    })
  }

  private async firstLoad(
    record: InternalPreviewSessionRecord,
    view: WebContentsView,
    url: string
  ): Promise<void> {
    // Attach and arm BEFORE the first load so first-document console and
    // network events are captured (D10 / E10). Re-check isDestroyed: the
    // parent window may have closed between URL detection and now.
    if (view.webContents.isDestroyed()) {
      throw new Error('webContents was destroyed before debugger.attach')
    }
    // A never-navigated webContents has no document, and CDP domain enables
    // sent to it never answer, so the mount would wait on them forever.
    // about:blank gives them a target; enabled domains carry over to the
    // real navigation below.
    await view.webContents.loadURL('about:blank').catch(() => undefined) // blank load only gives CDP a target; a failure surfaces on the real load
    if (!this.isViewLive(record, view)) {
      throw new Error('webContents was destroyed before debugger.attach')
    }
    try {
      await this.armDebugger(record, view, true)
    } catch (err) {
      throw new Error(`debugger.attach failed: ${(err as Error).message}`)
    }
    if (!this.isViewLive(record, view)) {
      throw new Error('webContents was destroyed before loadURL')
    }

    try {
      await view.webContents.loadURL(url)
    } catch (err) {
      if (!this.isViewLive(record, view)) {
        throw new Error('webContents was destroyed during loadURL')
      }
      if (!isAbortedLoad(err)) throw new Error(`loadURL failed: ${(err as Error).message}`)
      // The page replaced its own first load: Vite's dependency optimizer
      // reloads a cold page, and a client-side redirect does the same. That
      // navigation is still under way, so wait for it rather than fail.
      await waitForReplacementLoad(view.webContents, PREVIEW_NAV_TIMEOUT_MS)
    }
    if (!this.isViewLive(record, view)) {
      throw new Error('webContents was destroyed during loadURL')
    }
    // Prune the internal `about:blank` entry loaded before debugger.attach so
    // Back stays disabled on a freshly mounted page.
    const history = view.webContents.navigationHistory
    if (history?.canGoBack()) {
      history.clear()
      this.emitNavigated(record, view, view.webContents.getURL() || url)
    }
    this.applyZoom(record)
  }

  /** Crash recovery, responsiveness breadcrumbs, re-attach on reload, dead-server detection. */
  private watchPageHealth(
    record: InternalPreviewSessionRecord,
    view: WebContentsView,
    url: string
  ): void {
    // --- Renderer process crash handler ---
    // If the embedded page's renderer process crashes (bad JS from HMR, OOM,
    // GPU fault, etc.), the view goes blank while the session stays `ready`.
    // Reload the page to recover, up to the crash-loop cap.
    view.webContents.on('render-process-gone', (_event, details) => {
      if (!this.isViewLive(record, view)) return
      if (record.session.status !== 'ready') return

      console.warn(
        `[PreviewSession ${record.session.id}] renderer process gone: ${details.reason} (exit ${details.exitCode})`
      )
      // A page that crashes its renderer on every load would reload forever
      // (C8): stop after RENDER_CRASH_LIMIT crashes inside the window.
      const now = Date.now()
      record.renderCrashes = record.renderCrashes.filter((t) => now - t < RENDER_CRASH_WINDOW_MS)
      record.renderCrashes.push(now)
      if (record.renderCrashes.length >= RENDER_CRASH_LIMIT) {
        record.renderCrashes = []
        this.events.failSession(record, {
          reason: 'page-crashed',
          message:
            `The page crashed ${RENDER_CRASH_LIMIT} times in ${RENDER_CRASH_WINDOW_MS / 1000} s ` +
            `(last: ${details.reason}), so Kleron stopped reloading it. Fix the page, then restart the preview.`
        })
        return
      }
      // Attempt to recover by reloading the page. The dev server should
      // still be running (the PTY didn't exit), so a fresh load should work.
      if (record.session.url) {
        view.webContents.loadURL(record.session.url).catch(() => {
          // If reload also fails, the session is effectively dead. Let the
          // screenshot loop detect the issue and the user can restart.
        })
      }
    })

    // --- Unresponsive handler ---
    // The embedded page may become unresponsive during HMR (large module
    // graph update, infinite loop in user code). Log it so we have
    // diagnostic breadcrumbs.
    view.webContents.on('unresponsive', () => {
      console.warn(`[PreviewSession ${record.session.id}] page became unresponsive`)
    })
    view.webContents.on('responsive', () => {
      console.log(`[PreviewSession ${record.session.id}] page responsive again`)
    })

    // --- Page navigation / reload listeners ---
    // Vite HMR may trigger a full page reload (location.reload()) when it
    // can't hot-swap a module. Re-attach the CDP debugger if navigation
    // detaches it, and take a fresh retention screenshot on completion.
    view.webContents.on('did-finish-load', () => {
      if (!this.isViewLive(record, view)) return
      this.applyZoom(record)
      if (record.session.status !== 'ready') return

      // Re-attach the CDP debugger if it was dropped during navigation; the
      // arm re-enables every claimed domain so consumers keep receiving.
      if (!view.webContents.debugger.isAttached() && !this.armingViews.has(view)) {
        this.armDebugger(record, view, false).then(
          () => {
            if (this.isViewLive(record, view)) this.events.emitChanged(record.session)
          },
          (err) => {
            if (!this.isViewLive(record, view)) return
            console.warn(`[PreviewSession ${record.session.id}] debugger re-attach failed:`, err)
            record.session.debuggerAttached = false
            this.events.emitChanged(record.session)
          }
        )
      }
      void captureRetentionScreenshot(record)
    })

    // The server's own origin: a refused connection there means the server is
    // gone, while one on any other origin (a typo in the URL bar) does not.
    const serverOrigin = safeOrigin(url)
    view.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!this.isViewLive(record, view)) return
        if (record.session.status !== 'ready') return
        if (errorCode !== ERR_ABORTED) {
          console.warn(
            `[PreviewSession ${record.session.id}] did-fail-load: ${errorCode} ${errorDescription}`
          )
        }
        // After ready, a refused main-frame load on the server's origin means
        // the server died (or, for a manual URL, was stopped elsewhere) — mark
        // the session crashed rather than leave Chromium's error page up (G4).
        // Deferred so the view isn't torn down inside its own event.
        if (
          errorCode === ERR_CONNECTION_REFUSED &&
          isMainFrame &&
          serverOrigin !== null &&
          safeOrigin(validatedURL) === serverOrigin
        ) {
          setImmediate(() => {
            if (record.view !== view || record.session.status !== 'ready') return
            this.events.failSession(record, {
              reason: 'server-unreachable',
              message:
                `The server at ${serverOrigin} stopped answering (connection refused), so the ` +
                'preview was closed. Restart the preview, or start the server again.',
              ptyTail: record.run?.logTail()
            })
          })
        }
      }
    )
  }

  /**
   * Attach the debugger if needed, re-enable every claimed domain, bump the
   * epoch and tell consumers (`session:debugger-attached`), then wait for any
   * domains they enabled in response. Used by the first mount (before
   * `loadURL`) and by every re-attach. Throws if the attach fails.
   */
  private async armDebugger(
    record: InternalPreviewSessionRecord,
    view: WebContentsView,
    freshView: boolean
  ): Promise<void> {
    if (!this.isViewLive(record, view)) {
      if (freshView) throw new Error('webContents was destroyed before debugger.attach')
      return
    }
    if (this.armingViews.has(view)) return
    this.armingViews.add(view)
    try {
      if (!view.webContents.debugger.isAttached()) {
        view.webContents.debugger.attach('1.3')
      }
      if (!this.isViewLive(record, view)) {
        if (freshView) throw new Error('webContents was destroyed during debugger.attach')
        return
      }
      record.session.debuggerAttached = true
      record.debuggerEpoch += 1
      // Sequential, in claim order: CSS.enable needs DOM enabled first. Each
      // wait is bounded so one wedged enable can't strand the mount.
      for (const domain of record.domainRefs.domains()) {
        if (!this.isViewLive(record, view) || !view.webContents.debugger.isAttached()) {
          if (freshView) throw new Error('webContents was destroyed while enabling CDP domains')
          return
        }
        try {
          await boundedWait(
            view.webContents.debugger.sendCommand(`${domain}.enable`),
            ARM_ENABLE_TIMEOUT_MS,
            `${domain}.enable`
          )
        } catch (err) {
          console.warn(`[PreviewSession ${record.session.id}] re-enable ${domain} failed:`, err)
        }
      }
      if (!this.isViewLive(record, view) || !view.webContents.debugger.isAttached()) {
        if (freshView) throw new Error('webContents was destroyed during debugger arm')
        return
      }
      // A fresh view (start, restart, wake) is a new page: drop an agent's
      // emulation rather than surprise the user with a phone-sized page later.
      if (freshView) record.viewportOverride = null
      if (record.viewportOverride) {
        try {
          await view.webContents.debugger.sendCommand(
            'Emulation.setDeviceMetricsOverride',
            record.viewportOverride
          )
        } catch (err) {
          console.warn(`[PreviewSession ${record.session.id}] re-apply viewport failed:`, err)
        }
      }
      if (!this.isViewLive(record, view)) {
        if (freshView) throw new Error('webContents was destroyed before debugger-attached emit')
        return
      }
      const event: DebuggerAttachedEvent = {
        sessionId: record.session.id,
        epoch: record.debuggerEpoch,
        freshView
      }
      // Listeners claim domains synchronously; collect those enables and wait.
      record.pendingEnables = []
      try {
        this.events.emit('session:debugger-attached', event)
      } finally {
        const pending = record.pendingEnables
        record.pendingEnables = null
        // Each entry already swallows its own rejection; a timeout is logged
        // and the mount goes on to load the page.
        await boundedWait(Promise.all(pending), ARM_ENABLE_TIMEOUT_MS, 'domain enables').catch(
          (err) => console.warn(`[PreviewSession ${record.session.id}] ${(err as Error).message}`)
        )
      }
    } finally {
      this.armingViews.delete(view)
    }
  }

  /**
   * Teardown a session's `WebContentsView`. Follows the strict
   * detach → removeChildView → close ordering from WS-A §Lifecycle
   * invariants. Every step is `isDestroyed()`-guarded on both the parent
   * `BrowserWindow` and the child `WebContentsView` so partial teardown
   * states never throw past this method.
   */
  dispose(record: InternalPreviewSessionRecord): void {
    const view = record.view
    if (!view) return
    record.view = null

    // Step 1: Detach the CDP debugger. An attached debugger session can
    // prevent the WebContents from being released, which is the root cause
    // of the "Electron hangs on close" failure mode.
    try {
      if (!view.webContents.isDestroyed() && view.webContents.debugger.isAttached()) {
        view.webContents.debugger.detach()
      }
    } catch {
      // Detach failures are logged by Electron; do not let them halt teardown.
    }

    // Step 2: Remove the view from the parent window's contentView tree.
    // The parent may already be destroyed during app shutdown — that's fine,
    // Electron will GC the orphaned view once the main process exits as long
    // as the debugger was detached above.
    try {
      if (this.parentWindow && !this.parentWindow.isDestroyed()) {
        this.parentWindow.contentView.removeChildView(view)
      }
    } catch {
      // removeChildView throws if the view was never attached or the parent
      // is mid-destruction — safe to ignore.
    }

    // Step 3: Explicitly close the WebContents. Without this, Electron
    // sometimes keeps the renderer process alive past window close.
    try {
      if (!view.webContents.isDestroyed()) {
        view.webContents.close()
      }
    } catch {
      // close() throws on already-closed contents.
    }

    record.session.debuggerAttached = false
    // Per-document consumer state (in-flight requests) dies with the view.
    // Subscriptions and domain claims live on the record and re-arm on the
    // next mount.
    this.events.emit('session:view-disposed', { sessionId: record.session.id })
  }
}
