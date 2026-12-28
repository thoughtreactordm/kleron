import { watch, onBeforeUnmount, computed, ref, shallowReactive, type Ref } from 'vue'
import { useWebviewScreenSwap } from './useWebviewScreenSwap'
import { useOverlayObserver, measureOpenToasts } from './useOverlayObserver'
import { currentTheme } from './useThemeSync'
import { spaceVeiled, stripReserved } from './useSpacesStrip'
import { spaceFading } from './spaceVeil'
import { useSpaceGrid, useUnveiledInterval } from './spaceGrids'
import { rectsIntersect, type Rect } from '@renderer/utils/toastPlacement'
import { isSpaced, panelRadiusPx } from '@shared/theme'
import type { PreviewSession } from '@shared/preview/preview'

/**
 * Keeps a main-process `WebContentsView` aligned with a DOM rectangle and hidden with it. This is
 * the only visibility writer for its session, since two writers race and the loser's stale value
 * wins.
 */
export interface NativeViewOverlay {
  /**
   * Still frame of the last live paint, set while the view is hidden for a DOM
   * overlay or a panel drag. Paint it over the area so the page appears to stay
   * put instead of blinking out.
   */
  screenshotUri: Ref<string | null>
  /**
   * True in a popped-out window. Views attach to the main window's contentView,
   * so a pop-out would report bounds in its own coordinates and paint across the
   * main window instead. Callers render a refusal; this composable never pushes.
   */
  inPopout: boolean
  scheduleSync: () => void
  /** Forget what was pushed and sync: for a view main just (re)mounted from scratch. */
  forceSync: () => void
}

/**
 * Session id → area rectangle, for every view laid out on screen. App.vue reads it to keep toasts
 * out from under native views. A view frozen behind a still frame stays listed: it is coming back.
 */
export const nativeViewRects = shallowReactive(new Map<string, Rect>())

/**
 * Re-measures for a settling window after any layout signal, plus a slow heartbeat. A
 * ResizeObserver misses moves without resizing (a sash elsewhere, a sibling group closing), which
 * would strand the overlay. Pushes are deduped, so an unchanged frame costs no IPC.
 */
const SETTLE_FRAMES = 30
const HEARTBEAT_MS = 250

/** The spaced card's edge: a `border` inside the content container's box. */
const CARD_EDGE_PX = 1

/**
 * How far a native view stops short of a spaced card's bottom edge (null in flush mode). Views
 * paint above the DOM and Electron rounds all four corners, so the view stays square and ends
 * above the bottom corners, clearing the inner radius: card radius less the border.
 */
const spacedBottomInset = computed<number | null>(() => {
  const tokens = currentTheme.value.resolved.tokens
  if (!isSpaced(tokens)) return null
  return Math.ceil(Math.max(0, panelRadiusPx(tokens) - CARD_EDGE_PX))
})

/**
 * The area's rectangle in CSS px. Flush rounds each value. Spaced rounds inward (ceil the
 * top-left, floor the bottom-right) so a fractional offset never pushes the view over the card
 * edge, then lifts the bottom clear of the rounded corners.
 */
function viewRect(domRect: DOMRect, bottomInset: number | null): Rect {
  if (bottomInset === null) {
    return {
      x: Math.round(domRect.left),
      y: Math.round(domRect.top),
      width: Math.round(domRect.width),
      height: Math.round(domRect.height)
    }
  }
  const x = Math.ceil(domRect.left)
  const y = Math.ceil(domRect.top)
  return {
    x,
    y,
    width: Math.max(0, Math.floor(domRect.right) - x),
    height: Math.max(0, Math.floor(domRect.bottom) - bottomInset - y)
  }
}

export function useNativeViewOverlay(options: {
  session: Ref<PreviewSession | null>
  areaRef: Ref<HTMLElement | null>
  /**
   * False while the panel is an inactive tab in its dockview group. It must come from dockview's
   * `isVisible`, not `isActive`: `isActive` also needs the group to hold focus, which would hide
   * the view whenever the user clicks another panel.
   */
  panelVisible: Ref<boolean>
  /**
   * When true (e.g. a centered emulated device frame inside a padded stage),
   * skip the spaced card's bottom corner inset so the frame isn't clipped.
   */
  ignoreBottomInset?: Ref<boolean>
  /**
   * Synchronously hide the native view while true (e.g. while dragging an
   * adjacent splitter sash so OS-level WebContentsView cannot steal pointer
   * events or lock the drag). Also requests a retained frame swap.
   */
  suspendView?: Ref<boolean>
  /** Extra per-heartbeat work while a session is bound (e.g. dead-view recovery). */
  onHeartbeat?: () => void
}): NativeViewOverlay {
  const { session, areaRef, panelVisible, ignoreBottomInset, suspendView, onHeartbeat } = options
  const effectiveBottomInset = computed<number | null>(() =>
    ignoreBottomInset?.value ? null : spacedBottomInset.value
  )
  const sessionId = computed(() => session.value?.id ?? null)

  const inPopout = new URLSearchParams(window.location.search).has('popout')

  // The grid's own veil: a warm grid that isn't the shown space's keeps its views alive but
  // hidden. Outside a grid, the Hub's.
  const grid = useSpaceGrid()
  const veiled = grid?.veiled ?? spaceVeiled
  const gridHidden = computed(() => (grid ? !grid.shown.value : false))
  // Native views can't fade with the DOM during a warm space-to-space fade, so
  // hold them hidden until it ends without triggering a CDP capture swap.
  const viewHidden = computed(() => veiled.value || spaceFading.value)

  /**
   * An open toast intersects this view's area. Only this view freezes: the
   * toaster has already picked the freest corner, so the rest stay live.
   */
  const toastOverlap = ref(false)
  const extraSwap = computed(() => toastOverlap.value || Boolean(suspendView?.value))
  const { toastRects } = useOverlayObserver()

  const { isSwapped, wantsSwap, screenshotUri } = useWebviewScreenSwap(sessionId, {
    manageVisibility: false,
    extraSwap,
    veiled,
    gridHidden
  })

  /**
   * Last values pushed to main, so an unchanged rectangle costs one `getBoundingClientRect` and no
   * IPC. Reset whenever the session changes: main caches bounds per session record, so a fresh
   * view knows nothing.
   */
  let pushedSessionId: string | null = null
  let pushedBounds: Rect | null = null
  let pushedVisible: boolean | null = null

  function resetPushedFor(id: string): void {
    if (pushedSessionId !== id) {
      pushedSessionId = id
      pushedBounds = null
      pushedVisible = null
    }
  }

  /**
   * Pushes the area's rectangle to main in CSS pixels, not physical pixels: Electron's `setBounds`
   * takes device-independent pixels relative to the window, so scaling by `devicePixelRatio`
   * displaces the view on HiDPI displays.
   */
  function reportBounds(id: string, next: Rect): void {
    resetPushedFor(id)
    if (
      pushedBounds &&
      pushedBounds.x === next.x &&
      pushedBounds.y === next.y &&
      pushedBounds.width === next.width &&
      pushedBounds.height === next.height
    ) {
      return
    }
    pushedBounds = next
    window.api.previewSetBounds(id, next)
  }

  function pushVisible(id: string, next: boolean): void {
    resetPushedFor(id)
    if (next === pushedVisible) return
    pushedVisible = next
    window.api.previewSetVisible(id, next)
  }

  function pushVisibleSync(id: string, next: boolean): void {
    resetPushedFor(id)
    if (next === pushedVisible) return
    pushedVisible = next
    if (typeof window.api.previewSetVisibleSync === 'function') {
      window.api.previewSetVisibleSync(id, next)
    } else {
      window.api.previewSetVisible(id, next)
    }
  }

  /** Deduped, so an unchanged rectangle doesn't re-run App.vue's readers. */
  function publishRect(id: string, rect: Rect | null): void {
    const prev = nativeViewRects.get(id)
    if (!rect) {
      if (prev) nativeViewRects.delete(id)
      return
    }
    if (
      prev &&
      prev.x === rect.x &&
      prev.y === rect.y &&
      prev.width === rect.width &&
      prev.height === rect.height
    ) {
      return
    }
    nativeViewRects.set(id, rect)
  }

  function sync(): void {
    const id = sessionId.value
    const el = areaRef.value
    if (!id || inPopout) return
    // Veiled (hidden warm space, Hub overlay, cold veil, or warm switch fade):
    // take the native view down immediately without measuring a hidden box.
    if (viewHidden.value) {
      nativeViewRects.delete(id)
      toastOverlap.value = false
      pushVisible(id, false)
      return
    }
    if (!el) {
      nativeViewRects.delete(id)
      toastOverlap.value = false
      pushVisible(id, false)
      return
    }
    const rect = viewRect(el.getBoundingClientRect(), effectiveBottomInset.value)
    // A zero-sized rect means the panel is collapsed or detached from layout;
    // showing the overlay then strands it at its last good bounds.
    const measured = rect.width > 0 && rect.height > 0
    const suspended = suspendView?.value ?? false
    const laidOut = panelVisible.value && measured
    publishRect(id, laidOut ? rect : null)
    if (suspended) {
      pushVisibleSync(id, false)
      return
    }
    if (measured) reportBounds(id, rect)
    toastOverlap.value = laidOut && measureOpenToasts().some((t) => rectsIntersect(t, rect))
    const wanted = laidOut && !isSwapped.value && !viewHidden.value
    // Never bring a hidden view up while a menu, modal or drag is open: a view
    // that turns ready mid-overlay has no still frame to swap in, and would
    // paint straight over it. A view already showing keeps the swap's own rule.
    pushVisible(id, wanted && !(wantsSwap.value && pushedVisible !== true))
  }

  let settleFrames = 0
  let rafId: number | null = null

  function stopSettle(): void {
    settleFrames = 0
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  function pump(): void {
    rafId = null
    if (viewHidden.value) {
      settleFrames = 0
      return
    }
    sync()
    if (--settleFrames > 0) rafId = requestAnimationFrame(pump)
  }

  /**
   * The immediate pass matters on the restore edge — the still frame leaves the
   * DOM the moment the overlay closes, so deferring the live view to the next
   * frame would show a hole.
   */
  function scheduleSync(): void {
    sync()
    if (viewHidden.value) {
      stopSettle()
      return
    }
    settleFrames = SETTLE_FRAMES
    if (rafId === null) rafId = requestAnimationFrame(pump)
  }

  function forceSync(): void {
    pushedBounds = null
    pushedVisible = null
    scheduleSync()
  }

  // The heartbeat only runs while the view can be on screen: a veiled view is
  // already down, and unveiling raises a settle window of its own.
  useUnveiledInterval(
    viewHidden,
    () => {
      if (!session.value) return
      sync()
      onHeartbeat?.()
    },
    HEARTBEAT_MS
  )

  let resizeObserver: ResizeObserver | null = null
  watch(
    areaRef,
    (el) => {
      resizeObserver?.disconnect()
      resizeObserver = null
      if (!el) return
      resizeObserver = new ResizeObserver(() => scheduleSync())
      resizeObserver.observe(el)
    },
    { immediate: true }
  )

  window.addEventListener('resize', scheduleSync)
  // Toasts are re-measured on every pass, so the settle window follows them as they restack. The
  // Spaces strip narrows the grid over 150ms (App.vue); a panel can move in it without resizing,
  // which the observer misses, so the settle window covers it.
  watch(
    [
      panelVisible,
      isSwapped,
      wantsSwap,
      toastRects,
      () => session.value?.status,
      effectiveBottomInset,
      viewHidden,
      stripReserved
    ],
    () => scheduleSync()
  )
  // A grid going hidden is frozen just after its veil rises, which would hold the watcher above,
  // so stop any settle loop and take the view down now. When unveiling, force a fresh push so
  // stale dedupe state never leaves the view blank.
  watch(
    viewHidden,
    (v) => {
      if (v) {
        stopSettle()
        sync()
      } else {
        forceSync()
      }
    },
    { flush: 'sync' }
  )

  // Synchronously drop the native view on pointerdown so an adjacent splitter
  // sash can never lose pointermove/pointerup to the OS-level WebContentsView.
  if (suspendView) {
    watch(
      suspendView,
      (suspended) => {
        if (suspended) {
          stopSettle()
          sync()
        } else {
          forceSync()
        }
      },
      { flush: 'sync' }
    )
  }

  // A session change (removal, repo switch, config switch) must take the old
  // view down: nothing else will, and it would keep painting over the panel.
  watch(sessionId, (id, previous) => {
    if (previous && previous !== id) {
      window.api.previewSetVisible(previous, false)
      nativeViewRects.delete(previous)
    }
    forceSync()
  })

  onBeforeUnmount(() => {
    window.removeEventListener('resize', scheduleSync)
    stopSettle()
    resizeObserver?.disconnect()
    resizeObserver = null
    // A stranded overlay would paint over whatever takes the panel's place.
    const id = sessionId.value
    if (id && !inPopout) {
      window.api.previewSetVisible(id, false)
      nativeViewRects.delete(id)
    }
  })

  return { screenshotUri, inPopout, scheduleSync, forceSync }
}
