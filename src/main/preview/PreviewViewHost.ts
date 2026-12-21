// Preview Mode — PreviewViewHost
import { recordDiagnostic } from '../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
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

const previewDrops = createRepeatCollapser(60_000)
function previewDrop(context: string, err?: unknown, data?: Record<string, unknown>): void {
  const { report, repeats } = previewDrops(context, Date.now())
  if (!report) return
  recordDiagnostic({
    level: 'debug',
    tag: 'preview:drop',
    msg: 'preview best-effort step failed',
    data: {
      context,
      ...data,
      ...(repeats ? { repeats } : {}),
      ...(err !== undefined ? { error: serializeError(err) } : {})
    }
  })
}

type Bounds = { x: number; y: number; width: number; height: number }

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

const RENDER_CRASH_LIMIT = 3
const RENDER_CRASH_WINDOW_MS = 30_000

const ERR_CONNECTION_REFUSED = -102

const ARM_ENABLE_TIMEOUT_MS = 3_000

const ERR_ABORTED = -3

function isAbortedLoad(err: unknown): boolean {
  const e = err as { errno?: number; code?: string; message?: string }
  return e?.errno === ERR_ABORTED || e?.code === 'ERR_ABORTED'
}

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

function boundedWait<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function safeOrigin(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

export interface PreviewKeyInputLike {
  key: string
  code?: string
  control: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

export function shouldForwardPreviewInput(input: PreviewKeyInputLike): boolean {
  const key = input.key.toLowerCase()
  const code = input.code ?? ''
  const primary = isPrimaryModifier(input) && !(isMac() ? input.control : input.meta)
  return (
    ((key === 'i' || code === 'KeyI') && primary && !input.alt && !input.shift) ||
    ((key === 'k' || code === 'KeyK') && primary && !input.alt && !input.shift) ||
    ((key === 'r' || code === 'KeyR') && primary && input.alt && !input.shift) ||
    ((key === '>' || key === '.' || code === 'Period') && primary && !input.alt && input.shift) ||
    ((key === 'backspace' || code === 'Backspace') && primary && !input.alt && input.shift) ||
    (key === 'escape' && !input.control && !input.alt && !input.meta)
  )
}

export function forwardedPreviewKeyCode(input: PreviewKeyInputLike): string {
  if (input.alt && input.code === 'KeyR') return 'r'
  if (input.shift && input.code === 'Period') return '.'
  return input.key
}

export class PreviewViewHost {
  private parentWindow: BrowserWindow | null = null

  private readonly armingViews = new WeakSet<WebContentsView>()

  constructor(private readonly events: PreviewSessionEvents) {}

  private isViewLive(record: InternalPreviewSessionRecord, view: WebContentsView): boolean {
    return record.view === view && !view.webContents.isDestroyed()
  }

  attachWindow(window: BrowserWindow): void {
    this.parentWindow = window
  }

  applyBounds(record: InternalPreviewSessionRecord, bounds: Bounds): void {
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      view.setBounds(this.toWindowBounds(bounds))
    } catch (err) {
      previewDrop('PreviewViewHost.ts:toWindowBounds', err)
    }
  }

  applyVisible(record: InternalPreviewSessionRecord, visible: boolean): void {
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      view.setVisible(visible)
    } catch (err) {
      previewDrop('PreviewViewHost.ts:setVisible', err)
    }
  }

  setZoom(record: InternalPreviewSessionRecord, factor: number): void {
    const next = clampPreviewZoom(factor)
    const changed = Math.abs(next - record.session.zoomFactor) > 0.001
    record.session.zoomFactor = next
    this.applyZoom(record)
    if (changed) this.events.emitChanged(record.session)
  }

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

  reapplyBounds(records: Iterable<InternalPreviewSessionRecord>): void {
    for (const record of records) {
      const view = record.view
      if (!view || !record.lastBounds || view.webContents.isDestroyed()) continue
      try {
        view.setBounds(this.toWindowBounds(record.lastBounds))
      } catch (err) {
        previewDrop('PreviewViewHost.ts:toWindowBounds', err)
      }
    }
  }

  private applyZoom(record: InternalPreviewSessionRecord): void {
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      if (Math.abs(view.webContents.getZoomFactor() - record.session.zoomFactor) > 0.001) {
        view.webContents.setZoomFactor(record.session.zoomFactor)
      }
    } catch (err) {
      previewDrop('PreviewViewHost.ts:setZoomFactor', err)
    }
  }

  async mount(record: InternalPreviewSessionRecord, url: string): Promise<void> {
    if (!this.parentWindow || this.parentWindow.isDestroyed()) {
      throw new Error('parent BrowserWindow is not attached or has been destroyed')
    }
    if (record.view) {
      this.dispose(record)
    }

    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,

        backgroundThrottling: true,

        ...(record.partition ? { partition: record.partition } : {})
      }
    })

    view.setBackgroundColor(currentWindowChrome().view)
    record.view = view

    try {
      this.parentWindow.contentView.addChildView(view)
    } catch (err) {
      record.view = null
      throw new Error(`addChildView failed: ${(err as Error).message}`)
    }

    try {
      await this.wireSessionView(record, view, url)
    } catch (err) {
      if (record.view === view) this.dispose(record)
      throw err
    }
  }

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

  private placeInitial(record: InternalPreviewSessionRecord, view: WebContentsView): void {
    const initialBounds = record.lastBounds ?? { x: 0, y: 0, width: 0, height: 0 }
    try {
      view.setBounds(this.toWindowBounds(initialBounds))
      view.setVisible(record.lastVisible)
    } catch (err) {
      previewDrop('PreviewViewHost.ts:setVisible', err)
    }
  }

  private forwardShortcuts(record: InternalPreviewSessionRecord, view: WebContentsView): void {
    view.webContents.on('before-input-event', (event, input) => {
      if (!this.isViewLive(record, view)) return
      if (input.type !== 'keyDown') return
      const pw = this.parentWindow
      if (!pw || pw.isDestroyed()) return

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
    view.webContents.on('zoom-changed', (_event, direction) => {
      if (!this.isViewLive(record, view)) return
      const next = stepPreviewZoom(record.session.zoomFactor, direction)
      setImmediate(() => {
        if (!this.isViewLive(record, view)) return
        this.setZoom(record, next)
      })
    })

    view.webContents.on('did-navigate', (_event, navigatedUrl) => {
      if (!this.isViewLive(record, view)) return
      this.applyZoom(record)
      if (navigatedUrl === 'about:blank' && record.session.status !== 'ready') return
      this.emitNavigated(record, view, navigatedUrl)
    })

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
    view.webContents.debugger.on('message', (_event, method: string, params: unknown) => {
      if (!this.isViewLive(record, view)) return
      for (const listener of record.cdpListeners) {
        try {
          listener(method, params)
        } catch (err) {
          recordDiagnostic({
            level: 'warn',
            tag: 'preview:lifecycle',
            msg: 'a CDP listener threw',
            data: { sessionId: record.session.id, method, error: serializeError(err) }
          })
        }
      }
    })

    view.webContents.debugger.on('detach', (_event, reason: string) => {
      if (record.view !== view) return
      recordDiagnostic({
        level: 'warn',
        tag: 'preview:lifecycle',
        msg: 'CDP debugger detached',
        data: { sessionId: record.session.id, reason }
      })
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
    if (view.webContents.isDestroyed()) {
      throw new Error('webContents was destroyed before debugger.attach')
    }

    await view.webContents.loadURL('about:blank').catch((err) => {
      previewDrop('PreviewViewHost.ts:Error', err)
      return undefined
    })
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

      await waitForReplacementLoad(view.webContents, PREVIEW_NAV_TIMEOUT_MS)
    }
    if (!this.isViewLive(record, view)) {
      throw new Error('webContents was destroyed during loadURL')
    }

    const history = view.webContents.navigationHistory
    if (history?.canGoBack()) {
      history.clear()
      this.emitNavigated(record, view, view.webContents.getURL() || url)
    }
    this.applyZoom(record)
  }

  private watchPageHealth(
    record: InternalPreviewSessionRecord,
    view: WebContentsView,
    url: string
  ): void {
    view.webContents.on('render-process-gone', (_event, details) => {
      if (!this.isViewLive(record, view)) return
      if (record.session.status !== 'ready') return

      recordDiagnostic({
        level: 'warn',
        tag: 'preview:lifecycle',
        msg: 'renderer process gone',
        data: {
          sessionId: record.session.id,
          reason: details.reason,
          exitCode: details.exitCode
        }
      })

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

      if (record.session.url) {
        view.webContents.loadURL(record.session.url).catch((err) => {
          previewDrop('PreviewViewHost.ts:render-process-gone reload', err, {
            sessionId: record.session.id
          })
        })
      }
    })

    view.webContents.on('unresponsive', () => {
      recordDiagnostic({
        level: 'warn',
        tag: 'preview:lifecycle',
        msg: 'page became unresponsive',
        data: { sessionId: record.session.id }
      })
    })
    view.webContents.on('responsive', () => {
      recordDiagnostic({
        level: 'info',
        tag: 'preview:lifecycle',
        msg: 'page responsive again',
        data: { sessionId: record.session.id }
      })
    })

    view.webContents.on('did-finish-load', () => {
      if (!this.isViewLive(record, view)) return
      this.applyZoom(record)
      if (record.session.status !== 'ready') return

      if (!view.webContents.debugger.isAttached() && !this.armingViews.has(view)) {
        this.armDebugger(record, view, false).then(
          () => {
            if (this.isViewLive(record, view)) this.events.emitChanged(record.session)
          },
          (err) => {
            if (!this.isViewLive(record, view)) return
            recordDiagnostic({
              level: 'warn',
              tag: 'preview:lifecycle',
              msg: 'debugger re-attach failed',
              data: { sessionId: record.session.id, error: serializeError(err) }
            })
            record.session.debuggerAttached = false
            this.events.emitChanged(record.session)
          }
        )
      }
      void captureRetentionScreenshot(record)
    })

    const serverOrigin = safeOrigin(url)
    view.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!this.isViewLive(record, view)) return
        if (record.session.status !== 'ready') return
        if (errorCode !== ERR_ABORTED) {
          recordDiagnostic({
            level: 'warn',
            tag: 'preview:lifecycle',
            msg: 'main-frame load failed',
            data: {
              sessionId: record.session.id,
              errorCode,
              errorDescription,
              origin: safeOrigin(validatedURL),
              isMainFrame
            }
          })
        }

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
          previewDrop('PreviewViewHost.ts:re-enable-domain', err, {
            sessionId: record.session.id,
            domain
          })
        }
      }
      if (!this.isViewLive(record, view) || !view.webContents.debugger.isAttached()) {
        if (freshView) throw new Error('webContents was destroyed during debugger arm')
        return
      }

      if (freshView) record.viewportOverride = null
      if (record.viewportOverride) {
        try {
          await view.webContents.debugger.sendCommand(
            'Emulation.setDeviceMetricsOverride',
            record.viewportOverride
          )
        } catch (err) {
          previewDrop('PreviewViewHost.ts:re-apply-viewport', err, {
            sessionId: record.session.id
          })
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

      record.pendingEnables = []
      try {
        this.events.emit('session:debugger-attached', event)
      } finally {
        const pending = record.pendingEnables
        record.pendingEnables = null

        await boundedWait(Promise.all(pending), ARM_ENABLE_TIMEOUT_MS, 'domain enables').catch(
          (err) =>
            previewDrop('PreviewViewHost.ts:domain-enables', err, { sessionId: record.session.id })
        )
      }
    } finally {
      this.armingViews.delete(view)
    }
  }

  dispose(record: InternalPreviewSessionRecord): void {
    const view = record.view
    if (!view) return
    record.view = null

    try {
      if (!view.webContents.isDestroyed() && view.webContents.debugger.isAttached()) {
        view.webContents.debugger.detach()
      }
    } catch (err) {
      previewDrop('PreviewViewHost.ts:detach', err)
    }

    try {
      if (this.parentWindow && !this.parentWindow.isDestroyed()) {
        this.parentWindow.contentView.removeChildView(view)
      }
    } catch (err) {
      previewDrop('PreviewViewHost.ts:removeChildView', err)
    }

    try {
      if (!view.webContents.isDestroyed()) {
        view.webContents.close()
      }
    } catch (err) {
      previewDrop('PreviewViewHost.ts:close', err)
    }

    record.session.debuggerAttached = false

    this.events.emit('session:view-disposed', { sessionId: record.session.id })
  }
}
