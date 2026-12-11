import { ref, computed, watch, onBeforeUnmount, type Ref, type ComputedRef } from 'vue'
import { useOverlayObserver } from './useOverlayObserver'
import { storeToRefs } from 'pinia'
import { useLayoutStore } from '@renderer/stores/layout'

/**
 * Swaps a live WebContentsView for a static screenshot when DOM overlays
 * (modals, dropdowns) or panel drags would be hidden underneath it.
 *
 * When an overlay opens: captures the current page via CDP, shows the
 * screenshot as an `<img>`, and hides the native view. When it closes:
 * restores the live view and discards the screenshot.
 *
 * **The swap is driven by the frame, not by the intent.** `isSwapped` only goes
 * true once a still frame is actually in hand, because hiding the view without
 * one leaves an empty rectangle — a permanently blank panel if the capture
 * happens to fail (debugger detached, session asleep). A dropdown drawn under
 * the artifact for the ~50ms a capture takes is the far cheaper failure.
 */
export function useWebviewScreenSwap(
  sessionId: Ref<string | null>,
  options: {
    /**
     * Whether this composable pushes `previewSetVisible` itself. Callers that
     * compute visibility from more than the swap (panel-active, measured
     * bounds) must own it exclusively — two writers race and the loser's stale
     * value wins at random.
     */
    manageVisibility?: boolean
    /**
     * A swap reason only this view has, on top of the global ones (menus,
     * modals, panel drags) — e.g. an open toast over this view's area.
     */
    extraSwap?: Ref<boolean>
    /**
     * The view's grid is veiled: fading to or from the Hub, or under the
     * cold-return veil.
     */
    veiled?: Ref<boolean>
    /**
     * This warm space's grid is hidden (`!grid.shown`). Hidden grids use
     * `content-visibility: hidden` immediately with no fade, so capturing a
     * CDP screenshot during warm-space switches only races `setVisible(false)`.
     */
    gridHidden?: Ref<boolean>
  } = {}
): {
  screenshotUri: Ref<string | null>
  isSwapped: ComputedRef<boolean>
  /** A DOM overlay or panel drag wants the view out of the way (frame or not). */
  wantsSwap: ComputedRef<boolean>
} {
  const manageVisibility = options.manageVisibility ?? true
  const screenshotUri = ref<string | null>(null)
  const { overlayActive } = useOverlayObserver()
  const { isPanelDragging } = storeToRefs(useLayoutStore())

  // Hidden warm grids never need a still-frame capture: they hide immediately.
  // Only an on-screen veil (Hub fade / cold veil) or DOM overlay/drag captures.
  const shouldSwap = computed(() => {
    if (options.gridHidden?.value) return false
    return (
      overlayActive.value ||
      isPanelDragging.value ||
      (options.veiled?.value ?? false) ||
      (options.extraSwap?.value ?? false)
    )
  })
  const isSwapped = computed(() => screenshotUri.value !== null)

  // Bumped on every transition so a capture that resolves after the overlay has
  // already closed or the space switched away can tell it is stale.
  let swapToken = 0

  if (options.gridHidden) {
    // Cancel any in-flight capture synchronously when leaving a warm space.
    watch(
      options.gridHidden,
      (hidden) => {
        if (!hidden) return
        swapToken++
        screenshotUri.value = null
      },
      { flush: 'sync' }
    )
  }

  watch(shouldSwap, async (swap) => {
    const id = sessionId.value
    const token = ++swapToken

    if (!swap) {
      screenshotUri.value = null
      if (manageVisibility && id && !options.gridHidden?.value) {
        window.api.previewSetVisible(id, true)
      }
      return
    }
    if (!id) return

    const uri = await window.api.previewCapturePage(id).catch(() => null)
    // A quick open-and-dismiss or rapid warm-space switch can land before this
    // resolves — applying the frame then would hide a view nothing will show.
    if (token !== swapToken || options.gridHidden?.value || sessionId.value !== id) return
    // No frame: leave the live view up rather than trading it for nothing.
    if (!uri) return
    screenshotUri.value = uri
    if (manageVisibility) window.api.previewSetVisible(id, false)
  })

  // A session that goes away mid-swap leaves the frame stranded on screen over
  // whatever replaces it.
  watch(sessionId, () => {
    swapToken++
    screenshotUri.value = null
  })

  onBeforeUnmount(() => {
    swapToken++
    screenshotUri.value = null
  })

  return { screenshotUri, isSwapped, wantsSwap: shouldSwap }
}
