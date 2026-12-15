// Soft gradient fade on the bottom edge of a scroll area, shown only while
// there's more to scroll — it signals overflow and softens the hard cut-off
// without dimming the last content once you've reached the bottom. Shared by
// KanbanColumn and SubagentModal.

import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'

/** Tailwind arbitrary mask utility (no scoped CSS); -webkit- pair for safety. */
export const SCROLL_FADE_MASK =
  '[mask-image:linear-gradient(to_bottom,black_90%,transparent)] ' +
  '[-webkit-mask-image:linear-gradient(to_bottom,black_90%,transparent)]'

// Fixed-height edge fades for Chat's thread. Top uses a deeper 3.5rem fade so
// scrolled messages separate cleanly behind the floating Chats trigger.
const EDGE_FADE_MASKS = {
  top:
    '[mask-image:linear-gradient(to_bottom,transparent,black_3.5rem)] ' +
    '[-webkit-mask-image:linear-gradient(to_bottom,transparent,black_3.5rem)]',
  bottom:
    '[mask-image:linear-gradient(to_top,transparent,black_2rem)] ' +
    '[-webkit-mask-image:linear-gradient(to_top,transparent,black_2rem)]',
  both:
    '[mask-image:linear-gradient(to_bottom,transparent,black_3.5rem,black_calc(100%-2rem),transparent)] ' +
    '[-webkit-mask-image:linear-gradient(to_bottom,transparent,black_3.5rem,black_calc(100%-2rem),transparent)]'
}

/** Mask class fading whichever edges still have content beyond them. */
export function scrollEdgeFadeMask(top: boolean, bottom: boolean): string {
  if (top && bottom) return EDGE_FADE_MASKS.both
  if (top) return EDGE_FADE_MASKS.top
  if (bottom) return EDGE_FADE_MASKS.bottom
  return ''
}

/**
 * Tracks whether `scrollEl` can scroll further down. Bind `update` to the
 * element's `@scroll`. Resizing `scrollEl` re-checks on its own; pass
 * `contentEl` (its inner wrapper) too when content grows in place, as a
 * streaming transcript does, or call `update` yourself after list changes.
 */
export function useScrollFade(
  scrollEl: Ref<HTMLElement | null>,
  contentEl?: Ref<HTMLElement | null>
): { canScrollDown: Ref<boolean>; update: () => void } {
  const canScrollDown = ref(false)

  function update(): void {
    const el = scrollEl.value
    canScrollDown.value = !!el && el.scrollHeight - el.scrollTop - el.clientHeight > 4
  }

  // (Re)attach whenever the refs flip — they go null/back when the host is
  // collapsed or closed, so observe them here rather than in onMounted.
  let resizeObserver: ResizeObserver | null = null
  watch(
    () => [scrollEl.value, contentEl?.value] as const,
    ([el, content]) => {
      resizeObserver?.disconnect()
      if (el) {
        resizeObserver = new ResizeObserver(() => update())
        resizeObserver.observe(el)
        if (content) resizeObserver.observe(content)
        nextTick(update)
      } else {
        canScrollDown.value = false
      }
    },
    { flush: 'post' }
  )
  onBeforeUnmount(() => resizeObserver?.disconnect())

  return { canScrollDown, update }
}
