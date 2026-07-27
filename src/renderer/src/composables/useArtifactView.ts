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
  /** False while the panel is an inactive tab in its dockview group. */
  panelActive: Ref<boolean>
}): ArtifactViewController {
  const { artifactId, version, areaRef, panelActive } = options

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
  // would otherwise be painted underneath it.
  const { isSwapped, screenshotUri } = useWebviewScreenSwap(
    computed(() => session.value?.id ?? null)
  )

  // ── Bounds + visibility ───────────────────────────────────────────────────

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
    window.api.previewSetBounds(id, {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    })
  }

  function applyVisibility(): void {
    const id = session.value?.id
    if (!id) return
    // A zero-sized rect means the panel is collapsed or detached from layout;
    // showing the overlay then leaves it stranded at its last good bounds.
    const rect = areaRef.value?.getBoundingClientRect()
    const measured = !!rect && rect.width > 0 && rect.height > 0
    window.api.previewSetVisible(id, panelActive.value && measured && !isSwapped.value)
  }

  function sync(): void {
    reportBounds()
    applyVisibility()
  }

  let resizeObserver: ResizeObserver | null = null

  watch(
    areaRef,
    (el) => {
      resizeObserver?.disconnect()
      resizeObserver = null
      if (!el) return
      resizeObserver = new ResizeObserver(() => sync())
      resizeObserver.observe(el)
    },
    { immediate: true }
  )

  // The panel can also move without resizing — a drag to another group changes
  // its origin only, which no ResizeObserver reports.
  window.addEventListener('resize', sync)
  watch([panelActive, isSwapped, () => session.value?.status], sync)

  // ── Mount lifecycle ───────────────────────────────────────────────────────

  /**
   * Mount, or re-point, the view. Main reuses the live session when the target
   * version is unchanged, so re-running this on a version switch is cheap.
   */
  async function mount(id: string, versionRef: ArtifactVersionRef): Promise<void> {
    mounting.value = true
    error.value = null
    try {
      session.value = await window.api.artifactsOpenView(id, versionRef)
      // Bounds must land before the first paint or the view flashes at 0,0.
      sync()
    } catch (e) {
      session.value = null
      error.value = unwrapIpcError(e)
    } finally {
      mounting.value = false
    }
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
    window.removeEventListener('resize', sync)
    resizeObserver?.disconnect()
    resizeObserver = null
    // Closing the panel tears the view down — unlike PreviewPanel there is no
    // dev server to keep warm, and a stranded overlay would paint over whatever
    // takes the panel's place.
    const id = artifactId.value
    if (id) void window.api.artifactsCloseView(id)
  })

  // ── Actions ───────────────────────────────────────────────────────────────

  async function reload(): Promise<void> {
    const id = session.value?.id
    if (!id) return
    lastBlocked.value = null
    await window.api.previewSendCommand(id, 'Page.reload', { ignoreCache: true })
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
