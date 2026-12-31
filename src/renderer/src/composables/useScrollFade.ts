// Soft gradient fade on the bottom edge of a scroll area, shown only while there's more to scroll.
// It softens the hard cut-off without dimming the last content once you've reached the bottom.
// Shared by KanbanColumn and SubagentModal.

import { nextTick, onBeforeUnmount, ref, watch, type Ref } from 'vue'

/** Tailwind arbitrary mask utility (no scoped CSS); -webkit- pair for safety. */
export const SCROLL_FADE_MASK =
  '[mask-image:linear-gradient(to_bottom,black_90%,transparent)] ' +
  '[-webkit-mask-image:linear-gradient(to_bottom,black_90%,transparent)]'

// Fixed-height edge fades for Chat's thread and scrollable sidebars. Chat's top
// uses a deeper 3.5rem fade so scrolled messages separate behind the floating Chats trigger.
const EDGE_FADE_MASKS = {
  top:
    '[mask-image:linear-gradient(to_bottom,transparent,black_3.5rem)] ' +
    '[-webkit-mask-image:linear-gradient(to_bottom,transparent,black_3.5rem)]',
  bottom:
    '[mask-image:linear-gradient(to_top,transparent,black_2rem)] ' +
    '[-webkit-mask-image:linear-gradient(to_top,transparent,black_2rem)]',
  both:
    '[mask-image:linear-gradient(to_bottom,transparent,black_3.5rem,black_calc(100%-2rem),transparent)] ' +
    '[-webkit-mask-image:linear-gradient(to_bottom,transparent,black_3.5rem,black_calc(100%-2rem),transparent)]',
  deepBottom:
    '[mask-image:linear-gradient(to_top,transparent,black_5rem)] ' +
    '[-webkit-mask-image:linear-gradient(to_top,transparent,black_5rem)]',
  bothDeepBottom:
    '[mask-image:linear-gradient(to_bottom,transparent,black_3.5rem,black_calc(100%-5rem),transparent)] ' +
    '[-webkit-mask-image:linear-gradient(to_bottom,transparent,black_3.5rem,black_calc(100%-5rem),transparent)]',
  compactTop:
    '[mask-image:linear-gradient(to_bottom,transparent,black_1.75rem)] ' +
    '[-webkit-mask-image:linear-gradient(to_bottom,transparent,black_1.75rem)]',
  compactBottom:
    '[mask-image:linear-gradient(to_top,transparent,black_1.75rem)] ' +
    '[-webkit-mask-image:linear-gradient(to_top,transparent,black_1.75rem)]',
  compactBoth:
    '[mask-image:linear-gradient(to_bottom,transparent,black_1.75rem,black_calc(100%-1.75rem),transparent)] ' +
    '[-webkit-mask-image:linear-gradient(to_bottom,transparent,black_1.75rem,black_calc(100%-1.75rem),transparent)]'
}

export interface ScrollEdgeFadeOptions {
  /** 'deep' clears taller bottom overlays such as the perched Familiar avatar. */
  bottom?: 'default' | 'deep' | 'compact'
  /** 'compact' uses a subtler top fade suited to sidebars. */
  top?: 'default' | 'compact'
}

/** Mask class fading whichever edges still have content beyond them. */
export function scrollEdgeFadeMask(
  top: boolean,
  bottom: boolean,
  opts?: ScrollEdgeFadeOptions
): string {
  if (!top && !bottom) return ''
  if (opts?.top === 'compact' || opts?.bottom === 'compact') {
    if (top && bottom) return EDGE_FADE_MASKS.compactBoth
    return top ? EDGE_FADE_MASKS.compactTop : EDGE_FADE_MASKS.compactBottom
  }
  if (opts?.bottom === 'deep') {
    if (top && bottom) return EDGE_FADE_MASKS.bothDeepBottom
    return top ? EDGE_FADE_MASKS.top : EDGE_FADE_MASKS.deepBottom
  }
  if (top && bottom) return EDGE_FADE_MASKS.both
  return top ? EDGE_FADE_MASKS.top : EDGE_FADE_MASKS.bottom
}

/**
 * Tracks both top and bottom scroll overflow on a container (e.g. a sidebar) so both edges fade
 * softly whenever content extends beyond them. Bind `update` to `@scroll`.
 */
export function useScrollEdgeFade(
  scrollEl: Ref<HTMLElement | null>,
  contentEl?: Ref<HTMLElement | null>
): { canScrollUp: Ref<boolean>; canScrollDown: Ref<boolean>; update: () => void } {
  const canScrollUp = ref(false)
  const canScrollDown = ref(false)

  function update(): void {
    const el = scrollEl.value
    if (!el) {
      canScrollUp.value = false
      canScrollDown.value = false
      return
    }
    canScrollUp.value = el.scrollTop > 4
    canScrollDown.value = el.scrollHeight - el.scrollTop - el.clientHeight > 4
  }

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
        canScrollUp.value = false
        canScrollDown.value = false
      }
    },
    { flush: 'post' }
  )
  onBeforeUnmount(() => resizeObserver?.disconnect())

  return { canScrollUp, canScrollDown, update }
}

/**
 * Tracks whether `scrollEl` can scroll further down. Bind `update` to its `@scroll`. Resizing
 * re-checks on its own; pass `contentEl` (its inner wrapper) too when content grows in place, as a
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
