import { watch, onBeforeUnmount, computed, type Ref } from 'vue'
import { useWebviewScreenSwap } from './useWebviewScreenSwap'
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

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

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
  /** Extra per-heartbeat work while a session is bound (e.g. dead-view recovery). */
  onHeartbeat?: () => void
}): NativeViewOverlay {
  const { session, areaRef, panelVisible, onHeartbeat } = options
  const sessionId = computed(() => session.value?.id ?? null)

  const inPopout = new URLSearchParams(window.location.search).has('popout')

  const { isSwapped, wantsSwap, screenshotUri } = useWebviewScreenSwap(sessionId, {
    manageVisibility: false
  })

  /**
   * Last values pushed to main, so an unchanged rectangle costs one
   * `getBoundingClientRect` instead of an IPC round-trip. Reset whenever the
   * session changes: main caches bounds per session record, so a fresh view
   * starts out knowing nothing.
   */
  let pushedBounds: Rect | null = null
  let pushedVisible: boolean | null = null

  /**
   * Push the area's rectangle to main.
   *
   * Bounds are **CSS pixels, not physical pixels**: Electron's `setBounds` takes
   * device-independent pixels relative to the window, so scaling by
   * `devicePixelRatio` displaces the view on any HiDPI display (the WS9-2
   * "preview off-screen on macOS" bug).
   */
  function reportBounds(id: string, rect: DOMRect): void {
    const next: Rect = {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    }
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
    if (next === pushedVisible) return
    pushedVisible = next
    window.api.previewSetVisible(id, next)
  }

  function sync(): void {
    const id = sessionId.value
    const el = areaRef.value
    if (!id || inPopout) return
    if (!el) {
      pushVisible(id, false)
      return
    }
    const rect = el.getBoundingClientRect()
    // A zero-sized rect means the panel is collapsed or detached from layout;
    // showing the overlay then strands it at its last good bounds.
    const measured = rect.width > 0 && rect.height > 0
    if (measured) reportBounds(id, rect)
    const wanted = panelVisible.value && measured && !isSwapped.value
    // Never bring a hidden view up while a menu, modal or drag is open: a view
    // that turns ready mid-overlay has no still frame to swap in, and would
    // paint straight over it. A view already showing keeps the swap's own rule.
    pushVisible(id, wanted && !(wantsSwap.value && pushedVisible !== true))
  }

  let settleFrames = 0
  let rafId: number | null = null

  function pump(): void {
    rafId = null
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
    settleFrames = SETTLE_FRAMES
    if (rafId === null) rafId = requestAnimationFrame(pump)
  }

  function forceSync(): void {
    pushedBounds = null
    pushedVisible = null
    scheduleSync()
  }

  const heartbeat = window.setInterval(() => {
    if (!session.value) return
    sync()
    onHeartbeat?.()
  }, HEARTBEAT_MS)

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
  watch([panelVisible, isSwapped, wantsSwap, () => session.value?.status], () => scheduleSync())

  // A session change (removal, repo switch, config switch) must take the old
  // view down: nothing else will, and it would keep painting over the panel.
  watch(sessionId, (id, previous) => {
    if (previous && previous !== id) window.api.previewSetVisible(previous, false)
    forceSync()
  })

  onBeforeUnmount(() => {
    window.removeEventListener('resize', scheduleSync)
    window.clearInterval(heartbeat)
    if (rafId !== null) cancelAnimationFrame(rafId)
    rafId = null
    resizeObserver?.disconnect()
    resizeObserver = null
    // A stranded overlay would paint over whatever takes the panel's place.
    const id = sessionId.value
    if (id && !inPopout) window.api.previewSetVisible(id, false)
  })

  return { screenshotUri, inPopout, scheduleSync, forceSync }
}
