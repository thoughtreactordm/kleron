import { defineAsyncComponent, defineComponent, h, type Component } from 'vue'
import type { SerializedDockview } from 'dockview-core'
import {
  usePanelFirstShown,
  type PanelVisibilityApi
} from '@renderer/composables/usePanelFirstShown'

type AsyncModuleLoader = () => Promise<{ default: Component } | Component>

/**
 * Single source of truth for lazy panel loaders (PanelHost + panelBody + boot pre-warm).
 * Keeping loaders here lets `useAppBootstrap` pre-warm every async panel that is
 * visibly active in the restored Dockview snapshot before the splash lifts, so
 * restored panels paint synchronously on frame 1 instead of flashing blank.
 */
export const ASYNC_PANEL_LOADERS = {
  terminalPanel: () => import('../panels/TerminalPanel.vue'),
  checksPanel: () => import('../panels/checks/ChecksPanel.vue'),
  historyPanel: () => import('../panels/HistoryPanel.vue'),
  editorPanel: () => import('../panels/EditorPanel.vue'),
  prosePanel: () => import('../panels/ProsePanel.vue'),
  wikiPanel: () => import('../panels/wiki/WikiPanel.vue'),
  previewPanel: () => import('../panels/PreviewPanel.vue'),
  mediaPanel: () => import('../panels/MediaPanel.vue'),
  artifactPanel: () => import('../panels/ArtifactPanel.vue'),
  insightsPanel: () => import('../panels/InsightsPanel.vue'),
  wellbeingPanel: () => import('../panels/WellbeingPanel.vue'),
  settingsPanel: () => import('../panels/SettingsPanel.vue'),
  dynamicTimerPanel: () => import('../panels/DynamicTimerPanel.vue'),
  kanbanPanel: () => import('../panels/kanban/KanbanPanel.vue'),
  kanbanCardPanel: () => import('../panels/kanban/KanbanCardPanel.vue'),
  widgetPanel: () => import('../panels/WidgetPanel.vue'),
  agentsPanel: () => import('../panels/AgentsPanel.vue'),
  gitPanel: () => import('../panels/git/VersionControlView.vue')
} as const satisfies Record<string, AsyncModuleLoader>

export type AsyncPanelComponentName = keyof typeof ASYNC_PANEL_LOADERS

const loadedPanels = new Map<AsyncPanelComponentName, Component>()
const inflightLoads = new Map<AsyncPanelComponentName, Promise<Component>>()

function unwrapDefault(mod: { default: Component } | Component): Component {
  return 'default' in mod ? mod.default : mod
}

function loadPanel(name: AsyncPanelComponentName): Promise<Component> {
  const existing = loadedPanels.get(name)
  if (existing) return Promise.resolve(existing)
  let pending = inflightLoads.get(name)
  if (!pending) {
    pending = ASYNC_PANEL_LOADERS[name]()
      .then((mod) => {
        const comp = unwrapDefault(mod)
        loadedPanels.set(name, comp)
        inflightLoads.delete(name)
        return comp
      })
      .catch((err) => {
        inflightLoads.delete(name)
        throw err
      })
    inflightLoads.set(name, pending)
  }
  return pending
}

export interface CachedAsyncPanelOptions {
  /**
   * Defer loading and mounting the async panel until Dockview first shows it
   * (WS25-22). Keeps hidden tabs from fetching their chunk or mounting their
   * Vue tree at boot; once shown, the panel stays mounted across tab switches.
   */
  deferUntilShown?: boolean
}

/**
 * Returns a component that renders the panel synchronously once pre-warmed (zero
 * blank async tick) and falls back to `defineAsyncComponent` when opened on demand.
 */
export function cachedAsyncPanel(
  name: AsyncPanelComponentName,
  options?: CachedAsyncPanelOptions
): Component {
  const asyncComp = defineAsyncComponent(() => loadPanel(name))
  return defineComponent({
    name: `CachedAsync_${name}`,
    inheritAttrs: false,
    setup(_props, { attrs, slots }) {
      if (options?.deferUntilShown) {
        const panelParams = attrs.params as { api?: PanelVisibilityApi } | undefined
        const shown = usePanelFirstShown(panelParams?.api)
        return () => (shown.value ? h(loadedPanels.get(name) ?? asyncComp, attrs, slots) : null)
      }
      return () => h(loadedPanels.get(name) ?? asyncComp, attrs, slots)
    }
  })
}

function isAsyncPanelName(name: string): name is AsyncPanelComponentName {
  return Object.prototype.hasOwnProperty.call(ASYNC_PANEL_LOADERS, name)
}

interface SerializedGroupLike {
  views?: string[]
  activeView?: string
}

interface SerializedGridNodeLike {
  type?: string
  data?: SerializedGridNodeLike[] | SerializedGroupLike
}

/**
 * Collect the `contentComponent` names of panels that will mount visibly when
 * `snapshot` is restored (active tab of each main grid leaf, floating group,
 * and open non-collapsed edge group).
 */
export function extractVisiblePanelComponents(snapshot: SerializedDockview | null): Set<string> {
  const components = new Set<string>()
  if (!snapshot?.panels) return components

  const addGroup = (group: SerializedGroupLike | undefined | null): void => {
    if (!group) return
    const activeId = group.activeView ?? group.views?.[0]
    if (!activeId) return
    const panel = snapshot.panels[activeId]
    if (panel?.contentComponent) components.add(panel.contentComponent)
  }

  const walkGrid = (node: SerializedGridNodeLike | undefined): void => {
    if (!node) return
    if (node.type === 'branch' && Array.isArray(node.data)) {
      for (const child of node.data) walkGrid(child)
    } else if (node.type === 'leaf' && node.data && !Array.isArray(node.data)) {
      addGroup(node.data)
    }
  }

  walkGrid(snapshot.grid?.root as unknown as SerializedGridNodeLike)

  if (Array.isArray(snapshot.floatingGroups)) {
    for (const fg of snapshot.floatingGroups) {
      addGroup(fg?.data as unknown as SerializedGroupLike)
    }
  }

  if (snapshot.edgeGroups) {
    for (const side of ['top', 'bottom', 'left', 'right'] as const) {
      const edge = snapshot.edgeGroups[side]
      if (edge?.visible && !edge.collapsed && edge.group) {
        addGroup(edge.group as unknown as SerializedGroupLike)
      }
    }
  }

  return components
}

/**
 * Preload the JS chunks for any async panels in `componentNames`. Individual
 * load failures are logged and swallowed so a broken panel never blocks boot.
 */
export async function preloadPanelComponents(componentNames: Iterable<string>): Promise<void> {
  const loads: Promise<unknown>[] = []
  for (const name of componentNames) {
    if (!isAsyncPanelName(name)) continue
    loads.push(
      loadPanel(name).catch((err) => {
        console.warn('[layout] failed to pre-warm panel chunk:', { panel: name, err })
      })
    )
  }
  await Promise.all(loads)
}
