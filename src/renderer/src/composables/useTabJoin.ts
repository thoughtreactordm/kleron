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
  /**
   * One rendered 1px border/ring stroke in CSS px (`1` at 100%/200%, `1 / dpr`
   * below 100% where Chromium floors 1px strokes to one device pixel, and
   * `floor(dpr) / dpr` on fractional >1x scales).
   */
  hairline?: number
}

/**
 * How far a joined sheet hangs clear of its trigger (callers pass it as
 * `sideOffset`); the tab reaches across the gap (`TabJoinSeam`'s bridge).
 */
export const TAB_JOIN_GAP = 8

const currentDpr = (): number =>
  typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1

/** CSS-px width of a snapped 1px border/ring at `dpr` (Chromium floors >=1px borders to 1 device px). */
export const hairlinePx = (dpr = currentDpr()): number => Math.max(1, Math.floor(dpr)) / dpr

/** Snap a CSS-px coordinate to the nearest device pixel, matching Floating UI's `roundByDPR`. */
const snapByDpr = (value: number, dpr: number): number => Math.round(value * dpr) / dpr

const edgeTolerance = (j: TabJoin): number => Math.max(1, (j.hairline ?? 1) + 0.05)

/** Whether the trigger meets the sheet flush at the joined edge's start, or its end. */
export const joinsAtStart = (j: TabJoin): boolean => Math.abs(j.offset) < edgeTolerance(j)
export const joinsAtEnd = (j: TabJoin): boolean =>
  Math.abs(j.extent - j.offset - j.length) < edgeTolerance(j)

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
  const closing = ref(false)
  const isOpen = computed(() => !!active())
  const joinedOpen = computed(() => isOpen.value || closing.value)

  // Floating UI places the wrapper asynchronously after mount and after each
  // resize. Before the first placement lands, wait two frames so an unplaced
  // `translate(0, 0)` wrapper never flashes; once placed, measure on the very
  // next frame (so trigger width changes track immediately) and again a frame
  // later once any Floating UI reposition settles.
  let raf1 = 0
  let raf2 = 0
  function cancelScheduled(): void {
    if (raf1) cancelAnimationFrame(raf1)
    if (raf2) cancelAnimationFrame(raf2)
    raf1 = 0
    raf2 = 0
  }
  const afterPlacement = (): void => {
    cancelScheduled()
    raf1 = requestAnimationFrame(() => {
      raf1 = 0
      if (join.value) measure()
      raf2 = requestAnimationFrame(() => {
        raf2 = 0
        measure()
      })
    })
  }

  // Watch both the open trigger (a model name or effort/mode badge change
  // widens the button while a fixed-size sheet stays put) and the sheet's
  // content + children (an end-aligned sheet that grows moves its start, and
  // rounded `min-*` holds content's own size when children shrink). Also watch
  // the Floating UI wrapper's `style` for sibling/wrap shifts and `window`
  // `resize` for live UI Scale (Chromium page zoom) steps.
  let observedButton: HTMLElement | null = null
  let observedContent: HTMLElement | null = null
  let observedWrapper: HTMLElement | null = null
  let listeningWindow = false
  const resized = new ResizeObserver(afterPlacement)
  const moved = new MutationObserver(afterPlacement)

  function setWindowListener(listen: boolean): void {
    if (listen === listeningWindow || typeof window === 'undefined') return
    listeningWindow = listen
    if (listen) window.addEventListener('resize', afterPlacement)
    else window.removeEventListener('resize', afterPlacement)
  }

  function observe(
    button: HTMLElement | null,
    content: HTMLElement | null,
    wrapper: HTMLElement | null
  ): void {
    if (button !== observedButton || content !== observedContent) {
      resized.disconnect()
      observedButton = button
      observedContent = content
      if (button) resized.observe(button, { box: 'border-box' })
      if (content) {
        resized.observe(content)
        for (const child of content.children) resized.observe(child)
      }
    }
    if (wrapper !== observedWrapper) {
      moved.disconnect()
      observedWrapper = wrapper
      if (wrapper) moved.observe(wrapper, { attributes: true, attributeFilter: ['style'] })
    }
    setWindowListener(Boolean(button && content && wrapper))
  }

  /**
   * Floating UI rounds the sheet's position to device pixels (`roundByDPR`) but
   * not its size, so an end-aligned sheet of fractional device-pixel size would
   * land up to a pixel off its trigger. Round the joined edge's length up to a
   * whole device pixel instead. Returns whether it changed, in which case the
   * resize re-measures once Floating UI re-places.
   */
  function roundExtent(content: HTMLElement, horizontal: boolean, dpr: number): boolean {
    const prop = horizontal ? 'minHeight' : 'minWidth'
    const before = content.style[prop]
    content.style[prop] = ''
    // The computed size ignores the scale-in transform, unlike the rect.
    const natural = parseFloat(getComputedStyle(content)[horizontal ? 'height' : 'width'])
    if (!Number.isFinite(natural)) return false
    const whole = Math.ceil(natural * dpr - 0.01) / dpr
    content.style[prop] = whole > natural + 0.0005 ? `${whole}px` : ''
    return content.style[prop] !== before
  }

  function measure(): void {
    const button = trigger()
    const id = button?.getAttribute('aria-controls')
    const content = (id ? document.getElementById(id) : null) ?? sheet?.() ?? null
    // The wrapper is only translated; the content scales in, so its rect lies
    // mid-animation.
    const wrapper = content?.parentElement ?? null
    if (!isOpen.value || !button || !content || !wrapper) return
    observe(button, content, wrapper)
    const raw = content.dataset.side
    const side: TabJoinSide = raw === 'top' || raw === 'left' || raw === 'right' ? raw : 'bottom'
    const horizontal = isHorizontal(side)
    const dpr = currentDpr()
    const hairline = hairlinePx(dpr)
    if (roundExtent(content, horizontal, dpr)) return
    const rawB = button.getBoundingClientRect()
    const rawW = wrapper.getBoundingClientRect()
    const b = {
      top: snapByDpr(rawB.top, dpr),
      right: snapByDpr(rawB.right, dpr),
      bottom: snapByDpr(rawB.bottom, dpr),
      left: snapByDpr(rawB.left, dpr)
    }
    const w = {
      top: snapByDpr(rawW.top, dpr),
      right: snapByDpr(rawW.right, dpr),
      bottom: snapByDpr(rawW.bottom, dpr),
      left: snapByDpr(rawW.left, dpr)
    }
    const gap = {
      right: w.left - b.right,
      left: b.left - w.right,
      bottom: w.top - b.bottom,
      top: b.top - w.bottom
    }[side]
    const reach = Math.max(0, gap)
    join.value = horizontal
      ? {
          side,
          offset: b.top - w.top,
          length: b.bottom - b.top,
          extent: w.bottom - w.top,
          reach,
          hairline
        }
      : {
          side,
          offset: b.left - w.left,
          length: b.right - b.left,
          extent: w.right - w.left,
          reach,
          hairline
        }
  }

  // Retain the last measured join through a sheet's CSS exit animation so the
  // bridge, seam, flares and tab corners fade out together instead of snapping
  // apart on the first closing frame.
  let closingContent: HTMLElement | null = null
  let closingTimer: ReturnType<typeof setTimeout> | null = null
  let watchSeq = 0

  function finishClosing(): void {
    if (closingContent) {
      closingContent.removeEventListener('animationend', onCloseAnimationDone)
      closingContent.removeEventListener('animationcancel', onCloseAnimationDone)
      closingContent = null
    }
    if (closingTimer !== null) {
      clearTimeout(closingTimer)
      closingTimer = null
    }
    if (closing.value) {
      closing.value = false
      if (!isOpen.value) join.value = null
    }
  }

  function onCloseAnimationDone(e: AnimationEvent): void {
    if (e.target !== closingContent) return
    finishClosing()
  }

  function hasCloseAnimation(el: HTMLElement): boolean {
    if (!el.isConnected) return false
    const style = getComputedStyle(el)
    return Boolean(style.animationName && style.animationName !== 'none')
  }

  watch(active, async (value) => {
    const run = ++watchSeq
    cancelScheduled()
    const prevContent = observedContent
    observe(null, null, null)
    if (value) {
      finishClosing()
      join.value = null
      await nextTick()
      if (run !== watchSeq) return
      afterPlacement()
      return
    }
    if (!join.value || !prevContent) {
      finishClosing()
      join.value = null
      return
    }
    closing.value = true
    await nextTick()
    if (run !== watchSeq) return
    if (
      prevContent.isConnected &&
      prevContent.dataset.state === 'closed' &&
      hasCloseAnimation(prevContent)
    ) {
      closingContent = prevContent
      prevContent.addEventListener('animationend', onCloseAnimationDone)
      prevContent.addEventListener('animationcancel', onCloseAnimationDone)
      closingTimer = setTimeout(finishClosing, 300)
    } else {
      finishClosing()
    }
  })
  onScopeDispose(() => {
    cancelScheduled()
    finishClosing()
    observe(null, null, null)
  })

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

  /**
   * For the open trigger only; a menu bar applies it to the one whose sheet is open.
   * The tab takes `--kleron-tab-surface` (the sheet's default background unless a
   * caller sets it), so a sheet whose joined edge is tinted can carry that tint
   * into its tab, as the attach picker's rail does.
   */
  const triggerClass = computed(() => {
    if (!joinedOpen.value) return ''
    const side = join.value?.side ?? defaultSide()
    const atStart = join.value ? joinsAtStart(join.value) : side === 'left' || side === 'right'
    return [
      'bg-[var(--kleron-tab-surface,var(--ui-bg))]! text-highlighted ring ring-default fx-tab-trigger',
      `fx-tab-side-${side}`,
      ...(atStart ? ['fx-tab-join-start'] : []),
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
