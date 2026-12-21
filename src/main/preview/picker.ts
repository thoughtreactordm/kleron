// =============================================================================
// Phase X — Preview Mode — Element Picker (WS-C)
// =============================================================================
// Drives CDP's built-in `Overlay.setInspectMode` so the user can point at any
// element in the embedded preview and pick it. The ENTIRE hover+pick UI is
// painted by Chrome's own devtools overlay, inside the preview's painting
// pipeline — there is no Vue-side chrome over the canvas. Charter §2.3 is
// non-negotiable; reviewers should block any PR that tries to draw picker
// visuals from the renderer side.
//
// # Flow
//
//   enterPicker(sessionId):
//     1. Ensure DOM / Overlay domains are enabled on the session's debugger.
//     2. Subscribe to CDP events via manager.onCdpEvent, filtering for
//        `Overlay.inspectNodeRequested` + `Overlay.nodeHighlightRequested`.
//     3. Call `Overlay.setInspectMode` with mode `searchForNode`.
//     4. Forward hover → `PickerEventSink.onHover(backendNodeId)`
//        Forward pick  → `PickerEventSink.onPick(backendNodeId)` then auto-exit.
//
//   exitPicker(sessionId):
//     1. Clear the inspect mode (`Overlay.setInspectMode` with `'none'`).
//     2. Unsubscribe the CDP event listener.
//     3. Hide any lingering highlight.
//
// # Event plumbing
//
// The controller keeps one `PickerState` per session so multiple BUILD tabs
// (each with its own preview session) can have independent picker states
// without trampling each other. The state is torn down idempotently on exit,
// on session crash, and on the first pick event — that last case is the
// "pick exits picker mode" rule from the WS-C card.
//
// # Runtime.resolveNode vs. DOM.pushNodesByBackendIdsToFrontend
//
// `Overlay.inspectNodeRequested` gives us a `backendNodeId` directly, so no
// frontend-nodeId round-trip is needed. We hand that ID straight to the
// renderer via `onPick` and let the selection pipeline (`inspect` wrapper
// + `resolveEditableAncestor`) do the rest. The picker module itself does
// not hydrate SelectedElement; it just reports "click happened on node N".
//
// References:
//   - WS-C — CDP Bridge & Selection Store §Element picker UX
//   - Phase X Charter §2.3 (canvas sacred), §V3 (two-element rule)
// =============================================================================

import type { PreviewSessionManager } from './PreviewSessionManager'
import type { PreviewError } from '@shared/preview/types'
import type { AnnotationRgb } from '@shared/preview/annotations'

// -----------------------------------------------------------------------------
// Narrow CDP event payload shapes — we only care about the two Overlay methods
// -----------------------------------------------------------------------------

interface OverlayInspectNodeRequestedParams {
  backendNodeId: number
}

interface OverlayNodeHighlightRequestedParams {
  nodeId: number
}

// Electron's Overlay.nodeHighlightRequested carries a frontend nodeId, not a
// backendNodeId — to emit a hover event the consumer can use we need the
// backend ID. Overlay fires hover events at ~30Hz, but we only pay a
// `DOM.describeNode` round-trip when the hovered node changes.
interface DomDescribeNodeResult {
  node: { backendNodeId: number }
}

// -----------------------------------------------------------------------------
// Public types
// -----------------------------------------------------------------------------

/**
 * Callback surface the IPC layer implements. The picker controller doesn't
 * care *how* events reach the renderer (the IPC layer owns the
 * `window.webContents.send(PREVIEW_CHANNELS.PICKER_HOVER, …)` plumbing); it
 * only needs a way to push hover / pick events out.
 */
export interface PickerEventSink {
  onHover(payload: { sessionId: string; backendNodeId: number }): void
  onPick(payload: { sessionId: string; backendNodeId: number; multi: boolean }): void
}

const SINGLE_HIGHLIGHT_CONFIG = {
  showInfo: true,
  showRulers: false,
  showExtensionLines: false,
  contentColor: { r: 111, g: 168, b: 220, a: 0.3 },
  paddingColor: { r: 147, g: 196, b: 125, a: 0.3 },
  borderColor: { r: 255, g: 229, b: 153, a: 0.4 },
  marginColor: { r: 246, g: 178, b: 107, a: 0.25 }
} as const

const DEFAULT_MULTI_RGB: AnnotationRgb = { r: 59, g: 130, b: 246 }

function buildMultiHighlightConfig(rgb: AnnotationRgb = DEFAULT_MULTI_RGB): object {
  return {
    // Suppress Chrome's generic DevTools tooltip; BrowserAnnotationController paints
    // a Kleron-themed hover outline and floating pill inside the Shadow DOM overlay.
    showInfo: false,
    showRulers: false,
    showExtensionLines: false,
    contentColor: { r: rgb.r, g: rgb.g, b: rgb.b, a: 0.12 },
    paddingColor: { r: rgb.r, g: rgb.g, b: rgb.b, a: 0.05 },
    borderColor: { r: rgb.r, g: rgb.g, b: rgb.b, a: 0.4 },
    marginColor: { r: 0, g: 0, b: 0, a: 0 }
  }
}

export class PickerError extends Error {
  readonly previewError: PreviewError
  constructor(code: PreviewError['code'], message: string) {
    super(`[picker] ${code}: ${message}`)
    this.previewError = { code, message }
  }
}

// -----------------------------------------------------------------------------
// PickerController — one instance per (manager, sink) pair
// -----------------------------------------------------------------------------

interface PickerState {
  unsubscribe: () => void
  /** Frontend nodeId of the last hover we resolved, so re-hovers skip describeNode. */
  lastHoverNodeId: number | null
  /** When true, picking stays active and re-arms Overlay.setInspectMode for multi-node sweeps. */
  multi: boolean
  /** Optional theme RGB for multi-pick inspect highlight. */
  highlightRgb?: AnnotationRgb
}

/**
 * Holds per-session picker state for a single PreviewSessionManager. The IPC
 * layer constructs one of these at startup and calls `enterPicker` /
 * `exitPicker` from its envelope handlers.
 *
 * Multiple sessions may have picker mode active simultaneously (one per
 * BUILD tab); the controller keeps a map keyed by sessionId so re-entering
 * picker mode on an already-picking session is a no-op rather than stacking
 * listeners.
 */
export class PickerController {
  private readonly states = new Map<string, PickerState>()
  private readonly entering = new Map<string, Promise<void>>()

  constructor(
    private readonly manager: PreviewSessionManager,
    private readonly sink: PickerEventSink
  ) {}

  /**
   * Activate picker mode on a session. Idempotent and guarded against
   * concurrent enters so listeners never stack. Pass `{ multi: true }` for
   * Review Tray multi-DOM-node annotation sweeps.
   */
  async enterPicker(
    sessionId: string,
    options?: { multi?: boolean; highlightRgb?: AnnotationRgb }
  ): Promise<void> {
    const multi = Boolean(options?.multi)
    const highlightRgb = options?.highlightRgb

    const inFlight = this.entering.get(sessionId)
    if (inFlight) {
      await inFlight
      const active = this.states.get(sessionId)
      if (active) {
        active.multi = multi
        if (highlightRgb) active.highlightRgb = highlightRgb
        await this.applyInspectMode(sessionId, multi, active.highlightRgb).catch(() => {
          // Session may have exited or navigated while awaiting the prior enter.
        })
      }
      return
    }

    const existing = this.states.get(sessionId)
    if (existing) {
      existing.multi = multi
      if (highlightRgb) existing.highlightRgb = highlightRgb
      try {
        await this.applyInspectMode(sessionId, multi, existing.highlightRgb)
      } catch (err) {
        throw wrapCdpError(err, 'cdp_error', 'Overlay.setInspectMode failed')
      }
      return
    }

    const enterPromise = this.activatePicker(sessionId, multi, highlightRgb)
    this.entering.set(sessionId, enterPromise)
    try {
      await enterPromise
    } finally {
      if (this.entering.get(sessionId) === enterPromise) {
        this.entering.delete(sessionId)
      }
    }
  }

  /** Update the themed inspect-overlay color on an actively multi-picking session. */
  async updateHighlightTheme(sessionId: string, highlightRgb?: AnnotationRgb): Promise<void> {
    const state = this.states.get(sessionId)
    if (!state || !state.multi || !highlightRgb) return
    state.highlightRgb = highlightRgb
    await this.applyInspectMode(sessionId, true, highlightRgb).catch(() => {
      // Session may have exited, navigated, or detached while re-theming.
    })
  }

  private async activatePicker(
    sessionId: string,
    multi: boolean,
    highlightRgb?: AnnotationRgb
  ): Promise<void> {
    // Claim the CDP domains we need. DOM must be enabled before any
    // DOM.describeNode call; Overlay before setInspectMode. Claims are held
    // (never released) and re-armed on every debugger re-attach.
    try {
      await this.manager.enableDomain(sessionId, 'DOM', 'picker')
      await this.manager.enableDomain(sessionId, 'Overlay', 'picker')
    } catch (err) {
      throw wrapCdpError(err, 'internal', 'failed to enable DOM/Overlay domains')
    }

    // Subscribe BEFORE toggling inspect mode so we don't miss the first
    // hover/pick event that fires between setInspectMode resolving and the
    // subscription landing.
    let unsubscribe: () => void
    try {
      unsubscribe = this.manager.onCdpEvent(sessionId, (method, params) => {
        if (method === 'Overlay.inspectNodeRequested') {
          this.handleInspectNodeRequested(sessionId, params as OverlayInspectNodeRequestedParams)
        } else if (method === 'Overlay.nodeHighlightRequested') {
          void this.handleNodeHighlightRequested(
            sessionId,
            params as OverlayNodeHighlightRequestedParams
          )
        } else if (method === 'DOM.documentUpdated') {
          // Frontend nodeIds are per-document; a new document may reuse one.
          const state = this.states.get(sessionId)
          if (state) state.lastHoverNodeId = null
        }
      })
    } catch (err) {
      throw wrapCdpError(err, 'detached', 'failed to subscribe to CDP events')
    }
    this.states.set(sessionId, { unsubscribe, lastHoverNodeId: null, multi, highlightRgb })

    try {
      await this.applyInspectMode(sessionId, multi, highlightRgb)
    } catch (err) {
      // Roll back the listener subscription so we don't leak a handler for
      // a session where picker mode never actually activated.
      try {
        unsubscribe()
      } catch {
        /* best effort */
      }
      this.states.delete(sessionId)
      throw wrapCdpError(err, 'cdp_error', 'Overlay.setInspectMode failed')
    }
  }

  private async applyInspectMode(
    sessionId: string,
    multi: boolean,
    highlightRgb?: AnnotationRgb
  ): Promise<void> {
    await this.manager.sendCommand(sessionId, 'Overlay.setInspectMode', {
      mode: 'searchForNode',
      highlightConfig: multi ? buildMultiHighlightConfig(highlightRgb) : SINGLE_HIGHLIGHT_CONFIG
    })
  }

  /**
   * Deactivate picker mode on a session. Idempotent. Safe to call even if
   * `enterPicker` never succeeded — any of the steps that may throw are
   * individually swallowed.
   */
  async exitPicker(sessionId: string): Promise<void> {
    const state = this.states.get(sessionId)
    this.states.delete(sessionId)

    try {
      await this.manager.sendCommand(sessionId, 'Overlay.setInspectMode', {
        mode: 'none',
        highlightConfig: {}
      })
    } catch {
      // Session may be torn down already — fine.
    }
    try {
      await this.manager.sendCommand(sessionId, 'Overlay.hideHighlight')
    } catch {
      // Ditto.
    }
    if (state) {
      try {
        state.unsubscribe()
      } catch {
        /* best effort */
      }
    }
  }

  /**
   * Force-teardown hook for session crash / swap. Does not touch CDP (the
   * debugger is already gone by the time this fires), just clears local
   * state so the next enterPicker starts from scratch.
   */
  forget(sessionId: string): void {
    const state = this.states.get(sessionId)
    if (!state) return
    this.states.delete(sessionId)
    try {
      state.unsubscribe()
    } catch {
      /* best effort */
    }
  }

  /** True if the given session currently has picker mode active. */
  isPicking(sessionId: string): boolean {
    return this.states.has(sessionId)
  }

  /** True if the given session currently has multi-node Annotate picker active. */
  isMultiPicking(sessionId: string): boolean {
    return Boolean(this.states.get(sessionId)?.multi)
  }

  // ---------------------------------------------------------------------------
  // Private — CDP event handlers
  // ---------------------------------------------------------------------------

  /**
   * A click inside the inspect overlay fires `Overlay.inspectNodeRequested`
   * with the backendNodeId of the clicked element. In single-pick mode we
   * exit immediately (WS-C OQ#2). In multi-pick mode (WS66-4 / BR7), Chromium
   * still disables inspect mode internally after firing the event, so we
   * re-arm `Overlay.setInspectMode` to continue the review sweep.
   */
  private handleInspectNodeRequested(
    sessionId: string,
    params: OverlayInspectNodeRequestedParams
  ): void {
    const state = this.states.get(sessionId)
    if (!state) return
    const isMulti = state.multi
    this.sink.onPick({ sessionId, backendNodeId: params.backendNodeId, multi: isMulti })
    if (!isMulti) {
      // Fire-and-forget exit — we don't want the pick push event to wait on the
      // setInspectMode('none') round-trip. Errors here are swallowed by
      // exitPicker itself.
      void this.exitPicker(sessionId)
      return
    }
    state.lastHoverNodeId = null
    // Re-arm inspect mode because Chromium turns searchForNode off after a pick.
    void (async () => {
      const current = this.states.get(sessionId)
      if (!current?.multi) return
      try {
        await this.applyInspectMode(sessionId, true, current.highlightRgb)
      } catch {
        // Session may have navigated, exited, or closed while re-arming.
      }
    })()
  }

  /**
   * Overlay.nodeHighlightRequested fires continuously as the cursor moves
   * inside the inspect mode. It carries a frontend nodeId; we convert it to
   * a backendNodeId via `DOM.describeNode` so the sink can emit a stable
   * identifier the renderer store can reason about. Overlay re-fires for
   * every mouse move over the same element, so only a changed node pays the
   * round-trip.
   */
  private async handleNodeHighlightRequested(
    sessionId: string,
    params: OverlayNodeHighlightRequestedParams
  ): Promise<void> {
    const state = this.states.get(sessionId)
    if (!state || state.lastHoverNodeId === params.nodeId) return
    state.lastHoverNodeId = params.nodeId
    try {
      const described = await this.manager.sendCommand<DomDescribeNodeResult>(
        sessionId,
        'DOM.describeNode',
        { nodeId: params.nodeId, depth: 0, pierce: false }
      )
      // Drop late hover resolutions if picker exited or restarted while awaiting.
      if (this.states.get(sessionId) !== state) return
      this.sink.onHover({ sessionId, backendNodeId: described.node.backendNodeId })
    } catch {
      // Hover events are best-effort — a describeNode failure (e.g. the
      // cursor left the preview before the call resolved) just means we
      // skip this frame's hover event. Not an error worth surfacing. Forget
      // the node so the next highlight of it tries again.
      if (state.lastHoverNodeId === params.nodeId) state.lastHoverNodeId = null
    }
  }
}

// -----------------------------------------------------------------------------
// Error wrapping
// -----------------------------------------------------------------------------

function wrapCdpError(err: unknown, code: PreviewError['code'], prefix: string): PickerError {
  const message = err instanceof Error ? err.message : String(err)
  return new PickerError(code, `${prefix}: ${message}`)
}
