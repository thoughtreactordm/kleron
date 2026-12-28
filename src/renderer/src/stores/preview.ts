// Selection is bound to (activeSessionId, sessionEpoch); navigation bumps the epoch, and a crash
// clears it. backendNodeId is session-local and must never cross a lifecycle event: the
// durable identity is editable.source file:line:column.

import { notifyError } from '@renderer/utils/notifyError'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { PreviewSelection, SelectedElement } from '@shared/preview/types'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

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

  /**
   * Wire the bridge surface. Called once by `usePreview()` on mount. Safe to
   * call repeatedly — the most recent bridge wins, which is what we want for
   * HMR re-mounts of the composable.
   */
  function setBridge(next: PreviewStoreBridge | null): void {
    bridge = next
  }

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
   * Reachable from the palette and a shortcut with the Preview panel closed, so every failure is
   * reported here.
   */
  async function enterPickerMode(): Promise<void> {
    // The bridge only exists while the Preview panel is mounted (usePreview).
    if (!activeSessionId.value || !bridge) {
      notifyError({
        title: "Couldn't start the element picker",
        description: 'Open the Preview panel and start a preview first.'
      })
      return
    }
    try {
      const b = _requireBridge()
      await b.enterPickerMode(activeSessionId.value)
      pickerActive.value = true
    } catch (err) {
      pickerActive.value = false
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
    }
  }

  async function selectNode(backendNodeId: number): Promise<void> {
    const sessionId = activeSessionId.value
    if (!sessionId) return
    // Main-side picker auto-exits on every pick, so mirror that here immediately. Otherwise a slow
    // or failing inspect leaves the UI stuck in the picking state.
    pickerActive.value = false
    pickerHoverNodeId.value = null

    // Capture the epoch BEFORE the async call so a stale response against a
    // bumped epoch (nav/crash mid-flight) can be discarded.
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
    } catch (err) {
      notifyError({
        title: "Couldn't inspect that element",
        description: 'It may have changed or left the page. Start the picker and click it again.',
        error: err
      })
    }
  }

  function clearSelection(): void {
    selection.value = null
    pickerHoverNodeId.value = null
  }

  function handleNavigation(url: string): void {
    // `url` is accepted for future use (URL-scoped heuristics / telemetry);
    // today we only need the bump + clear.
    void url
    sessionEpoch.value += 1
    // Main exits picking on navigation (the new document has no inspect mode).
    pickerActive.value = false
    clearSelection()
  }

  function handleSessionCrash(): void {
    clearSelection()
    pickerActive.value = false
  }

  return {
    pickerActive,
    pickerHoverNodeId,
    selection,
    activeSessionId,
    sessionEpoch,
    setBridge,
    setActiveSession,
    setPickerHover,
    enterPickerMode,
    exitPickerMode,
    selectNode,
    clearSelection,
    handleNavigation,
    handleSessionCrash
  }
})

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
})
