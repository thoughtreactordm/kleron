// =============================================================================
// Browser Micro-Recording Controller (WS66-5, BR8)
// =============================================================================
// Coordinates:
//   - In-page marquee region selection overlay (`microRecordingOverlay.ts`)
//   - 10/15 Hz single-flight drift-compensated frame capture (viewport or crop)
//   - InsightsBridge correlation (console errors, uncaught errors, failed HTTP)
//   - Pending frame buffer for the scrubber modal (JPEG + compact thumbnail)
//   - Selective keyframe commit to temp scratch dir + deterministic cleanup
// =============================================================================

import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { app, type NativeImage, type Rectangle } from 'electron'
import type {
  AnnotationOverlayTheme,
  BrowserAnnotationCorrelatedEvent,
  BrowserAnnotationFrame,
  BrowserAnnotationMicroRecordingItem,
  BrowserAnnotationRect
} from '@shared/preview/annotations'
import type { InsightBatchItem, InsightEvent, NetworkDetail } from '@shared/preview/insights'
import {
  MICRO_RECORDING_JPEG_QUALITY,
  MICRO_RECORDING_MAX_CONTACT_SHEET_BYTES,
  MICRO_RECORDING_MAX_CORRELATED_EVENTS,
  MICRO_RECORDING_MAX_WIDTH,
  MICRO_RECORDING_MIN_REGION_PX,
  MICRO_RECORDING_THUMB_QUALITY,
  MICRO_RECORDING_THUMB_WIDTH,
  RECORDING_ID_REGEX,
  clampMicroRecordingFps,
  clampMicroRecordingMaxSeconds,
  computeDipCropRect,
  normalizePinnedKeyframes,
  selectRecordingKeyframes,
  type CommitMicroRecordingRequest,
  type CommitMicroRecordingResponse,
  type MicroRecordingClip,
  type MicroRecordingFps,
  type MicroRecordingFrameData,
  type MicroRecordingScope,
  type MicroRecordingStopReason,
  type MicroRecordingViewportSize,
  type RecordingProgressEvent,
  type RecordingRegionCancelledEvent,
  type RecordingRegionSelectedEvent,
  type RecordingStoppedEvent,
  type StartMicroRecordingRequest,
  type StartMicroRecordingResponse
} from '@shared/preview/recording'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import type { InsightsBridge } from './InsightsBridge'
import type { PreviewSessionManager } from './PreviewSessionManager'
import { MICRO_RECORDING_OVERLAY_SCRIPT, RECORDING_BINDING_NAME } from './microRecordingOverlay'

const RECORDING_OWNER = 'micro-recording'
const PROGRESS_THROTTLE_MS = 200
const STALE_DIR_MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAX_STOP_CAPTURE_WAIT_MS = 500
const SUMMARY_MAX_LEN = 180

export interface MicroRecordingEventSink {
  onRegionSelected(event: RecordingRegionSelectedEvent): void
  onRegionCancelled(event: RecordingRegionCancelledEvent): void
  onProgress(event: RecordingProgressEvent): void
  onStopped(event: RecordingStoppedEvent): void
}

export interface MicroRecordingControllerManager {
  sendCommand<T = unknown>(sessionId: string, method: string, params?: object): Promise<T>
  enableDomain(sessionId: string, domain: string, owner: string): Promise<void>
  disableDomain?(sessionId: string, domain: string, owner: string): Promise<void>
  onCdpEvent(sessionId: string, listener: (method: string, params: unknown) => void): () => void
  getActiveViewMetrics(sessionId: string): {
    bounds: Rectangle
    visible: boolean
    tabId: string | null
    pageUrl: string | null
  } | null
  captureViewFrame(sessionId: string, dipRect?: Rectangle): Promise<NativeImage | null>
}

export interface MicroRecordingControllerDeps {
  manager: MicroRecordingControllerManager
  sink: MicroRecordingEventSink
  getInsightsBridge: () => Pick<InsightsBridge, 'subscribeRecording'> | null
  tempBaseDir?: string
  now?: () => number
  captureFrame?: (sessionId: string, dipRect?: Rectangle) => Promise<NativeImage | null>
}

interface CapturedFrame {
  frameIndex: number
  timestampMs: number
  width: number
  height: number
  jpeg: Buffer
  thumb: Buffer
}

interface ActiveRecording {
  recordingId: string
  sessionId: string
  tabId: string | null
  pageUrl: string | null
  scope: MicroRecordingScope
  cropRect?: BrowserAnnotationRect
  dipRect?: Rectangle
  fps: MicroRecordingFps
  maxSeconds: number
  startedAt: number
  timer: ReturnType<typeof setTimeout> | null
  inFlight: Promise<void> | null
  stopped: boolean
  frames: CapturedFrame[]
  collector: RecordingInsightsCollector
  unsubscribeInsights: (() => Promise<void>) | null
  lastProgressSentAt: number
  theme?: AnnotationOverlayTheme
}

interface PendingRecording {
  recordingId: string
  sessionId: string
  tabId: string | null
  pageUrl: string | null
  scope: MicroRecordingScope
  cropRect?: BrowserAnnotationRect
  fps: MicroRecordingFps
  durationMs: number
  startedAt: number
  frames: CapturedFrame[]
  correlatedEvents: BrowserAnnotationCorrelatedEvent[]
}

interface MarqueeSelectionState {
  unsubscribeCdp: () => void
}

interface BindingCalledParams {
  name?: string
  payload?: string
}

interface RawOverlayEvent {
  kind?: string
  rect?: BrowserAnnotationRect
  viewport?: MicroRecordingViewportSize
}

function safeRecordDiagnostic(
  level: 'info' | 'warn' | 'error',
  tag: string,
  msg: string,
  data?: Record<string, unknown>
): void {
  try {
    getDiagnosticsLog().record({ src: 'main', level, tag, msg, data })
  } catch {
    // Unit tests run without initializing the diagnostics log file.
  }
}

function truncateText(raw: string, max = SUMMARY_MAX_LEN): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= max) return collapsed
  return `${collapsed.slice(0, max - 1)}…`
}

function formatNetworkSummary(event: InsightEvent): string {
  const detail = event.detail
  if (detail.category !== 'network') return truncateText(event.summary)
  const reqLabel = `${detail.method} ${detail.url}`.trim()
  if (detail.failed) {
    const reason = detail.failureText ? `(failed) ${detail.failureText}` : event.summary
    return truncateText(`${reqLabel} — ${reason}`)
  }
  if (typeof detail.status === 'number') {
    return truncateText(`${reqLabel} — ${detail.status}`)
  }
  return truncateText(`${reqLabel} — ${event.summary}`)
}

// -----------------------------------------------------------------------------
// Pure Insights correlation collector (unit-tested independently)
// -----------------------------------------------------------------------------

export class RecordingInsightsCollector {
  private readonly startedAt: number
  private eventsById = new Map<string, InsightEvent>()
  private correlated = new Map<string, BrowserAnnotationCorrelatedEvent>()

  constructor(startedAt: number) {
    this.startedAt = startedAt
  }

  private relMs(epochMs: number): number {
    if (!Number.isFinite(epochMs)) return 0
    return Math.max(0, Math.round(epochMs - this.startedAt))
  }

  ingest(item: InsightBatchItem, nowMs: number): void {
    if (item.kind === 'event') {
      const ev = item.event
      this.eventsById.set(ev.id, ev)

      if (ev.category === 'error') {
        this.correlated.set(ev.id, {
          timestampMs: this.relMs(ev.timestamp),
          source: 'error',
          summary: truncateText(ev.summary)
        })
      } else if (ev.category === 'console' && ev.severity === 'error') {
        this.correlated.set(ev.id, {
          timestampMs: this.relMs(ev.timestamp),
          source: 'console',
          summary: truncateText(ev.summary)
        })
      } else if (ev.category === 'network' && ev.severity === 'error') {
        this.correlated.set(ev.id, {
          timestampMs: this.relMs(ev.timestamp),
          source: 'network',
          summary: formatNetworkSummary(ev)
        })
      }
      return
    }

    const { id, patch } = item.update
    const existing = this.eventsById.get(id)
    if (existing) {
      const mergedDetail =
        existing.detail.category === 'network' && patch.detail
          ? ({ ...existing.detail, ...patch.detail } as NetworkDetail)
          : existing.detail
      const merged: InsightEvent = {
        ...existing,
        ...(patch.severity ? { severity: patch.severity } : {}),
        ...(patch.summary ? { summary: patch.summary } : {}),
        detail: mergedDetail
      }
      this.eventsById.set(id, merged)

      const failedNetwork = merged.detail.category === 'network' && Boolean(merged.detail.failed)
      if (merged.severity === 'error' || failedNetwork) {
        const source: BrowserAnnotationCorrelatedEvent['source'] =
          merged.category === 'error'
            ? 'error'
            : merged.category === 'console'
              ? 'console'
              : 'network'
        const prev = this.correlated.get(id)
        this.correlated.set(id, {
          timestampMs: prev?.timestampMs ?? this.relMs(nowMs),
          source,
          summary:
            source === 'network' ? formatNetworkSummary(merged) : truncateText(merged.summary)
        })
      }
      return
    }

    // Request began before t0 and failed/errored during [t0, t1].
    const patchDetail = patch.detail as Partial<NetworkDetail> | undefined
    if (patch.severity === 'error' || patchDetail?.failed) {
      const statusOrFail = patchDetail?.failed
        ? `(failed) ${patchDetail.failureText ?? patch.summary ?? 'network error'}`
        : (patch.summary ?? (patchDetail?.status ? `HTTP ${patchDetail.status}` : 'network error'))
      const prev = this.correlated.get(id)
      this.correlated.set(id, {
        timestampMs: prev?.timestampMs ?? this.relMs(nowMs),
        source: 'network',
        summary: truncateText(statusOrFail)
      })
    }
  }

  get errorCount(): number {
    return this.correlated.size
  }

  finalize(durationMs: number): BrowserAnnotationCorrelatedEvent[] {
    const capMs = Math.max(0, Math.round(durationMs))
    return Array.from(this.correlated.values())
      .map((ev) => ({
        ...ev,
        timestampMs: Math.min(capMs, Math.max(0, ev.timestampMs))
      }))
      .sort((a, b) => a.timestampMs - b.timestampMs)
      .slice(0, MICRO_RECORDING_MAX_CORRELATED_EVENTS)
  }
}

// -----------------------------------------------------------------------------
// MicroRecordingController
// -----------------------------------------------------------------------------

export class MicroRecordingController {
  private readonly manager: MicroRecordingControllerManager
  private readonly sink: MicroRecordingEventSink
  private readonly getInsightsBridge: () => Pick<InsightsBridge, 'subscribeRecording'> | null
  private readonly tempBaseDir: string
  private readonly now: () => number
  private readonly captureFrame: (
    sessionId: string,
    dipRect?: Rectangle
  ) => Promise<NativeImage | null>

  private marqueeBySession = new Map<string, MarqueeSelectionState>()
  private activeBySession = new Map<string, ActiveRecording>()
  private pendingById = new Map<string, PendingRecording>()
  private pendingIdBySession = new Map<string, string>()
  private committedIds = new Set<string>()
  private themes = new Map<string, AnnotationOverlayTheme>()

  constructor(deps: MicroRecordingControllerDeps) {
    this.manager = deps.manager
    this.sink = deps.sink
    this.getInsightsBridge = deps.getInsightsBridge
    this.tempBaseDir = deps.tempBaseDir ?? join(app.getPath('temp'), 'kleron-micro-recordings')
    this.now = deps.now ?? (() => Date.now())
    this.captureFrame =
      deps.captureFrame ?? ((sid, rect) => deps.manager.captureViewFrame(sid, rect))
    void this.sweepStaleDirs()
  }

  private assertValidRecordingId(recordingId: string): string {
    if (!RECORDING_ID_REGEX.test(recordingId)) {
      throw new Error(`Invalid recordingId: "${recordingId}"`)
    }
    return recordingId
  }

  private resolveRecordingDir(recordingId: string): string {
    const id = this.assertValidRecordingId(recordingId)
    const base = resolve(this.tempBaseDir)
    const target = resolve(base, id)
    if (!target.startsWith(base + sep)) {
      throw new Error(`Refusing recording directory outside temp base: "${recordingId}"`)
    }
    return target
  }

  private resolveCommittedFramePath(recordingId: string, imagePath: string): string {
    const dir = this.resolveRecordingDir(recordingId)
    const target = resolve(imagePath)
    if (!target.startsWith(dir + sep) || !target.toLowerCase().endsWith('.jpg')) {
      throw new Error(`Refusing frame path outside recording directory: "${imagePath}"`)
    }
    return target
  }

  async sweepStaleDirs(): Promise<void> {
    try {
      const entries = await readdir(this.tempBaseDir, { withFileTypes: true })
      const cutoff = this.now() - STALE_DIR_MAX_AGE_MS
      await Promise.all(
        entries
          .filter((entry) => entry.isDirectory() && RECORDING_ID_REGEX.test(entry.name))
          .map(async (entry) => {
            const fullPath = join(this.tempBaseDir, entry.name)
            try {
              const st = await stat(fullPath)
              if (st.mtimeMs < cutoff) {
                await rm(fullPath, { recursive: true, force: true })
              }
            } catch {
              // Ignore concurrent removal of stale temp directory.
            }
          })
      )
    } catch {
      // Base temp directory may not exist yet before the first committed recording.
    }
  }

  // ---------------------------------------------------------------------------
  // Marquee region selection
  // ---------------------------------------------------------------------------

  async startRegionSelect(
    sessionId: string,
    opts?: { theme?: AnnotationOverlayTheme }
  ): Promise<void> {
    await this.cancelRegionSelect(sessionId)
    if (this.activeBySession.has(sessionId)) {
      await this.cancelRecording(sessionId)
    }
    if (opts?.theme) {
      this.themes.set(sessionId, opts.theme)
    }

    await this.manager.enableDomain(sessionId, 'Runtime', RECORDING_OWNER)
    await this.manager.sendCommand(sessionId, 'Runtime.addBinding', {
      name: RECORDING_BINDING_NAME
    })

    const unsubscribeCdp = this.manager.onCdpEvent(sessionId, (method, params) => {
      if (method !== 'Runtime.bindingCalled') return
      const bp = params as BindingCalledParams | undefined
      if (bp?.name !== RECORDING_BINDING_NAME || typeof bp.payload !== 'string') return
      this.handleOverlayBindingEvent(sessionId, bp.payload)
    })

    this.marqueeBySession.set(sessionId, { unsubscribeCdp })
    try {
      await this.installOverlay(sessionId, this.themes.get(sessionId))
      await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
        expression: 'window.__kleronRecordingOverlay?.startMarquee()',
        returnByValue: true
      })
    } catch (err) {
      this.teardownMarqueeListener(sessionId)
      safeRecordDiagnostic('error', 'browser:recording-error', 'Failed to start region marquee', {
        sessionId,
        error: err instanceof Error ? err.message : String(err)
      })
      throw err
    }
  }

  async cancelRegionSelect(sessionId: string): Promise<void> {
    this.teardownMarqueeListener(sessionId)
    await this.clearOverlay(sessionId)
  }

  private teardownMarqueeListener(sessionId: string): void {
    const state = this.marqueeBySession.get(sessionId)
    if (!state) return
    this.marqueeBySession.delete(sessionId)
    state.unsubscribeCdp()
  }

  private handleOverlayBindingEvent(sessionId: string, rawPayload: string): void {
    let parsed: RawOverlayEvent
    try {
      parsed = JSON.parse(rawPayload) as RawOverlayEvent
    } catch {
      return
    }
    if (!this.marqueeBySession.has(sessionId)) return

    if (parsed.kind === 'marquee-cancelled') {
      this.teardownMarqueeListener(sessionId)
      this.sink.onRegionCancelled({ sessionId })
      return
    }

    if (parsed.kind === 'marquee-selected' && parsed.rect && parsed.viewport) {
      if (
        parsed.rect.w < MICRO_RECORDING_MIN_REGION_PX ||
        parsed.rect.h < MICRO_RECORDING_MIN_REGION_PX
      ) {
        return
      }
      this.teardownMarqueeListener(sessionId)
      this.sink.onRegionSelected({
        sessionId,
        rect: {
          x: Math.round(parsed.rect.x),
          y: Math.round(parsed.rect.y),
          w: Math.round(parsed.rect.w),
          h: Math.round(parsed.rect.h)
        },
        viewport: {
          width: Math.max(1, Math.round(parsed.viewport.width)),
          height: Math.max(1, Math.round(parsed.viewport.height))
        }
      })
    }
  }

  private async installOverlay(sessionId: string, theme?: AnnotationOverlayTheme): Promise<void> {
    await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
      expression: MICRO_RECORDING_OVERLAY_SCRIPT,
      returnByValue: true
    })
    if (theme) {
      await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
        expression: `window.__kleronRecordingOverlay?.setTheme(${JSON.stringify(theme)})`,
        returnByValue: true
      })
    }
  }

  private async showRecordingOverlay(
    sessionId: string,
    cropRect?: BrowserAnnotationRect,
    theme?: AnnotationOverlayTheme
  ): Promise<void> {
    try {
      await this.installOverlay(sessionId, theme)
      if (cropRect) {
        await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
          expression: `window.__kleronRecordingOverlay?.showRecordingOutline(${JSON.stringify(cropRect)})`,
          returnByValue: true
        })
      }
      await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
        expression: 'window.__kleronRecordingOverlay?.startCursorTracker()',
        returnByValue: true
      })
    } catch {
      // Session may be navigating or lack Runtime access; overlay is purely visual.
    }
  }

  private async clearOverlay(sessionId: string): Promise<void> {
    try {
      await this.manager.sendCommand(sessionId, 'Runtime.evaluate', {
        expression: 'window.__kleronRecordingOverlay?.clear()',
        returnByValue: true
      })
    } catch {
      // Session may be closed or navigating; safe to ignore overlay cleanup.
    }
  }

  // ---------------------------------------------------------------------------
  // Recording lifecycle
  // ---------------------------------------------------------------------------

  async startRecording(
    sessionId: string,
    req: StartMicroRecordingRequest
  ): Promise<StartMicroRecordingResponse> {
    await this.cancelRegionSelect(sessionId)
    if (this.activeBySession.has(sessionId)) {
      await this.cancelRecording(sessionId)
    }
    if (req.theme) {
      this.themes.set(sessionId, req.theme)
    }

    const metrics = this.manager.getActiveViewMetrics(sessionId)
    if (!metrics) {
      throw new Error('Cannot start recording: Browser view is not ready.')
    }

    const fps = clampMicroRecordingFps(req.fps)
    const maxSeconds = clampMicroRecordingMaxSeconds(req.maxSeconds)
    const scope: MicroRecordingScope = req.scope === 'region' ? 'region' : 'viewport'

    let cropRect: BrowserAnnotationRect | undefined
    let dipRect: Rectangle | undefined

    if (scope === 'region') {
      if (metrics.bounds.width <= 0 || metrics.bounds.height <= 0) {
        throw new Error('Cannot start recording: Browser view has no visible dimensions.')
      }
      if (
        !req.cropRect ||
        !req.viewport ||
        req.cropRect.w < MICRO_RECORDING_MIN_REGION_PX ||
        req.cropRect.h < MICRO_RECORDING_MIN_REGION_PX
      ) {
        throw new Error(
          `Selected region must be at least ${MICRO_RECORDING_MIN_REGION_PX}×${MICRO_RECORDING_MIN_REGION_PX} px.`
        )
      }
      const mapped = computeDipCropRect(req.cropRect, req.viewport, metrics.bounds)
      if (!mapped) {
        throw new Error('Selected region could not be mapped to the Browser viewport.')
      }
      cropRect = {
        x: Math.round(req.cropRect.x),
        y: Math.round(req.cropRect.y),
        w: Math.round(req.cropRect.w),
        h: Math.round(req.cropRect.h)
      }
      dipRect = mapped
    }

    const recordingId = `rec-${randomUUID().replace(/-/g, '').slice(0, 20)}`
    const startedAt = this.now()
    const collector = new RecordingInsightsCollector(startedAt)

    let unsubscribeInsights: (() => Promise<void>) | null = null
    const bridge = this.getInsightsBridge()
    if (bridge) {
      try {
        unsubscribeInsights = await bridge.subscribeRecording(sessionId, (item) => {
          collector.ingest(item, this.now())
        })
      } catch (err) {
        safeRecordDiagnostic(
          'warn',
          'browser:recording-error',
          'Insights correlation unavailable during micro-recording',
          { sessionId, recordingId, error: err instanceof Error ? err.message : String(err) }
        )
      }
    }

    await this.showRecordingOverlay(
      sessionId,
      scope === 'region' ? cropRect : undefined,
      this.themes.get(sessionId)
    )

    const active: ActiveRecording = {
      recordingId,
      sessionId,
      tabId: metrics.tabId,
      pageUrl: metrics.pageUrl,
      scope,
      cropRect,
      dipRect,
      fps,
      maxSeconds,
      startedAt,
      timer: null,
      inFlight: null,
      stopped: false,
      frames: [],
      collector,
      unsubscribeInsights,
      lastProgressSentAt: 0,
      theme: this.themes.get(sessionId)
    }

    this.activeBySession.set(sessionId, active)
    safeRecordDiagnostic('info', 'browser:recording-started', 'Started Browser micro-recording', {
      sessionId,
      recordingId,
      scope,
      fps,
      maxSeconds
    })

    // Kick off frame 0 immediately without blocking the start IPC response.
    void this.runCaptureTick(active, 0)

    return {
      recordingId,
      startedAt,
      fps,
      maxSeconds,
      scope,
      ...(cropRect ? { cropRect } : {})
    }
  }

  private async runCaptureTick(active: ActiveRecording, tickIndex: number): Promise<void> {
    if (active.stopped || this.activeBySession.get(active.sessionId) !== active) return

    const intervalMs = 1000 / active.fps
    const maxFrames = Math.ceil(active.fps * active.maxSeconds) + 1
    const maxDurationMs = active.maxSeconds * 1000

    const elapsedBefore = Math.max(0, this.now() - active.startedAt)
    if (tickIndex > 0 && (elapsedBefore >= maxDurationMs || active.frames.length >= maxFrames)) {
      await this.stopRecording(active.sessionId, 'max-duration', true)
      return
    }

    const capturePromise = this.captureSingleFrame(active)
    active.inFlight = capturePromise
    try {
      await capturePromise
    } finally {
      if (active.inFlight === capturePromise) {
        active.inFlight = null
      }
    }

    if (active.stopped || this.activeBySession.get(active.sessionId) !== active) return

    const nowMs = this.now()
    const elapsedMs = Math.max(0, nowMs - active.startedAt)
    if (nowMs - active.lastProgressSentAt >= PROGRESS_THROTTLE_MS || active.frames.length === 1) {
      active.lastProgressSentAt = nowMs
      this.sink.onProgress({
        sessionId: active.sessionId,
        recordingId: active.recordingId,
        frameCount: active.frames.length,
        elapsedMs,
        correlatedErrorCount: active.collector.errorCount
      })
    }

    if (elapsedMs >= maxDurationMs || active.frames.length >= maxFrames) {
      await this.stopRecording(active.sessionId, 'max-duration', true)
      return
    }

    const nextTarget = active.startedAt + (tickIndex + 1) * intervalMs
    const delay = Math.max(0, Math.round(nextTarget - this.now()))
    active.timer = setTimeout(() => {
      active.timer = null
      void this.runCaptureTick(active, tickIndex + 1)
    }, delay)
  }

  private async captureSingleFrame(active: ActiveRecording): Promise<void> {
    try {
      const rawImg = await this.captureFrame(active.sessionId, active.dipRect)
      if (!rawImg || rawImg.isEmpty() || active.stopped) return

      const rawSize = rawImg.getSize()
      const scaledImg =
        rawSize.width > MICRO_RECORDING_MAX_WIDTH
          ? rawImg.resize({ width: MICRO_RECORDING_MAX_WIDTH, quality: 'good' })
          : rawImg
      const finalSize = scaledImg.getSize()
      const jpeg = scaledImg.toJPEG(MICRO_RECORDING_JPEG_QUALITY)

      const thumbWidth = Math.min(finalSize.width, MICRO_RECORDING_THUMB_WIDTH)
      const thumbImg =
        finalSize.width > thumbWidth
          ? scaledImg.resize({ width: Math.max(1, thumbWidth), quality: 'good' })
          : scaledImg
      const thumb = thumbImg.toJPEG(MICRO_RECORDING_THUMB_QUALITY)

      active.frames.push({
        frameIndex: active.frames.length,
        timestampMs: Math.max(0, Math.round(this.now() - active.startedAt)),
        width: finalSize.width,
        height: finalSize.height,
        jpeg,
        thumb
      })
    } catch (err) {
      safeRecordDiagnostic(
        'warn',
        'browser:recording-error',
        'Frame capture failed during micro-recording',
        {
          sessionId: active.sessionId,
          recordingId: active.recordingId,
          error: err instanceof Error ? err.message : String(err)
        }
      )
    }
  }

  async stopRecording(
    sessionId: string,
    reason: MicroRecordingStopReason = 'manual',
    emitStoppedEvent = false
  ): Promise<MicroRecordingClip | null> {
    const active = this.activeBySession.get(sessionId)
    if (!active) return null

    active.stopped = true
    this.activeBySession.delete(sessionId)
    if (active.timer) {
      clearTimeout(active.timer)
      active.timer = null
    }

    if (active.inFlight) {
      await Promise.race([
        active.inFlight.catch(() => {
          // Capture errors were already recorded inside captureSingleFrame.
        }),
        new Promise<void>((resolveWait) => setTimeout(resolveWait, MAX_STOP_CAPTURE_WAIT_MS))
      ])
    }

    await this.clearOverlay(sessionId)

    if (active.unsubscribeInsights) {
      await active.unsubscribeInsights().catch(() => {
        // Session may already be disposed while releasing Insights observer.
      })
      active.unsubscribeInsights = null
    }

    const durationMs =
      active.frames.length > 0
        ? Math.max(
            active.frames[active.frames.length - 1].timestampMs,
            Math.round(this.now() - active.startedAt)
          )
        : Math.max(0, Math.round(this.now() - active.startedAt))
    const correlatedEvents = active.collector.finalize(durationMs)

    safeRecordDiagnostic('info', 'browser:recording-stopped', 'Stopped Browser micro-recording', {
      sessionId,
      recordingId: active.recordingId,
      reason,
      frameCount: active.frames.length,
      durationMs,
      correlatedEventCount: correlatedEvents.length
    })

    if (active.frames.length === 0) {
      if (emitStoppedEvent) {
        this.sink.onStopped({ sessionId, reason, clip: null })
      }
      return null
    }

    // Evict any prior uncommitted pending recording for the same session.
    const prevPendingId = this.pendingIdBySession.get(sessionId)
    if (prevPendingId && prevPendingId !== active.recordingId) {
      this.pendingById.delete(prevPendingId)
    }

    const pending: PendingRecording = {
      recordingId: active.recordingId,
      sessionId,
      tabId: active.tabId,
      pageUrl: active.pageUrl,
      scope: active.scope,
      cropRect: active.cropRect,
      fps: active.fps,
      durationMs,
      startedAt: active.startedAt,
      frames: active.frames,
      correlatedEvents
    }
    this.pendingById.set(pending.recordingId, pending)
    this.pendingIdBySession.set(sessionId, pending.recordingId)

    const clip: MicroRecordingClip = {
      recordingId: pending.recordingId,
      sessionId: pending.sessionId,
      tabId: pending.tabId,
      pageUrl: pending.pageUrl,
      scope: pending.scope,
      ...(pending.cropRect ? { cropRect: pending.cropRect } : {}),
      fps: pending.fps,
      durationMs: pending.durationMs,
      startedAt: pending.startedAt,
      frames: pending.frames.map((frame) => ({
        frameIndex: frame.frameIndex,
        timestampMs: frame.timestampMs,
        width: frame.width,
        height: frame.height,
        thumbDataUri: `data:image/jpeg;base64,${frame.thumb.toString('base64')}`
      })),
      correlatedEvents: pending.correlatedEvents
    }

    if (emitStoppedEvent) {
      this.sink.onStopped({ sessionId, reason, clip })
    }
    return clip
  }

  async cancelRecording(sessionId: string): Promise<void> {
    const active = this.activeBySession.get(sessionId)
    if (!active) return
    active.stopped = true
    this.activeBySession.delete(sessionId)
    if (active.timer) {
      clearTimeout(active.timer)
      active.timer = null
    }
    await this.clearOverlay(sessionId)
    if (active.unsubscribeInsights) {
      await active.unsubscribeInsights().catch(() => {
        // Session may already be disposed while releasing Insights observer.
      })
      active.unsubscribeInsights = null
    }
    active.frames = []
  }

  // ---------------------------------------------------------------------------
  // Scrubber frame access, commit, discard & cleanup
  // ---------------------------------------------------------------------------

  getFrame(recordingId: string, frameIndex: number): MicroRecordingFrameData {
    this.assertValidRecordingId(recordingId)
    const pending = this.pendingById.get(recordingId)
    if (!pending) {
      throw new Error(`No pending recording found for id "${recordingId}"`)
    }
    const frame = pending.frames[frameIndex]
    if (!frame) {
      throw new Error(`Frame index ${frameIndex} out of range for recording "${recordingId}"`)
    }
    return {
      frameIndex: frame.frameIndex,
      timestampMs: frame.timestampMs,
      width: frame.width,
      height: frame.height,
      dataUri: `data:image/jpeg;base64,${frame.jpeg.toString('base64')}`
    }
  }

  async commitRecording(req: CommitMicroRecordingRequest): Promise<CommitMicroRecordingResponse> {
    const id = this.assertValidRecordingId(req.recordingId)
    const pending = this.pendingById.get(id)
    if (!pending) {
      throw new Error(`No pending recording found for id "${id}"`)
    }

    const dir = this.resolveRecordingDir(id)
    await mkdir(dir, { recursive: true })

    const annotatedFrames: BrowserAnnotationFrame[] = []
    let chosen = selectRecordingKeyframes(pending.frames.length, req.keyframes)

    if (req.contactSheet) {
      const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(req.contactSheet.dataUri)
      if (!match) {
        throw new Error('Contact sheet must be a valid base64-encoded JPEG data URI.')
      }
      const bytes = Buffer.from(match[1], 'base64')
      if (bytes.length === 0 || bytes.length > MICRO_RECORDING_MAX_CONTACT_SHEET_BYTES) {
        throw new Error('Contact sheet JPEG is empty or exceeds the maximum size limit.')
      }
      const sheetPath = join(dir, 'contact-sheet.jpg')
      await writeFile(sheetPath, bytes)
      const clampedIndex = Math.min(
        Math.max(0, pending.frames.length - 1),
        Math.max(0, Math.round(req.contactSheet.frameIndex))
      )
      const validThumb = req.contactSheet.thumbDataUri?.startsWith('data:image/jpeg;base64,')
        ? req.contactSheet.thumbDataUri
        : undefined
      annotatedFrames.push({
        frameIndex: clampedIndex,
        timestampMs: Math.max(0, Math.round(req.contactSheet.timestampMs)),
        imagePath: sheetPath,
        caption: req.contactSheet.caption.trim() || 'Motion contact sheet',
        ...(validThumb ? { thumbDataUri: validThumb } : {})
      })
      // When exporting a contact sheet, only include explicitly pinned close-up frames.
      chosen = normalizePinnedKeyframes(pending.frames.length, req.keyframes)
    }

    for (const kf of chosen) {
      const frame = pending.frames[kf.frameIndex]
      if (!frame) continue
      const fileName = `frame-${String(frame.frameIndex).padStart(4, '0')}.jpg`
      const imagePath = join(dir, fileName)
      await writeFile(imagePath, frame.jpeg)
      annotatedFrames.push({
        frameIndex: frame.frameIndex,
        timestampMs: frame.timestampMs,
        imagePath,
        caption: kf.caption,
        thumbDataUri: `data:image/jpeg;base64,${frame.thumb.toString('base64')}`
      })
    }

    this.committedIds.add(id)
    this.pendingById.delete(id)
    if (this.pendingIdBySession.get(pending.sessionId) === id) {
      this.pendingIdBySession.delete(pending.sessionId)
    }

    const item: Omit<BrowserAnnotationMicroRecordingItem, 'index'> = {
      id,
      recordingId: id,
      kind: 'micro-recording',
      note: req.note.trim(),
      fps: pending.fps,
      durationMs: pending.durationMs,
      scope: pending.scope,
      ...(pending.cropRect ? { cropRect: pending.cropRect } : {}),
      annotatedFrames,
      correlatedEvents: pending.correlatedEvents,
      ...(pending.pageUrl ? { pageUrl: pending.pageUrl } : {}),
      tabId: pending.tabId,
      createdAt: this.now()
    }
    return { item }
  }

  async discardRecording(recordingId: string): Promise<void> {
    await this.cleanupRecording(recordingId)
  }

  async cleanupRecording(recordingId: string): Promise<void> {
    const id = this.assertValidRecordingId(recordingId)
    const pending = this.pendingById.get(id)
    if (pending) {
      this.pendingById.delete(id)
      if (this.pendingIdBySession.get(pending.sessionId) === id) {
        this.pendingIdBySession.delete(pending.sessionId)
      }
    }
    this.committedIds.delete(id)

    try {
      const dir = this.resolveRecordingDir(id)
      await rm(dir, { recursive: true, force: true })
    } catch (err) {
      safeRecordDiagnostic(
        'warn',
        'browser:recording-cleanup-failed',
        'Failed to remove temporary micro-recording directory',
        { recordingId: id, error: err instanceof Error ? err.message : String(err) }
      )
    }
  }

  async readCommittedFrameDataUri(recordingId: string, imagePath: string): Promise<string | null> {
    const safePath = this.resolveCommittedFramePath(recordingId, imagePath)
    try {
      const bytes = await readFile(safePath)
      return `data:image/jpeg;base64,${bytes.toString('base64')}`
    } catch {
      // Committed frame file may already have been cleaned up.
      return null
    }
  }

  // ---------------------------------------------------------------------------
  // Session lifecycle hooks
  // ---------------------------------------------------------------------------

  handleNavigated(sessionId: string): void {
    if (this.marqueeBySession.has(sessionId)) {
      this.teardownMarqueeListener(sessionId)
      this.sink.onRegionCancelled({ sessionId })
    }
    const active = this.activeBySession.get(sessionId)
    if (active) {
      void this.showRecordingOverlay(
        sessionId,
        active.scope === 'region' ? active.cropRect : undefined,
        active.theme
      )
    }
  }

  handleTabSwitched(sessionId: string): void {
    if (this.marqueeBySession.has(sessionId)) {
      this.teardownMarqueeListener(sessionId)
      this.sink.onRegionCancelled({ sessionId })
    }
    if (this.activeBySession.has(sessionId)) {
      void this.stopRecording(sessionId, 'tab-switched', true)
    }
  }

  handleSessionDisposed(sessionId: string): void {
    if (this.marqueeBySession.has(sessionId)) {
      this.teardownMarqueeListener(sessionId)
      this.sink.onRegionCancelled({ sessionId })
    }
    if (this.activeBySession.has(sessionId)) {
      void this.stopRecording(sessionId, 'session-ended', true)
    }
  }

  disposeAll(): void {
    for (const [sessionId, marquee] of this.marqueeBySession.entries()) {
      marquee.unsubscribeCdp()
      this.marqueeBySession.delete(sessionId)
    }
    for (const active of this.activeBySession.values()) {
      active.stopped = true
      if (active.timer) {
        clearTimeout(active.timer)
        active.timer = null
      }
      if (active.unsubscribeInsights) {
        void active.unsubscribeInsights().catch(() => {
          // Process is exiting.
        })
        active.unsubscribeInsights = null
      }
      active.frames = []
    }
    this.activeBySession.clear()
    this.pendingById.clear()
    this.pendingIdBySession.clear()

    for (const id of this.committedIds) {
      try {
        rmSync(this.resolveRecordingDir(id), { recursive: true, force: true })
      } catch (err) {
        safeRecordDiagnostic(
          'warn',
          'browser:recording-cleanup-failed',
          'Failed to remove micro-recording directory on quit',
          { recordingId: id, error: err instanceof Error ? err.message : String(err) }
        )
      }
    }
    this.committedIds.clear()
  }
}

export function createPreviewRecordingController(
  manager: PreviewSessionManager,
  sink: MicroRecordingEventSink,
  getInsightsBridge: () => Pick<InsightsBridge, 'subscribeRecording'> | null
): MicroRecordingController {
  return new MicroRecordingController({
    manager,
    sink,
    getInsightsBridge
  })
}
