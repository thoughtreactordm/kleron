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
 * Keeps a main-process `WebContentsView` lined up with, and hidden alongside, a
 * DOM rectangle (WS18-9, spec D9). Shared by the Preview and Artifact panels.
 *
 * The view is an OS-level overlay that knows nothing about the DOM: dockview
 * tab switches, group resizes, panel drags and DOM overlays all have to be
 * translated into bounds/visibility calls. This composable is the single
 * visibility writer for its session — `useWebviewScreenSwap` runs with
 * `manageVisibility: false` and is only one input — because two writers race
 * and the loser's stale value wins at random.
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
  /** Sync now, then keep re-measuring for a settling window. */
  scheduleSync: () => void
  /** Forget what was pushed and sync: for a view main just (re)mounted from scratch. */
  forceSync: () => void
}

/**
 * Session id → area rectangle, for every view laid out on screen (spec-
 * notifications §3.5). App.vue reads it to keep toasts out from under native
 * views. A view frozen behind a still frame stays listed: it is coming back.
 */
export const nativeViewRects = shallowReactive(new Map<string, Rect>())

/**
 * Re-measure for a short window after any layout signal, then keep a slow
 * heartbeat running underneath.
 *
 * A ResizeObserver only reports size, and the panel moves without resizing more
 * often than not: a sash dragged elsewhere in the grid, a sibling group closing,
 * an alert appearing above the view. Each leaves the native overlay stranded at
 * its old rectangle, painting over a neighbour or off the window's edge. Nothing
 * in the DOM says this happened, so the rectangle has to be re-read.
 *
 * Cheap by construction: pushes are deduped, so a frame in which nothing moved
 * is one `getBoundingClientRect` and no IPC.
 */
const SETTLE_FRAMES = 30
const HEARTBEAT_MS = 250

/** The spaced card's edge: a `border` inside the content container's box. */
const CARD_EDGE_PX = 1

/**
 * How far a native view stops short of a spaced card's bottom edge, or null in
 * flush mode (spec-spaced-panels §5.7, S14).
 *
 * Views paint above the DOM, so CSS cannot clip them to the card's rounded
 * corners, and Electron's view border radius rounds all four corners where only
 * the bottom two are round (toolbars stay square). So the view stays square and ends
 * above the corners instead. The tracked area already sits inside the card's
 * border, so the sides need nothing; the bottom clears the inner radius, which
 * is the card radius less the border. At radius 0 the inset is 0.
 *
 * Read from the resolved theme, not the DOM, so a live mode or radius change
 * re-syncs without waiting for a layout signal.
 */
const spacedBottomInset = computed<number | null>(() => {
  const tokens = currentTheme.value.resolved.tokens
  if (!isSpaced(tokens)) return null
  return Math.ceil(Math.max(0, panelRadiusPx(tokens) - CARD_EDGE_PX))
})

/**
 * The area's rectangle in CSS px. Flush rounds each value, as it always has.
 * Spaced rounds inward (ceil the top-left, floor the bottom-right) so a
 * fractional offset can never push the view half a pixel over the card edge,
 * then lifts the bottom clear of the rounded corners.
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
  /** Element whose rectangle the overlay tracks. */
  areaRef: Ref<HTMLElement | null>
  /**
   * False while the panel is an inactive tab in its dockview group.
   *
   * Must come from dockview's `isVisible`, not `isActive` — active additionally
   * requires the panel's *group* to hold focus, which would hide the view every
   * time the user clicked into another panel.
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

  // The grid's own veil (spec-hub H21): a warm grid that isn't the shown
  // space's keeps its views alive but hidden. Outside a grid, the Hub's.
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
   * Last values pushed to main, so an unchanged rectangle costs one
   * `getBoundingClientRect` instead of an IPC round-trip. Reset whenever the
   * session changes: main caches bounds per session record, so a fresh view
   * starts out knowing nothing.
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
   * Push the area's rectangle to main.
   *
   * Bounds are **CSS pixels, not physical pixels**: Electron's `setBounds` takes
   * device-independent pixels relative to the window, so scaling by
   * `devicePixelRatio` displaces the view on any HiDPI display (the WS9-2
   * "preview off-screen on macOS" bug).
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
  // Toasts are re-measured on every pass, so the settle window follows them as
  // they slide in and restack; the heartbeat catches anything after that.
  // The inset follows the theme, so a live spacing or radius change re-syncs.
  // The Spaces strip narrows the grid over 150ms (App.vue), and a panel can
  // move in it without resizing, which the observer misses: the settle window
  // follows it across.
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
  // A grid going hidden is frozen right after its veil rises, which would
  // hold the watcher above: stop any settle rAF loop and take the view down now.
  // When unveiling, force a fresh push so rapid switches never leave the view
  // blank due to stale renderer-side dedupe state.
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
