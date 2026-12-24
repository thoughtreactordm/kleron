// Wires `preview:session:*` and `preview:picker:*` push events into `usePreviewStore`. Each event
// is checked against the store's current session epoch first, so stale events from before a
// navigation, HMR or crash are dropped.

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

// Minimal typed shape of `window.kleron.preview`, re-declared so this module stays decoupled from
// the preload package. `getPreviewBridge()` throws if the preload export is unregistered, rather
// than letting calls silently no-op.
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
      // No main-side `resolveBySource` yet, so a selection cannot be re-resolved across navigation
      // or HMR. Returning `not_found` clears it and sets `rebind_failed`, the correct user-visible
      // behavior until the CDP wrappers card lands.
      return { ok: false, reason: 'not_found' }
    }
  }
}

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
 * Primary composable consumed by PickerHud / BUILD surfaces. Subscribes to the preload lifecycle
 * events on mount and tears them down on scope dispose. Epoch mismatches are dropped silently.
 */
/**
 * `activeSessionId` binds the preview store's active session to what the BUILD view renders,
 * usually the current project's preview session. A change re-binds via `setActiveSession`, which
 * clears selection, resets the epoch and exits picker mode.
 */
export interface UsePreviewOptions {
  activeSessionId?: MaybeRefOrGetter<string | null>
}

/**
 * Tracks which mounted `usePreview()` owns the shared store bridge and jump handler. Two warm
 * spaces can mount a `PreviewPanel` at once, and evicting a hidden one must not wipe the active
 * space's bridge.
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
    // Source jump lands on the exact line and column from `data-kleron-source`. `useFileOpen`
    // forces the CODE view open; the code store stashes the reveal on the tab if the editor isn't
    // mounted yet and applies it on mount.
    setJumpToSourceHandler(jumpHandler)
  }

  if (isShownGrid()) claimStoreOwnership()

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

  // Shows a CDP highlight on the editable element while a selection is active, giving the user an
  // anchor for what the command strip operates on. The picker replaces the overlay itself, so only
  // the post-pick state is managed here.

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
