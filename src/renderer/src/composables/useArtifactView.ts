import { ref, computed, watch, onBeforeUnmount, type Ref, type ComputedRef } from 'vue'
import { useWebviewScreenSwap } from './useWebviewScreenSwap'
import type { ArtifactBlockedRequest, ArtifactVersionRef } from '@shared/artifacts'
import type { PreviewSession } from '@shared/preview/preview'

/**
 * The WebContentsView half of ArtifactPanel (WS14-5).
 *
 * `html` artifacts do not render in the renderer at all — main mounts an
 * OS-level `WebContentsView` on the artifact's own session partition and the
 * panel supplies nothing but a rectangle. Everything here exists to keep that
 * overlay lined up with, and hidden alongside, a DOM element it knows nothing
 * about: dockview tab switches, group resizes, panel drags and DOM overlays all
 * have to be translated into bounds/visibility calls.
 *
 * Non-`html` types never call this — they render inline (WS14-6).
 */

export interface ArtifactViewController {
  session: Ref<PreviewSession | null>
  /** True from the moment the view is requested until it is torn down. */
  mounting: Ref<boolean>
  error: Ref<string | null>
  /** Most recent request the egress policy cancelled, for the panel's warning. */
  lastBlocked: Ref<ArtifactBlockedRequest | null>
  ready: ComputedRef<boolean>
  /**
   * Still frame of the last live paint, set while the view is hidden for a DOM
   * overlay or a panel drag. The panel paints it over the tracked rectangle so
   * the artifact appears to stay put instead of blinking out.
   */
  screenshotUri: Ref<string | null>
  reload: () => Promise<void>
  /** Capture the artifact as a PNG data URI, or null when the view isn't up. */
  capture: () => Promise<string | null>
  dismissBlocked: () => void
}

export function useArtifactView(options: {
  artifactId: Ref<string | null>
  version: Ref<number | null>
  /** Element whose rectangle the overlay tracks. */
  areaRef: Ref<HTMLElement | null>
  /**
   * False while the panel is an inactive tab in its dockview group.
   *
   * Must come from dockview's `isVisible`, not `isActive` — active additionally
   * requires the panel's *group* to hold focus, which would hide the artifact
   * every time the user clicked into another panel.
   */
  panelVisible: Ref<boolean>
}): ArtifactViewController {
  const { artifactId, version, areaRef, panelVisible } = options

  const session = ref<PreviewSession | null>(null)
  const mounting = ref(false)
  const error = ref<string | null>(null)
  const lastBlocked = ref<ArtifactBlockedRequest | null>(null)

  const ready = computed(() => session.value?.status === 'ready')

  /**
   * PreviewSessionManager attaches every view to the main window's contentView,
   * so a popped-out panel would report bounds in its own window's coordinates
   * and paint the overlay across the main window instead. Refuse to mount and
   * say why, rather than producing a stray floating view.
   */
  const inPopout = new URLSearchParams(window.location.search).has('popout')

  // Swap the live view for a still frame while a DOM overlay or a panel drag
  // would otherwise be painted underneath it. Visibility stays this file's job:
  // the swap is only one of three inputs to it, and a second writer racing on
  // the same channel is how the panel ends up hidden with nothing over it.
  const { isSwapped, screenshotUri } = useWebviewScreenSwap(
    computed(() => session.value?.id ?? null),
    { manageVisibility: false }
  )

  // ── Bounds + visibility ───────────────────────────────────────────────────

  interface Rect {
    x: number
    y: number
    width: number
    height: number
  }

  /**
   * Last values pushed to main, so an unchanged rectangle costs one
   * `getBoundingClientRect` instead of an IPC round-trip. This is what makes
   * the polling below affordable — and it keeps a sash drag from firing
   * hundreds of redundant `setVisible` calls at a native view that is already
   * visible.
   *
   * Reset whenever the session changes: main caches bounds per session record,
   * so a fresh view starts out knowing nothing.
   */
  let pushedBounds: Rect | null = null
  let pushedVisible: boolean | null = null

  function resetPushed(): void {
    pushedBounds = null
    pushedVisible = null
  }

  /**
   * Push the area's rectangle to main.
   *
   * Bounds are **CSS pixels, not physical pixels**: Electron's `setBounds` takes
   * device-independent pixels relative to the window, so scaling by
   * `devicePixelRatio` displaces the view on any HiDPI display — that is the
   * WS9-2 "preview webview off-screen on macOS" bug, and it is not reproduced
   * here.
   */
  function reportBounds(): void {
    const id = session.value?.id
    const el = areaRef.value
    if (!id || !el) return

    const rect = el.getBoundingClientRect()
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

  function applyVisibility(): void {
    const id = session.value?.id
    if (!id) return
    // A zero-sized rect means the panel is collapsed or detached from layout;
    // showing the overlay then leaves it stranded at its last good bounds.
    const rect = areaRef.value?.getBoundingClientRect()
    const measured = !!rect && rect.width > 0 && rect.height > 0
    const next = panelVisible.value && measured && !isSwapped.value
    if (next === pushedVisible) return
    pushedVisible = next
    window.api.previewSetVisible(id, next)
  }

  function sync(): void {
    reportBounds()
    applyVisibility()
  }

  /**
   * Re-measure for a short window after any layout signal, then keep a slow
   * heartbeat running underneath.
   *
   * A ResizeObserver only reports size, and the panel moves without resizing
   * more often than not: a sash dragged somewhere else in the grid, a sibling
   * group closing, the blocked-request alert appearing above the view. Every
   * one of those leaves the native overlay stranded at its old rectangle, which
   * reads as "the artifact went blank" because it is now painting over a
   * neighbour or off the edge of the window. Nothing in the DOM tells us this
   * happened, so the rectangle has to be re-read.
   *
   * Cheap by construction: the pushes above are deduped, so a frame in which
   * nothing moved is one `getBoundingClientRect` and no IPC at all.
   */
  const SETTLE_FRAMES = 30
  const HEARTBEAT_MS = 250

  let settleFrames = 0
  let rafId: number | null = null

  function pump(): void {
    rafId = null
    sync()
    if (--settleFrames > 0) rafId = requestAnimationFrame(pump)
  }

  /**
   * Sync now, then keep re-measuring for a settling window. The immediate pass
   * matters on the restore edge — the still frame is dropped from the DOM the
   * moment the overlay closes, so deferring the live view to the next frame
   * would show a hole where the artifact is.
   */
  function scheduleSync(): void {
    sync()
    settleFrames = SETTLE_FRAMES
    if (rafId === null) rafId = requestAnimationFrame(pump)
  }

  const heartbeat = window.setInterval(() => {
    if (!session.value) return
    sync()
    recoverIfDead()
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
  watch([panelVisible, isSwapped, () => session.value?.status], () => scheduleSync())

  // ── Mount lifecycle ───────────────────────────────────────────────────────

  /**
   * Mount, or re-point, the view. Main reuses the live session when the target
   * version is unchanged, so re-running this on a version switch is cheap.
   */
  async function mount(id: string, versionRef: ArtifactVersionRef): Promise<void> {
    mounting.value = true
    error.value = null
    try {
      // The incoming session is a different view (or the same one remounted
      // from scratch); main knows nothing of what we last pushed.
      resetPushed()
      session.value = await window.api.artifactsOpenView(id, versionRef)
      // Bounds must land before the first paint or the view flashes at 0,0.
      sync()
      scheduleSync()
    } catch (e) {
      session.value = null
      error.value = unwrapIpcError(e)
    } finally {
      mounting.value = false
    }
  }

  /** Re-run `mount` against whatever the panel is currently bound to. */
  async function remount(): Promise<void> {
    const id = artifactId.value
    if (!id || inPopout || mounting.value) return
    lastRecoveryAt = Date.now()
    await mount(id, version.value ?? 'latest')
  }

  /**
   * Statuses in which the `WebContentsView` no longer exists. The renderer
   * cannot see this — the panel is a bare rectangle over an OS surface — so the
   * session status is the only signal that the artifact has gone blank.
   */
  const DEAD_STATUSES = ['sleeping', 'stopped', 'crashed'] as const
  /** Floor between recovery attempts, so a view that refuses to come back does
   *  not turn the heartbeat into a remount storm. */
  const RECOVERY_COOLDOWN_MS = 3_000
  let lastRecoveryAt = 0

  function recoverIfDead(): void {
    if (mounting.value) return
    const status = session.value?.status
    if (!status || !(DEAD_STATUSES as readonly string[]).includes(status)) return
    if (Date.now() - lastRecoveryAt < RECOVERY_COOLDOWN_MS) return
    void remount()
  }

  watch(
    [artifactId, version],
    ([id, v], previous) => {
      // `previous` is undefined on the immediate run.
      const prevId = previous?.[0]
      if (prevId && prevId !== id) void window.api.artifactsCloseView(prevId)
      if (!id) {
        session.value = null
        return
      }
      if (inPopout) {
        error.value = 'HTML artifacts only render in the main window — dock this panel back in.'
        return
      }
      void mount(id, v ?? 'latest')
    },
    { immediate: true }
  )

  /**
   * Bring the view back whenever main takes it away underneath us.
   *
   * A `WebContentsView` is destroyed — not just hidden — on sleep, on a renderer
   * crash and on a `stop()`, and the panel has no way to know: it is a bare
   * rectangle over an OS surface that simply stops existing. Without this the
   * artifact stays blank until the user reopens the panel, which is exactly the
   * "it went blank, I had to refresh it" report.
   *
   * `artifactsOpenView` is the single re-entry point for all three — main wakes
   * a sleeping session, restarts a stopped or crashed one, and hands back a live
   * one unchanged.
   *
   * The heartbeat re-checks because the status watcher can fire while a mount is
   * already in flight (a version switch stops the old session on its way to the
   * new one), and that attempt is correctly dropped rather than queued.
   */
  watch(() => session.value?.status, recoverIfDead)

  // Main pushes status transitions (crash, sleep, cap eviction) on the shared
  // preview channel; mirror them so the panel's overlays stay truthful.
  const offPreview = window.api.onPreviewEvent((event) => {
    // `changed` carries the session itself; the failure events wrap it.
    const wrapped = event.payload as { session?: PreviewSession; failure?: { message: string } }
    const updated = (event.type === 'changed' ? event.payload : wrapped.session) as
      | PreviewSession
      | undefined
    if (!updated || updated.id !== session.value?.id) return

    session.value = updated
    if (event.type === 'failed' && wrapped.failure) error.value = wrapped.failure.message
    if (event.type === 'crashed') error.value = 'The artifact view crashed.'
  })

  const offBlocked = window.api.onArtifactBlockedRequest((blocked) => {
    if (blocked.artifactId !== artifactId.value) return
    lastBlocked.value = blocked
  })

  onBeforeUnmount(() => {
    offPreview()
    offBlocked()
    window.removeEventListener('resize', scheduleSync)
    window.clearInterval(heartbeat)
    if (rafId !== null) cancelAnimationFrame(rafId)
    rafId = null
    resizeObserver?.disconnect()
    resizeObserver = null
    // Closing the panel tears the view down — unlike PreviewPanel there is no
    // dev server to keep warm, and a stranded overlay would paint over whatever
    // takes the panel's place.
    const id = artifactId.value
    if (id) void window.api.artifactsCloseView(id)
  })

  // ── Actions ───────────────────────────────────────────────────────────────

  /**
   * Reload is also the user's manual escape hatch, so it has to work in the
   * states where the automatic recovery above did not: `Page.reload` needs a
   * live CDP attach, and there isn't one unless the session is `ready`.
   */
  async function reload(): Promise<void> {
    lastBlocked.value = null
    const id = session.value?.id
    if (!id || !ready.value) {
      await remount()
      return
    }
    try {
      await window.api.previewSendCommand(id, 'Page.reload', { ignoreCache: true })
    } catch {
      await remount()
    }
  }

  async function capture(): Promise<string | null> {
    const id = session.value?.id
    if (!id) return null
    return window.api.previewCapturePage(id)
  }

  function dismissBlocked(): void {
    lastBlocked.value = null
  }

  return {
    session,
    mounting,
    error,
    lastBlocked,
    ready,
    screenshotUri,
    reload,
    capture,
    dismissBlocked
  }
}

/**
 * Electron prefixes every rejected `invoke` with
 * `Error invoking remote method 'channel':` — useless to the user, and it
 * buries the message main actually wrote.
 */
function unwrapIpcError(err: unknown): string {
  if (!(err instanceof Error)) return 'Failed to open the artifact view'
  return err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}
