// =============================================================================
// Browser Review Tray & Annotation Types (WS66-4, BR6 & BR7)
// =============================================================================
// Shared across main, preload, and renderer. Implements `spec-browser-panel`
// §3.5 including forward-compatible `micro-recording` union arm for WS66-5.
// =============================================================================

import type { A11yImpact } from './insights'

export type BrowserAnnotateMode = 'off' | 'dom' | 'text'

export interface BrowserAnnotationSourceBinding {
  file: string
  line: number
  column?: number
  componentName?: string
}

export interface BrowserAnnotationRect {
  x: number
  y: number
  w: number
  h: number
}

export interface BrowserAnnotationDomNode {
  selector: string
  tag: string
  rect: BrowserAnnotationRect
  htmlSnippet: string
  backendNodeId?: number
  sourceBinding?: BrowserAnnotationSourceBinding
}

export interface BrowserAnnotationA11yMeta {
  ruleId: string
  impact: A11yImpact
  summary: string
  helpUrl?: string
}

export interface BrowserAnnotationFrame {
  frameIndex: number
  timestampMs: number
  imagePath: string
  caption: string
  thumbDataUri?: string
}

export interface BrowserAnnotationCorrelatedEvent {
  timestampMs: number
  source: 'console' | 'network' | 'error'
  summary: string
}

export interface BrowserAnnotationDomNodesItem {
  id: string
  index: number
  kind: 'dom-nodes'
  note: string
  nodes: BrowserAnnotationDomNode[]
  pageUrl?: string
  tabId?: string | null
  a11y?: BrowserAnnotationA11yMeta
  createdAt: number
}

export interface BrowserAnnotationTextHighlightItem {
  id: string
  index: number
  kind: 'text-highlight'
  note: string
  quote: string
  selector: string
  rect?: BrowserAnnotationRect
  sourceBinding?: BrowserAnnotationSourceBinding
  pageUrl?: string
  tabId?: string | null
  createdAt: number
}

export interface BrowserAnnotationMicroRecordingItem {
  id: string
  recordingId?: string
  index: number
  kind: 'micro-recording'
  note: string
  fps: 10 | 15
  durationMs: number
  scope: 'viewport' | 'region'
  cropRect?: BrowserAnnotationRect
  annotatedFrames: BrowserAnnotationFrame[]
  correlatedEvents: BrowserAnnotationCorrelatedEvent[]
  pageUrl?: string
  tabId?: string | null
  createdAt: number
}

export type BrowserAnnotationItem =
  | BrowserAnnotationDomNodesItem
  | BrowserAnnotationTextHighlightItem
  | BrowserAnnotationMicroRecordingItem

// -----------------------------------------------------------------------------
// On-page overlay pins
// -----------------------------------------------------------------------------

export interface AnnotationOverlayTarget {
  label: string
  selector: string
  quote?: string
}

export interface AnnotationOverlayPin {
  itemId: string
  index: number
  kind: 'dom-nodes' | 'text-highlight'
  targets: AnnotationOverlayTarget[]
  active?: boolean
}

// -----------------------------------------------------------------------------
// Captured text highlight payload
// -----------------------------------------------------------------------------

export interface CapturedTextHighlight {
  quote: string
  selector: string
  rect?: BrowserAnnotationRect
  sourceBinding?: BrowserAnnotationSourceBinding
  pageUrl?: string
}

// -----------------------------------------------------------------------------
// Overlay theme payload (synced from Kleron's resolved theme tokens)
// -----------------------------------------------------------------------------

export interface AnnotationRgb {
  r: number
  g: number
  b: number
}

export interface AnnotationOverlayTheme {
  mode: 'light' | 'dark'
  primaryHex: string
  primaryStrongHex: string
  primaryRgb: AnnotationRgb
  textHex: string
  textStrongHex: string
  textRgb: AnnotationRgb
  surfaceHex: string
  surfaceElevatedHex: string
  borderHex: string
  textBaseHex: string
  textMutedHex: string
  onPrimaryHex: string
  onTextHex: string
  errorHex?: string
  onErrorHex?: string
  fontSans: string
  fontMono: string
  radius: string
}

// -----------------------------------------------------------------------------
// IPC channels & payloads
// -----------------------------------------------------------------------------

export const ANNOTATION_CHANNELS = {
  SET_MODE: 'preview:annotate:setMode',
  CAPTURE_TEXT_SELECTION: 'preview:annotate:captureTextSelection',
  SYNC_PINS: 'preview:annotate:syncPins',
  SCROLL_TO_TARGET: 'preview:annotate:scrollToTarget',
  DOM_PICKED: 'preview:annotate:domPicked',
  TEXT_CAPTURED: 'preview:annotate:textCaptured',
  MODE_CHANGED: 'preview:annotate:modeChanged'
} as const

export type AnnotationChannel = (typeof ANNOTATION_CHANNELS)[keyof typeof ANNOTATION_CHANNELS]

export interface SetAnnotateModeRequest {
  mode: BrowserAnnotateMode
  theme?: AnnotationOverlayTheme
}

export interface CaptureTextSelectionResponse {
  capture: CapturedTextHighlight | null
}

export interface SyncAnnotationPinsRequest {
  pins: AnnotationOverlayPin[]
  theme?: AnnotationOverlayTheme
}

export interface ScrollToAnnotationRequest {
  selector: string
  quote?: string
}

export interface AnnotationDomPickedEvent {
  sessionId: string
  tabId?: string | null
  node: BrowserAnnotationDomNode
  pageUrl?: string
}

export interface AnnotationTextCapturedEvent {
  sessionId: string
  tabId?: string | null
  capture: CapturedTextHighlight
}

export interface AnnotationModeChangedEvent {
  sessionId: string
  mode: BrowserAnnotateMode
}
