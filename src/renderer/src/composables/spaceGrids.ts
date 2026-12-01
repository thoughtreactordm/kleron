// =============================================================================
// The warm set of grids (WS35-12, spec-hub H21)
// =============================================================================
// The shown space and the most recently shown ones keep their panel grid
// mounted (`hub.warmSpaces`), so going back to one is a show, not a rebuild.
// Older grids unmount and are rebuilt from their stores when their space is
// shown again. Each mounted grid is one `PanelHost` with its own Dockview API;
// the layout store points `dockviewApi` at the shown one.
//
// Kept free of Pinia and .vue imports so node-only unit tests can use it.
// =============================================================================

import {
  inject,
  onScopeDispose,
  ref,
  watch,
  type ComputedRef,
  type InjectionKey,
  type Ref
} from 'vue'
import type { SpaceId } from '@shared/spaces'
import { shownSpaceId } from './spaceScope'

/** One mounted grid, as its `PanelHost` provides it to the panels inside. */
export interface SpaceGrid {
  readonly spaceId: SpaceId
  /**
   * The grid is the shown space's: on screen, or behind the Hub. Only the
   * layout store flips it. A grid that isn't shown is frozen (its panels'
   * effects are paused) and invisible.
   */
  readonly shown: Ref<boolean>
  /**
   * Native views (Preview, artifacts) stay hidden: the grid isn't shown, or the
   * shown space is behind the Hub or on its way in or out.
   */
  readonly veiled: ComputedRef<boolean>
  /**
   * The grid is unmounting (evicted, or its space closed). A panel leaving it
   * then is not being closed: its space's store state stays for a rebuild.
   */
  tearingDown: boolean
}

export const SPACE_GRID: InjectionKey<SpaceGrid> = Symbol('spaceGrid')

/** The grid this component is mounted in, or null outside one (the Hub, a popout). */
export function useSpaceGrid(): SpaceGrid | null {
  return inject(SPACE_GRID, null)
}

/**
 * A `setInterval` that only runs while `veiled` is false, cleared with the
 * caller's scope. Hidden grids are frozen, but a frozen scope doesn't stop a
 * timer: this does. The watcher is sync so the timer stops as the veil rises,
 * before the freeze would hold it.
 */
export function useUnveiledInterval(
  veiled: Readonly<Ref<boolean>>,
  tick: () => void,
  ms: number
): void {
  let handle: number | null = null
  const stop = (): void => {
    if (handle !== null) window.clearInterval(handle)
    handle = null
  }
  watch(
    veiled,
    (v) => {
      if (v) stop()
      else if (handle === null) handle = window.setInterval(tick, ms)
    },
    { flush: 'sync', immediate: true }
  )
  onScopeDispose(stop)
}

/** Shown spaces, most recent first. Closed spaces leave it through `forgetShown`. */
export const recentlyShown = ref<SpaceId[]>([])

watch(
  shownSpaceId,
  (id) => {
    if (id) recentlyShown.value = [id, ...recentlyShown.value.filter((s) => s !== id)]
  },
  { flush: 'sync', immediate: true }
)

/** A space closed: its grid has nothing left to keep warm. */
export function forgetShown(id: SpaceId): void {
  if (recentlyShown.value.includes(id)) {
    recentlyShown.value = recentlyShown.value.filter((s) => s !== id)
  }
}

/**
 * The spaces whose grids stay mounted: the `limit` most recently shown live
 * ones, the shown space first. Eviction is least recently shown first.
 */
export function warmSpaceIds(
  recent: readonly SpaceId[],
  live: readonly SpaceId[],
  limit: number
): SpaceId[] {
  const max = Math.max(1, Math.floor(limit) || 1)
  return recent.filter((id) => live.includes(id)).slice(0, max)
}
