// =============================================================================
// useBrowserAnnotations — Browser Review Tray IPC Wiring (WS66-4, BR6 & BR7)
// =============================================================================
// Subscribes to `window.kleron.preview` annotation events, enriches source
// bindings via `resolveComponentName`, mirrors active tray pins onto the live
// page overlay, and exposes mode toggling / text capture / scroll-to-pin.
// =============================================================================

import { computed, onScopeDispose, toValue, watch, type MaybeRefOrGetter } from 'vue'
import type { PreviewSession } from '@shared/preview/preview'
import type {
  AnnotationDomPickedEvent,
  AnnotationModeChangedEvent,
  AnnotationOverlayPin,
  AnnotationTextCapturedEvent,
  BrowserAnnotateMode,
  BrowserAnnotationItem,
  BrowserAnnotationSourceBinding,
  CaptureTextSelectionResponse,
  ScrollToAnnotationRequest,
  SetAnnotateModeRequest,
  SyncAnnotationPinsRequest
} from '@shared/preview/annotations'
import { buildAnnotationOverlayPins } from '@shared/preview/reviewFormat'
import { buildAnnotationOverlayTheme } from '@shared/preview/annotationTheme'
import { currentTheme } from '@renderer/composables/useThemeSync'
import { useBrowserReviewTrayStore } from '@renderer/stores/browserReviewTray'
import { usePreviewStore } from '@renderer/stores/preview'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { initPreviewAdapters, resolveComponentName } from '@renderer/services/preview-adapters'
import { notifyError } from '@renderer/utils/notifyError'

interface AnnotationBridgeRaw {
  setAnnotateMode(sessionId: string, req: SetAnnotateModeRequest): Promise<void>
  captureTextSelection(sessionId: string): Promise<CaptureTextSelectionResponse>
  syncAnnotationPins(sessionId: string, req: SyncAnnotationPinsRequest): Promise<void>
  scrollToAnnotationTarget(sessionId: string, req: ScrollToAnnotationRequest): Promise<void>
  onAnnotationDomPicked(callback: (event: AnnotationDomPickedEvent) => void): () => void
  onAnnotationTextCaptured(callback: (event: AnnotationTextCapturedEvent) => void): () => void
  onAnnotationModeChanged(callback: (event: AnnotationModeChangedEvent) => void): () => void
}

function getAnnotationBridge(): AnnotationBridgeRaw | null {
  const w = window as unknown as { kleron?: { preview?: Partial<AnnotationBridgeRaw> } }
  const b = w.kleron?.preview
  if (
    !b?.setAnnotateMode ||
    !b?.captureTextSelection ||
    !b?.syncAnnotationPins ||
    !b?.scrollToAnnotationTarget ||
    !b?.onAnnotationDomPicked ||
    !b?.onAnnotationTextCaptured ||
    !b?.onAnnotationModeChanged
  ) {
    return null
  }
  return b as AnnotationBridgeRaw
}

async function enrichSourceBinding(
  binding?: BrowserAnnotationSourceBinding
): Promise<BrowserAnnotationSourceBinding | undefined> {
  if (!binding) return undefined
  if (binding.componentName) return binding
  try {
    const componentName = await resolveComponentName({
      file: binding.file,
      line: binding.line,
      column: binding.column ?? 1
    })
    return componentName ? { ...binding, componentName } : binding
  } catch {
    // Component name enrichment is optional; keep the raw file:line binding.
    return binding
  }
}

export interface UseBrowserAnnotationsOptions {
  activeSession: MaybeRefOrGetter<PreviewSession | null>
  activeTabId: MaybeRefOrGetter<string | null>
  activePageUrl: MaybeRefOrGetter<string | null>
}

export function useBrowserAnnotations(options: UseBrowserAnnotationsOptions): {
  setAnnotateMode: (mode: BrowserAnnotateMode) => Promise<void>
  toggleAnnotateMode: () => Promise<void>
  captureTextSelection: () => Promise<void>
  scrollToAnnotation: (item: BrowserAnnotationItem) => Promise<void>
  jumpToSourceBinding: (binding: BrowserAnnotationSourceBinding) => void
  syncPinsNow: () => Promise<void>
} {
  initPreviewAdapters()
  const reviewTrayStore = useBrowserReviewTrayStore()
  const previewStore = usePreviewStore()
  const spaceGrid = useSpaceGrid()
  const { openFile } = useFileOpen()
  const toast = useToast()

  const spaceId = computed(() => spaceGrid?.spaceId ?? null)
  const isShownGrid = (): boolean => (spaceGrid ? spaceGrid.shown.value : true)
  const overlayTheme = computed(() => buildAnnotationOverlayTheme(currentTheme.value))
  const bridge = getAnnotationBridge()

  async function syncPinsNow(): Promise<void> {
    if (!bridge || !isShownGrid()) return
    const session = toValue(options.activeSession)
    if (!session || session.status !== 'ready' || !session.debuggerAttached) return

    const sid = spaceId.value
    const items = reviewTrayStore.itemsFor(sid)
    const activeItemId =
      reviewTrayStore.hoveredItemIdFor(sid) ?? reviewTrayStore.activeItemIdFor(sid)
    const pins: AnnotationOverlayPin[] = buildAnnotationOverlayPins(items, {
      activeTabId: toValue(options.activeTabId),
      activePageUrl: toValue(options.activePageUrl),
      activeItemId
    })
    try {
      await bridge.syncAnnotationPins(session.id, { pins, theme: overlayTheme.value })
    } catch {
      // Transient teardown or mid-navigation race; next watch tick re-syncs.
    }
  }

  const unsubs: Array<() => void> = []
  if (bridge) {
    unsubs.push(
      bridge.onAnnotationDomPicked((event) => {
        const session = toValue(options.activeSession)
        if (!isShownGrid() || !session || event.sessionId !== session.id) return
        void (async () => {
          const sourceBinding = await enrichSourceBinding(event.node.sourceBinding)
          reviewTrayStore.addDomNode(
            {
              ...event.node,
              ...(sourceBinding ? { sourceBinding } : {})
            },
            {
              pageUrl: event.pageUrl ?? toValue(options.activePageUrl) ?? undefined,
              tabId: event.tabId ?? toValue(options.activeTabId),
              spaceId: spaceId.value
            }
          )
        })()
      })
    )

    unsubs.push(
      bridge.onAnnotationTextCaptured((event) => {
        const session = toValue(options.activeSession)
        if (!isShownGrid() || !session || event.sessionId !== session.id) return
        void (async () => {
          const sourceBinding = await enrichSourceBinding(event.capture.sourceBinding)
          reviewTrayStore.addTextHighlight(
            {
              ...event.capture,
              pageUrl: event.capture.pageUrl ?? toValue(options.activePageUrl) ?? undefined,
              ...(sourceBinding ? { sourceBinding } : {})
            },
            {
              tabId: event.tabId ?? toValue(options.activeTabId),
              spaceId: spaceId.value
            }
          )
        })()
      })
    )

    unsubs.push(
      bridge.onAnnotationModeChanged((event) => {
        const session = toValue(options.activeSession)
        if (!isShownGrid() || !session || event.sessionId !== session.id) return
        reviewTrayStore.setAnnotateModeState(event.mode, spaceId.value)
      })
    )
  }

  // Re-sync numbered pin overlays whenever items, active tab/URL, session readiness,
  // or hovered/active item changes.
  const stopPinWatch = watch(
    () => {
      const sid = spaceId.value
      const session = toValue(options.activeSession)
      const items = reviewTrayStore.itemsFor(sid)
      return [
        isShownGrid(),
        session?.id ?? null,
        session?.status ?? null,
        Boolean(session?.debuggerAttached),
        toValue(options.activeTabId),
        toValue(options.activePageUrl),
        reviewTrayStore.annotateModeFor(sid),
        reviewTrayStore.hoveredItemIdFor(sid),
        reviewTrayStore.activeItemIdFor(sid),
        currentTheme.value,
        items
          .map((i) =>
            i.kind === 'dom-nodes'
              ? `${i.id}:${i.index}:${i.nodes.map((n) => n.selector).join(',')}`
              : i.kind === 'text-highlight'
                ? `${i.id}:${i.index}:${i.selector}:${i.quote.length}`
                : `${i.id}:${i.index}`
          )
          .join('|')
      ] as const
    },
    () => {
      void syncPinsNow()
    },
    { immediate: true }
  )

  const stopSessionWatch = watch(
    () => toValue(options.activeSession)?.id ?? null,
    (nextId, prevId) => {
      if (prevId && prevId !== nextId && bridge) {
        bridge.setAnnotateMode(prevId, { mode: 'off' }).catch(() => {
          // Previous session may already be closed or navigated.
        })
      }
      if (!nextId) {
        reviewTrayStore.setAnnotateModeState('off', spaceId.value)
      }
    }
  )

  async function setAnnotateMode(mode: BrowserAnnotateMode): Promise<void> {
    const sid = spaceId.value
    if (mode === 'off') {
      const session = toValue(options.activeSession)
      reviewTrayStore.setAnnotateModeState('off', sid)
      if (!session || !bridge) return
      try {
        await bridge.setAnnotateMode(session.id, { mode: 'off' })
      } catch {
        // Session may have detached or closed while exiting annotate mode.
      }
      return
    }

    const session = toValue(options.activeSession)
    if (!session || session.status !== 'ready' || !session.debuggerAttached) {
      notifyError({
        title: "Couldn't start annotate mode",
        description: 'Open and load a Browser tab first, then try again.'
      })
      return
    }
    if (!bridge) {
      notifyError({
        title: "Couldn't start annotate mode",
        description: 'The Browser annotation bridge is unavailable.'
      })
      return
    }

    if (previewStore.pickerActive) {
      await previewStore.exitPickerMode()
    }
    if (mode !== 'dom') {
      reviewTrayStore.setTargetItemId(null, sid)
    }
    reviewTrayStore.setTrayOpen(true, sid)

    try {
      await bridge.setAnnotateMode(session.id, { mode, theme: overlayTheme.value })
      reviewTrayStore.setAnnotateModeState(mode, sid)
    } catch (error) {
      reviewTrayStore.setAnnotateModeState('off', sid)
      notifyError({ title: "Couldn't start annotate mode", error })
    }
  }

  async function toggleAnnotateMode(): Promise<void> {
    const current = reviewTrayStore.annotateModeFor(spaceId.value)
    const next: BrowserAnnotateMode = current === 'off' ? 'dom' : current === 'dom' ? 'text' : 'off'
    await setAnnotateMode(next)
  }

  async function captureTextSelection(): Promise<void> {
    const session = toValue(options.activeSession)
    if (!session || session.status !== 'ready' || !session.debuggerAttached || !bridge) {
      notifyError({
        title: "Couldn't capture selected text",
        description: 'Open and load a Browser tab first, then try again.'
      })
      return
    }
    try {
      const { capture } = await bridge.captureTextSelection(session.id)
      if (!capture) {
        toast.add({
          title: 'Select text on the page first',
          icon: 'i-lucide-highlighter',
          color: 'neutral'
        })
        return
      }
      const sourceBinding = await enrichSourceBinding(capture.sourceBinding)
      reviewTrayStore.addTextHighlight(
        {
          ...capture,
          pageUrl: capture.pageUrl ?? toValue(options.activePageUrl) ?? undefined,
          ...(sourceBinding ? { sourceBinding } : {})
        },
        {
          tabId: toValue(options.activeTabId),
          spaceId: spaceId.value
        }
      )
    } catch (error) {
      notifyError({ title: "Couldn't capture selected text", error })
    }
  }

  async function scrollToAnnotation(item: BrowserAnnotationItem): Promise<void> {
    const session = toValue(options.activeSession)
    if (!session || session.status !== 'ready' || !session.debuggerAttached || !bridge) return
    const selector =
      item.kind === 'dom-nodes'
        ? item.nodes[0]?.selector
        : item.kind === 'text-highlight'
          ? item.selector
          : null
    if (!selector) return
    reviewTrayStore.setActiveItemId(item.id, spaceId.value)
    try {
      await bridge.scrollToAnnotationTarget(session.id, {
        selector,
        ...(item.kind === 'text-highlight' ? { quote: item.quote } : {})
      })
    } catch (error) {
      notifyError({ title: "Couldn't locate annotation on page", error })
    }
  }

  function jumpToSourceBinding(binding: BrowserAnnotationSourceBinding): void {
    void openFile(binding.file, {
      reveal: { line: binding.line, column: binding.column ?? 1 }
    })
  }

  onScopeDispose(() => {
    stopPinWatch()
    stopSessionWatch()
    for (const unsub of unsubs) unsub()
    const session = toValue(options.activeSession)
    if (session && bridge && reviewTrayStore.annotateModeFor(spaceId.value) !== 'off') {
      bridge.setAnnotateMode(session.id, { mode: 'off' }).catch(() => {
        // Panel unmounted; best-effort mode exit.
      })
      reviewTrayStore.setAnnotateModeState('off', spaceId.value)
    }
  })

  return {
    setAnnotateMode,
    toggleAnnotateMode,
    captureTextSelection,
    scrollToAnnotation,
    jumpToSourceBinding,
    syncPinsNow
  }
}
