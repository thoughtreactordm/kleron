// Imported by main, preload and renderer. SelectedElement matches charter §3.4 verbatim: renaming,
// removing or retyping any field is a charter-level change, and types.test-d.ts guards against
// drift.

/**
 * Bumped in lockstep with @kleron/vite-plugin-source-map. Resolved OQ#6:
 * one source-binding format version at a time, no per-attribute version tag.
 */
export const PREVIEW_SOURCE_BINDING_VERSION = 1 as const

/**
 * Accessibility node snapshot lifted from CDP `Accessibility.AXNode` for the pointed element.
 * Shallow on purpose: subtree extraction is left to downstream consumers that need it.
 */
export interface A11ySnapshot {
  role: string | null
  name: string | null
  description?: string | null
  /** Raw AXProperties JSON for consumers that need more than role/name. */
  properties?: Array<{ name: string; value: unknown }>
}

/**
 * Charter §3.4 — VERBATIM. The contract every downstream consumer reads from.
 * Do not drift. Any change here must originate in the charter.
 */
export interface SelectedElement {
  backendNodeId: number // CDP node ID
  domPath: string // CSS-ish path for display

  // Source binding (from data-kleron-source attribute)
  source: {
    file: string // absolute path
    line: number
    column: number
    componentName?: string // resolved from framework if available
  } | null // null if no source map (third-party HTML, etc.)

  boundingBox: { x: number; y: number; width: number; height: number }
  screenshotDataUri?: string // captured on demand

  outerHTML?: string // full rendered DOM subtree (may be truncated for large trees)
  sourceSnippet?: string // source code lines around the source binding

  accessibilityNode?: A11ySnapshot
  computedStyles?: Record<string, string>
  matchedTokens?: string[] // design tokens this element references

  // Capability scope (see §3.5 — value is the highest tier the model may touch;
  // lower tiers are implied)
  permissionTier: 'copy' | 'styles' | 'markup' | 'data' | 'logic' | 'architecture'
}

export type PermissionTier = SelectedElement['permissionTier']

/**
 * `pointed` is what was clicked; `editable` is the nearest ancestor with a source binding. They
 * match about 80% of the time, so the UI must disclose divergence. `sessionEpoch` bumps on
 * navigation, HMR, crash and swap, binding a selection to one document lifetime.
 */
export interface PreviewSelection {
  /** What the user clicked. Used for highlight, screenshot crop, computed styles, a11y. */
  pointed: SelectedElement
  /** Nearest ancestor with a source binding. Used for diff target, source jump, capability enforcement. */
  editable: SelectedElement
  converged: boolean
  /** Opaque selection identity, regenerated on each pick. */
  selectionId: string
  /** Monotonic counter from PreviewSession; stale selections are silently dropped. */
  sessionEpoch: number
}

/**
 * Every `preview:*` request rides an envelope. Correlation IDs are
 * renderer-generated so the renderer can time out without main-side state.
 */
export interface PreviewIpcEnvelope<P> {
  correlationId: string
  sessionId: string
  payload: P
}

export type PreviewErrorCode =
  | 'no_session'
  | 'detached'
  | 'cdp_error'
  | 'no_source_binding'
  | 'node_gone'
  | 'timeout'
  | 'unsupported'
  | 'internal'

export interface PreviewError {
  code: PreviewErrorCode
  message: string
  cdpCode?: number
  cdpMessage?: string
}

/**
 * Discriminated result. Errors never throw across the IPC boundary; the
 * preload bridge unwraps `ok: false` into a thrown Error tagged with
 * `previewError` for consumers that want to inspect the code.
 */
export type PreviewIpcResult<T> =
  | { correlationId: string; ok: true; value: T }
  | { correlationId: string; ok: false; error: PreviewError }

/**
 * Frozen channel-name registry. Use these constants instead of string
 * literals so renames are a single edit and the union type narrows correctly.
 */
export const PREVIEW_CHANNELS = {
  PICKER_ENTER: 'preview:picker:enter',
  PICKER_EXIT: 'preview:picker:exit',
  PICKER_HOVER: 'preview:picker:hover',
  PICKER_PICK: 'preview:picker:pick',

  INSPECT_NODE: 'preview:inspect:node',
  INSPECT_RESOLVE_EDITABLE: 'preview:inspect:resolveEditable',

  SCREENSHOT: 'preview:screenshot',
  EVALUATE: 'preview:evaluate',
  HIGHLIGHT: 'preview:highlight',

  SESSION_NAVIGATED: 'preview:session:navigated',
  SESSION_HMR: 'preview:session:hmr',
  SESSION_CRASHED: 'preview:session:crashed',
  SESSION_SWAPPED: 'preview:session:swapped',

  // Raw escape hatch — callers own the payload contract
  RAW: 'preview:raw'
} as const

export type PreviewChannel = (typeof PREVIEW_CHANNELS)[keyof typeof PREVIEW_CHANNELS]

export type EmptyPayload = Record<string, never>

export interface InspectNodeRequest {
  backendNodeId: number
  withScreenshot?: boolean
  withA11y?: boolean
}
export type InspectNodeResponse = SelectedElement

export interface ResolveEditableRequest {
  backendNodeId: number
}
export interface ResolveEditableResponse {
  editableBackendNodeId: number
  converged: boolean
  /** How many ancestors we walked. 0 = converged. */
  depth: number
  /** False ⇒ walk reached root with no source binding (selection is unbindable). */
  hadAnyBinding: boolean
}

export interface ScreenshotRequest {
  backendNodeId?: number
  clip?: { x: number; y: number; width: number; height: number }
}
export interface ScreenshotResponse {
  dataUri: string
}

export interface EvaluateRequest {
  expression: string
  awaitPromise?: boolean
  returnByValue?: boolean
}
export interface EvaluateResponse<T = unknown> {
  result: T
}

export interface HighlightRequest {
  /** null clears any active highlight. */
  backendNodeId: number | null
}

export interface RawRequest {
  domain: string
  method: string
  params?: unknown
}
export interface RawResponse<T = unknown> {
  result: T
}

export interface PickerHoverEvent {
  sessionId?: string
  backendNodeId: number
  boundingBox: { x: number; y: number; width: number; height: number }
}
export interface PickerPickEvent {
  sessionId?: string
  backendNodeId: number
}
export interface SessionNavigatedEvent {
  sessionId: string
  tabId?: string
  url: string
  canGoBack: boolean
  canGoForward: boolean
}
export interface SessionHmrEvent {
  sessionId: string
  updatedFiles: string[]
}
export interface SessionCrashedEvent {
  sessionId: string
  reason: string
}
export interface SessionSwappedEvent {
  fromSessionId: string | null
  toSessionId: string
}

export interface PreviewEventPayloads {
  [PREVIEW_CHANNELS.PICKER_HOVER]: PickerHoverEvent
  [PREVIEW_CHANNELS.PICKER_PICK]: PickerPickEvent
  [PREVIEW_CHANNELS.SESSION_NAVIGATED]: SessionNavigatedEvent
  [PREVIEW_CHANNELS.SESSION_HMR]: SessionHmrEvent
  [PREVIEW_CHANNELS.SESSION_CRASHED]: SessionCrashedEvent
  [PREVIEW_CHANNELS.SESSION_SWAPPED]: SessionSwappedEvent
}
