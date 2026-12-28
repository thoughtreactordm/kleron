import { onBeforeUnmount, readonly, ref, type Ref } from 'vue'
import type { DockviewPanelApi } from 'dockview-core'

/** Minimal Dockview panel API surface read by `usePanelFirstShown`. */
export interface PanelVisibilityApi {
  readonly isVisible: boolean
  onDidVisibilityChange: DockviewPanelApi['onDidVisibilityChange']
  readonly group?: {
    readonly api?: {
      isCollapsed?: () => boolean
      onDidCollapsedChange?: (listener: (e: { isCollapsed: boolean }) => void) => {
        dispose: () => void
      }
    }
  }
  onDidGroupChange?: (listener: () => void) => { dispose: () => void }
}

function isPanelActuallyVisible(api: PanelVisibilityApi): boolean {
  if (!api.isVisible) return false
  if (api.group?.api?.isCollapsed?.()) return false
  return true
}

/**
 * Latching visibility flag for a Dockview panel. `api.isVisible` reads true during setup even for
 * background tabs, as `fromJSON` mounts before hiding them. It starts false and latches true on
 * first show. Without a Dockview api it starts true.
 */
export function usePanelFirstShown(api?: PanelVisibilityApi | null): Readonly<Ref<boolean>> {
  if (!api) {
    return readonly(ref(true))
  }

  const panelApi = api
  const shown = ref(false)
  let disposed = false
  let visibilitySub: { dispose: () => void } | null = null
  let groupChangeSub: { dispose: () => void } | null = null
  let collapseSub: { dispose: () => void } | null = null

  function cleanup(): void {
    disposed = true
    visibilitySub?.dispose()
    visibilitySub = null
    groupChangeSub?.dispose()
    groupChangeSub = null
    collapseSub?.dispose()
    collapseSub = null
  }

  function check(): void {
    if (disposed || shown.value) return
    if (isPanelActuallyVisible(panelApi)) {
      shown.value = true
      cleanup()
    }
  }

  function bindGroupCollapse(): void {
    collapseSub?.dispose()
    collapseSub = null
    if (disposed || shown.value) return
    collapseSub =
      panelApi.group?.api?.onDidCollapsedChange?.((e) => {
        if (!e.isCollapsed) check()
      }) ?? null
  }

  visibilitySub = panelApi.onDidVisibilityChange((e) => {
    if (e.isVisible) check()
  })
  groupChangeSub =
    panelApi.onDidGroupChange?.(() => {
      bindGroupCollapse()
      check()
    }) ?? null
  bindGroupCollapse()

  // Defer the initial read until after Dockview's synchronous `fromJSON`
  // loop (`updateParentGroup` + `_shellManager.fromJSON`) has settled.
  queueMicrotask(check)

  onBeforeUnmount(cleanup)

  return readonly(shown)
}
