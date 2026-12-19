// =============================================================================
// Browser Micro-Recording Contracts & Pure Helpers (WS66-5, BR8)
// =============================================================================
// Shared across main, preload, and renderer. Implements `spec-browser-panel`
// §3.5 micro-recording capture, scrubber, correlation, and IPC surface.
// =============================================================================

import type {
  AnnotationOverlayTheme,
  BrowserAnnotationCorrelatedEvent,
  BrowserAnnotationMicroRecordingItem,
  BrowserAnnotationRect
} from './annotations'

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

export const MICRO_RECORDING_FPS_VALUES = [10, 15] as const
export const MICRO_RECORDING_DEFAULT_FPS = 10
export const MICRO_RECORDING_MIN_SECONDS = 3
export const MICRO_RECORDING_DEFAULT_SECONDS = 10
export const MICRO_RECORDING_MAX_SECONDS = 15
export const MICRO_RECORDING_MIN_REGION_PX = 16
export const MICRO_RECORDING_MAX_WIDTH = 1280
export const MICRO_RECORDING_JPEG_QUALITY = 76
export const MICRO_RECORDING_THUMB_WIDTH = 120
export const MICRO_RECORDING_THUMB_QUALITY = 55
export const MICRO_RECORDING_MAX_CORRELATED_EVENTS = 50
export const RECORDING_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/

// -----------------------------------------------------------------------------
// Core types
// -----------------------------------------------------------------------------

export type MicroRecordingFps = (typeof MICRO_RECORDING_FPS_VALUES)[number]
export type MicroRecordingScope = 'viewport' | 'region'
export type MicroRecordingPhase = 'idle' | 'selecting-region' | 'recording' | 'scrubbing'
export type MicroRecordingStopReason = 'manual' | 'max-duration' | 'tab-switched' | 'session-ended'

export interface MicroRecordingViewportSize {
  width: number
  height: number
}

export interface MicroRecordingFrameMeta {
  frameIndex: number
  timestampMs: number
  width: number
  height: number
  thumbDataUri: string
}

export interface MicroRecordingFrameData {
  frameIndex: number
  timestampMs: number
  width: number
  height: number
  dataUri: string
}

export interface MicroRecordingClip {
  recordingId: string
  sessionId: string
  tabId: string | null
  pageUrl: string | null
  scope: MicroRecordingScope
  cropRect?: BrowserAnnotationRect
  fps: MicroRecordingFps
  durationMs: number
  startedAt: number
  frames: MicroRecordingFrameMeta[]
  correlatedEvents: BrowserAnnotationCorrelatedEvent[]
}

export interface MicroRecordingKeyframeInput {
  frameIndex: number
  caption: string
}

// -----------------------------------------------------------------------------
// IPC channels & payloads
// -----------------------------------------------------------------------------

export const RECORDING_CHANNELS = {
  START_REGION_SELECT: 'preview:recording:startRegionSelect',
  CANCEL_REGION_SELECT: 'preview:recording:cancelRegionSelect',
  START: 'preview:recording:start',
  STOP: 'preview:recording:stop',
  CANCEL: 'preview:recording:cancel',
  GET_FRAME: 'preview:recording:getFrame',
  COMMIT: 'preview:recording:commit',
  DISCARD: 'preview:recording:discard',
  CLEANUP: 'preview:recording:cleanup',
  READ_FRAME_DATA_URI: 'preview:recording:readFrameDataUri',
  REGION_SELECTED: 'preview:recording:regionSelected',
  REGION_CANCELLED: 'preview:recording:regionCancelled',
  PROGRESS: 'preview:recording:progress',
  STOPPED: 'preview:recording:stopped'
} as const

export type RecordingChannel = (typeof RECORDING_CHANNELS)[keyof typeof RECORDING_CHANNELS]

export interface StartRecordingRegionSelectRequest {
  theme?: AnnotationOverlayTheme
}

export interface StartMicroRecordingRequest {
  scope: MicroRecordingScope
  fps?: MicroRecordingFps
  maxSeconds?: number
  cropRect?: BrowserAnnotationRect
  viewport?: MicroRecordingViewportSize
  theme?: AnnotationOverlayTheme
}

export interface StartMicroRecordingResponse {
  recordingId: string
  startedAt: number
  fps: MicroRecordingFps
  maxSeconds: number
  scope: MicroRecordingScope
  cropRect?: BrowserAnnotationRect
}

export interface StopMicroRecordingResponse {
  clip: MicroRecordingClip | null
}

export interface GetRecordingFrameRequest {
  recordingId: string
  frameIndex: number
}

export interface CommitMicroRecordingRequest {
  recordingId: string
  keyframes: MicroRecordingKeyframeInput[]
  note: string
}

export interface CommitMicroRecordingResponse {
  item: Omit<BrowserAnnotationMicroRecordingItem, 'index'>
}

export interface DiscardMicroRecordingRequest {
  recordingId: string
}

export interface CleanupMicroRecordingRequest {
  recordingId: string
}

export interface ReadRecordingFrameDataUriRequest {
  recordingId: string
  imagePath: string
}

export interface ReadRecordingFrameDataUriResponse {
  dataUri: string | null
}

export interface RecordingRegionSelectedEvent {
  sessionId: string
  rect: BrowserAnnotationRect
  viewport: MicroRecordingViewportSize
}

export interface RecordingRegionCancelledEvent {
  sessionId: string
}

export interface RecordingProgressEvent {
  sessionId: string
  recordingId: string
  frameCount: number
  elapsedMs: number
  correlatedErrorCount: number
}

export interface RecordingStoppedEvent {
  sessionId: string
  reason: MicroRecordingStopReason
  clip: MicroRecordingClip | null
}

// -----------------------------------------------------------------------------
// Pure helpers
// -----------------------------------------------------------------------------

export function clampMicroRecordingFps(raw: unknown): MicroRecordingFps {
  return Number(raw) === 15 ? 15 : MICRO_RECORDING_DEFAULT_FPS
}

export function clampMicroRecordingMaxSeconds(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n)) return MICRO_RECORDING_DEFAULT_SECONDS
  return Math.min(MICRO_RECORDING_MAX_SECONDS, Math.max(MICRO_RECORDING_MIN_SECONDS, Math.round(n)))
}

/**
 * Resolve final keyframes for a committed micro-recording:
 *   - If valid pinned keyframes exist, deduplicate by frameIndex (last wins),
 *     sort ascending, and supply a fallback caption when blank.
 *   - If none are pinned, auto-sample Start / Middle / End (capped to available
 *     frame count) so vision payloads stay crisp and compact.
 */
export function selectRecordingKeyframes(
  frameCount: number,
  pinned: readonly MicroRecordingKeyframeInput[]
): MicroRecordingKeyframeInput[] {
  if (!Number.isFinite(frameCount) || frameCount <= 0) return []
  const count = Math.floor(frameCount)

  const deduped = new Map<number, string>()
  for (const kf of pinned) {
    if (!Number.isInteger(kf.frameIndex)) continue
    if (kf.frameIndex < 0 || kf.frameIndex >= count) continue
    const trimmed = kf.caption.trim()
    deduped.set(kf.frameIndex, trimmed || `Keyframe #${kf.frameIndex + 1}`)
  }

  if (deduped.size > 0) {
    return Array.from(deduped.entries())
      .sort(([a], [b]) => a - b)
      .map(([frameIndex, caption]) => ({ frameIndex, caption }))
  }

  if (count === 1) {
    return [{ frameIndex: 0, caption: 'Captured frame' }]
  }
  if (count === 2) {
    return [
      { frameIndex: 0, caption: 'Start' },
      { frameIndex: 1, caption: 'End' }
    ]
  }
  return [
    { frameIndex: 0, caption: 'Start' },
    { frameIndex: Math.floor((count - 1) / 2), caption: 'Middle' },
    { frameIndex: count - 1, caption: 'End' }
  ]
}

/**
 * Map a CSS-pixel marquee crop rectangle from the page viewport into integer
 * DIP bounds clamped to the active WebContentsView rectangle.
 */
export function computeDipCropRect(
  cropRect: BrowserAnnotationRect,
  viewport: MicroRecordingViewportSize,
  viewBounds: { width: number; height: number }
): { x: number; y: number; width: number; height: number } | null {
  if (
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    !Number.isFinite(viewBounds.width) ||
    !Number.isFinite(viewBounds.height) ||
    viewBounds.width <= 0 ||
    viewBounds.height <= 0 ||
    !Number.isFinite(cropRect.x) ||
    !Number.isFinite(cropRect.y) ||
    !Number.isFinite(cropRect.w) ||
    !Number.isFinite(cropRect.h) ||
    cropRect.w <= 0 ||
    cropRect.h <= 0
  ) {
    return null
  }

  const viewWidth = Math.max(1, Math.round(viewBounds.width))
  const viewHeight = Math.max(1, Math.round(viewBounds.height))
  const scaleX = viewBounds.width / viewport.width
  const scaleY = viewBounds.height / viewport.height

  const rawX = Math.round(cropRect.x * scaleX)
  const rawY = Math.round(cropRect.y * scaleY)
  const rawW = Math.round(cropRect.w * scaleX)
  const rawH = Math.round(cropRect.h * scaleY)

  const x = Math.min(viewWidth - 1, Math.max(0, rawX))
  const y = Math.min(viewHeight - 1, Math.max(0, rawY))
  const width = Math.min(viewWidth - x, Math.max(1, rawW))
  const height = Math.min(viewHeight - y, Math.max(1, rawH))

  return { x, y, width, height }
}

/**
 * Find the frame index whose timestampMs is closest to `targetMs`.
 * Returns 0 when `frames` is empty.
 */
export function findNearestFrameIndex(
  frames: readonly { timestampMs: number }[],
  targetMs: number
): number {
  if (frames.length === 0) return 0
  let bestIndex = 0
  let bestDiff = Math.abs(frames[0].timestampMs - targetMs)
  for (let i = 1; i < frames.length; i += 1) {
    const diff = Math.abs(frames[i].timestampMs - targetMs)
    if (diff < bestDiff) {
      bestDiff = diff
      bestIndex = i
    }
  }
  return bestIndex
}
