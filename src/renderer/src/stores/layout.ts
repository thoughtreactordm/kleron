import { ref, shallowRef, computed } from 'vue'
import { defineStore } from 'pinia'
import type {
  AddPanelPositionOptions,
  DockviewApi,
  SerializedDockview,
  DockviewGroupPanel,
  Direction,
  EdgeGroupPosition
} from 'dockview-core'
import { useSettingsStore } from './settings'
import { useAppStore } from './app'
import { useTerminalStore, PRIMARY_TERMINAL_GROUP_ID } from './terminal'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { PANEL_METADATA, type PanelSlot } from '@shared/panels'

// ── Dockview API ref ──────────────────────────────────────────────────────
// Stored outside Pinia state (class instance, not serializable).
// PanelHost sets this on dockview ready; consumers read it for direct API calls.
export const dockviewApi = shallowRef<DockviewApi | null>(null)

// ── Panel drag state ────────────────────────────────────────────────────
// Set by PanelHost during Dockview drag operations. Read by
// useWebviewScreenSwap to hide native WebContentsViews during drag.
export const isPanelDragging = ref(false)

// ── Edge group auto-hide state ──────────────────────────────────────────
// Tracks which edge positions have auto-hide enabled (hover to reveal).
export const autoHideEdges = ref(new Set<EdgeGroupPosition>())

// ── Types ─────────────────────────────────────────────────────────────────

export type LayoutPresetName = 'Planning' | 'Building' | 'Debugging' | 'Review'
export const BUILT_IN_PRESETS: LayoutPresetName[] = ['Planning', 'Building', 'Debugging', 'Review']

const STORAGE_KEY = 'layout-state-v2'
const LEGACY_STORAGE_KEY = 'layout-state-v1'
const PRESET_SETTINGS_KEY = 'layout.activePreset'

/**
 * Layout persistence is PROJECT-SCOPED via a per-project storage key.
 *
 * The serialized dockview grid embeds instance panels whose params reference
 * project-scoped ids — chat panels carry a `conversationId`, artifact panels an
 * `artifactId` — and their backing stores are cleared on switch. Persisting under
 * one global key therefore let project B inherit A's arrangement *and* replay
 * A's now-dead conversation/artifact tiles. Keying by project path (the same
 * approach the command palette takes with `recentsKey(projectPath, mode)`) gives
 * each project its own remembered layout, so opening B mid-session reads the very
 * same key a cold start would. A null path (no project open, e.g. welcome) falls
 * back to the bare key.
 */
function storageKeyFor(projectPath: string | null | undefined): string {
  return projectPath ? `${STORAGE_KEY}:${projectPath}` : STORAGE_KEY
}

// ── Helpers ───────────────────────────────────────────────────────────────

function lockChatGroup(api: DockviewApi): void {
  const chat = api.getPanel('chat')
  if (!chat) return
  chat.group.header.hidden = true
}

/**
 * Translate a panel's defaultSlot into a concrete Dockview position that
 * never targets the Chat group (whose header is hidden).
 */
export function resolvePosition(
  api: DockviewApi,
  slot: PanelSlot
): AddPanelPositionOptions | undefined {
  if (slot === 'center') return undefined

  const chatGroup = api.getPanel('chat')?.group

  function findGroupForSlot(target: PanelSlot): DockviewGroupPanel | undefined {
    for (const group of api.groups) {
      if (group === chatGroup) continue
      const match = group.panels.some((p) => {
        const id = p.id.replace(/-\d+$/, '')
        return PANEL_METADATA[id]?.defaultSlot === target
      })
      if (match) return group
    }
    return undefined
  }

  const existing = findGroupForSlot(slot)
  if (existing) return { referenceGroup: existing, direction: 'within' }

  const chatId = api.getPanel('chat')?.id
  if (chatId) {
    const dir = slot === 'left' ? 'left' : slot === 'bottom' ? 'below' : 'right'
    return { referencePanel: chatId, direction: dir }
  }

  return undefined
}

const EDGE_POSITIONS: EdgeGroupPosition[] = ['top', 'bottom', 'left', 'right']

export function cleanupEmptyEdgeGroups(api: DockviewApi): void {
  for (const pos of EDGE_POSITIONS) {
    const edgeGroup = api.getEdgeGroup(pos)
    if (!edgeGroup) continue
    const group = api.groups.find((g) => g.api.id === edgeGroup.id)
    if (group && group.panels.length === 0) {
      api.removeEdgeGroup(pos)
      autoHideEdges.value.delete(pos)
    }
  }
}

/**
 * Rebuild `autoHideEdges` from a freshly-restored dockview.
 *
 * `api.fromJSON()` reconstructs each edge group and its collapsed state, but the
 * app-side auto-hide set that drives hover-to-reveal (see PanelHost) lives
 * outside the serialized grid and would otherwise stay empty after a restore —
 * leaving a collapsed edge rail that no hover can expand, which reads as a
 * vanished panel / orphan empty container. An edge group only ever exists
 * because `pinToEdge` created it in auto-hide mode, and `toggleEdgeAutoHide`
 * keeps "auto-hide ⇔ collapsed"; so a restored *collapsed* edge group is an
 * auto-hidden one, while an *expanded* one was toggled to stay pinned open.
 *
 * The set is reassigned (not mutated) so any reactive readers re-evaluate.
 */
export function restoreAutoHideEdges(api: DockviewApi): void {
  const next = new Set<EdgeGroupPosition>()
  for (const pos of EDGE_POSITIONS) {
    const edgeGroup = api.getEdgeGroup(pos)
    if (!edgeGroup?.isCollapsed()) continue
    // An empty edge group (e.g. left over after api.clear() in buildPreset)
    // also reports collapsed via the auto-collapse-on-empty listener; only a
    // non-empty one is a genuinely auto-hidden pinned panel.
    const group = api.groups.find((g) => g.api.id === edgeGroup.id)
    if (group && group.panels.length > 0) next.add(pos)
  }
  autoHideEdges.value = next
}

function applyPanelConstraints(api: DockviewApi, panelId: string): void {
  const panel = api.getPanel(panelId)
  if (!panel) return
  const meta = PANEL_METADATA[panelId] ?? PANEL_METADATA[panelId.replace(/-\d+$/, '')]
  if (!meta?.minWidth && !meta?.minHeight) return
  panel.group.api.setConstraints({
    ...(meta.minWidth ? { minimumWidth: meta.minWidth } : {}),
    ...(meta.minHeight ? { minimumHeight: meta.minHeight } : {})
  })
}

export function applyAllConstraints(api: DockviewApi): void {
  for (const panel of api.panels) {
    applyPanelConstraints(api, panel.id)
  }
}

// ── Preset builders ───────────────────────────────────────────────────────

function buildPreset(api: DockviewApi, preset: LayoutPresetName): void {
  api.clear()

  api.addPanel({
    id: 'explorer',
    component: 'explorerPanel',
    title: 'Explorer',
    tabComponent: 'panelTab'
  })
  api.addPanel({
    id: 'chat',
    component: 'chatPanel',
    title: 'Chat',
    tabComponent: 'panelTab',
    position: { direction: 'right', referencePanel: 'explorer' }
  })

  switch (preset) {
    case 'Planning':
      api.addPanel({
        id: 'markdown',
        component: 'markdownPanel',
        title: 'Markdown',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
      api.addPanel({
        id: 'ouro',
        component: 'ouroPanel',
        title: 'Ouro',
        tabComponent: 'panelTab',
        position: { referencePanel: 'markdown' },
        inactive: true
      })
      api.addPanel({
        id: 'agents',
        component: 'agentsPanel',
        title: 'Agents',
        tabComponent: 'panelTab',
        position: { referencePanel: 'markdown' },
        inactive: true
      })
      api.addPanel({
        id: 'wellbeing',
        component: 'wellbeingPanel',
        title: 'Wellbeing',
        tabComponent: 'panelTab',
        position: { referencePanel: 'markdown' },
        inactive: true
      })
      api.addPanel({
        id: 'terminal',
        component: 'terminalPanel',
        title: 'Terminal',
        tabComponent: 'panelTab',
        position: { direction: 'below', referencePanel: 'chat' }
      })
      break

    case 'Building':
      api.addPanel({
        id: 'terminal',
        component: 'terminalPanel',
        title: 'Terminal',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
      api.addPanel({
        id: 'agents',
        component: 'agentsPanel',
        title: 'Agents',
        tabComponent: 'panelTab',
        position: { referencePanel: 'terminal' },
        inactive: true
      })
      api.addPanel({
        id: 'preview',
        component: 'previewPanel',
        title: 'Preview',
        tabComponent: 'panelTab',
        position: { referencePanel: 'terminal' },
        inactive: true
      })
      api.addPanel({
        id: 'insights',
        component: 'insightsPanel',
        title: 'Insights',
        tabComponent: 'panelTab',
        position: { referencePanel: 'terminal' },
        inactive: true
      })
      break

    case 'Debugging':
      api.addPanel({
        id: 'terminal',
        component: 'terminalPanel',
        title: 'Terminal',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
      api.addPanel({
        id: 'agents',
        component: 'agentsPanel',
        title: 'Agents',
        tabComponent: 'panelTab',
        position: { direction: 'below', referencePanel: 'chat' }
      })
      api.addPanel({
        id: 'insights',
        component: 'insightsPanel',
        title: 'Insights',
        tabComponent: 'panelTab',
        position: { referencePanel: 'agents' },
        inactive: true
      })
      break

    case 'Review':
      api.addPanel({
        id: 'git',
        component: 'gitPanel',
        title: 'Git',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
      api.addPanel({
        id: 'agents',
        component: 'agentsPanel',
        title: 'Agents',
        tabComponent: 'panelTab',
        position: { referencePanel: 'git' },
        inactive: true
      })
      api.addPanel({
        id: 'editor',
        component: 'editorPanel',
        title: 'Editor',
        tabComponent: 'panelTab',
        position: { referencePanel: 'git' },
        inactive: true
      })
      api.addPanel({
        id: 'terminal',
        component: 'terminalPanel',
        title: 'Terminal',
        tabComponent: 'panelTab',
        position: { direction: 'below', referencePanel: 'chat' }
      })
      break
  }

  lockChatGroup(api)
}

// ── Store ─────────────────────────────────────────────────────────────────

export const useLayoutStore = defineStore('layout', () => {
  const activePreset = ref<string>('Building')
  const savedState = ref<SerializedDockview | null>(null)
  // Flips true once the startup `hydrate()` has run. Until then, project-open
  // events belong to the initial launch (handled by hydrate + PanelHost's
  // onReady restore), so the lifecycle hook must not also re-apply the layout.
  let hydrated = false

  const isBuiltInPreset = computed<boolean>(() =>
    BUILT_IN_PRESETS.includes(activePreset.value as LayoutPresetName)
  )

  const customPresetNames = computed<string[]>(() => {
    const settings = useSettingsStore()
    const customs = settings.get('layout.customLayouts') as Record<string, unknown>
    return Object.keys(customs ?? {})
  })

  /**
   * True when the persisted layout names a panel type this build no longer has.
   *
   * Dockview resolves components by string at *render* time, so a stale id
   * restores into a broken tile rather than throwing somewhere we could catch
   * it. Retiring a panel type therefore has to invalidate the layouts that
   * mention it — WS15-10 removing the CM Lab harness is the first case.
   *
   * The whole layout is discarded rather than surgically edited: pruning views
   * out of dockview's serialized grid means rebalancing branches and dropping
   * emptied leaves, which is far more ways to corrupt a layout than a one-time
   * reset to the active preset is worth.
   */
  function referencesUnknownPanel(state: SerializedDockview): boolean {
    const ids = Object.keys(state?.panels ?? {})
    return ids.some((id) => !(PANEL_METADATA[id] ?? PANEL_METADATA[id.replace(/-\d+$/, '')]))
  }

  async function hydrate(): Promise<void> {
    const settings = useSettingsStore()
    const preset = settings.get(PRESET_SETTINGS_KEY) as string
    if (preset) {
      activePreset.value = preset
    }
    loadSavedStateForProject(useAppStore().currentProject?.path ?? null)
    hydrated = true
  }

  /**
   * Load the persisted layout for `projectPath` into `savedState`.
   *
   * When a project has no key yet, fall back once to the pre-per-project global
   * key (and the v1 legacy key), migrating it under the project key so an
   * upgrading user's existing layout isn't lost. A parsed layout that names a
   * retired panel type is discarded (see {@link referencesUnknownPanel}).
   */
  function loadSavedStateForProject(projectPath: string | null): void {
    const key = storageKeyFor(projectPath)
    let raw = localStorage.getItem(key)
    let migratedFromGlobal = false
    if (!raw && projectPath) {
      raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY)
      migratedFromGlobal = !!raw
    }

    const dropGlobalKeys = (): void => {
      if (!migratedFromGlobal) return
      localStorage.removeItem(STORAGE_KEY)
      localStorage.removeItem(LEGACY_STORAGE_KEY)
    }

    if (!raw) {
      savedState.value = null
      return
    }
    try {
      const parsed = JSON.parse(raw) as SerializedDockview
      if (referencesUnknownPanel(parsed)) {
        throw new Error('layout references a retired panel type')
      }
      savedState.value = parsed
      if (projectPath) {
        localStorage.setItem(key, raw)
        dropGlobalKeys()
      }
    } catch {
      localStorage.removeItem(key)
      dropGlobalKeys()
      savedState.value = null
    }
  }

  /**
   * Re-apply `savedState` (or the default preset when there is none) to the
   * already-mounted dockview. Used on project switch: PanelHost's onReady restore
   * only runs on first mount, so mutating `savedState` alone would not move a
   * single live tile.
   */
  function restoreLiveLayout(): void {
    const api = dockviewApi.value
    if (!api) return
    if (savedState.value) {
      try {
        api.fromJSON(savedState.value)
        lockChatGroup(api)
        applyAllConstraints(api)
        cleanupEmptyEdgeGroups(api)
        restoreAutoHideEdges(api)
        return
      } catch {
        // Corrupt/incompatible snapshot — fall back to the default preset.
      }
    }
    buildDefaultLayout(api)
    applyAllConstraints(api)
    cleanupEmptyEdgeGroups(api)
    restoreAutoHideEdges(api)
  }

  function buildDefaultLayout(api: DockviewApi): void {
    if (BUILT_IN_PRESETS.includes(activePreset.value as LayoutPresetName)) {
      buildPreset(api, activePreset.value as LayoutPresetName)
    } else {
      applyCustomPreset(activePreset.value)
    }
  }

  async function applyPreset(name: LayoutPresetName): Promise<void> {
    const api = dockviewApi.value
    if (!api) return
    await closeAllPopouts()
    activePreset.value = name
    buildPreset(api, name)
    // buildPreset's api.clear() leaves prior edge groups behind as empty
    // containers; drop them before they read as orphan rails.
    cleanupEmptyEdgeGroups(api)
    restoreAutoHideEdges(api)
    persistLayout()
    const settings = useSettingsStore()
    await settings.set(PRESET_SETTINGS_KEY, name)
  }

  async function applyCustomPreset(name: string): Promise<void> {
    const api = dockviewApi.value
    if (!api) return
    const settings = useSettingsStore()
    const customs = settings.get('layout.customLayouts') as Record<string, SerializedDockview>
    const layout = customs?.[name]
    if (!layout) return
    // A custom preset saved before a panel type was retired restores broken
    // tiles; fall back to the default rather than replay it. See
    // `referencesUnknownPanel`.
    if (referencesUnknownPanel(layout)) {
      buildPreset(api, 'Building')
      cleanupEmptyEdgeGroups(api)
      return
    }
    await closeAllPopouts()
    activePreset.value = name
    api.fromJSON(layout)
    lockChatGroup(api)
    cleanupEmptyEdgeGroups(api)
    restoreAutoHideEdges(api)
    persistLayout()
    await settings.set(PRESET_SETTINGS_KEY, name)
  }

  async function saveCustomPreset(name: string): Promise<void> {
    const api = dockviewApi.value
    if (!api) return
    // Drop empty edge groups before snapshotting: dockview's fromJSON re-creates
    // an edge group for every position present in `edgeGroups`, even a panel-less
    // one, so a serialized empty edge group restores as an orphan container.
    cleanupEmptyEdgeGroups(api)
    const settings = useSettingsStore()
    const existing = settings.get('layout.customLayouts') as Record<string, SerializedDockview>
    const customs = JSON.parse(
      JSON.stringify({ ...(existing ?? {}), [name]: api.toJSON() })
    ) as Record<string, SerializedDockview>
    await settings.set('layout.customLayouts', customs)
    activePreset.value = name
    await settings.set(PRESET_SETTINGS_KEY, name)
  }

  async function deleteCustomPreset(name: string): Promise<void> {
    const settings = useSettingsStore()
    const customs = {
      ...((settings.get('layout.customLayouts') as Record<string, SerializedDockview>) ?? {})
    }
    delete customs[name]
    await settings.set('layout.customLayouts', customs)
    if (activePreset.value === name) {
      await applyPreset('Building')
    }
  }

  function togglePanel(panelId: string): void {
    const api = dockviewApi.value
    if (!api) return
    const existing = api.getPanel(panelId)
    if (existing) {
      api.removePanel(existing)
    } else {
      const meta = PANEL_METADATA[panelId]
      if (meta) {
        api.addPanel({
          id: panelId,
          component: panelId + 'Panel',
          title: meta.title,
          tabComponent: 'panelTab',
          position: resolvePosition(api, meta.defaultSlot)
        })
        applyPanelConstraints(api, panelId)
      }
    }
  }

  /**
   * Spawn a new instance of a multi-instance panel type. Generates a unique
   * suffixed id (`<baseId>-2`, `-3`, …), creates the Dockview panel with
   * standardised `{ instanceId }` params, and applies constraints. Returns
   * the new id, or '' if Dockview isn't ready or the panel type doesn't
   * support multi-instance.
   */
  function addInstancePanel(
    baseId: string,
    opts?: {
      referenceId?: string
      referenceGroup?: DockviewGroupPanel
      direction?: Direction
      extraParams?: Record<string, unknown>
      title?: string
    }
  ): string {
    const api = dockviewApi.value
    if (!api) return ''

    const meta = PANEL_METADATA[baseId]
    if (!meta?.multiInstance) return ''

    let n = 2
    while (api.getPanel(`${baseId}-${n}`)) n++
    const id = `${baseId}-${n}`

    let position: Parameters<typeof api.addPanel>[0]['position']
    if (opts?.referenceGroup) {
      position = { referenceGroup: opts.referenceGroup, direction: opts.direction ?? 'right' }
    } else {
      const referenceId = opts?.referenceId ?? baseId
      position = api.getPanel(referenceId)
        ? { referencePanel: referenceId, direction: opts?.direction ?? 'right' }
        : resolvePosition(api, meta.defaultSlot)
    }

    api.addPanel({
      id,
      component: baseId + 'Panel',
      title: opts?.title ?? meta.title,
      tabComponent: 'panelTab',
      params: { instanceId: id, ...opts?.extraParams },
      position
    })

    applyPanelConstraints(api, id)
    return id
  }

  /** Close a spawned instance panel by id. */
  function closeInstancePanel(id: string): void {
    const api = dockviewApi.value
    if (!api) return
    const panel = api.getPanel(id)
    if (panel) api.removePanel(panel)
  }

  /**
   * Spawn a new terminal instance panel and open its first tab.
   * Thin wrapper over `addInstancePanel` with terminal-specific init.
   */
  function addTerminalGroupPanel(opts?: {
    referenceId?: string
    referenceGroup?: DockviewGroupPanel
    direction?: Direction
    /** Open a first terminal tab. Skipped when a dragged-out tab will be moved in. */
    openInitialTab?: boolean
  }): string {
    const id = addInstancePanel('terminal', {
      referenceId: opts?.referenceId ?? PRIMARY_TERMINAL_GROUP_ID,
      referenceGroup: opts?.referenceGroup,
      direction: opts?.direction
    })
    if (!id) return ''

    if (opts?.openInitialTab !== false) {
      useTerminalStore().openTab({
        cwd: useAppStore().currentProject?.path ?? '',
        groupId: id
      })
    }
    return id
  }

  function focusPanel(panelId: string): void {
    const api = dockviewApi.value
    if (!api) return
    const panel = api.getPanel(panelId)
    if (panel) {
      panel.api.setActive()
    }
  }

  function ensurePanel(panelId: string): void {
    const api = dockviewApi.value
    if (!api) return
    const existing = api.getPanel(panelId)
    if (existing) {
      existing.api.setActive()
    } else {
      const meta = PANEL_METADATA[panelId]
      if (meta) {
        api.addPanel({
          id: panelId,
          component: panelId + 'Panel',
          title: meta.title,
          tabComponent: 'panelTab',
          position: resolvePosition(api, meta.defaultSlot)
        })
        applyPanelConstraints(api, panelId)
      }
    }
  }

  function isPanelOpen(panelId: string): boolean {
    return !!dockviewApi.value?.getPanel(panelId)
  }

  function pinToEdge(panelId: string, position: EdgeGroupPosition): void {
    const api = dockviewApi.value
    if (!api || panelId === 'chat') return

    const meta = PANEL_METADATA[panelId]
    if (!meta) return

    const edgeId = `edge-${position}`
    let edgeGroupApi = api.getEdgeGroup(position)
    if (!edgeGroupApi) {
      edgeGroupApi = api.addEdgeGroup(position, {
        id: edgeId,
        initialSize: position === 'bottom' ? 240 : 280,
        minimumSize: 120,
        collapsedSize: 38
      })
    }

    const edgeGroupPanel = api.groups.find((g) => g.api.id === edgeGroupApi!.id)
    if (!edgeGroupPanel) return

    let panel = api.getPanel(panelId)
    if (panel) {
      panel.api.moveTo({ group: edgeGroupPanel })
    } else {
      panel = api.addPanel({
        id: panelId,
        component: panelId + 'Panel',
        title: meta.title,
        tabComponent: 'panelTab'
      })
      panel.api.moveTo({ group: edgeGroupPanel })
    }

    autoHideEdges.value.add(position)
    if (!edgeGroupApi.isCollapsed()) {
      edgeGroupApi.collapse()
    }
  }

  function toggleEdgeAutoHide(position: EdgeGroupPosition): void {
    const api = dockviewApi.value
    if (!api) return
    const edgeGroupApi = api.getEdgeGroup(position)
    if (!edgeGroupApi) return

    if (autoHideEdges.value.has(position)) {
      autoHideEdges.value.delete(position)
      if (edgeGroupApi.isCollapsed()) edgeGroupApi.expand()
    } else {
      autoHideEdges.value.add(position)
      if (!edgeGroupApi.isCollapsed()) edgeGroupApi.collapse()
    }
  }

  function unpinFromEdge(panelId: string): void {
    const api = dockviewApi.value
    if (!api) return

    const panel = api.getPanel(panelId)
    const meta = PANEL_METADATA[panelId]
    if (!panel || !meta) return

    const edgePosition =
      panel.group?.api?.location?.type === 'edge'
        ? (panel.group.api.location as { type: 'edge'; position: EdgeGroupPosition }).position
        : undefined

    api.removePanel(panel)

    if (edgePosition) cleanupEmptyEdgeGroups(api)

    api.addPanel({
      id: panelId,
      component: panelId + 'Panel',
      title: meta.title,
      tabComponent: 'panelTab',
      position: resolvePosition(api, meta.defaultSlot)
    })
    applyPanelConstraints(api, panelId)
  }

  function persistLayout(): void {
    const api = dockviewApi.value
    if (!api) return
    // See saveCustomPreset: never persist a panel-less edge group, or it
    // restores as an orphan container.
    cleanupEmptyEdgeGroups(api)
    const state = api.toJSON()
    savedState.value = state
    localStorage.setItem(
      storageKeyFor(useAppStore().currentProject?.path ?? null),
      JSON.stringify(state)
    )
  }

  // ── Popout windows ─────────────────────────────────────────────────────

  const poppedOutPanels = ref(new Set<string>())

  async function closeAllPopouts(): Promise<void> {
    if (poppedOutPanels.value.size === 0) return
    poppedOutPanels.value.clear()
    await window.api.popoutCloseAll()
  }

  async function popOutPanel(
    panelId: string,
    bounds?: Partial<{ x: number; y: number; width: number; height: number }>
  ): Promise<void> {
    if (panelId === 'chat') return

    const api = dockviewApi.value
    if (!api) return

    const panel = api.getPanel(panelId)
    let panelParams: Record<string, unknown> | undefined
    if (panel) {
      const raw = panel.params as Record<string, unknown> | undefined
      if (raw && Object.keys(raw).length > 0) panelParams = raw
      api.removePanel(panel)
    }

    const result = await window.api.popoutCreate(panelId, bounds, panelParams)
    if (result) {
      poppedOutPanels.value.add(panelId)
      persistLayout()
    }
  }

  function dockBackPanel(panelId: string, params?: Record<string, unknown>): void {
    poppedOutPanels.value.delete(panelId)

    const api = dockviewApi.value
    if (!api) return

    const baseId = panelId.replace(/-\d+$/, '')
    const meta = PANEL_METADATA[panelId] ?? PANEL_METADATA[baseId]
    if (!meta) return

    if (!api.getPanel(panelId)) {
      api.addPanel({
        id: panelId,
        component: baseId + 'Panel',
        title: meta.title,
        tabComponent: 'panelTab',
        params,
        position: resolvePosition(api, meta.defaultSlot)
      })
      applyPanelConstraints(api, panelId)
    }
    persistLayout()
  }

  function handlePopoutClosed(panelId: string): void {
    poppedOutPanels.value.delete(panelId)
  }

  function isPoppedOut(panelId: string): boolean {
    return poppedOutPanels.value.has(panelId)
  }

  // ── project lifecycle ───────────────────────────────────────────────────────
  // On close: snapshot the *outgoing* project's layout under its key
  // (`currentProject` is still the old project during emitClose) and close its
  // popouts. On open: load the *incoming* project's layout and re-apply it to the
  // live dockview — but only for genuine mid-session switches; the initial launch
  // is driven by hydrate() + PanelHost's onReady, guarded by `hydrated`.
  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(async () => {
    persistLayout()
    await closeAllPopouts()
  })
  lifecycle.onProjectOpen((project) => {
    if (!hydrated) return
    loadSavedStateForProject(project.path)
    restoreLiveLayout()
  })

  return {
    activePreset,
    savedState,
    isBuiltInPreset,
    customPresetNames,
    poppedOutPanels,
    hydrate,
    buildDefaultLayout,
    applyPreset,
    applyCustomPreset,
    saveCustomPreset,
    deleteCustomPreset,
    togglePanel,
    addInstancePanel,
    closeInstancePanel,
    addTerminalGroupPanel,
    focusPanel,
    ensurePanel,
    isPanelOpen,
    pinToEdge,
    toggleEdgeAutoHide,
    unpinFromEdge,
    persistLayout,
    popOutPanel,
    dockBackPanel,
    handlePopoutClosed,
    isPoppedOut
  }
})
