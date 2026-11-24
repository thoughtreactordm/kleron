import { computed, nextTick, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue'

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
  /** The sheet's own extent along that edge, so a trigger at its end can be told apart. */
  extent: number
  /**
   * The gap between the trigger and the sheet, in px: 0 for a sheet flush off
   * its trigger, wider for one hung clear of the trigger's container, which
   * the seam bridges so the tab still reaches the sheet.
   */
  reach: number
}

/**
 * How far a joined sheet hangs clear of its trigger (callers pass it as
 * `sideOffset`); the tab reaches across the gap (`TabJoinSeam`'s bridge).
 */
export const TAB_JOIN_GAP = 8

/** Whether the trigger meets the sheet flush at the joined edge's start, or its end. */
export const joinsAtStart = (j: TabJoin): boolean => Math.abs(j.offset) < 1
export const joinsAtEnd = (j: TabJoin): boolean => Math.abs(j.extent - j.offset - j.length) < 1

const isHorizontal = (side: TabJoinSide): boolean => side === 'left' || side === 'right'

/**
 * Joins an open menu trigger to its sheet so the two read as one tab-and-sheet
 * shape, the way panel tabs sit on their card. The trigger becomes a tab and
 * the sheet hangs a small gap off it (callers pass `sideOffset: TAB_JOIN_GAP`);
 * `TabJoinSeam`, rendered inside the sheet, bridges the gap with the tab's
 * surface, erases the ring between them and adds the tab flare. Collision handling can flip or shift the sheet, so the join is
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

  // Floating UI places the wrapper asynchronously, after mount and after each
  // resize; until then it may sit elsewhere, so wait two frames before reading.
  const afterPlacement = (): void => {
    requestAnimationFrame(() => requestAnimationFrame(measure))
  }

  // The open sheet's content, watched for size changes: an end-aligned sheet
  // that grows moves its start, which would leave the join stale. Its
  // children are watched too, because the rounded `min-*` holds the content's
  // own size still when they shrink.
  let observed: HTMLElement | null = null
  const resized = new ResizeObserver(afterPlacement)
  function observe(content: HTMLElement | null): void {
    if (content === observed) return
    resized.disconnect()
    observed = content
    if (!content) return
    resized.observe(content)
    for (const child of content.children) resized.observe(child)
  }

  /**
   * Floating UI rounds the sheet's position but not its size, so an
   * end-aligned sheet of fractional height (wrapped text) would end up to a
   * pixel off its trigger. Round the joined edge's length up to a whole pixel
   * instead of nudging the sheet off the pixel grid. Returns whether it
   * changed, in which case the resize re-measures once Floating UI re-places.
   */
  function roundExtent(content: HTMLElement, horizontal: boolean): boolean {
    const prop = horizontal ? 'minHeight' : 'minWidth'
    const before = content.style[prop]
    content.style[prop] = ''
    // The computed size ignores the scale-in transform, unlike the rect.
    const natural = parseFloat(getComputedStyle(content)[horizontal ? 'height' : 'width'])
    const whole = Math.ceil(natural - 0.01)
    content.style[prop] = whole > natural ? `${whole}px` : ''
    return content.style[prop] !== before
  }

  function measure(): void {
    const button = trigger()
    const id = button?.getAttribute('aria-controls')
    const content = (id ? document.getElementById(id) : null) ?? sheet?.() ?? null
    // The wrapper is only translated; the content scales in, so its rect lies
    // mid-animation.
    const wrapper = content?.parentElement
    if (!isOpen.value || !button || !content || !wrapper) return
    observe(content)
    const raw = content.dataset.side
    const side: TabJoinSide = raw === 'top' || raw === 'left' || raw === 'right' ? raw : 'bottom'
    const horizontal = isHorizontal(side)
    if (roundExtent(content, horizontal)) return
    const b = button.getBoundingClientRect()
    const w = wrapper.getBoundingClientRect()
    const gap = {
      right: w.left - b.right,
      left: b.left - w.right,
      bottom: w.top - b.bottom,
      top: b.top - w.bottom
    }[side]
    const reach = Math.max(0, Math.round(gap))
    join.value = horizontal
      ? { side, offset: b.top - w.top, length: b.height, extent: w.height, reach }
      : { side, offset: b.left - w.left, length: b.width, extent: w.width, reach }
  }

  watch(active, async (value) => {
    join.value = null
    observe(null)
    if (!value) return
    await nextTick()
    afterPlacement()
  })
  onScopeDispose(() => resized.disconnect())

  /**
   * The trigger's square corner only meets flush when it sits at the sheet's
   * start or end: a bottom-of-strip trigger's sheet is shifted up to fit, so
   * the trigger lands at its end.
   */
  const sheetCornerClass = computed(() => {
    const j = join.value
    if (!j) return ''
    const start = {
      top: 'rounded-bl-none',
      bottom: 'rounded-tl-none',
      right: 'rounded-tl-none',
      left: 'rounded-tr-none'
    }[j.side]
    const end = {
      top: 'rounded-br-none',
      bottom: 'rounded-tr-none',
      right: 'rounded-bl-none',
      left: 'rounded-br-none'
    }[j.side]
    return [joinsAtStart(j) && start, joinsAtEnd(j) && end].filter(Boolean).join(' ')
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
