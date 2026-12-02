import { computed, ref, watch, type ComputedRef } from 'vue'
import type { ToastPosition } from '@renderer/utils/toastPlacement'
import { chooseToastPosition } from '@renderer/utils/toastPlacement'
import { useSettingsStore } from '@renderer/stores/settings'
import { nativeViewRects } from './useNativeViewOverlay'

/**
 * The app toaster's config. Native views paint over toasts, so the toaster
 * takes the first corner none of them covers (spec-notifications §3.5). Chosen
 * as the first toast arrives and held until the last one leaves, so open
 * toasts never jump.
 */
export function useToastPlacement(): ComputedRef<{ position: ToastPosition }> {
  const settingsStore = useSettingsStore()
  const toast = useToast()
  const heldPosition = ref<ToastPosition | null>(null)

  watch(
    () => toast.toasts.value.length > 0,
    (open) => {
      heldPosition.value = open
        ? chooseToastPosition(
            settingsStore.get('notifications.toastPosition'),
            [...nativeViewRects.values()],
            { width: window.innerWidth, height: window.innerHeight }
          )
        : null
    }
  )

  return computed(() => ({
    position: heldPosition.value ?? settingsStore.get('notifications.toastPosition')
  }))
}
