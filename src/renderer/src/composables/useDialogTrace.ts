import { watch } from 'vue'
import { diagEvent } from '@renderer/diagnostics/install'

const TAG = 'dialog'

/**
 * Records every dialog opened through `useOverlay`, and whether it was answered. The answer's
 * own text stays out: it can be something the user typed.
 */
export function useDialogTrace(): void {
  const { overlays } = useOverlay()
  const traced = new WeakSet<object>()
  watch(
    () => overlays.filter((o) => o.isOpen),
    (open) => {
      for (const overlay of open) {
        if (traced.has(overlay)) continue
        traced.add(overlay)
        const component = overlay.component as { __name?: string; name?: string } | undefined
        const dialog = component?.__name ?? component?.name ?? 'unknown'
        const since = Date.now()
        diagEvent(TAG, 'shown', { dialog })
        overlay.resolvers.push((answer: unknown) => {
          traced.delete(overlay)
          diagEvent(TAG, answer === undefined ? 'closed without an answer' : 'answered', {
            dialog,
            ...(typeof answer === 'boolean' ? { answer } : {}),
            openMs: Date.now() - since
          })
        })
      }
    }
  )
}
