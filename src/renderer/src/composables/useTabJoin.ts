import { computed, nextTick, ref, watch, type ComputedRef, type Ref } from 'vue'

export type TabJoinSide = 'top' | 'bottom'

/** Where an open trigger meets its sheet, measured along the sheet's edge. */
export interface TabJoin {
  side: TabJoinSide
  /** The trigger's offset from the sheet's start edge, in px. */
  left: number
  width: number
}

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
 */
export function useTabJoin(
  active: () => unknown,
  trigger: () => HTMLElement | null | undefined,
  defaultSide: () => TabJoinSide = () => 'bottom'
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
    const content = id ? document.getElementById(id) : null
    // The wrapper is only translated; the content scales in, so its rect lies
    // mid-animation.
    const wrapper = content?.parentElement
    if (!isOpen.value || !button || !content || !wrapper) return
    const b = button.getBoundingClientRect()
    const w = wrapper.getBoundingClientRect()
    join.value = {
      side: content.dataset.side === 'top' ? 'top' : 'bottom',
      left: b.left - w.left,
      width: b.width
    }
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
    if (!join.value || Math.abs(join.value.left) >= 1) return ''
    return join.value.side === 'top' ? 'rounded-bl-none' : 'rounded-tl-none'
  })

  /** For the open trigger only; a menu bar applies it to the one whose sheet is open. */
  const triggerClass = computed(() => {
    if (!isOpen.value) return ''
    const side = join.value?.side ?? defaultSide()
    return [
      'bg-default! text-highlighted ring ring-default',
      side === 'top' ? 'rounded-t-none' : 'rounded-b-none'
    ]
  })

  return { join, sheetCornerClass, triggerClass }
}
