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
export const MICRO_RECORDING_CONTACT_SHEET_COUNTS = [6, 9, 12, 16] as const
export const MICRO_RECORDING_MAX_CONTACT_SHEET_BYTES = 4 * 1024 * 1024
export const RECORDING_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/

// -----------------------------------------------------------------------------
// Core types
// -----------------------------------------------------------------------------

export type MicroRecordingFps = (typeof MICRO_RECORDING_FPS_VALUES)[number]
export type MicroRecordingScope = 'viewport' | 'region'
export type MicroRecordingPhase = 'idle' | 'selecting-region' | 'recording' | 'scrubbing'
export type MicroRecordingStopReason = 'manual' | 'max-duration' | 'tab-switched' | 'session-ended'
export type MicroRecordingContactSheetCount = (typeof MICRO_RECORDING_CONTACT_SHEET_COUNTS)[number]
export type MicroRecordingExportMode = 'contact-sheet' | 'keyframes'

export interface MicroRecordingContactSheetInput {
  dataUri: string
  thumbDataUri?: string
  frameIndex: number
  timestampMs: number
  caption: string
}

export interface ContactSheetLayout {
  cols: number
  rows: number
  cellWidth: number
  cellHeight: number
  canvasWidth: number
  canvasHeight: number
  headerHeight: number
  gap: number
  padding: number
}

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
  contactSheet?: MicroRecordingContactSheetInput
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
 * Normalize explicitly pinned keyframes: filter to integer indices inside
 * `[0, frameCount - 1]`, deduplicate (last wins), sort ascending, and default
 * blank captions to `Keyframe #<index+1>`.
 */
export function normalizePinnedKeyframes(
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
  return Array.from(deduped.entries())
    .sort(([a], [b]) => a - b)
    .map(([frameIndex, caption]) => ({ frameIndex, caption }))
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

  const normalized = normalizePinnedKeyframes(count, pinned)
  if (normalized.length > 0) return normalized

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
 * Pick up to `targetCount` evenly spaced frame indices within `[rangeStart, rangeEnd]`
 * (clamped to `[0, frameCount - 1]`), inclusive of both endpoints, sorted ascending.
 */
export function sampleRecordingRange(
  frameCount: number,
  rangeStart: number,
  rangeEnd: number,
  targetCount: number
): number[] {
  if (!Number.isFinite(frameCount) || frameCount <= 0) return []
  if (!Number.isFinite(targetCount) || targetCount <= 0) return []
  const count = Math.floor(frameCount)
  const target = Math.floor(targetCount)

  let start = Number.isFinite(rangeStart) ? Math.round(rangeStart) : 0
  let end = Number.isFinite(rangeEnd) ? Math.round(rangeEnd) : count - 1
  start = Math.min(count - 1, Math.max(0, start))
  end = Math.min(count - 1, Math.max(0, end))
  if (start > end) {
    const tmp = start
    start = end
    end = tmp
  }

  const span = end - start + 1
  if (span <= target) {
    const all: number[] = []
    for (let i = start; i <= end; i += 1) all.push(i)
    return all
  }
  if (target === 1) return [start]

  const picked = new Set<number>()
  for (let i = 0; i < target; i += 1) {
    const idx = Math.round(start + (i * (end - start)) / (target - 1))
    picked.add(idx)
  }
  return Array.from(picked).sort((a, b) => a - b)
}

/**
 * Compute grid columns, rows, tile dimensions, and final canvas dimensions for
 * a motion contact sheet storyboard, preserving exact frame aspect ratio inside
 * max width/height bounds without upscaling normal-sized frames.
 */
export function computeContactSheetLayout(opts: {
  tileCount: number
  frameWidth: number
  frameHeight: number
  maxCanvasWidth?: number
  maxCanvasHeight?: number
  headerHeight?: number
  gap?: number
  padding?: number
}): ContactSheetLayout {
  const tileCount = Math.max(1, Math.floor(opts.tileCount))
  const frameWidth = Math.max(1, Math.round(opts.frameWidth))
  const frameHeight = Math.max(1, Math.round(opts.frameHeight))
  const maxCanvasWidth = Math.max(200, Math.round(opts.maxCanvasWidth ?? 1600))
  const maxCanvasHeight = Math.max(200, Math.round(opts.maxCanvasHeight ?? 1600))
  const headerHeight = Math.max(0, Math.round(opts.headerHeight ?? 36))
  const gap = Math.max(0, Math.round(opts.gap ?? 8))
  const padding = Math.max(0, Math.round(opts.padding ?? 12))

  const aspect = frameWidth / frameHeight
  let cols: number
  if (aspect >= 0.85) {
    cols = tileCount <= 1 ? 1 : tileCount <= 4 ? 2 : tileCount <= 9 ? 3 : 4
  } else {
    cols =
      tileCount <= 1
        ? 1
        : tileCount <= 3
          ? tileCount
          : tileCount <= 8
            ? 4
            : Math.min(5, Math.ceil(Math.sqrt(tileCount * 1.4)))
  }
  const rows = Math.max(1, Math.ceil(tileCount / cols))

  const availW = Math.max(1, maxCanvasWidth - padding * 2 - gap * (cols - 1))
  const availH = Math.max(1, maxCanvasHeight - headerHeight - padding * 2 - gap * (rows - 1))
  const maxCellW = availW / cols
  const maxCellH = availH / rows

  let scale = Math.min(maxCellW / frameWidth, maxCellH / frameHeight)
  if (frameWidth >= 160 || frameHeight >= 160) {
    scale = Math.min(1, scale)
  }

  const cellWidth = Math.max(1, Math.floor(frameWidth * scale))
  const cellHeight = Math.max(1, Math.floor(frameHeight * scale))
  const canvasWidth = padding * 2 + cols * cellWidth + (cols - 1) * gap
  const canvasHeight = headerHeight + padding * 2 + rows * cellHeight + (rows - 1) * gap

  return {
    cols,
    rows,
    cellWidth,
    cellHeight,
    canvasWidth,
    canvasHeight,
    headerHeight,
    gap,
    padding
  }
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
