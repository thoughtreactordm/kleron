// =============================================================================
// Phase X — Preview Mode — WS-C — usePreviewStore
// =============================================================================
// Single Pinia store owning the renderer-side selection lifecycle for Preview
// Mode. Tracks picker mode, the active PreviewSelection (pointed + editable),
// and the (activeSessionId, sessionEpoch) pair that scopes every CDP response
// to one preview-session document lifetime.
//
// Lifecycle rules (WS-C §usePreviewStore):
//   - Selection is bound to (activeSessionId, sessionEpoch). Any response or
//     event against a mismatched epoch is silently dropped by the consumer
//     (usePreview composable) before it reaches store actions.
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
//   - WS-C — CDP Bridge & Selection Store §usePreviewStore
// =============================================================================

import { notifyError } from '@renderer/utils/notifyError'
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { PreviewSelection, SelectedElement } from '@shared/preview/types'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

/**
 * Minimal error shape the store surfaces for picker / selection failures.
 * Mirrors a subset of PreviewError — we keep it local rather than reusing
 * PreviewError because some failure codes originate in the store itself
 * (e.g. `ambiguous_rebind`, `rebind_failed`, `session_crashed`) and are not
 * part of the IPC-level PreviewErrorCode union.
 */
export interface PreviewStorePickerError {
  code: string
  message: string
}

/**
 * Bridge surface the store calls into for picker mode + selection resolution.
 * Injected via `setBridge()` so the composable (which owns the
 * window.kleron.preview seam) can wire it up once on mount.
 */
export interface PreviewStoreBridge {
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
let bridge: PreviewStoreBridge | null = null

function generateSelectionId(): string {
  return crypto.randomUUID()
}

export const usePreviewStore = defineStore('preview', () => {
  const pickerActive = ref(false)
  const pickerHoverNodeId = ref<number | null>(null)
  const selection = ref<PreviewSelection | null>(null)
  const activeSessionId = ref<string | null>(null)
  const sessionEpoch = ref(0)
  const lastPickerError = ref<PreviewStorePickerError | null>(null)

  const hasSelection = computed<boolean>(() => selection.value !== null)
  const divergedSelection = computed<boolean>(
    () => selection.value !== null && selection.value.converged === false
  )
  const editableSource = computed<SelectedElement['source']>(
    () => selection.value?.editable.source ?? null
  )
  const pointedSource = computed<SelectedElement['source']>(
    () => selection.value?.pointed.source ?? null
  )
  const canJumpToSource = computed<boolean>(() => selection.value?.editable.source != null)

  /**
   * Wire the bridge surface. Called once by `usePreview()` on mount. Safe to
   * call repeatedly — the most recent bridge wins, which is what we want for
   * HMR re-mounts of the composable.
   */
  function setBridge(next: PreviewStoreBridge | null): void {
    bridge = next
  }

  /** Current bridge, throws if the composable hasn't wired one yet. */
  function _requireBridge(): PreviewStoreBridge {
    if (!bridge) {
      throw new Error(
        '[usePreviewStore] PreviewStoreBridge is not wired. Mount usePreview() before calling picker/selection actions.'
      )
    }
    return bridge
  }

  function setActiveSession(sessionId: string | null): void {
    if (activeSessionId.value === sessionId) return
    activeSessionId.value = sessionId
    sessionEpoch.value = 0
    clearSelection()
  }

  function setPickerHover(backendNodeId: number | null): void {
    pickerHoverNodeId.value = backendNodeId
  }

  /**
   * Reachable from the palette and a shortcut with the Preview panel closed, so
   * every failure is reported here rather than left in `lastPickerError` for a
   * panel that may not exist (WS18-9 R9).
   */
  async function enterPickerMode(): Promise<void> {
    // The bridge only exists while the Preview panel is mounted (usePreview).
    if (!activeSessionId.value || !bridge) {
      lastPickerError.value = {
        code: 'no_session',
        message: 'Cannot enter picker mode without an active preview session.'
      }
      notifyError({
        title: "Couldn't start the element picker",
        description: 'Open the Preview panel and start a preview first.'
      })
      return
    }
    // Clear any stale error from a previous pick attempt so the UI reflects
    // the fresh activation cleanly.
    lastPickerError.value = null
    try {
      const b = _requireBridge()
      await b.enterPickerMode(activeSessionId.value)
      pickerActive.value = true
    } catch (err) {
      pickerActive.value = false
      lastPickerError.value = {
        code: 'picker_enter_failed',
        message: (err as Error).message
      }
      notifyError({ title: "Couldn't start the element picker", error: err })
    }
  }

  async function exitPickerMode(): Promise<void> {
    const sessionId = activeSessionId.value
    pickerActive.value = false
    pickerHoverNodeId.value = null
    if (!sessionId) return
    try {
      const b = _requireBridge()
      await b.exitPickerMode(sessionId)
    } catch (err) {
      console.error('[usePreviewStore] exitPickerMode failed:', err)
      lastPickerError.value = {
        code: 'picker_exit_failed',
        message: (err as Error).message
      }
    }
  }

  async function selectNode(backendNodeId: number): Promise<void> {
    const sessionId = activeSessionId.value
    if (!sessionId) {
      lastPickerError.value = {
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
    pickerActive.value = false
    pickerHoverNodeId.value = null

    // Capture the epoch BEFORE the async call so a stale response against a
    // bumped epoch (nav/HMR/crash mid-flight) can be discarded.
    const epochAtDispatch = sessionEpoch.value
    try {
      const b = _requireBridge()
      const { pointed, editable } = await b.inspectNode(sessionId, backendNodeId)
      if (sessionEpoch.value !== epochAtDispatch || activeSessionId.value !== sessionId) {
        return
      }
      selection.value = {
        pointed,
        editable,
        converged: pointed.backendNodeId === editable.backendNodeId,
        selectionId: generateSelectionId(),
        sessionEpoch: sessionEpoch.value
      }
      lastPickerError.value = null
    } catch (err) {
      // Log the full error (not just .message) so stack + nested
      // previewError fields land in the DevTools console. The PickerHud
      // surfaces the short .message to the user.
      console.error('[usePreviewStore] selectNode failed:', err)
      lastPickerError.value = {
        code: 'inspect_failed',
        message: (err as Error).message
      }
    }
  }

  function clearSelection(): void {
    selection.value = null
    pickerHoverNodeId.value = null
  }

  /**
   * Re-resolve the current selection from its durable source key.
   *
   * DURABLE KEY RULE: selection identity is `editable.source.file:line:column`.
   * `backendNodeId` is NOT usable across a lifecycle event — the CDP node map
   * is invalidated on navigation/HMR, so we must walk the DOM again from the
   * source-binding side and re-mint backendNodeIds.
   */
  async function refreshSelection(): Promise<void> {
    const sessionId = activeSessionId.value
    const current = selection.value
    if (!sessionId || !current) return

    const source = current.editable.source
    if (!source) {
      // Selection was unbindable to begin with — nothing to re-resolve to.
      clearSelection()
      lastPickerError.value = {
        code: 'rebind_failed',
        message: 'Previous selection had no source binding and cannot be re-resolved.'
      }
      return
    }

    const epochAtDispatch = sessionEpoch.value
    try {
      const b = _requireBridge()
      const result = await b.resolveBySource(sessionId, source)
      if (sessionEpoch.value !== epochAtDispatch || activeSessionId.value !== sessionId) {
        return
      }
      if (!result.ok) {
        clearSelection()
        lastPickerError.value =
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
      selection.value = {
        pointed: result.pointed,
        editable: result.editable,
        converged: result.pointed.backendNodeId === result.editable.backendNodeId,
        selectionId: generateSelectionId(),
        sessionEpoch: sessionEpoch.value
      }
      lastPickerError.value = null
    } catch (err) {
      console.error('[usePreviewStore] refreshSelection failed:', err)
      clearSelection()
      lastPickerError.value = {
        code: 'rebind_failed',
        message: (err as Error).message
      }
    }
  }

  /**
   * Fires whatever CODE-view open action the host wired in via
   * `setJumpToSourceHandler`. Default is a no-op so the store can be used in
   * isolation (tests, headless contexts) without a router.
   */
  function jumpToSource(target: 'editable' | 'pointed' = 'editable'): void {
    const sel = selection.value
    if (!sel) return
    const source = target === 'editable' ? sel.editable.source : sel.pointed.source
    if (!source) return
    jumpToSourceHandler(source)
  }

  // --- Lifecycle event handlers (called by usePreview composable) ----------

  function handleNavigation(url: string): void {
    // `url` is accepted for future use (URL-scoped heuristics / telemetry);
    // today we only need the bump + refresh.
    void url
    sessionEpoch.value += 1
    // Main exits picking on navigation (the new document has no inspect mode).
    pickerActive.value = false
    pickerHoverNodeId.value = null
    // Fire-and-forget; errors are captured into lastPickerError by the action.
    void refreshSelection()
  }

  function handleHmrUpdate(updatedFiles: string[]): void {
    const sel = selection.value
    if (!sel) return
    const file = sel.editable.source?.file
    if (!file) return
    if (!updatedFiles.includes(file)) return
    void refreshSelection()
  }

  function handleSessionCrash(reason = 'Preview session crashed.'): void {
    clearSelection()
    pickerActive.value = false
    lastPickerError.value = {
      code: 'session_crashed',
      message: reason
    }
  }

  function handleSessionSwap(nextSessionId: string): void {
    clearSelection()
    pickerActive.value = false
    activeSessionId.value = nextSessionId
    sessionEpoch.value = 0
    lastPickerError.value = null
  }

  return {
    pickerActive,
    pickerHoverNodeId,
    selection,
    activeSessionId,
    sessionEpoch,
    lastPickerError,
    hasSelection,
    divergedSelection,
    editableSource,
    pointedSource,
    canJumpToSource,
    setBridge,
    _requireBridge,
    setActiveSession,
    setPickerHover,
    enterPickerMode,
    exitPickerMode,
    selectNode,
    clearSelection,
    refreshSelection,
    jumpToSource,
    handleNavigation,
    handleHmrUpdate,
    handleSessionCrash,
    handleSessionSwap
  }
})

// ---------------------------------------------------------------------------
// jumpToSource handler seam
// ---------------------------------------------------------------------------
// The store cannot import `useRouter` directly (Pinia stores may be
// instantiated outside a component setup scope). The composable installs a
// handler during `usePreview()` setup — see `usePreview.ts` — which wires the
// existing `useFileOpen` path. Default is a no-op so unit tests and
// router-less contexts don't blow up.

type JumpToSourceHandler = (source: NonNullable<SelectedElement['source']>) => void

let jumpToSourceHandler: JumpToSourceHandler = () => {
  // no-op default
}

export function setJumpToSourceHandler(handler: JumpToSourceHandler | null): void {
  jumpToSourceHandler = handler ?? (() => {})
}

// The picker and its selection belong to the shown space's preview document:
// leaving the space drops them.
const lifecycle = useProjectLifecycle()
lifecycle.onSpaceLeave(() => {
  const store = usePreviewStore()
  store.clearSelection()
  store.pickerActive = false
  store.pickerHoverNodeId = null
  store.activeSessionId = null
  store.sessionEpoch = 0
  store.lastPickerError = null
})
