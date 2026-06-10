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

  watch(shouldSwap, async (swap) => {
    const id = sessionId.value
    if (!id) return

    if (swap) {
      const uri = await window.api.previewCapturePage(id)
      if (uri) screenshotUri.value = uri
      window.api.previewSetVisible(id, false)
    } else {
      window.api.previewSetVisible(id, true)
      screenshotUri.value = null
    }
  })

  return { screenshotUri, isSwapped: shouldSwap }
}
