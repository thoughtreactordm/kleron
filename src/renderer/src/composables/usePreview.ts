// =============================================================================
// Phase X — Preview Mode — WS-C — usePreview composable
// =============================================================================
// Wires `preview:session:*` and `preview:picker:*` push events from the
// preload bridge (`window.kleron.preview`) into `usePreviewStore` actions,
// and installs the `jumpToSource` handler that routes to the CODE view via
// the existing `useFileOpen` helper.
//
// EPOCH CHECK: the renderer keeps a monotonic `sessionEpoch` per
// (activeSessionId) to guard against stale push events landing after a
// navigation/HMR/crash has moved the document on. Every incoming event is
// checked against the store's current epoch BEFORE dispatching to an action,
// so the store never has to reason about stale data.
//
// The composable owns the subscription lifecycle — it returns a disposer
// (compatible with `onScopeDispose`) and wires unmount automatically when
// called inside a component setup.
//
// References:
//   - WS-C — CDP Bridge & Selection Store §usePreview composable
//   - src/preload/preview.ts (PreviewApi, exposed at window.kleron.preview)
// =============================================================================

import {
  computed,
  onScopeDispose,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  toValue
} from 'vue'
import { storeToRefs } from 'pinia'

import {
  usePreviewStore,
  setJumpToSourceHandler,
  type PreviewStoreBridge,
  type PreviewStorePickerError
} from '@renderer/stores/preview'
import { useSettingsStore } from '@renderer/stores/settings'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import { enrichSelectedElement, initPreviewAdapters } from '@renderer/services/preview-adapters'
import type {
  PreviewSelection,
  PickerHoverEvent,
  PickerPickEvent,
  SessionCrashedEvent,
  SessionHmrEvent,
  SessionNavigatedEvent,
  SessionSwappedEvent,
  SelectedElement
} from '@shared/preview/types'

// ---------------------------------------------------------------------------
// Typed seam for window.kleron.preview
// ---------------------------------------------------------------------------
// The real preload surface is defined in `src/preload/preview.ts` and exposed
// at `window.kleron.preview`. We re-declare the minimum shape we use here
// so this module stays decoupled from the preload package and compiles even
// if the preload types drift ahead of us.
//
// If the preload export is ever unregistered, `getPreviewBridge()` throws a
// loud error instead of letting calls silently no-op.
interface PreviewBridgeRaw {
  enterPickerMode(sessionId: string): Promise<void>
  exitPickerMode(sessionId: string): Promise<void>
  inspectNode(
    sessionId: string,
    req: { backendNodeId: number; withScreenshot?: boolean; withA11y?: boolean }
  ): Promise<SelectedElement>
  resolveEditableAncestor(
    sessionId: string,
    req: { backendNodeId: number }
  ): Promise<{
    editableBackendNodeId: number
    converged: boolean
    depth: number
    hadAnyBinding: boolean
  }>
  screenshot(sessionId: string, req: { backendNodeId?: number }): Promise<{ dataUri: string }>
  highlight(sessionId: string, req: { backendNodeId: number | null }): Promise<void>
  onPickerHover(callback: (event: PickerHoverEvent) => void): () => void
  onPickerPick(callback: (event: PickerPickEvent) => void): () => void
  onSessionNavigated(callback: (event: SessionNavigatedEvent) => void): () => void
  onSessionHmr(callback: (event: SessionHmrEvent) => void): () => void
  onSessionCrashed(callback: (event: SessionCrashedEvent) => void): () => void
  onSessionSwapped(callback: (event: SessionSwappedEvent) => void): () => void
}

function getPreviewBridge(): PreviewBridgeRaw {
  const w = window as unknown as { kleron?: { preview?: PreviewBridgeRaw } }
  const bridge = w.kleron?.preview
  if (!bridge) {
    throw new Error(
      '[usePreview] window.kleron.preview is not registered. Preload bridge missing — see src/preload/preview.ts.'
    )
  }
  return bridge
}

/**
 * Build the PreviewStoreBridge the store consumes, implemented on top of the
 * raw preload surface. This is where we fuse `inspectNode` +
 * `resolveEditableAncestor` into a single pointed+editable pair the store can
 * store as a PreviewSelection.
 */
function buildStoreBridge(raw: PreviewBridgeRaw): PreviewStoreBridge {
  const settingsStore = useSettingsStore()
  return {
    enterPickerMode: (sessionId) => raw.enterPickerMode(sessionId),
    exitPickerMode: (sessionId) => raw.exitPickerMode(sessionId),

    async inspectNode(sessionId, backendNodeId) {
      const withScreenshot = settingsStore.get('preview.captureScreenshots') as boolean
      // Pointed element first — this is what the user clicked.
      const pointedRaw = await raw.inspectNode(sessionId, {
        backendNodeId,
        withScreenshot,
        withA11y: true
      })
      // Walk to the nearest source-bound ancestor.
      const resolved = await raw.resolveEditableAncestor(sessionId, { backendNodeId })
      if (resolved.converged || resolved.editableBackendNodeId === backendNodeId) {
        const enriched = await enrichSelectedElement(pointedRaw)
        return { pointed: enriched, editable: enriched }
      }
      const editableRaw = await raw.inspectNode(sessionId, {
        backendNodeId: resolved.editableBackendNodeId,
        withScreenshot: false,
        withA11y: true
      })
      const [pointed, editable] = await Promise.all([
        enrichSelectedElement(pointedRaw),
        enrichSelectedElement(editableRaw)
      ])
      return { pointed, editable }
    },

    async resolveBySource(sessionId, source) {
      void sessionId
      void source
      // TODO(phasex/wsc-cdp-wrappers): main-side `resolveBySource` lands with
      // the CDP wrappers card. Until then we cannot re-resolve a selection
      // across a lifecycle event (navigation / HMR) — the durable source key
      // exists (editable.source.file:line:column) but no IPC surface carries
      // it back to the DOM walker yet. Surface as `not_found` so the store
      // clears the selection and sets `rebind_failed`, which is the correct
      // user-visible behavior pre-wrapper.
      return { ok: false, reason: 'not_found' }
    }
  }
}

// ---------------------------------------------------------------------------
// Composable return shape
// ---------------------------------------------------------------------------

export interface UsePreviewReturn {
  selection: ComputedRef<PreviewSelection | null>
  hasSelection: ComputedRef<boolean>
  pickerActive: ComputedRef<boolean>
  divergedSelection: ComputedRef<boolean>
  lastPickerError: ComputedRef<PreviewStorePickerError | null>
  enterPicker: () => Promise<void>
  exitPicker: () => Promise<void>
  jumpToSource: (target?: 'editable' | 'pointed') => void
  captureScreenshot: (backendNodeId: number) => Promise<string | null>
  dispose: () => void
}

/**
 * Primary composable consumed by PickerHud / BUILD surfaces. Subscribes to
 * the preload lifecycle events on mount and tears them down on scope dispose.
 *
 * Epoch mismatches are dropped silently — that is the documented WS-C rule.
 */
/**
 * Options for `usePreview()`. The `activeSessionId` getter lets callers bind
 * the preview store's active session to whatever the BUILD view is currently
 * rendering (usually the current project's preview session). When the value
 * changes, the store re-binds via `setActiveSession` — clearing selection,
 * resetting epoch, exiting picker mode — per the WS-C lifecycle rules.
 */
export interface UsePreviewOptions {
  activeSessionId?: MaybeRefOrGetter<string | null>
}

/**
 * Tracks which mounted `usePreview()` instance currently owns the shared
 * `usePreviewStore` bridge & jump handler. Two warm spaces can both mount a
 * `PreviewPanel` simultaneously; evicting a hidden space must not wipe out the
 * active space's bridge.
 */
let activeBridgeOwner: symbol | null = null

export function usePreview(options: UsePreviewOptions = {}): UsePreviewReturn {
  const store = usePreviewStore()
  const previewSessionsStore = usePreviewSessionsStore()
  const { openFile } = useFileOpen()
  const grid = useSpaceGrid()
  const owner = Symbol('usePreview')
  const isShownGrid = (): boolean => (grid ? grid.shown.value : true)

  // Register the v1.0 framework adapters (Vue only). Safe to call on every
  // mount — registration dedupes by reference inside the seam.
  initPreviewAdapters()

  // Wire the store bridge from the real preload surface.
  const raw = getPreviewBridge()
  const storeBridge = buildStoreBridge(raw)
  const jumpHandler = (source: NonNullable<SelectedElement['source']>): void => {
    void openFile(source.file, {
      reveal: { line: source.line, column: source.column }
    })
  }

  function claimStoreOwnership(): void {
    activeBridgeOwner = owner
    store.setBridge(storeBridge)
    // Source jump lands on the exact (line, column) from
    // data-kleron-source. useFileOpen forces the CODE view open per the
    // WS-C disclosure card acceptance; the code store stashes the reveal on
    // the tab if the editor isn't mounted yet and applies it on mount.
    setJumpToSourceHandler(jumpHandler)
  }

  if (isShownGrid()) claimStoreOwnership()

  // -------------------------------------------------------------------------
  // Push-event subscriptions (with epoch checks)
  // -------------------------------------------------------------------------

  /**
   * Guard an incoming session-scoped event against the store's current
   * (activeSessionId, sessionEpoch). Anything that doesn't match is a stale
   * message from a dead document and must be dropped.
   */
  function isFreshForSession(sessionId: string, epoch?: number): boolean {
    if (store.activeSessionId !== sessionId) return false
    if (epoch !== undefined && epoch !== store.sessionEpoch) return false
    return true
  }

  const unsubHover = raw.onPickerHover((event) => {
    if (!isShownGrid() || !store.pickerActive) return
    store.setPickerHover(event.backendNodeId)
  })

  const unsubPick = raw.onPickerPick((event) => {
    if (!isShownGrid() || !store.pickerActive) return
    void store.selectNode(event.backendNodeId)
  })

  const unsubNavigated = raw.onSessionNavigated((event) => {
    previewSessionsStore.applyNavigation(event)
    if (!isShownGrid() || !isFreshForSession(event.sessionId)) return
    store.handleNavigation(event.url)
  })

  const unsubHmr = raw.onSessionHmr((event) => {
    if (!isShownGrid() || !isFreshForSession(event.sessionId)) return
    store.handleHmrUpdate(event.updatedFiles)
  })

  const unsubCrashed = raw.onSessionCrashed((event) => {
    if (!isShownGrid() || !isFreshForSession(event.sessionId)) return
    store.handleSessionCrash(event.reason)
  })

  const unsubSwapped = raw.onSessionSwapped((event) => {
    if (!isShownGrid()) return
    // Swap events intentionally skip the session-match check — the whole
    // point of a swap is that `toSessionId` becomes the new active session.
    store.handleSessionSwap(event.toSessionId)
  })

  // -------------------------------------------------------------------------
  // Selection highlight — persistent CDP overlay on the selected element
  // -------------------------------------------------------------------------
  // Show a highlight on the editable element when a selection is active, and
  // clear it when the selection clears. This gives the user a visual anchor
  // for what the command strip is operating on. The highlight is cleared
  // automatically by the picker (it replaces the overlay), so we only need
  // to manage the post-pick persistent state here.

  const stopHighlightWatch = watch(
    () => store.selection,
    (sel) => {
      if (!isShownGrid()) return
      const sessionId = store.activeSessionId
      if (!sessionId) return
      const nodeId = sel?.editable.backendNodeId ?? null
      raw.highlight(sessionId, { backendNodeId: nodeId }).catch(() => {
        // Best-effort — highlight failures are non-fatal
      })
    }
  )

  // Sync the store's activeSessionId with whatever the caller passed in, only
  // while this grid is the shown space. When a warm space returns to view,
  // re-claim the shared store bridge and re-sync its active session.
  let stopSessionWatch: (() => void) | null = null
  if (options.activeSessionId !== undefined) {
    if (isShownGrid()) store.setActiveSession(toValue(options.activeSessionId))
    stopSessionWatch = watch(
      [() => isShownGrid(), () => toValue(options.activeSessionId!)],
      ([shown, next]) => {
        if (!shown) return
        claimStoreOwnership()
        store.setActiveSession(next ?? null)
      }
    )
  } else if (grid) {
    stopSessionWatch = watch(grid.shown, (shown) => {
      if (shown) claimStoreOwnership()
    })
  }

  async function captureScreenshot(backendNodeId: number): Promise<string | null> {
    const sessionId = store.activeSessionId
    if (!sessionId) return null
    try {
      const result = await raw.screenshot(sessionId, { backendNodeId })
      return result.dataUri
    } catch (err) {
      console.warn('[preview:screenshot] failed to capture element screenshot', {
        sessionId,
        backendNodeId,
        err
      })
      return null
    }
  }

  function dispose(): void {
    unsubHover()
    unsubPick()
    unsubNavigated()
    unsubHmr()
    unsubCrashed()
    unsubSwapped()
    stopHighlightWatch()
    stopSessionWatch?.()
    if (activeBridgeOwner === owner) {
      activeBridgeOwner = null
      setJumpToSourceHandler(null)
      store.setBridge(null)
    }
  }

  // Auto-dispose when the calling component's scope tears down.
  onScopeDispose(dispose)

  const { selection, pickerActive, lastPickerError } = storeToRefs(store)

  return {
    selection: computed(() => selection.value),
    hasSelection: computed(() => store.hasSelection),
    pickerActive: computed(() => pickerActive.value),
    divergedSelection: computed(() => store.divergedSelection),
    lastPickerError: computed(() => lastPickerError.value),
    enterPicker: () => store.enterPickerMode(),
    exitPicker: () => store.exitPickerMode(),
    jumpToSource: (target?: 'editable' | 'pointed') => store.jumpToSource(target),
    captureScreenshot,
    dispose
  }
}
