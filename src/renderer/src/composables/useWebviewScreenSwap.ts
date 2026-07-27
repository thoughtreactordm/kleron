import { ref, computed, watch, type Ref, type ComputedRef } from 'vue'
import { useOverlayObserver } from './useOverlayObserver'
import { isPanelDragging } from '@renderer/stores/layout'

/**
 * Swaps a live WebContentsView for a static screenshot when DOM overlays
 * (modals, dropdowns) or panel drags would be hidden underneath it.
 *
 * When `shouldSwap` goes true: captures the current page via CDP, shows
 * the screenshot as an `<img>`, and hides the native view. When it goes
 * false: restores the live view and discards the screenshot.
 */
export function useWebviewScreenSwap(sessionId: Ref<string | null>): {
  screenshotUri: Ref<string | null>
  isSwapped: ComputedRef<boolean>
} {
  const screenshotUri = ref<string | null>(null)
  const { overlayActive } = useOverlayObserver()

  const shouldSwap = computed(() => overlayActive.value || isPanelDragging.value)

  // Bumped on every transition so a capture that resolves after the overlay has
  // already closed can tell it is stale.
  let swapToken = 0

  watch(shouldSwap, async (swap) => {
    const id = sessionId.value
    if (!id) return
    const token = ++swapToken

    if (!swap) {
      window.api.previewSetVisible(id, true)
      screenshotUri.value = null
      return
    }

    const uri = await window.api.previewCapturePage(id)
    // A quick open-and-dismiss can land the restore before this resolves —
    // applying the frame then would hide a view nothing is going to show again.
    if (token !== swapToken) return
    if (uri) screenshotUri.value = uri
    window.api.previewSetVisible(id, false)
  })

  return { screenshotUri, isSwapped: shouldSwap }
}
