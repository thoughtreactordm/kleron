import { ref, computed, watch, onBeforeUnmount, type Ref, type ComputedRef } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import { useNativeViewOverlay } from './useNativeViewOverlay'
import { useSpaceGrid } from './spaceGrids'
import { spaceVeiled } from './useSpacesStrip'
import type { ArtifactBlockedRequest, ArtifactVersionRef } from '@shared/artifacts'
import type { PreviewSession } from '@shared/preview/preview'
import { errorMessage } from '@shared/errorStrategy'

/**
 * `html` artifacts never render in the renderer: main mounts an OS-level WebContentsView on the
 * artifact's session partition, and this keeps its rectangle aligned with and hidden alongside DOM
 * the panel cannot see. Non-`html` types never call it.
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
   * False while the panel is an inactive tab in its group. Must come from dockview's `isVisible`,
   * not `isActive`: active also requires the group to hold focus, which would hide the artifact
   * whenever the user clicked another panel.
   */
  panelVisible: Ref<boolean>
}): ArtifactViewController {
  const { artifactId, version, areaRef, panelVisible } = options

  const session = ref<PreviewSession | null>(null)
  const mounting = ref(false)
  const error = ref<string | null>(null)
  const lastBlocked = ref<ArtifactBlockedRequest | null>(null)

  const ready = computed(() => session.value?.status === 'ready')
  const veiled = useSpaceGrid()?.veiled ?? spaceVeiled

  // Bounds, visibility, the overlay screen swap, the heartbeat and the pop-out guard are shared
  // with PreviewPanel. The heartbeat also drives dead-view recovery below.
  const { screenshotUri, inPopout, forceSync } = useNativeViewOverlay({
    session,
    areaRef,
    panelVisible,
    onHeartbeat: () => recoverIfDead()
  })

  let mountGen = 0
  let unmounted = false

  /**
   * Mount, or re-point, the view. Main reuses the live session when the target
   * version is unchanged, so re-running this on a version switch is cheap.
   * Superseded or post-unmount replies are discarded cleanly.
   */
  async function mount(id: string, versionRef: ArtifactVersionRef): Promise<void> {
    const gen = ++mountGen
    mounting.value = true
    error.value = null
    try {
      const opened = await window.api.artifactsOpenView(id, versionRef)
      if (unmounted) {
        closeView(id)
        return
      }
      if (gen !== mountGen || artifactId.value !== id) return
      session.value = opened
      // The incoming session is a different view (or the same one remounted
      // from scratch); main knows nothing of what we last pushed. Bounds must
      // land before the first paint or the view flashes at 0,0.
      forceSync()
    } catch (e) {
      if (unmounted || gen !== mountGen) return
      session.value = null
      error.value = unwrapIpcError(e)
    } finally {
      if (gen === mountGen) mounting.value = false
    }
  }

  async function remount(): Promise<void> {
    const id = artifactId.value
    if (!id || inPopout || mounting.value || unmounted) return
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
    if (mounting.value || unmounted || veiled.value) return
    const status = session.value?.status
    if (!status || !(DEAD_STATUSES as readonly string[]).includes(status)) return
    if (Date.now() - lastRecoveryAt < RECOVERY_COOLDOWN_MS) return
    void remount()
  }

  watch(veiled, (v) => {
    if (!v) recoverIfDead()
  })

  watch(
    [artifactId, version],
    ([id, v], previous) => {
      // `previous` is undefined on the immediate run.
      const prevId = previous?.[0]
      if (prevId && prevId !== id) closeView(prevId)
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
   * A WebContentsView is destroyed, not hidden, on sleep, crash or stop(), and the panel cannot
   * see that. `artifactsOpenView` is the single re-entry point, and the heartbeat re-checks
   * because a status change can land mid-mount, where the attempt is dropped rather than queued.
   */
  watch(() => session.value?.status, recoverIfDead)

  // Main pushes status transitions (crash, sleep, cap eviction) on the shared
  // preview channel; mirror them so the panel's overlays stay truthful.
  useIpcListener(window.api.onPreviewEvent, (event) => {
    // `changed` carries the session itself; the failure events wrap it.
    const wrapped = event.payload as { session?: PreviewSession; failure?: { message: string } }
    const updated = (event.type === 'changed' ? event.payload : wrapped.session) as
      PreviewSession | undefined
    if (!updated || updated.id !== session.value?.id) return

    session.value = updated
    if (event.type === 'failed' && wrapped.failure) error.value = wrapped.failure.message
    if (event.type === 'crashed') error.value = 'The artifact view crashed.'
  })

  useIpcListener(window.api.onArtifactBlockedRequest, (blocked) => {
    if (blocked.artifactId !== artifactId.value) return
    lastBlocked.value = blocked
  })

  onBeforeUnmount(() => {
    unmounted = true
    mountGen++
    // Closing the panel tears the view down — unlike PreviewPanel there is no
    // dev server to keep warm, and a stranded overlay would paint over whatever
    // takes the panel's place.
    const id = artifactId.value
    if (id) closeView(id)
  })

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

/** The message main actually wrote; `errorMessage` strips Electron's IPC wrapper. */
function unwrapIpcError(err: unknown): string {
  if (!(err instanceof Error)) return 'Failed to open the artifact view'
  return errorMessage(err)
}

/** Tear down an artifact's native view; a stranded one would paint over the panel's replacement. */
function closeView(id: string): void {
  window.api.artifactsCloseView(id).catch((err: unknown) => {
    console.warn('[artifacts:view] could not close the artifact view', err, { id })
  })
}
