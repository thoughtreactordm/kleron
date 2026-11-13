import { computed, nextTick, ref, watch, type ComputedRef, type Ref } from 'vue'

/** The side of the trigger the sheet opens on (Floating UI's `data-side`). */
export type TabJoinSide = 'top' | 'bottom' | 'left' | 'right'

/** Where an open trigger meets its sheet, measured along the sheet's edge. */
export interface TabJoin {
  side: TabJoinSide
  /**
   * The trigger's offset from the sheet's start along the joined edge, in px:
   * from the left edge for top/bottom sheets, from the top for left/right ones.
   */
  offset: number
  /** The trigger's extent along that edge (its width, or its height). */
  length: number
}

const isHorizontal = (side: TabJoinSide): boolean => side === 'left' || side === 'right'

/**
 * Joins an open menu trigger to its sheet so the two read as one tab-and-sheet
 * shape, the way panel tabs sit on their card. The trigger becomes a tab and
 * the sheet hangs flush off it (callers pass `sideOffset: 0`); `TabJoinSeam`,
 * rendered inside the sheet, erases the ring between them and adds the tab
 * flare. Collision handling can flip or shift the sheet, so the join is
 * measured after Floating UI places it rather than assumed.
 *
 * - `active` is truthy while a sheet is open. A menu bar passes the open
 *   menu's key, so moving to another menu re-measures.
 * - `trigger` returns the open sheet's trigger. Reka sets `aria-controls` on
 *   popover and dropdown triggers while open, which names the sheet.
 * - `defaultSide` is the side the sheet is asked to open on, used to shape
 *   the trigger before the first measurement lands.
 * - `sheet` returns the sheet's content element directly, for triggers that
 *   don't name it: Reka's hover-card trigger (`UPopover mode="hover"`) sets no
 *   `aria-controls`.
 */
export function useTabJoin(
  active: () => unknown,
  trigger: () => HTMLElement | null | undefined,
  defaultSide: () => TabJoinSide = () => 'bottom',
  sheet?: () => HTMLElement | null | undefined
): {
  join: Ref<TabJoin | null>
  sheetCornerClass: ComputedRef<string>
  triggerClass: ComputedRef<string | string[]>
} {
  const join = ref<TabJoin | null>(null)
  const isOpen = computed(() => !!active())

  function measure(): void {
    const button = trigger()
    const id = button?.getAttribute('aria-controls')
    const content = (id ? document.getElementById(id) : null) ?? sheet?.() ?? null
    // The wrapper is only translated; the content scales in, so its rect lies
    // mid-animation.
    const wrapper = content?.parentElement
    if (!isOpen.value || !button || !content || !wrapper) return
    const b = button.getBoundingClientRect()
    const w = wrapper.getBoundingClientRect()
    const raw = content.dataset.side
    const side: TabJoinSide = raw === 'top' || raw === 'left' || raw === 'right' ? raw : 'bottom'
    join.value = isHorizontal(side)
      ? { side, offset: b.top - w.top, length: b.height }
      : { side, offset: b.left - w.left, length: b.width }
  }

  watch(active, async (value) => {
    join.value = null
    if (!value) return
    // Floating UI places the wrapper asynchronously after mount; until then it
    // parks it off-screen, so wait two frames before reading its rect.
    await nextTick()
    requestAnimationFrame(() => requestAnimationFrame(measure))
  })

  /** The trigger's square corner only meets flush when it sits at the sheet's start. */
  const sheetCornerClass = computed(() => {
    if (!join.value || Math.abs(join.value.offset) >= 1) return ''
    return {
      top: 'rounded-bl-none',
      bottom: 'rounded-tl-none',
      right: 'rounded-tl-none',
      left: 'rounded-tr-none'
    }[join.value.side]
  })

  /** For the open trigger only; a menu bar applies it to the one whose sheet is open. */
  const triggerClass = computed(() => {
    if (!isOpen.value) return ''
    const side = join.value?.side ?? defaultSide()
    return [
      'bg-default! text-highlighted ring ring-default',
      {
        top: 'rounded-t-none',
        bottom: 'rounded-b-none',
        right: 'rounded-r-none',
        left: 'rounded-l-none'
      }[side]
    ]
  })

  return { join, sheetCornerClass, triggerClass }
}
