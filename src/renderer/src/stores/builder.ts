// =============================================================================
// Phase X — Builder Mode — WS-C — useBuilderStore
// =============================================================================
// Single Pinia store owning the renderer-side selection lifecycle for Builder
// Mode. Tracks picker mode, the active BuilderSelection (pointed + editable),
// and the (activeSessionId, sessionEpoch) pair that scopes every CDP response
// to one preview-session document lifetime.
//
// Lifecycle rules (WS-C §useBuilderStore):
//   - Selection is bound to (activeSessionId, sessionEpoch). Any response or
//     event against a mismatched epoch is silently dropped by the consumer
//     (useBuilder composable) before it reaches store actions.
//   - Navigation bumps sessionEpoch and triggers a re-resolve against the
//     stored source key.
//   - HMR only triggers a re-resolve when the current selection's editable
//     source file is in the updatedFiles list.
//   - Crash clears the selection and stores a `session_crashed` error.
//   - Swap clears the selection, switches activeSessionId, and resets the
//     epoch to 0.
//
// DURABLE KEY RULE: `backendNodeId` is a session-local cache only. The durable
// selection identity is `editable.source.file:line:column`. backendNodeId must
// never be compared across an HMR reload / navigation / swap. Any code path
// that carries a backendNodeId across a lifecycle event is a bug.
//
// References:
//   - Phase X Charter §3.4 (SelectedElement), §V3 (selection identity rules)
//   - WS-C — CDP Bridge & Selection Store §useBuilderStore
// =============================================================================

import { defineStore } from 'pinia'
import type { BuilderSelection, SelectedElement } from '@shared/builder/types'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

/**
 * Minimal error shape the store surfaces for picker / selection failures.
 * Mirrors a subset of BuilderError — we keep it local rather than reusing
 * BuilderError because some failure codes originate in the store itself
 * (e.g. `ambiguous_rebind`, `rebind_failed`, `session_crashed`) and are not
 * part of the IPC-level BuilderErrorCode union.
 */
export interface BuilderStorePickerError {
  code: string
  message: string
}

interface State {
  pickerActive: boolean
  pickerHoverNodeId: number | null
  selection: BuilderSelection | null
  activeSessionId: string | null
  sessionEpoch: number
  lastPickerError: BuilderStorePickerError | null
}

/**
 * Bridge surface the store calls into for picker mode + selection resolution.
 * Injected via `setBridge()` so the composable (which owns the
 * window.allurbase.builder seam) can wire it up once on mount.
 */
export interface BuilderStoreBridge {
  enterPickerMode(sessionId: string): Promise<void>
  exitPickerMode(sessionId: string): Promise<void>
  inspectNode(
    sessionId: string,
    backendNodeId: number
  ): Promise<{ pointed: SelectedElement; editable: SelectedElement }>
  /**
   * Re-resolve a selection by its durable source key. Returns the fresh
   * pointed + editable pair, or reports the rebind outcome so the store can
   * surface `ambiguous_rebind` / `rebind_failed`.
   */
  resolveBySource(
    sessionId: string,
    source: NonNullable<SelectedElement['source']>
  ): Promise<
    | { ok: true; pointed: SelectedElement; editable: SelectedElement }
    | { ok: false; reason: 'ambiguous' | 'not_found' }
  >
}

// Module-scope bridge slot. Stays null until the composable wires one in;
// actions that need it throw a clear error when unset so missing main-side
// wiring surfaces loudly rather than as a silent no-op.
let bridge: BuilderStoreBridge | null = null

function generateSelectionId(): string {
  return crypto.randomUUID()
}

export const useBuilderStore = defineStore('builder', {
  state: (): State => ({
    pickerActive: false,
    pickerHoverNodeId: null,
    selection: null,
    activeSessionId: null,
    sessionEpoch: 0,
    lastPickerError: null
  }),

  getters: {
    hasSelection(state): boolean {
      return state.selection !== null
    },
    divergedSelection(state): boolean {
      return state.selection !== null && state.selection.converged === false
    },
    editableSource(state): SelectedElement['source'] {
      return state.selection?.editable.source ?? null
    },
    pointedSource(state): SelectedElement['source'] {
      return state.selection?.pointed.source ?? null
    },
    canJumpToSource(state): boolean {
      return state.selection?.editable.source != null
    }
  },

  actions: {
    /**
     * Wire the bridge surface. Called once by `useBuilder()` on mount. Safe to
     * call repeatedly — the most recent bridge wins, which is what we want for
     * HMR re-mounts of the composable.
     */
    setBridge(next: BuilderStoreBridge | null): void {
      bridge = next
    },

    /** Current bridge, throws if the composable hasn't wired one yet. */
    _requireBridge(): BuilderStoreBridge {
      if (!bridge) {
        throw new Error(
          '[useBuilderStore] BuilderStoreBridge is not wired. Mount useBuilder() before calling picker/selection actions.'
        )
      }
      return bridge
    },

    setActiveSession(sessionId: string | null): void {
      if (this.activeSessionId === sessionId) return
      this.activeSessionId = sessionId
      this.sessionEpoch = 0
      this.clearSelection()
    },

    setPickerHover(backendNodeId: number | null): void {
      this.pickerHoverNodeId = backendNodeId
    },

    async enterPickerMode(): Promise<void> {
      if (!this.activeSessionId) {
        this.lastPickerError = {
          code: 'no_session',
          message: 'Cannot enter picker mode without an active preview session.'
        }
        return
      }
      // Clear any stale error from a previous pick attempt so the UI reflects
      // the fresh activation cleanly.
      this.lastPickerError = null
      try {
        const b = this._requireBridge()
        await b.enterPickerMode(this.activeSessionId)
        this.pickerActive = true
      } catch (err) {
        console.error('[useBuilderStore] enterPickerMode failed:', err)
        this.pickerActive = false
        this.lastPickerError = {
          code: 'picker_enter_failed',
          message: (err as Error).message
        }
      }
    },

    async exitPickerMode(): Promise<void> {
      const sessionId = this.activeSessionId
      this.pickerActive = false
      this.pickerHoverNodeId = null
      if (!sessionId) return
      try {
        const b = this._requireBridge()
        await b.exitPickerMode(sessionId)
      } catch (err) {
        console.error('[useBuilderStore] exitPickerMode failed:', err)
        this.lastPickerError = {
          code: 'picker_exit_failed',
          message: (err as Error).message
        }
      }
    },

    async selectNode(backendNodeId: number): Promise<void> {
      const sessionId = this.activeSessionId
      if (!sessionId) {
        this.lastPickerError = {
          code: 'no_session',
          message: 'Cannot select a node without an active preview session.'
        }
        return
      }
      // Main-side picker auto-exits on every pick (resolved OQ-2). Mirror
      // that here IMMEDIATELY so the command-strip button flips out of its
      // "Picking…" state before we even dispatch the inspect IPC — otherwise
      // a slow (or failing) inspect leaves the UI stuck in the picking state
      // and hides the error readout behind the hover branch.
      this.pickerActive = false
      this.pickerHoverNodeId = null

      // Capture the epoch BEFORE the async call so a stale response against a
      // bumped epoch (nav/HMR/crash mid-flight) can be discarded.
      const epochAtDispatch = this.sessionEpoch
      try {
        const b = this._requireBridge()
        const { pointed, editable } = await b.inspectNode(sessionId, backendNodeId)
        if (this.sessionEpoch !== epochAtDispatch || this.activeSessionId !== sessionId) {
          return
        }
        this.selection = {
          pointed,
          editable,
          converged: pointed.backendNodeId === editable.backendNodeId,
          selectionId: generateSelectionId(),
          sessionEpoch: this.sessionEpoch
        }
        this.lastPickerError = null
      } catch (err) {
        // Log the full error (not just .message) so stack + nested
        // builderError fields land in the DevTools console. The PickerHud
        // surfaces the short .message to the user.
        console.error('[useBuilderStore] selectNode failed:', err)
        this.lastPickerError = {
          code: 'inspect_failed',
          message: (err as Error).message
        }
      }
    },

    clearSelection(): void {
      this.selection = null
      this.pickerHoverNodeId = null
    },

    /**
     * Re-resolve the current selection from its durable source key.
     *
     * DURABLE KEY RULE: selection identity is `editable.source.file:line:column`.
     * `backendNodeId` is NOT usable across a lifecycle event — the CDP node map
     * is invalidated on navigation/HMR, so we must walk the DOM again from the
     * source-binding side and re-mint backendNodeIds.
     */
    async refreshSelection(): Promise<void> {
      const sessionId = this.activeSessionId
      const current = this.selection
      if (!sessionId || !current) return

      const source = current.editable.source
      if (!source) {
        // Selection was unbindable to begin with — nothing to re-resolve to.
        this.clearSelection()
        this.lastPickerError = {
          code: 'rebind_failed',
          message: 'Previous selection had no source binding and cannot be re-resolved.'
        }
        return
      }

      const epochAtDispatch = this.sessionEpoch
      try {
        const b = this._requireBridge()
        const result = await b.resolveBySource(sessionId, source)
        if (this.sessionEpoch !== epochAtDispatch || this.activeSessionId !== sessionId) {
          return
        }
        if (!result.ok) {
          this.clearSelection()
          this.lastPickerError =
            result.reason === 'ambiguous'
              ? {
                  code: 'ambiguous_rebind',
                  message: `Multiple nodes match ${source.file}:${source.line}:${source.column}. Selection cleared.`
                }
              : {
                  code: 'rebind_failed',
                  message: `Could not re-resolve selection at ${source.file}:${source.line}:${source.column}.`
                }
          return
        }
        this.selection = {
          pointed: result.pointed,
          editable: result.editable,
          converged: result.pointed.backendNodeId === result.editable.backendNodeId,
          selectionId: generateSelectionId(),
          sessionEpoch: this.sessionEpoch
        }
        this.lastPickerError = null
      } catch (err) {
        console.error('[useBuilderStore] refreshSelection failed:', err)
        this.clearSelection()
        this.lastPickerError = {
          code: 'rebind_failed',
          message: (err as Error).message
        }
      }
    },

    /**
     * Fires whatever CODE-view open action the host wired in via
     * `setJumpToSourceHandler`. Default is a no-op so the store can be used in
     * isolation (tests, headless contexts) without a router.
     */
    jumpToSource(target: 'editable' | 'pointed' = 'editable'): void {
      const sel = this.selection
      if (!sel) return
      const source = target === 'editable' ? sel.editable.source : sel.pointed.source
      if (!source) return
      jumpToSourceHandler(source)
    },

    // --- Lifecycle event handlers (called by useBuilder composable) ----------

    handleNavigation(url: string): void {
      // `url` is accepted for future use (URL-scoped heuristics / telemetry);
      // today we only need the bump + refresh.
      void url
      this.sessionEpoch += 1
      // Fire-and-forget; errors are captured into lastPickerError by the action.
      void this.refreshSelection()
    },

    handleHmrUpdate(updatedFiles: string[]): void {
      const sel = this.selection
      if (!sel) return
      const file = sel.editable.source?.file
      if (!file) return
      if (!updatedFiles.includes(file)) return
      void this.refreshSelection()
    },

    handleSessionCrash(reason = 'Preview session crashed.'): void {
      this.clearSelection()
      this.pickerActive = false
      this.lastPickerError = {
        code: 'session_crashed',
        message: reason
      }
    },

    handleSessionSwap(nextSessionId: string): void {
      this.clearSelection()
      this.pickerActive = false
      this.activeSessionId = nextSessionId
      this.sessionEpoch = 0
      this.lastPickerError = null
    }
  }
})

// ---------------------------------------------------------------------------
// jumpToSource handler seam
// ---------------------------------------------------------------------------
// The store cannot import `useRouter` directly (Pinia stores may be
// instantiated outside a component setup scope). The composable installs a
// handler during `useBuilder()` setup — see `useBuilder.ts` — which wires the
// existing `useFileOpen` path. Default is a no-op so unit tests and
// router-less contexts don't blow up.

type JumpToSourceHandler = (source: NonNullable<SelectedElement['source']>) => void

let jumpToSourceHandler: JumpToSourceHandler = () => {
  // no-op default
}

export function setJumpToSourceHandler(handler: JumpToSourceHandler | null): void {
  jumpToSourceHandler = handler ?? (() => {})
}

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useBuilderStore()
  store.clearSelection()
  store.pickerActive = false
  store.pickerHoverNodeId = null
  store.activeSessionId = null
  store.sessionEpoch = 0
  store.lastPickerError = null
})
