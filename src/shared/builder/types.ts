// =============================================================================
// Phase X — Builder Mode — shared CDP/selection types
// =============================================================================
// Imported by main, preload, and renderer. Source of truth for the
// SelectedElement, BuilderSelection, BuilderError, IPC envelope and channel
// taxonomy used by WS-C and every downstream workstream.
//
// SelectedElement is charter §3.4 VERBATIM. Renaming, removing, or changing
// the type of any field is a charter-level change — types.test-d.ts guards
// against drift.
//
// References:
//   - WS-C — CDP Bridge & Selection Store §Architecture
//   - Phase X Charter §3.4 (SelectedElement), §3.5 (capability ladder), §V3
// =============================================================================

/**
 * Bumped in lockstep with @allurbase/vite-plugin-source-map. Resolved OQ#6:
 * one source-binding format version at a time, no per-attribute version tag.
 */
export const BUILDER_SOURCE_BINDING_VERSION = 1 as const

// -----------------------------------------------------------------------------
// SelectedElement (charter §3.4 — VERBATIM)
// -----------------------------------------------------------------------------

/**
 * Accessibility node snapshot lifted from CDP Accessibility.AXNode for the
 * pointed element. Shallow per OQ#4 — subtree extraction is left to
 * downstream workstreams (WS-E, WS-H) that need it.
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
  // Identity
  backendNodeId: number // CDP node ID
  domPath: string // CSS-ish path for display

  // Source binding (from data-allurbase-source attribute)
  source: {
    file: string // absolute path
    line: number
    column: number
    componentName?: string // resolved from framework if available
  } | null // null if no source map (third-party HTML, etc.)

  // Visual
  boundingBox: { x: number; y: number; width: number; height: number }
  screenshotDataUri?: string // captured on demand

  // DOM content
  outerHTML?: string // full rendered DOM subtree (may be truncated for large trees)
  sourceSnippet?: string // source code lines around the source binding

  // Semantic
  accessibilityNode?: A11ySnapshot
  computedStyles?: Record<string, string>
  matchedTokens?: string[] // design tokens this element references

  // Capability scope (see §3.5 — value is the highest tier the model may touch;
  // lower tiers are implied)
  permissionTier: 'copy' | 'styles' | 'markup' | 'data' | 'logic' | 'architecture'
}

export type PermissionTier = SelectedElement['permissionTier']

// -----------------------------------------------------------------------------
// BuilderSelection — two-element wrapper (WS-C §Architecture)
// -----------------------------------------------------------------------------

/**
 * Every selection holds two element references: what the user clicked
 * (`pointed`) and the nearest ancestor with a source binding (`editable`).
 * They're equal ~80% of the time; the UI must disclose divergence.
 *
 * The `selectionId` + `sessionEpoch` pair binds the selection to a single
 * preview-session document lifetime — bumped on navigation, HMR, crash, swap.
 */
export interface BuilderSelection {
  /** What the user clicked. Used for highlight, screenshot crop, computed styles, a11y. */
  pointed: SelectedElement
  /** Nearest ancestor with a source binding. Used for diff target, source jump, capability enforcement. */
  editable: SelectedElement
  /** True when `pointed.backendNodeId === editable.backendNodeId`. */
  converged: boolean
  /** Opaque selection identity, regenerated on each pick. */
  selectionId: string
  /** Monotonic counter from PreviewSession; stale selections are silently dropped. */
  sessionEpoch: number
}

// -----------------------------------------------------------------------------
// IPC envelope and result
// -----------------------------------------------------------------------------

/**
 * Every `builder:*` request rides an envelope. Correlation IDs are
 * renderer-generated so the renderer can time out without main-side state.
 */
export interface BuilderIpcEnvelope<P> {
  correlationId: string
  sessionId: string
  payload: P
}

export type BuilderErrorCode =
  | 'no_session'
  | 'detached'
  | 'cdp_error'
  | 'no_source_binding'
  | 'node_gone'
  | 'timeout'
  | 'unsupported'
  | 'internal'

export interface BuilderError {
  code: BuilderErrorCode
  message: string
  cdpCode?: number
  cdpMessage?: string
}

/**
 * Discriminated result. Errors never throw across the IPC boundary; the
 * preload bridge unwraps `ok: false` into a thrown Error tagged with
 * `builderError` for consumers that want to inspect the code.
 */
export type BuilderIpcResult<T> =
  | { correlationId: string; ok: true; value: T }
  | { correlationId: string; ok: false; error: BuilderError }

// -----------------------------------------------------------------------------
// Channel taxonomy
// -----------------------------------------------------------------------------

/**
 * Frozen channel-name registry. Use these constants instead of string
 * literals so renames are a single edit and the union type narrows correctly.
 */
export const BUILDER_CHANNELS = {
  // Picker mode (request/response)
  PICKER_ENTER: 'builder:picker:enter',
  PICKER_EXIT: 'builder:picker:exit',
  // Picker mode (push events from main → renderer)
  PICKER_HOVER: 'builder:picker:hover',
  PICKER_PICK: 'builder:picker:pick',

  // Selection resolution
  INSPECT_NODE: 'builder:inspect:node',
  INSPECT_RESOLVE_EDITABLE: 'builder:inspect:resolveEditable',

  // Thin CDP wrappers
  SCREENSHOT: 'builder:screenshot',
  EVALUATE: 'builder:evaluate',
  HIGHLIGHT: 'builder:highlight',

  // Lifecycle (push events from main → renderer)
  SESSION_NAVIGATED: 'builder:session:navigated',
  SESSION_HMR: 'builder:session:hmr',
  SESSION_CRASHED: 'builder:session:crashed',
  SESSION_SWAPPED: 'builder:session:swapped',

  // Raw escape hatch — callers own the payload contract
  RAW: 'builder:raw',

  // Proposal lifecycle (WS-D — Live Edit Engine & Diff Gate)
  PROPOSE_EDIT: 'builder:proposeEdit',
  APPLY_PROPOSAL: 'builder:applyProposal',
  DISCARD_PROPOSAL: 'builder:discardProposal',
  REFINE_PROPOSAL: 'builder:refineProposal',
  UNDO_LAST_PROPOSAL: 'builder:undoLastProposal',
  UPGRADE_TIER: 'builder:upgradeTier'
} as const

export type BuilderChannel = (typeof BUILDER_CHANNELS)[keyof typeof BUILDER_CHANNELS]

// -----------------------------------------------------------------------------
// Per-channel request/response payload contracts
// -----------------------------------------------------------------------------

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

// -----------------------------------------------------------------------------
// Push event payloads
// -----------------------------------------------------------------------------

export interface PickerHoverEvent {
  backendNodeId: number
  boundingBox: { x: number; y: number; width: number; height: number }
}
export interface PickerPickEvent {
  backendNodeId: number
}
export interface SessionNavigatedEvent {
  sessionId: string
  url: string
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

/** Map from push-event channel constant → payload shape. */
export interface BuilderEventPayloads {
  [BUILDER_CHANNELS.PICKER_HOVER]: PickerHoverEvent
  [BUILDER_CHANNELS.PICKER_PICK]: PickerPickEvent
  [BUILDER_CHANNELS.SESSION_NAVIGATED]: SessionNavigatedEvent
  [BUILDER_CHANNELS.SESSION_HMR]: SessionHmrEvent
  [BUILDER_CHANNELS.SESSION_CRASHED]: SessionCrashedEvent
  [BUILDER_CHANNELS.SESSION_SWAPPED]: SessionSwappedEvent
}
