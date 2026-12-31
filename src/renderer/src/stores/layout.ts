import { serializeError } from '@shared/diagnostics'
import { diagEvent } from '@renderer/diagnostics/install'
import { isLinux } from '@shared/platform'
import { ref, computed, watch } from 'vue'
import { defineStore } from 'pinia'
import type {
  AddPanelPositionOptions,
  DockviewApi,
  SerializedDockview,
  DockviewGroupPanel,
  Direction,
  EdgeGroupPosition
} from 'dockview-core'
import { useCapabilitiesStore } from './capabilities'
import { useSettingsStore } from './settings'
import { dockviewApi } from './dockviewApi'
import { onAppEvent } from '@renderer/utils/appEvents'
import { confirmLeaveChat } from '@renderer/composables/useLeaveChatGate'
import { useSettingsNavigationStore } from './settingsNavigation'
import { useAppStore } from './app'
import { useTerminalStore, PRIMARY_TERMINAL_GROUP_ID } from './terminal'
import { useInsightsFeedStore } from './insightsFeed'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import {
  PANEL_METADATA,
  isPanelAvailable as isPanelAvailableFor,
  panelCapabilities,
  type PanelSlot,
  type WorkspaceMode,
  type LayoutRole,
  type PanelCapabilities
} from '@shared/panels'
import {
  panelKind,
  parsePanelId,
  chatPanelId,
  widgetInstancePanelId,
  widgetPanelId,
  kanbanCardPanelId
} from '@shared/panelId'
import {
  widgetHasPanelSurface,
  widgetIsMultiInstance,
  type WidgetPanelParams
} from '@shared/widgets'
import { COMMAND_SETTING_GATES, commandPanelId } from '@shared/commands'
import { useChatStore } from './chat'
import { useWidgetStore } from './widgets'
import { atHub } from '@renderer/composables/hubState'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { forgetShown, type SpaceGrid } from '@renderer/composables/spaceGrids'
import { freezeVueRoots } from '@renderer/utils/freezeVueRoots'
import type { SpaceId } from '@shared/spaces'
import { traceChatZone } from '@renderer/diagnostics/chatZoneTrace'
import { startStartupSpan } from '@renderer/diagnostics/install'
import { perfSpan } from '@renderer/utils/perfMarks'
import { notifyError } from '@renderer/utils/notifyError'
import { toPlain } from '@renderer/utils/plainCopy'
import {
  hasPresetState,
  hasV3Snapshot,
  parseSnapshot,
  parseWorkspaceMode,
  readLegacyLayout,
  readPresetState,
  readProjectPreset,
  readSnapshot,
  readStoredMode,
  readStoredPreset,
  removeLegacyKeys,
  removePresetState,
  removePresetStateEverywhere,
  writePresetState,
  writeProjectPreset,
  writeSnapshot,
  writeStoredMode,
  writeStoredPreset
} from './layoutStorage'

export { dockviewApi }
let restoreGeneration = 0

export const isPanelDragging = ref(false)

export const autoHideEdges = ref(new Set<EdgeGroupPosition>())

export const workspaceMode = ref<WorkspaceMode>('chat')

export const layoutFlipInProgress = ref(false)

// `api.clear()` and `api.fromJSON()` fire `onDidRemovePanel` for every panel. A listener that
// re-adds one mid-rebuild causes "panel … already exists" or "Invalid grid element" on every
// later clear.
let dockRebuildDepth = 0

// The chat zone is pinned to one group so the role cannot follow Dockview's group order when
// groups are created and dropped. Keyed to the api instance: a remounted dock (or a test's fake)
// never inherits another dock's pin.
let chatZonePin: { api: DockviewApi; groupId: string } | null = null

export function isDockRebuilding(): boolean {
  return dockRebuildDepth > 0
}

interface GridSlot {
  grid: SpaceGrid
  api: DockviewApi

  host: HTMLElement | null

  restored: boolean

  restoring: boolean

  thaw: (() => void) | null
}
const gridSlots = new Map<SpaceId, GridSlot>()

function gridRoots(slot: GridSlot): Set<Element> {
  const roots = new Set<Element>()
  for (const panel of slot.api.panels) {
    roots.add(panel.view.content.element)
    roots.add(panel.view.tab.element)
  }
  slot.host?.querySelectorAll('.dv-vue-part').forEach((el) => roots.add(el))
  return roots
}

function freezeGrid(slot: GridSlot): void {
  slot.grid.shown.value = false
  if (!slot.thaw) slot.thaw = freezeVueRoots(gridRoots(slot))
}

export function runDockRebuild<T>(fn: () => T): T {
  chatZonePin = null
  dockRebuildDepth++
  try {
    return fn()
  } finally {
    dockRebuildDepth--
  }
}

/**
 * Dockview 6 renders an inactive `renderer: 'always'` panel by detaching what its group was
 * showing, so a widget tab restored behind the active tab leaves the group blank. Re-opening the
 * panel re-attaches it.
 */
function reattachActivePanels(api: DockviewApi): void {
  for (const group of api.groups) {
    const panel = group.activePanel
    if (!panel || panel.api.renderer !== 'onlyWhenVisible') continue
    if (panel.view.content.element.parentElement) continue
    group.model.openPanel(panel, { skipSetGroupActive: true })
  }
}

const CHAT_PANEL_ID = 'chat'

const CHAT_SEED = 'currentConversation'

export type LayoutPresetName = 'Standard' | 'Minimal' | 'Writing' | 'Designer' | 'Agentic'
export const BUILT_IN_PRESETS: LayoutPresetName[] = [
  'Standard',
  'Minimal',
  'Writing',
  'Designer',
  'Agentic'
]
export const DEFAULT_PRESET: LayoutPresetName = 'Standard'

export const EDITOR_SEED_PRESET: LayoutPresetName = 'Agentic'

const PRESET_SETTINGS_KEY = 'layout.activePreset' as const
const CHAT_CUSTOM_LAYOUTS_KEY = 'layout.customLayouts' as const
const EDITOR_CUSTOM_LAYOUTS_KEY = 'layout.editorCustomLayouts' as const

function customLayoutsKey(
  mode: WorkspaceMode
): 'layout.customLayouts' | 'layout.editorCustomLayouts' {
  return mode === 'editor' ? EDITOR_CUSTOM_LAYOUTS_KEY : CHAT_CUSTOM_LAYOUTS_KEY
}

export function defaultPresetForMode(): LayoutPresetName {
  return workspaceMode.value === 'editor' ? EDITOR_SEED_PRESET : DEFAULT_PRESET
}

function currentProjectPath(): string | null {
  return useAppStore().currentProject?.path ?? null
}

export type LayoutSnapshot = SerializedDockview & { chatZoneGroupId?: string }

function isChatPanelIn(group: DockviewGroupPanel): boolean {
  return group.panels.some((p) => panelKind(p.id) === 'chat')
}

function pinnedChatZoneGroup(api: DockviewApi): DockviewGroupPanel | undefined {
  if (!chatZonePin || chatZonePin.api !== api) return undefined
  const { groupId } = chatZonePin
  const group = api.groups.find((g) => g.api.id === groupId)
  return group && group.api.location.type === 'grid' ? group : undefined
}

export function pinChatZone(api: DockviewApi, groupId: string | null | undefined): void {
  const group = groupId ? api.groups.find((g) => g.api.id === groupId) : undefined
  chatZonePin =
    group && group.api.location.type === 'grid' && isChatPanelIn(group)
      ? { api, groupId: group.api.id }
      : null
}

/**
 * The zone stays pinned to one main-grid group, whatever order Dockview lists groups in; a chat in
 * an edge rail or pop-out never carries it. Nothing is pinned during a dock rebuild, since the
 * restore re-applies the saved pin. Undefined in Editor Mode.
 */
export function chatZoneGroup(api: DockviewApi): DockviewGroupPanel | undefined {
  if (workspaceMode.value !== 'chat') return undefined
  const pinned = pinnedChatZoneGroup(api)
  if (pinned) return pinned
  let found: DockviewGroupPanel | undefined
  for (const panel of api.panels) {
    if (panelKind(panel.id) !== 'chat') continue
    const group = panel.group
    if (group.api.location.type !== 'grid') continue
    found ??= group
    if (group.panels.every((p) => panelKind(p.id) === 'chat')) {
      found = group
      break
    }
  }
  if (found && !isDockRebuilding()) chatZonePin = { api, groupId: found.api.id }
  return found
}

export function chatZoneOccupant(zone: DockviewGroupPanel): DockviewGroupPanel['activePanel'] {
  const active = zone.activePanel
  if (active && panelKind(active.id) === 'chat') return active
  return zone.panels.find((p) => panelKind(p.id) === 'chat')
}

export function roleForPanel(api: DockviewApi, panelId: string): LayoutRole {
  const panel = api.getPanel(panelId)
  const zone = chatZoneGroup(api)
  return panel && zone && panel.group === zone ? 'chat-zone' : 'standard'
}

export function panelCapabilitiesFor(api: DockviewApi, panelId: string): PanelCapabilities {
  return withHostingLimits(
    panelCapabilities(roleForPanel(api, panelId), workspaceMode.value),
    panelId
  )
}

/**
 * A widget runs as one iframe in this window. A pop-out would need a second instance whose data
 * drifts from the first, so widget panels stay docked. PopoutShell can't show the other kinds.
 */
const DOCKED_ONLY_KINDS = ['widget', 'media', 'artifact', 'dynamicTimer']

function withHostingLimits(caps: PanelCapabilities, panelId: string): PanelCapabilities {
  if (DOCKED_ONLY_KINDS.includes(panelKind(panelId))) caps.poppable = false
  return caps
}

const PANEL_MRU_CAP = 50

export function touchMru(list: string[], id: string, cap = PANEL_MRU_CAP): string[] {
  if (list[0] === id) return list
  return [id, ...list.filter((p) => p !== id)].slice(0, cap)
}

/**
 * Hide the strip only while the zone holds nothing else: once another tab shares the group, the
 * strip is the only way to reach it. This is the only place that hides a header, so restoring
 * the others is safe.
 */
export function lockChatZone(api: DockviewApi): void {
  const zone = chatZoneGroup(api)
  for (const group of api.groups) {
    if (group.api.location.type !== 'grid') continue
    const hidden = group === zone && group.panels.every((p) => panelKind(p.id) === 'chat')
    if (group.header.hidden !== hidden) group.header.hidden = hidden
  }
}

export function isMainGridGroup(group: DockviewGroupPanel): boolean {
  return group.api.location.type === 'grid'
}

function directionForSlot(slot: PanelSlot): Direction {
  return slot === 'left' ? 'left' : slot === 'bottom' ? 'below' : 'right'
}

export interface ResolvePositionOptions {
  chatGroupId?: string | null

  groupOfConversation?: (conversationId: string) => string | null | undefined
}

export const OPEN_CHAT_GROUP_CONFIRM_THRESHOLD = 8

/**
 * Every programmatic open comes through here and only considers main-grid groups, so it never
 * lands in an edge rail, floating window or pop-out. The last step must never be an unpositioned
 * add: Dockview places that in the active group, which can be a rail.
 */
export function resolvePosition(
  api: DockviewApi,
  slot: PanelSlot,
  opts?: ResolvePositionOptions
): AddPanelPositionOptions {
  const chatGroupId = opts?.chatGroupId
  if (chatGroupId) {
    const lookup =
      opts.groupOfConversation ??
      ((convId: string) =>
        useChatStore().conversations.find((c) => c.id === convId)?.groupId ?? null)
    for (const group of api.groups) {
      if (!isMainGridGroup(group)) continue
      const hasSibling = group.panels.some((p) => {
        const parsed = parsePanelId(p.id)
        return (
          parsed.kind === 'chat' &&
          !!parsed.conversationId &&
          lookup(parsed.conversationId) === chatGroupId
        )
      })
      if (hasSibling) return { referenceGroup: group, direction: 'within' }
    }
  }

  const zone = chatZoneGroup(api)

  if (slot !== 'center') {
    for (const group of api.groups) {
      if (group === zone || !isMainGridGroup(group)) continue
      const serves = group.panels.some((p) => PANEL_METADATA[panelKind(p.id)]?.defaultSlot === slot)
      if (serves) return { referenceGroup: group, direction: 'within' }
    }
  }

  const active = api.activeGroup
  if (active && isMainGridGroup(active)) {
    return { referenceGroup: active, direction: directionForSlot(slot) }
  }

  const first = api.groups.find((g) => isMainGridGroup(g))
  if (first) {
    return { referenceGroup: first, direction: directionForSlot(slot) }
  }

  const opened = api.addGroup()
  return { referenceGroup: opened, direction: 'within' }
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
 * `api.fromJSON()` restores collapsed rails but not the auto-hide set that drives
 * hover-to-reveal, which would leave a collapsed rail nothing can expand.
 * Auto-hide always means collapsed, so a restored collapsed rail is an auto-hidden one.
 */
export function restoreAutoHideEdges(api: DockviewApi): void {
  const next = new Set<EdgeGroupPosition>()
  for (const pos of EDGE_POSITIONS) {
    const edgeGroup = api.getEdgeGroup(pos)
    if (!edgeGroup?.isCollapsed()) continue

    // An empty edge group (e.g. left over after api.clear() in buildPreset) also reports collapsed
    // via the auto-collapse-on-empty listener; only a non-empty one is a genuinely auto-hidden
    // pinned panel.
    const group = api.groups.find((g) => g.api.id === edgeGroup.id)
    if (group && group.panels.length > 0) next.add(pos)
  }
  autoHideEdges.value = next
}

/**
 * `collapsed` comes from `autoHideEdges`, not the live state: a rail that happens to be
 * hover-expanded at save time would otherwise restore as pinned open.
 */
export function serializeLayout(api: DockviewApi): SerializedDockview {
  const state = api.toJSON()
  const edges = state.edgeGroups
  if (edges) {
    for (const pos of EDGE_POSITIONS) {
      const entry = edges[pos]
      if (entry) entry.collapsed = autoHideEdges.value.has(pos) || undefined
    }
  }

  // Only the pin for this dock; never search here (callers pass partial fakes).
  const pinned = chatZonePin?.api === api ? chatZonePin.groupId : undefined
  if (pinned) (state as LayoutSnapshot).chatZoneGroupId = pinned
  return state
}

function panelAvailable(panelId: string): boolean {
  const settings = useSettingsStore()
  return isPanelAvailableFor(panelId, (key) => settings.get(key))
}

export function dropUnavailablePanels(
  api: DockviewApi,
  available: (panelId: string) => boolean = panelAvailable
): string[] {
  const dropped = api.panels.filter((p) => !available(p.id))
  for (const panel of dropped) api.removePanel(panel)
  if (dropped.length > 0) cleanupEmptyEdgeGroups(api)
  return dropped.map((p) => p.id)
}

function applyPanelConstraints(api: DockviewApi, panelId: string): void {
  const panel = api.getPanel(panelId)
  if (!panel) return
  const meta = PANEL_METADATA[panelKind(panelId)]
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

interface ConversationPanelOptions {
  referenceId?: string
  referenceGroup?: DockviewGroupPanel
  direction?: Direction
  title?: string

  spaceId?: SpaceId

  groupId?: string | null
}

interface GroupPlacement {
  ids: string[]

  relativeTo: string | null

  direction?: Direction
}

interface EdgePlacement {
  position: EdgeGroupPosition
  ids: string[]
  collapsed: boolean
}

interface PresetTopology {
  groups: GroupPlacement[]
  edges: EdgePlacement[]
}

export const PRESET_TOPOLOGIES: Record<LayoutPresetName, PresetTopology> = {
  Standard: {
    groups: [
      { ids: [CHAT_SEED], relativeTo: null },
      { ids: ['kanban', 'wiki'], relativeTo: CHAT_SEED, direction: 'right' }
    ],
    edges: [{ position: 'left', ids: ['explorer', 'agents'], collapsed: false }]
  },
  Minimal: {
    groups: [{ ids: [CHAT_SEED], relativeTo: null }],
    edges: [{ position: 'left', ids: ['explorer'], collapsed: true }]
  },
  Writing: {
    groups: [
      { ids: [CHAT_SEED], relativeTo: null },
      { ids: ['wiki'], relativeTo: CHAT_SEED, direction: 'right' }
    ],
    edges: [{ position: 'left', ids: ['explorer'], collapsed: true }]
  },
  Designer: {
    groups: [
      { ids: [CHAT_SEED], relativeTo: null },
      { ids: ['preview', 'editor', 'terminal'], relativeTo: CHAT_SEED, direction: 'right' },

      { ids: ['insights'], relativeTo: 'preview', direction: 'below' }
    ],
    edges: [{ position: 'left', ids: ['explorer', 'git', 'agents'], collapsed: false }]
  },
  Agentic: {
    groups: [
      { ids: [CHAT_SEED], relativeTo: null },
      { ids: ['terminal', 'editor', 'kanban'], relativeTo: CHAT_SEED, direction: 'right' }
    ],
    edges: [{ position: 'left', ids: ['explorer', 'agents', 'git'], collapsed: false }]
  }
}

export function toEditorTopology(chat: PresetTopology): PresetTopology {
  const chatIndex = chat.groups.findIndex((g) => g.ids.includes(CHAT_SEED))
  if (chatIndex === -1) return { groups: [...chat.groups], edges: [...chat.edges] }

  const chatAnchor = chat.groups[chatIndex].ids[0]
  const remaining = chat.groups.filter((_, i) => i !== chatIndex)
  if (remaining.length === 0) return { groups: [], edges: [...chat.edges] }

  const [promoted, ...rest] = remaining
  const newRoot: GroupPlacement = { ids: promoted.ids, relativeTo: null }
  const newAnchor = promoted.ids[0]
  const reanchored = rest.map((g) =>
    g.relativeTo === chatAnchor ? { ...g, relativeTo: newAnchor } : g
  )
  return { groups: [newRoot, ...reanchored], edges: [...chat.edges] }
}

export function filterTopology(
  topology: PresetTopology,
  available: (panelId: string) => boolean
): PresetTopology {
  const keep = (id: string): boolean => id === CHAT_SEED || available(id)

  const standIn = new Map<string, string | null>()
  const resolve = (id: string | null): string | null =>
    id !== null && standIn.has(id) ? standIn.get(id)! : id

  const groups: GroupPlacement[] = []
  for (const group of topology.groups) {
    const ids = group.ids.filter(keep)
    let relativeTo = resolve(group.relativeTo)
    let direction = group.direction
    if (relativeTo === null && groups.length > 0) {
      relativeTo = groups[0].ids[0]
      direction ??= 'right'
    }
    const target = ids[0] ?? relativeTo
    for (const id of group.ids) if (!keep(id)) standIn.set(id, target)
    if (ids.length === 0) continue
    groups.push(relativeTo === null ? { ids, relativeTo: null } : { ids, relativeTo, direction })
  }

  const edges = topology.edges
    .map((edge) => ({ ...edge, ids: edge.ids.filter(keep) }))
    .filter((edge) => edge.ids.length > 0)
  return { groups, edges }
}

export function presetsForMode(mode: WorkspaceMode): LayoutPresetName[] {
  if (mode === 'chat') return [...BUILT_IN_PRESETS]
  return BUILT_IN_PRESETS.filter(
    (name) => toEditorTopology(PRESET_TOPOLOGIES[name]).groups.length > 0
  )
}

function peekChatZoneConvId(): string | null {
  const chat = useChatStore()
  return chat.spaceConversationId ?? chat.sortedConversations[0]?.id ?? null
}

function resolveSeed(seed: string): string {
  if (seed !== CHAT_SEED) return seed
  const convId = peekChatZoneConvId()
  return convId ? chatPanelId(convId) : CHAT_PANEL_ID
}

function addGroupPlacement(api: DockviewApi, group: GroupPlacement): void {
  const anchorId = resolveSeed(group.ids[0])
  const rootPosition =
    group.relativeTo === null
      ? undefined
      : { referencePanel: resolveSeed(group.relativeTo), direction: group.direction }
  group.ids.forEach((seed, i) => {
    const id = resolveSeed(seed)
    const kind = panelKind(id)
    const conversationId = parsePanelId(id).conversationId
    api.addPanel({
      id,
      component: kind + 'Panel',
      title: PANEL_METADATA[kind]?.title ?? id,
      tabComponent: 'panelTab',
      params: conversationId ? { conversationId } : undefined,
      position: i === 0 ? rootPosition : { referencePanel: anchorId },
      inactive: i > 0
    })
  })
}

/**
 * The 36px tab strip plus the 1px it shifts, with a pixel to spare. PanelHost passes it as
 * `edgeGroupCollapsedSize` too, because `fromJSON` re-adds rails with only an id and the 35px
 * default clips the tabs.
 */
export const EDGE_COLLAPSED_SIZE = 38

function addEdgePlacement(
  api: DockviewApi,
  edge: EdgePlacement,
  opts?: { inactive?: boolean }
): void {
  const edgeApi = api.addEdgeGroup(edge.position, {
    id: `edge-${edge.position}`,
    initialSize: edge.position === 'bottom' ? 240 : 280,
    minimumSize: 120,
    collapsedSize: EDGE_COLLAPSED_SIZE
  })
  const edgeGroup = api.groups.find((g) => g.api.id === edgeApi.id)
  if (!edgeGroup) return
  edge.ids.forEach((id, i) => {
    const kind = panelKind(id)
    api.addPanel({
      id,
      component: kind + 'Panel',
      title: PANEL_METADATA[kind]?.title ?? id,
      tabComponent: 'panelTab',
      position: { referenceGroup: edgeGroup, direction: 'within' },
      inactive: opts?.inactive || i > 0
    })
  })
  if (edge.collapsed) edgeApi.collapse()
}

function railHomeFor(
  api: DockviewApi,
  panelId: string,
  presetName: string,
  inactive: boolean
): AddPanelPositionOptions | 'placed' | null {
  const topology = PRESET_TOPOLOGIES[presetName as LayoutPresetName]
  if (!topology) return null
  const edge = topology.edges.find((e) => e.ids.includes(panelId))
  if (!edge) return null
  const edgeApi = api.getEdgeGroup(edge.position)
  const group = edgeApi && api.groups.find((g) => g.api.id === edgeApi.id)
  if (group) {
    // A command that asks for the panel must show it: a rail collapsed by auto-hide or by emptying
    // would otherwise swallow the reopen unseen. An agent-driven reveal (`inactive`) leaves the rail
    // as it was.
    if (!inactive && edgeApi.isCollapsed()) edgeApi.expand()
    return { referenceGroup: group, direction: 'within' }
  }

  // A collapsed rail must be recorded as auto-hidden, or hover could never collapse it again and a
  // save would restore it pinned open.
  const collapsed = inactive && edge.collapsed === true
  addEdgePlacement(api, { position: edge.position, ids: [panelId], collapsed }, { inactive })
  if (collapsed) autoHideEdges.value.add(edge.position)
  return 'placed'
}

function expandRailOf(
  api: DockviewApi,
  panel: NonNullable<ReturnType<DockviewApi['getPanel']>>
): void {
  const location = panel.group?.api?.location
  if (location?.type !== 'edge') return
  const edgeApi = api.getEdgeGroup((location as { position: EdgeGroupPosition }).position)
  if (edgeApi?.isCollapsed()) edgeApi.expand()
}

function buildTopology(api: DockviewApi, topology: PresetTopology, mode: WorkspaceMode): void {
  runDockRebuild(() => api.clear())

  // `api.clear()` only empties edge groups, and `addEdgeGroup` throws if one already exists at a
  // position. Drop every rail, not just the empty ones `api.groups` lists: a failed `fromJSON`
  // leaves a rail registered whose group is already gone from that list.
  for (const pos of EDGE_POSITIONS) {
    if (!api.getEdgeGroup(pos)) continue
    runDockRebuild(() => api.removeEdgeGroup(pos))
    autoHideEdges.value.delete(pos)
  }

  const [root, ...rest] = topology.groups
  if (root) addGroupPlacement(api, root)
  for (const edge of topology.edges) addEdgePlacement(api, edge)
  for (const group of rest) addGroupPlacement(api, group)

  if (mode === 'chat') lockChatZone(api)
}

function buildPreset(api: DockviewApi, preset: LayoutPresetName): void {
  const topology = PRESET_TOPOLOGIES[preset]
  const active = workspaceMode.value === 'editor' ? toEditorTopology(topology) : topology
  buildTopology(api, filterTopology(active, panelAvailable), workspaceMode.value)
}

/** Throws when the snapshot leaves nothing to show; the caller builds a preset instead. */
function loadSnapshot(api: DockviewApi, snapshot: SerializedDockview): void {
  const endPerf = perfSpan('layout:fromJSON')
  const endStartup = startStartupSpan('layout.fromJSON')
  try {
    runDockRebuild(() => api.fromJSON(snapshot))
  } finally {
    endPerf()
    endStartup({ panels: api.panels.length })
  }
  reattachActivePanels(api)
  if (workspaceMode.value === 'chat') {
    pinChatZone(api, (snapshot as LayoutSnapshot).chatZoneGroupId)
  }
  dropUnavailablePanels(api)
  // An empty grid is a broken workspace, not a valid layout. (persistLayout never saves one, but
  // restore defends anyway.)
  if (api.panels.length === 0) throw new Error('restored layout has no panels')
}

export function replaceLegacyPanel(
  api: DockviewApi,
  legacyId: string,
  canonicalId: string,
  params?: Record<string, unknown>
): void {
  const legacy = api.getPanel(legacyId)
  if (!legacy) return
  if (api.getPanel(canonicalId)) {
    api.removePanel(legacy)
    return
  }
  const kind = panelKind(canonicalId)
  const added = api.addPanel({
    id: canonicalId,
    component: kind + 'Panel',
    title: PANEL_METADATA[kind]?.title ?? canonicalId,
    tabComponent: 'panelTab',
    params,
    position: { referenceGroup: legacy.group, direction: 'within' }
  })
  added.api.setActive()
  api.removePanel(legacy)
}

export async function repairChatPanels(api: DockviewApi, isCurrent?: () => boolean): Promise<void> {
  const chat = useChatStore()
  if (chat.conversations.length === 0) await chat.loadConversations()
  if (isCurrent && !isCurrent()) return

  let seedConvId = peekChatZoneConvId()
  if (!seedConvId) seedConvId = await chat.createConversation()
  if (isCurrent && !isCurrent()) return
  const known = new Set(chat.conversations.map((c) => c.id))
  known.add(seedConvId)
  const seedId = chatPanelId(seedConvId)
  const addSeed = (position: AddPanelPositionOptions): void => {
    api.addPanel({
      id: seedId,
      component: 'chatPanel',
      title: 'Chat',
      tabComponent: 'panelTab',
      params: { conversationId: seedConvId },
      position
    })
  }

  for (const panel of [...api.panels]) {
    if (panelKind(panel.id) !== 'chat') continue
    const parsed = parsePanelId(panel.id)
    const rawParams = panel.params as { conversationId?: string } | undefined
    const paramConv = rawParams?.conversationId

    if (!parsed.conversationId) {
      const convId = paramConv && known.has(paramConv) ? paramConv : seedConvId
      const canonical = chatPanelId(convId)
      if (api.getPanel(canonical) && panel.id !== canonical) {
        runDockRebuild(() => api.removePanel(panel))
      } else {
        replaceLegacyPanel(api, panel.id, canonical, { conversationId: convId })
      }
      continue
    }

    if (!known.has(parsed.conversationId)) {
      diagEvent(
        'layout',
        'pruning a chat panel for a deleted conversation',
        { panelId: panel.id },
        'warn'
      )
      // Pruning the zone's only panel drops its group, and the re-seed below would then land
      // somewhere else in the grid. Seed first so the zone keeps its place.
      const zone = chatZoneGroup(api)
      if (zone && panel.group === zone && zone.panels.length === 1 && !api.getPanel(seedId)) {
        addSeed({ referenceGroup: zone, direction: 'within' })
      }
      runDockRebuild(() => api.removePanel(panel))
      continue
    }

    if (paramConv !== parsed.conversationId) {
      diagEvent(
        'layout',
        'repairing a chat panel conversationId',
        {
          panelId: panel.id,
          was: paramConv,
          now: parsed.conversationId
        },
        'warn'
      )
      panel.api.updateParameters({ conversationId: parsed.conversationId })
    }
  }

  // Chat Mode must keep a zone occupant. If prune emptied it, re-seed: inside the zone group when
  // it still exists, else through the ladder (a bare add goes to the active group, and a chat
  // landing in a rail is never the zone).
  if (workspaceMode.value === 'chat') {
    const zone = chatZoneGroup(api)
    if (!(zone && chatZoneOccupant(zone)) && !api.getPanel(seedId)) {
      addSeed(zone ? { referenceGroup: zone, direction: 'within' } : resolvePosition(api, 'center'))
    }
  }
}

export const useLayoutStore = defineStore('layout', () => {
  const activePresetByMode = ref<Record<WorkspaceMode, string>>({
    chat: DEFAULT_PRESET,
    editor: EDITOR_SEED_PRESET
  })
  const activePreset = computed(() => activePresetByMode.value[workspaceMode.value])
  const savedState = ref<SerializedDockview | null>(null)

  const chatZoneConvId = ref<string | null>(null)

  const activePanelId = ref<string | null>(null)

  const panelMru = ref<string[]>([])
  function setActivePanel(id: string | null): void {
    activePanelId.value = id
    if (id) panelMru.value = touchMru(panelMru.value, id)
  }

  window.__kleronDiag?.registerProbe('panel', () => ({
    active: activePanelId.value ? panelKind(activePanelId.value) : null
  }))

  function forgetPanel(id: string): void {
    if (panelMru.value.includes(id)) panelMru.value = panelMru.value.filter((p) => p !== id)
  }

  const activePanelIsChat = computed(() => panelKind(activePanelId.value ?? '') === 'chat')

  // Flips true once the startup `hydrate()` has run. Until then, project-open events belong to the
  // initial launch (handled by hydrate + PanelHost's onReady restore), so the lifecycle hook must
  // not also re-apply the layout.
  let hydrated = false

  let pendingLegacyCleanup: string[] | null = null

  let pendingMode: WorkspaceMode | null = null

  const customPresetNames = computed<string[]>(() => {
    const settings = useSettingsStore()
    const customs = settings.get(customLayoutsKey(workspaceMode.value)) as Record<string, unknown>
    return Object.keys(customs ?? {})
  })

  function isKnownPreset(name: string, mode: WorkspaceMode = workspaceMode.value): boolean {
    if (BUILT_IN_PRESETS.includes(name as LayoutPresetName)) return true
    return !!customLayouts(mode)[name]
  }

  function customLayouts(mode: WorkspaceMode): Record<string, SerializedDockview> {
    const customs = useSettingsStore().get(customLayoutsKey(mode))
    return (customs as Record<string, SerializedDockview> | undefined) ?? {}
  }

  // Stored slots are not reactive, so every slot write bumps this.
  const presetStateRev = ref(0)

  /** Presets switched away from in this project and mode, which will come back as they were left. */
  const keptPresets = computed<string[]>(() => {
    void presetStateRev.value
    const mode = workspaceMode.value
    const projectPath = currentProjectPath()
    return [...presetsForMode(mode), ...customPresetNames.value].filter(
      (name) => name !== activePreset.value && hasPresetState(mode, name, projectPath)
    )
  })

  /**
   * Dockview resolves components by name at render time, so a retired panel type restores as a
   * broken tile instead of throwing.
   * The whole layout is dropped: pruning views from the serialized grid is far more likely to
   * corrupt it.
   */
  function referencesUnknownPanel(state: SerializedDockview): boolean {
    const ids = Object.keys(state?.panels ?? {})
    return ids.some((id) => !PANEL_METADATA[panelKind(id)])
  }

  function rememberActivePreset(name: string): void {
    const mode = workspaceMode.value
    activePresetByMode.value[mode] = name
    writeStoredPreset(mode, name)
    const projectPath = currentProjectPath()
    if (projectPath) writeProjectPreset(mode, name, projectPath)
    if (mode === 'chat' && useSettingsStore().get(PRESET_SETTINGS_KEY) !== name) {
      void useSettingsStore().set(PRESET_SETTINGS_KEY, name)
    }
  }

  /**
   * Snapshots are per project, so the preset name must be too: otherwise switching away would save
   * this project's layout under a preset picked in another one.
   */
  function loadActivePresets(projectPath: string | null): void {
    const fallback: Record<WorkspaceMode, string> = {
      chat:
        readStoredPreset('chat') ||
        (useSettingsStore().get(PRESET_SETTINGS_KEY) as string) ||
        DEFAULT_PRESET,
      editor: readStoredPreset('editor') || EDITOR_SEED_PRESET
    }
    for (const mode of ['chat', 'editor'] as const) {
      const own = projectPath ? readProjectPreset(mode, projectPath) : null
      // A custom preset deleted from another project leaves its name behind here.
      const name = own && isKnownPreset(own, mode) ? own : fallback[mode]
      activePresetByMode.value[mode] = name
      if (projectPath && own !== name) writeProjectPreset(mode, name, projectPath)
    }
  }

  // Kept off notifyError on purpose: the app has already recovered each time (default layout
  // seeded, mode switch cancelled with nothing lost), so these stay amber warnings rather than
  // error toasts.
  function toastLayoutWarning(title: string, description: string): void {
    try {
      useToast().add({ title, description, color: 'warning', icon: 'i-tabler-layout-board' })
    } catch (err) {
      diagEvent(
        'layout',
        'layout warning toast failed',
        {
          title,
          description,
          error: serializeError(err)
        },
        'warn'
      )
    }
  }

  function isPanelAvailable(panelId: string): boolean {
    return panelAvailable(panelId)
  }

  function guardPanel(panelId: string): boolean {
    if (panelAvailable(panelId)) return true
    const meta = PANEL_METADATA[panelKind(panelId)]
    toastTurnedOff(meta?.title ?? panelId, meta?.icon)
    return false
  }

  function toastTurnedOff(title: string, icon?: string): void {
    try {
      useToast().add({
        title: `${title} is turned off in this mode`,
        description: 'Enable it in Settings → Layout.',
        color: 'neutral',
        icon,
        actions: [
          {
            label: 'Open Settings',
            onClick: () => {
              const nav = useSettingsNavigationStore()
              if (useAppStore().currentProject && !atHub.value) {
                nav.requestSection('layout')
                ensurePanel('settings')
              } else {
                nav.open('layout')
              }
            }
          }
        ]
      })
    } catch (err) {
      diagEvent(
        'layout',
        'reporting a turned-off panel failed',
        {
          title,
          error: serializeError(err)
        },
        'warn'
      )
    }
  }

  function closeUnavailablePanels(): void {
    if (!panelAvailable('insights')) {
      useInsightsFeedStore().setHostMode('closed')
    }
    for (const id of [...poppedOutPanels.value]) {
      if (panelAvailable(id)) continue
      poppedOutPanels.value.delete(id)
      window.api
        .popoutClose(id)
        .catch((err) =>
          diagEvent('layout', 'popout close failed', { id, error: serializeError(err) }, 'warn')
        )
    }
    const api = dockviewApi.value
    if (!api || dropUnavailablePanels(api).length === 0) return

    persistLayout()
  }

  const unavailableKinds = computed(() =>
    Object.keys(PANEL_METADATA)
      .filter((kind) => !panelAvailable(kind))
      .join(',')
  )
  watch(unavailableKinds, closeUnavailablePanels)

  // Apply preset changes initiated outside the layout store (e.g. kleron_change_settings or
  // Settings → Layout). Guarded on `next === activePreset.value` so local preset switches never
  // re-enter.
  watch(
    () => useSettingsStore().get(PRESET_SETTINGS_KEY) as string,
    (next) => {
      if (!hydrated || !dockviewApi.value || !next || next === activePreset.value) return
      if (BUILT_IN_PRESETS.includes(next as LayoutPresetName)) {
        void applyPreset(next as LayoutPresetName)
      } else if (customLayouts(workspaceMode.value)[next]) {
        void applyCustomPreset(next)
      }
    }
  )

  function isCommandOffered(commandId: string): boolean {
    if (commandId === 'settings:open-noctalia') return isLinux()
    if (commandId === 'layout:toggle-mode') return editorModeAllowed.value
    if (commandId.startsWith('muse:')) return useCapabilitiesStore().isAvailable('cli.muse')
    const gate = COMMAND_SETTING_GATES[commandId]
    if (gate) return useSettingsStore().get(gate) !== false
    const panelId = commandPanelId(commandId)
    return !panelId || panelAvailable(panelId)
  }

  const editorModeAllowed = computed(
    () => useSettingsStore().get('layout.allowEditorMode') !== false
  )
  const multipleChatsAllowed = computed(
    () => useSettingsStore().get('chat.allowMultipleChats') !== false
  )

  watch(editorModeAllowed, (allowed) => {
    if (!allowed && workspaceMode.value === 'editor') {
      void applyWorkspaceMode('chat', { persistMode: false })
    } else if (allowed && workspaceMode.value === 'chat') {
      if (readStoredMode(currentModeSpaceKey()) === 'editor') {
        void applyWorkspaceMode('editor', { persistMode: false })
      }
    }
  })

  function keptChatConvId(api: DockviewApi | null): string | null {
    const docked = api?.panels.filter((p) => panelKind(p.id) === 'chat') ?? []
    const zone = api ? chatZoneGroup(api) : undefined
    const keep =
      // The zone's chat, even when a prose tab is in front of it; reading the active panel here
      // resolved to no conversation and closed every chat.
      (zone ? chatZoneOccupant(zone) : undefined)?.id ??
      docked.find((p) => p.api.isActive)?.id ??
      docked[0]?.id ??
      [...poppedOutPanels.value].find((id) => panelKind(id) === 'chat')
    return keep ? (parsePanelId(keep).conversationId ?? null) : null
  }

  /**
   * Skips any conversation already open in a panel or pop-out, so an open chat is never taken
   * over. Null when all are open; the caller then creates one.
   */
  function unmountedConversationId(): string | null {
    const api = dockviewApi.value
    const chat = useChatStore()
    const known =
      chat.conversations.length > 0 ? new Set(chat.conversations.map((c) => c.id)) : null
    const candidates = [chat.currentConversationId, ...chat.sortedConversations.map((c) => c.id)]
    for (const convId of candidates) {
      if (!convId || chat.isReadOnlyFor(convId)) continue
      if (known && !known.has(convId)) continue
      const id = chatPanelId(convId)
      if (api?.getPanel(id) || poppedOutPanels.value.has(id)) continue
      return convId
    }
    return null
  }

  /**
   * The chat Editor → Chat puts into the chat zone (`workspace.editToChatFocusLatest`): a chat
   * with a live turn (one open in the outgoing grid first), else the chat focused in that grid,
   * else the space's most recently updated chat. Null when none can open here.
   */
  function latestChatConvId(api: DockviewApi | null): string | null {
    const chat = useChatStore()
    const usable = (convId: string | null | undefined): convId is string =>
      !!convId && !chat.isReadOnlyFor(convId) && isConversationAllowedInActiveSpace(convId)
    const byRecency = [...chat.conversations].sort((a, b) => b.updatedAt - a.updatedAt)
    const docked = (api?.panels ?? [])
      .filter((p) => panelKind(p.id) === 'chat')
      .map((p) => parsePanelId(p.id).conversationId)
    const live = [...docked, ...byRecency.map((c) => c.id)].find(
      (convId) => usable(convId) && chat.isStreamingFor(convId)
    )
    if (live) return live
    const focused = keptChatConvId(api)
    if (usable(focused)) return focused
    return byRecency.find((c) => usable(c.id))?.id ?? null
  }

  /**
   * Run the Chat ↔ Editor hand-offs once the incoming mode's layout is live. `outgoing` is read
   * off the outgoing grid before the flip.
   */
  async function handOffChat(
    api: DockviewApi,
    next: WorkspaceMode,
    outgoing: { kept: string | null; latest: string | null }
  ): Promise<void> {
    const settings = useSettingsStore()
    if (next === 'editor') {
      // Keep the chat you were in open beside the editor.
      const convId = outgoing.kept
      if (!convId || settings.get('workspace.chatToEditKeepChat') !== true) return
      if (!panelAvailable('chat') || api.getPanel(chatPanelId(convId))) return
      const focus = api.activePanel
      // Single-chat swaps out the editor grid's own chat rather than prompting.
      await mountConversationPanel(convId, undefined, false)
      if (!multipleChatsAllowed.value) closeExtraChatPanels()
      focus?.api.setActive()
      return
    }
    const convId = outgoing.latest
    if (!convId || settings.get('workspace.editToChatFocusLatest') === false) return
    if (convId === chatZoneConvId.value) return
    await replaceChatZoneConversation(convId)
  }

  /** Chats left open by {@link closeExtraChatPanels} because a turn was live. */
  const lingeringChats = ref<string[]>([])

  function closeExtraChatPanels(): void {
    if (multipleChatsAllowed.value) {
      lingeringChats.value = []
      return
    }
    const api = dockviewApi.value
    const chat = useChatStore()
    const keep = keptChatConvId(api)
    const lingering: string[] = []
    const shouldClose = (id: string): boolean => {
      const convId = parsePanelId(id).conversationId
      if (panelKind(id) !== 'chat' || !convId || convId === keep) return false
      if (!chat.isStreamingFor(convId)) return true
      lingering.push(convId)
      return false
    }

    for (const id of [...poppedOutPanels.value]) {
      if (!shouldClose(id)) continue
      poppedOutPanels.value.delete(id)
      window.api
        .popoutClose(id)
        .catch((err) =>
          diagEvent('layout', 'popout close failed', { id, error: serializeError(err) }, 'warn')
        )
    }
    const extras = api?.panels.filter((p) => shouldClose(p.id)) ?? []
    for (const panel of extras) api?.removePanel(panel)
    lingeringChats.value = lingering
    if (extras.length > 0) persistLayout()
  }

  watch(multipleChatsAllowed, closeExtraChatPanels)

  watch(
    () => lingeringChats.value.some((convId) => !useChatStore().isStreamingFor(convId)),
    (settled) => {
      if (settled) closeExtraChatPanels()
    }
  )

  function currentModeSpaceKey(): string | null {
    return activeGridSpaceId() ?? layoutSpaceId ?? shownSpaceId.value ?? currentProjectPath()
  }

  function resolveModeForSpace(spaceKey: string | null, projectPath: string | null): WorkspaceMode {
    const settings = useSettingsStore()
    const storedMode = readStoredMode(spaceKey)
    const defaultMode = parseWorkspaceMode(settings.get('layout.defaultMode') as string) ?? 'chat'

    const hasAnyV3 = hasV3Snapshot('chat', projectPath) || hasV3Snapshot('editor', projectPath)
    const hasLegacy =
      projectPath !== null &&
      !hasAnyV3 &&
      storedMode === null &&
      readLegacyLayout(projectPath) != null
    const mode = hasLegacy ? 'chat' : (storedMode ?? defaultMode)
    return editorModeAllowed.value ? mode : 'chat'
  }

  async function hydrate(): Promise<void> {
    layoutSpaceId = shownSpaceId.value
    const projectPath = currentProjectPath()
    loadActivePresets(projectPath)
    workspaceMode.value = resolveModeForSpace(currentModeSpaceKey(), projectPath)
    if (layoutSpaceId) modeBySpace.set(layoutSpaceId, workspaceMode.value)

    loadSavedStateForProject(projectPath)
    hydrated = true
  }

  function loadSavedStateForProject(projectPath: string | null): void {
    pendingLegacyCleanup = null
    const mode = workspaceMode.value
    const v3 = readSnapshot(mode, projectPath)
    if (v3) {
      if (referencesUnknownPanel(v3)) {
        savedState.value = null
        return
      }
      savedState.value = v3
      return
    }

    if (mode === 'editor') {
      savedState.value = null
      return
    }

    const legacy = readLegacyLayout(projectPath)
    if (!legacy) {
      savedState.value = null
      return
    }
    const parsed = parseSnapshot(legacy.raw)
    if (!parsed || referencesUnknownPanel(parsed)) {
      toastLayoutWarning(
        'Layout could not be restored',
        'Using the default Chat Mode layout. Your previous layout was left untouched.'
      )
      savedState.value = null
      return
    }
    savedState.value = parsed
    pendingLegacyCleanup = legacy.keys
  }

  async function restoreLiveLayout(): Promise<void> {
    const api = dockviewApi.value
    if (!api) return
    const generation = ++restoreGeneration
    const isCurrent = (): boolean => generation === restoreGeneration && dockviewApi.value === api
    const endRestorePerf = perfSpan('layout:restore')
    const endRestoreStartup = startStartupSpan('layout.restore')
    let restoredFromSnapshot = false

    try {
      try {
        if (savedState.value) {
          try {
            loadSnapshot(api, savedState.value)
            restoredFromSnapshot = true
          } catch (err) {
            diagEvent(
              'layout',
              'snapshot restore failed; seeding the default layout',
              { error: serializeError(err) },
              'error'
            )
            if (pendingLegacyCleanup) {
              toastLayoutWarning(
                'Layout could not be restored',
                'Using the default Chat Mode layout. Your previous layout was left untouched.'
              )
              pendingLegacyCleanup = null
            }
          }
        }
        if (!restoredFromSnapshot) seedIncomingLayout(api)
        await finishRestore(
          api,
          { migratedLegacy: restoredFromSnapshot && pendingLegacyCleanup != null },
          isCurrent
        )
      } catch (err) {
        diagEvent('layout', 'layout restore failed', { error: serializeError(err) }, 'error')
      }

      // Floor: never leave a mounted dock empty, covering a throwing seed and a snapshot that
      // restored to nothing. Built-in preset only, since a custom one may be what just failed. Not
      // via applyPreset: it calls rememberActivePreset and would overwrite the user's preset on a
      // transient failure.
      if (isCurrent() && api.panels.length === 0) {
        diagEvent(
          'layout',
          'dock empty after restore; building the default preset',
          undefined,
          'error'
        )
        try {
          buildPreset(api, defaultPresetForMode())
          cleanupEmptyEdgeGroups(api)
          await finishRestore(api, { migratedLegacy: false }, isCurrent)
        } catch (err) {
          diagEvent('layout', 'default preset failed too', { error: serializeError(err) }, 'error')
          toastLayoutWarning(
            'Layout could not be restored',
            'Choose a layout from the preset menu.'
          )
        }
      }
    } finally {
      endRestorePerf()
      endRestoreStartup({
        panels: api.panels.length,
        fromSnapshot: restoredFromSnapshot,
        mode: workspaceMode.value
      })
    }
  }

  function seedIncomingLayout(api: DockviewApi): void {
    if (workspaceMode.value === 'editor') {
      rememberActivePreset(EDITOR_SEED_PRESET)
      buildPreset(api, EDITOR_SEED_PRESET)
      return
    }
    buildBaseline(api, activePreset.value)
  }

  async function finishRestore(
    api: DockviewApi,
    opts: { migratedLegacy: boolean },
    isCurrent?: () => boolean
  ): Promise<void> {
    await repairChatPanels(api, isCurrent)
    if (isCurrent && !isCurrent()) return
    if (workspaceMode.value === 'chat') lockChatZone(api)
    syncChatZoneConvId(api, 'restore')
    applyAllConstraints(api)
    cleanupEmptyEdgeGroups(api)
    restoreAutoHideEdges(api)
    if (opts.migratedLegacy && pendingLegacyCleanup) {
      const ok = persistLayoutNow()
      const projectPath = currentProjectPath()
      if (ok && hasV3Snapshot('chat', projectPath)) {
        writeStoredMode('chat', currentModeSpaceKey())
        removeLegacyKeys(pendingLegacyCleanup)
        pendingLegacyCleanup = null
      }
    }
  }

  /** A preset as it was defined: the built-in template, or what "Save current layout" stored. */
  function buildBaseline(api: DockviewApi, name: string): void {
    if (BUILT_IN_PRESETS.includes(name as LayoutPresetName)) {
      buildPreset(api, name as LayoutPresetName)
      return
    }

    // A name with no layout is stale (a deleted custom, or a retired built-in like the pre-rework
    // 'Building') and would build an empty grid.
    const layout = customLayouts(workspaceMode.value)[name]
    if (layout) {
      if (tryLoadPreset(api, name, layout)) return
      toastLayoutWarning(
        `Couldn't restore the ${name} layout`,
        'Using the default layout instead. Arrange it and save it again to replace the old one.'
      )
    }
    buildPreset(api, defaultPresetForMode())
  }

  function tryLoadPreset(api: DockviewApi, name: string, layout: SerializedDockview): boolean {
    try {
      if (referencesUnknownPanel(layout)) throw new Error('layout uses a retired panel type')
      loadSnapshot(api, toPlain(layout))
      return true
    } catch (err) {
      diagEvent(
        'layout',
        'preset layout could not be loaded',
        { preset: name, error: serializeError(err) },
        'warn'
      )
      return false
    }
  }

  async function applyPreset(name: LayoutPresetName): Promise<void> {
    await switchPreset(name)
  }

  async function applyCustomPreset(name: string): Promise<void> {
    if (customLayouts(workspaceMode.value)[name]) await switchPreset(name)
  }

  /** Put the active preset back to its baseline. The other presets keep their state. */
  async function resetActivePreset(): Promise<void> {
    if (atHub.value) {
      useToast().add({
        title: 'No layout to reset here',
        description: 'Open a space first, then reset its layout.',
        color: 'neutral',
        icon: 'i-tabler-layout-board'
      })
      return
    }
    await switchPreset(activePreset.value, { reset: true })
  }

  async function switchPreset(name: string, opts: { reset?: boolean } = {}): Promise<void> {
    try {
      await openPreset(name, opts.reset === true)
    } catch (error) {
      diagEvent(
        'layout',
        'applying a preset failed',
        { preset: name, reset: opts.reset === true, error: serializeError(error) },
        'error'
      )
      notifyError({
        title: `Couldn't ${opts.reset ? 'reset' : 'apply'} the ${name} layout`,
        error
      })
    }
  }

  /** A preset of the user's own has a name that they typed. */
  function presetForLog(name: string): string {
    return (BUILT_IN_PRESETS as string[]).includes(name) ? name : 'custom'
  }

  async function openPreset(name: string, reset: boolean): Promise<void> {
    const api = dockviewApi.value
    if (!api || layoutFlipInProgress.value) return
    const mode = workspaceMode.value
    // An empty dock is the one case where re-picking still builds: it is how to recover from one.
    const alreadyOpen = (): boolean =>
      !reset && name === activePreset.value && api.panels.length > 0
    if (alreadyOpen()) return

    if (reset) await closeAllPopouts()
    else await dockBackAllPopouts()
    // The space, the mode or the preset may have changed while the pop-outs closed.
    if (dockviewApi.value !== api || workspaceMode.value !== mode || layoutFlipInProgress.value) {
      return
    }
    if (reset ? name !== activePreset.value : alreadyOpen()) return

    if (!reset && !keepActivePreset(api)) {
      toastLayoutWarning('Could not save layout', 'Preset switch cancelled.')
      return
    }

    const generation = ++restoreGeneration
    const isCurrent = (): boolean => generation === restoreGeneration && dockviewApi.value === api
    const projectPath = currentProjectPath()
    const kept = reset ? null : readPresetState(mode, name, projectPath)
    diagEvent('layout', 'switching preset', {
      to: presetForLog(name),
      from: presetForLog(activePreset.value),
      mode,
      reset,
      resuming: kept !== null,
      panels: api.panels.length,
      groups: api.groups.length
    })
    rememberActivePreset(name)
    const resumed = kept !== null && tryLoadPreset(api, name, kept)
    if (!resumed) buildBaseline(api, name)
    await finishRestore(api, { migratedLegacy: false }, isCurrent)
    if (!isCurrent()) return

    if (resumed) {
      // One-chat mode may have been turned on since this layout was left.
      closeExtraChatPanels()
      // The rebuild mutes PanelHost's active-panel listener, so the current chat is set here.
      const convId = activeChatIn(api) ?? chatZoneConvId.value
      if (convId) useChatStore().setCurrentConversation(convId)
    }
    // From here the live snapshot is this preset's state. Keep the slot if that did not save.
    if (persistLayout()) forgetPresetState(mode, name, projectPath)
    closeOrphanedTerminals()
  }

  /** Panels held by a kept preset or by the other mode's layout, on screen or not. */
  function putAwayPanelIds(): Set<string> {
    const projectPath = currentProjectPath()
    const ids = new Set<string>()
    for (const mode of ['chat', 'editor'] as const) {
      const names = [...BUILT_IN_PRESETS, ...Object.keys(customLayouts(mode))]
      const layouts = names.map((name) => readPresetState(mode, name, projectPath))
      if (mode !== workspaceMode.value) layouts.push(readSnapshot(mode, projectPath))
      for (const layout of layouts) {
        for (const id of Object.keys(layout?.panels ?? {})) ids.add(id)
      }
    }
    return ids
  }

  /**
   * A rebuild leaves an extra terminal's shells running because its layout may come back. Close
   * the ones that neither the dock nor a layout still holds.
   */
  function closeOrphanedTerminals(): void {
    const api = dockviewApi.value
    // Mid space switch the terminals are already the next space's, and the dock is not.
    if (!api || activeGridSpaceId() !== shownSpaceId.value) return
    const terminals = useTerminalStore()
    const hidden = terminals.groups.filter(
      (g) =>
        g.id !== PRIMARY_TERMINAL_GROUP_ID &&
        !api.getPanel(g.id) &&
        !poppedOutPanels.value.has(g.id)
    )
    if (hidden.length === 0) return
    const kept = putAwayPanelIds()
    for (const group of hidden) if (!kept.has(group.id)) terminals.removeGroup(group.id)
  }

  function activeChatIn(api: DockviewApi): string | null {
    return parsePanelId(api.activePanel?.id ?? '').conversationId ?? null
  }

  function forgetPresetState(mode: WorkspaceMode, name: string, projectPath: string | null): void {
    removePresetState(mode, name, projectPath)
    presetStateRev.value++
  }

  /** Save the live layout under the active preset's name. False only when the write failed. */
  function keepActivePreset(api: DockviewApi): boolean {
    const name = activePreset.value
    if (api.panels.length === 0 || !isKnownPreset(name)) return true
    cleanupEmptyEdgeGroups(api)
    const ok = writePresetState(
      workspaceMode.value,
      name,
      serializeLayout(api),
      currentProjectPath()
    )
    presetStateRev.value++
    return ok
  }

  async function saveCustomPreset(name: string): Promise<void> {
    const api = dockviewApi.value
    if (!api) return

    // Drop empty edge groups before snapshotting: dockview's fromJSON re-creates an edge group for
    // every position present in `edgeGroups`, even a panel-less one, so a serialized empty edge
    // group restores as an orphan container.
    cleanupEmptyEdgeGroups(api)
    const mode = workspaceMode.value
    const customs = JSON.parse(
      JSON.stringify({ ...customLayouts(mode), [name]: serializeLayout(api) })
    ) as Record<string, SerializedDockview>
    const saved = await useSettingsStore().set(customLayoutsKey(mode), customs, {
      errorTitle: `Couldn't save the ${name} layout`
    })
    if (!saved || dockviewApi.value !== api || workspaceMode.value !== mode) return

    // Saving under a new name also leaves the preset it was arranged in.
    if (activePreset.value !== name) keepActivePreset(api)
    rememberActivePreset(name)
    persistLayout()
    forgetPresetState(mode, name, currentProjectPath())
    closeOrphanedTerminals()
  }

  async function deleteCustomPreset(name: string): Promise<void> {
    const mode = workspaceMode.value
    const customs = { ...customLayouts(mode) }
    delete customs[name]
    if (!(await useSettingsStore().set(customLayoutsKey(mode), customs))) return
    removePresetStateEverywhere(mode, name)
    presetStateRev.value++
    if (activePreset.value === name) {
      await applyPreset(defaultPresetForMode())
    } else {
      closeOrphanedTerminals()
    }
  }

  function closePanel(panelId: string): boolean {
    let closed = false
    const api = dockviewApi.value
    if (api) {
      const existing = findMountedPanel(api, panelId)
      if (existing) {
        // Closing the last panel in a rail must drop the rail at once, as
        // unpinFromEdge and movePanelToGroup do; otherwise the emptied rail
        // auto-collapses and the next reopen tabs into it unseen.
        const wasInRail = existing.group.api.location.type === 'edge'
        api.removePanel(existing)
        if (wasInRail) cleanupEmptyEdgeGroups(api)
        closed = true
      }
    }
    if (poppedOutPanels.value.has(panelId)) {
      poppedOutPanels.value.delete(panelId)
      window.api.popoutClose(panelId).catch((err) => {
        console.warn('[layout] popout close failed', err)
      })
      closed = true
    }
    return closed
  }

  function togglePanel(panelId: string): void {
    if (panelId === 'chat') {
      void launchConversation()
      return
    }
    const api = dockviewApi.value
    if (!api) return
    if (findMountedPanel(api, panelId)) {
      closePanel(panelId)
    } else {
      const baseId = panelId.includes(':') ? panelId : panelKind(panelId)
      if (guardPanel(baseId)) {
        mountCatalogPanel(api, baseId, false)
      }
    }
  }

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
    if (!meta?.multiInstance || !guardPanel(baseId)) return ''

    // A terminal's shells live under its id, so one held by another layout is not free.
    const putAway = baseId === 'terminal' ? putAwayPanelIds() : null
    const taken = (id: string): boolean =>
      !!api.getPanel(id) || (!!putAway && (putAway.has(id) || !!useTerminalStore().getGroup(id)))
    let n = 2
    while (taken(`${baseId}-${n}`)) n++
    const id = `${baseId}-${n}`

    let position: Parameters<typeof api.addPanel>[0]['position']
    if (opts?.referenceGroup) {
      position = { referenceGroup: opts.referenceGroup, direction: opts.direction ?? 'right' }
    } else {
      const referenceId = opts?.referenceId ?? baseId
      const reference = api.getPanel(referenceId)

      // A reference panel sitting in an edge rail (or a floating/popped-out group) is not a valid
      // split anchor for a programmatic open — fall back to the same main-grid ladder used when there
      // is no reference at all.
      position =
        reference?.group && isMainGridGroup(reference.group)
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

  let lastZoneTraceKey: string | null = null

  function syncChatZoneConvId(api?: DockviewApi | null, reason = 'sync'): void {
    const dv = api ?? dockviewApi.value
    const zone = dv ? chatZoneGroup(dv) : undefined
    if (!zone) {
      chatZoneConvId.value = null
      return
    }

    // A prose tab going active in the zone must not null the zone conversation (that killed the
    // history toggle on every chat panel).
    const occupant = chatZoneOccupant(zone)
    chatZoneConvId.value = occupant ? (parsePanelId(occupant.id).conversationId ?? null) : null
    const traceKey = `${zone?.api.id ?? ''}|${chatZoneConvId.value ?? ''}`
    if (traceKey !== lastZoneTraceKey) {
      lastZoneTraceKey = traceKey
      traceChatZone({
        event: `sync:${reason}`,
        api: dv,
        zoneGroup: zone?.api.id ?? null,
        zoneConv: chatZoneConvId.value
      })
    }
  }

  /** Adds the chat to the zone's group, or makes its new group the zone. Returns the group's id. */
  function addChatToZone(
    api: DockviewApi,
    convId: string,
    zone: DockviewGroupPanel | undefined
  ): string | null {
    const id = chatPanelId(convId)
    api.addPanel({
      id,
      component: 'chatPanel',
      title: 'Chat',
      tabComponent: 'panelTab',
      params: { conversationId: convId },
      position: zone
        ? { referenceGroup: zone, direction: 'within' }
        : resolvePosition(api, 'center')
    })
    const landed = api.getPanel(id)?.group.api.id
    if (!zone) pinChatZone(api, landed)
    lockChatZone(api)
    return landed ?? null
  }

  /**
   * Chat Mode always shows a chat, so closing the last one opens another: the one just closed if it
   * still exists, else one that isn't open, else a new one.
   */
  function ensureChatZoneAfterRemoval(api: DockviewApi, removedId: string): void {
    if (panelKind(removedId) !== 'chat' || workspaceMode.value !== 'chat') return
    const zone = chatZoneGroup(api)
    if (zone && chatZoneOccupant(zone)) return
    const chat = useChatStore()
    const removedConv = parsePanelId(removedId).conversationId
    const stillExists = !!removedConv && chat.conversations.some((c) => c.id === removedConv)
    // Never a conversation that is open elsewhere: its panel would be taken over.
    const convId = stillExists ? removedConv : (unmountedConversationId() ?? undefined)
    const trace = (event: string, data: Record<string, unknown>): void =>
      traceChatZone({
        event,
        api,
        zoneGroup: chatZoneGroup(api)?.api.id ?? null,
        zoneConv: chatZoneConvId.value,
        data
      })
    if (convId) {
      if (api.getPanel(chatPanelId(convId))) return
      const activeGroupBefore = api.activeGroup?.api.id ?? null
      let landedGroup: string | null
      try {
        landedGroup = addChatToZone(api, convId, zone)
      } catch (error) {
        notifyError({ title: 'Could not reopen the chat panel', error })
        return
      }
      trace('safety-net:re-add', {
        removed: removedId,
        removedConvStillExists: stillExists,
        conv: convId,
        activeGroupBefore,
        landedGroup
      })
      return
    }
    void chat
      .createConversation()
      .then((id) => {
        // Dockview drops the emptied zone group while the conversation is
        // being created. A search would then hand the role to another
        // group's chat, so only the group captured above counts here.
        const current = zone ? (api.groups.includes(zone) ? zone : undefined) : chatZoneGroup(api)
        if (current && chatZoneOccupant(current)) return
        if (api.getPanel(chatPanelId(id))) return
        const landedGroup = addChatToZone(api, id, current)
        trace('safety-net:re-add-new', { removed: removedId, conv: id, landedGroup })
      })
      .catch((error) => {
        notifyError({ title: 'Could not start a replacement chat', error })
      })
  }

  function deferEnsureChatZoneAfterRemoval(
    api: DockviewApi,
    removedId: string,
    isStillShown: () => boolean
  ): void {
    queueMicrotask(() => {
      if (!isStillShown() || isDockRebuilding()) return
      ensureChatZoneAfterRemoval(api, removedId)
    })
  }

  function openConversationPanel(
    conversationId: string,
    opts?: ConversationPanelOptions
  ): Promise<string> {
    return mountConversationPanel(conversationId, opts, !multipleChatsAllowed.value)
  }

  async function openConversationInGroup(convId: string, groupId: string | null): Promise<string> {
    if (!multipleChatsAllowed.value) {
      await replaceChatZoneConversation(convId)
      const id = chatPanelId(convId)
      return dockviewApi.value?.getPanel(id) ? id : ''
    }
    return openConversationPanel(convId, { groupId })
  }

  async function confirmOpenChatGroup(count: number, groupName: string): Promise<boolean> {
    const { default: ConfirmOpenChatGroupModal } =
      await import('@renderer/components/chat/ConfirmOpenChatGroupModal.vue')
    const confirmed: unknown = await useOverlay()
      .create(ConfirmOpenChatGroupModal, {
        destroyOnClose: true,
        props: { count, groupName }
      })
      .open()
    return confirmed === true
  }

  async function openChatGroup(
    groupId: string,
    opts?: { confirm?: (count: number, groupName: string) => Promise<boolean> }
  ): Promise<string[]> {
    const chat = useChatStore()
    const convs = chat.conversationsInGroup(groupId)
    if (convs.length === 0) return []

    if (!multipleChatsAllowed.value) {
      await replaceChatZoneConversation(convs[0].id)
      const id = chatPanelId(convs[0].id)
      return dockviewApi.value?.getPanel(id) ? [id] : []
    }

    if (convs.length > OPEN_CHAT_GROUP_CONFIRM_THRESHOLD) {
      const groupName = chat.chatGroups.find((g) => g.id === groupId)?.name ?? 'this group'
      const confirmFn = opts?.confirm ?? confirmOpenChatGroup
      const confirmed = await confirmFn(convs.length, groupName)
      if (!confirmed) return []
    }

    const opened: string[] = []
    for (const conv of convs) {
      const panelId = await openConversationInGroup(conv.id, groupId)
      if (panelId) opened.push(panelId)
    }
    if (opened.length > 0) focusPanel(opened[0])
    return opened
  }

  async function showConversationPanel(
    conversationId: string,
    opts?: ConversationPanelOptions
  ): Promise<void> {
    try {
      await openConversationPanel(conversationId, opts)
    } catch (error) {
      diagEvent(
        'layout',
        'opening a conversation panel failed',
        {
          conversationId,
          error: serializeError(error)
        },
        'error'
      )
      notifyError({ title: "Couldn't open the chat", error })
    }
  }

  /**
   * Guard against cross-space chat bleed: refuse to mount a Hub chat or a conversation belonging
   * to another space inside the currently active space's Dockview grid.
   */
  function isConversationAllowedInActiveSpace(
    conversationId: string,
    expectedSpaceId?: SpaceId
  ): boolean {
    const activeSpace = activeGridSpaceId()
    if (expectedSpaceId !== undefined) {
      if (
        shownSpaceId.value !== expectedSpaceId ||
        (activeSpace !== null && activeSpace !== expectedSpaceId)
      ) {
        diagEvent(
          'layout',
          'refusing to open a conversation in the wrong space',
          {
            conversationId,
            expectedSpaceId,
            shownSpaceId: shownSpaceId.value,
            activeGridSpaceId: activeSpace
          },
          'warn'
        )
        return false
      }
    }
    const chat = useChatStore()
    const inShownSpaceList = chat.conversations.some((c) => c.id === conversationId)
    if (chat.inHub(conversationId) && !inShownSpaceList) {
      diagEvent(
        'layout',
        'refusing to open a hub conversation in a space grid',
        {
          conversationId,
          activeGridSpaceId: activeSpace
        },
        'warn'
      )
      return false
    }
    const ownerSpace = chat.spaceOfConversation(conversationId)
    if (ownerSpace && activeSpace && ownerSpace !== activeSpace) {
      diagEvent(
        'layout',
        'refusing to open a conversation owned by another space',
        {
          conversationId,
          ownerSpace,
          activeGridSpaceId: activeSpace
        },
        'warn'
      )
      return false
    }
    return true
  }

  async function mountConversationPanel(
    conversationId: string,
    opts?: ConversationPanelOptions,
    singleChat = false
  ): Promise<string> {
    if (!isConversationAllowedInActiveSpace(conversationId, opts?.spaceId)) return ''
    const api = dockviewApi.value
    const id = chatPanelId(conversationId)
    useChatStore().ensureConvState(conversationId)

    if (api?.getPanel(id)) {
      focusPanel(id)
      syncChatZoneConvId(api, 'openConversationPanel:focus')
      return id
    }

    if (poppedOutPanels.value.has(id)) {
      const listed = await window.api.popoutList().catch((err) => {
        diagEvent(
          'layout',
          'popout list failed; treating as empty',
          { error: serializeError(err) },
          'warn'
        )
        return [] as string[]
      })
      if (
        dockviewApi.value !== api ||
        !isConversationAllowedInActiveSpace(conversationId, opts?.spaceId)
      ) {
        return ''
      }
      if (listed.includes(id)) {
        await window.api.popoutCreate(id)
        return id
      }
      poppedOutPanels.value.delete(id)
    }

    if (!api) return ''

    const docked = singleChat ? keptChatConvId(api) : null
    if (docked && api.getPanel(chatPanelId(docked))) {
      if (!(await confirmLeaveChat(docked))) return chatPanelId(docked)
      if (
        dockviewApi.value !== api ||
        !isConversationAllowedInActiveSpace(conversationId, opts?.spaceId)
      ) {
        return ''
      }
      await swapConversationPanel(docked, conversationId)
      return id
    }

    const meta = PANEL_METADATA.chat
    const effectiveGroupId =
      opts?.groupId !== undefined
        ? opts.groupId
        : (useChatStore().conversations.find((c) => c.id === conversationId)?.groupId ?? null)
    const positionOpts: ResolvePositionOptions | undefined = effectiveGroupId
      ? { chatGroupId: effectiveGroupId }
      : undefined

    // A panel in an edge rail, floating group or pop-out is not a valid split anchor, so it falls
    // through to the main-grid branches below.
    const reference = opts?.referenceId ? api.getPanel(opts.referenceId) : undefined
    let position: Parameters<typeof api.addPanel>[0]['position']

    let placement: string
    if (opts?.referenceGroup) {
      position = { referenceGroup: opts.referenceGroup, direction: opts.direction ?? 'right' }
      placement = `referenceGroup ${opts.referenceGroup.api.id} ${opts.direction ?? 'right'}`
    } else if (reference?.group && isMainGridGroup(reference.group)) {
      position = { referencePanel: reference.id, direction: opts?.direction ?? 'right' }
      placement = `referencePanel ${reference.id} ${opts?.direction ?? 'right'}`
    } else if (workspaceMode.value === 'chat') {
      const zone = chatZoneGroup(api)
      if (zone && zone.panels.length > 0) {
        position = resolvePosition(api, 'center', positionOpts)
        placement = 'zone occupied, resolvePosition(center)'
      } else if (zone) {
        position = { referenceGroup: zone, direction: 'within' }
        placement = `empty zone ${zone.api.id}`
      } else {
        position = resolvePosition(api, meta.defaultSlot, positionOpts)
        placement = `no zone, resolvePosition(${meta.defaultSlot})`
      }
    } else {
      position = resolvePosition(api, meta.defaultSlot, positionOpts)
      placement = `editor mode, resolvePosition(${meta.defaultSlot})`
    }

    const title =
      opts?.title ??
      useChatStore().conversations.find((c) => c.id === conversationId)?.title ??
      meta.title

    api.addPanel({
      id,
      component: 'chatPanel',
      tabComponent: 'panelTab',
      title,
      params: { conversationId },
      position
    })
    applyPanelConstraints(api, id)
    traceChatZone({
      event: 'openConversationPanel',
      api,
      zoneGroup: chatZoneGroup(api)?.api.id ?? null,
      zoneConv: chatZoneConvId.value,
      data: { conv: conversationId, placement, landedGroup: api.getPanel(id)?.group.api.id ?? null }
    })
    syncChatZoneConvId(api, 'openConversationPanel:add')

    if (singleChat) closeExtraChatPanels()
    return id
  }

  async function replaceChatZoneConversation(conversationId: string): Promise<void> {
    if (!isConversationAllowedInActiveSpace(conversationId)) return
    const api = dockviewApi.value
    if (!api) return
    const id = chatPanelId(conversationId)
    useChatStore().ensureConvState(conversationId)

    const existing = api.getPanel(id)
    if (existing) {
      existing.api.setActive()
      syncChatZoneConvId(api, 'replaceChatZoneConversation:focus')
      return
    }

    if (poppedOutPanels.value.has(id)) {
      const listed = await window.api.popoutList().catch((err) => {
        diagEvent(
          'layout',
          'popout list failed; treating as empty',
          { error: serializeError(err) },
          'warn'
        )
        return [] as string[]
      })
      if (listed.includes(id)) {
        await window.api.popoutCreate(id)
        return
      }
      poppedOutPanels.value.delete(id)
    }

    const zone = chatZoneGroup(api)

    // The chat being replaced, never a prose tab that happens to be in front.
    const previous = zone ? chatZoneOccupant(zone) : undefined
    const title = useChatStore().conversations.find((c) => c.id === conversationId)?.title ?? 'Chat'

    api.addPanel({
      id,
      component: 'chatPanel',
      tabComponent: 'panelTab',
      title,
      params: { conversationId },
      position: zone
        ? { referenceGroup: zone, direction: 'within' }
        : resolvePosition(api, 'center')
    })
    applyPanelConstraints(api, id)

    if (previous && previous.id !== id) {
      api.removePanel(previous)
    }
    lockChatZone(api)
    traceChatZone({
      event: 'replaceChatZoneConversation',
      api,
      zoneGroup: chatZoneGroup(api)?.api.id ?? null,
      zoneConv: chatZoneConvId.value,
      data: {
        conv: conversationId,
        previous: previous?.id ?? null,
        zoneGroupBefore: zone?.api.id ?? null,
        landedGroup: api.getPanel(id)?.group.api.id ?? null
      }
    })
    syncChatZoneConvId(api, 'replaceChatZoneConversation:add')
  }

  /**
   * Replace a mounted conversation's panel with another conversation in the
   * same group. Chat-zone occupancy is preserved when
   * `from` is the zone occupant. If `to` is already mounted, focus it.
   */
  async function swapConversationPanel(fromConvId: string, toConvId: string): Promise<void> {
    if (fromConvId === toConvId) return
    const api = dockviewApi.value
    useChatStore().ensureConvState(toConvId)

    if (!api) {
      await mountConversationPanel(toConvId)
      return
    }

    const fromId = chatPanelId(fromConvId)
    const from = api.getPanel(fromId)
    const zone = chatZoneGroup(api)
    if (from && zone && from.group === zone) {
      await replaceChatZoneConversation(toConvId)
      return
    }

    const toId = chatPanelId(toConvId)
    if (api.getPanel(toId) || poppedOutPanels.value.has(toId)) {
      await openConversationPanel(toConvId)
      return
    }

    await mountConversationPanel(
      toConvId,
      from?.group ? { referenceGroup: from.group, direction: 'within' } : undefined
    )
    if (from) api.removePanel(from)
    syncChatZoneConvId(api, 'swapConversationPanel')
  }

  function movePanelToGroup(panelId: string, groupId: string): void {
    const api = dockviewApi.value
    if (!api) return
    const panel = api.getPanel(panelId)
    const group = api.groups.find((g) => g.id === groupId)
    if (!panel || !group) return

    const source = panel.group
    if (source !== group) {
      panel.api.moveTo({ group })
      if (source?.api.location.type === 'edge') cleanupEmptyEdgeGroups(api)
    }
    panel.api.setActive()
  }

  /**
   * Move a panel out of a narrow rail or slim group into another wider standard
   * main-grid group (never the protected chat zone), or unpin it to its default
   * main-grid slot when no other wider group exists. Returns true if moved.
   */
  function expandPanelToWiderGroup(panelId: string, minWidthPx = 0): boolean {
    const api = dockviewApi.value
    if (!api) return false
    const panel = api.getPanel(panelId)
    if (!panel || !panelCapabilitiesFor(api, panelId).movable) return false

    const source = panel.group
    const sourceWidth = source?.api.width || source?.element.getBoundingClientRect().width || 0
    const zone = chatZoneGroup(api)
    const candidates = api.groups
      .filter((g) => g !== source && isMainGridGroup(g) && g !== zone && !g.header.hidden)
      .map((g) => ({
        group: g,
        width: g.api.width || g.element.getBoundingClientRect().width || 0
      }))
      .sort((a, b) => b.width - a.width)

    const wider =
      candidates.find((c) => c.width >= minWidthPx && c.width > sourceWidth) ??
      candidates.find((c) => c.width > sourceWidth)
    if (wider) {
      movePanelToGroup(panelId, wider.group.id)
      persistLayout()
      return true
    }

    if (source?.api.location.type === 'edge') {
      unpinFromEdge(panelId)
      persistLayout()
      return true
    }

    return false
  }

  function closeInstancePanel(id: string): void {
    const api = dockviewApi.value
    if (!api) return
    const panel = api.getPanel(id)
    if (panel) api.removePanel(panel)
  }

  function addTerminalGroupPanel(opts?: {
    referenceId?: string
    referenceGroup?: DockviewGroupPanel
    direction?: Direction

    openInitialTab?: boolean
  }): string {
    const id = addInstancePanel('terminal', {
      referenceId: opts?.referenceId ?? PRIMARY_TERMINAL_GROUP_ID,
      referenceGroup: opts?.referenceGroup,
      direction: opts?.direction
    })
    if (!id) return ''

    if (opts?.openInitialTab !== false) {
      const ts = useTerminalStore()
      ts.openTab({
        // New terminals open in the active repo, staying pending until first use so their cwd is
        // retargetable, then pin it.
        cwd: ts.resolveNewTerminalCwd(),
        groupId: id,
        pending: true
      })
    }
    return id
  }

  /**
   * Base kinds and stale numbered ids (`'wiki-2'`) match any mounted panel of that kind: active
   * first, then most recently used. Entity ids (`chat:<conv>`, `widget:<id>`) never match another
   * entity.
   */
  function findMountedPanel(
    api: DockviewApi,
    panelId: string
  ): ReturnType<DockviewApi['getPanel']> {
    const exact = api.getPanel(panelId)
    if (exact) return exact
    if (panelId.includes(':')) return undefined
    const kind = panelKind(panelId)
    const candidates = api.panels.filter((p) => panelKind(p.id) === kind)
    if (candidates.length === 0) return undefined
    if (candidates.length === 1) return candidates[0]
    const active = candidates.find((p) => p.id === activePanelId.value || p.api?.isActive)
    if (active) return active
    for (const mruId of panelMru.value) {
      const match = candidates.find((p) => p.id === mruId)
      if (match) return match
    }
    return candidates[0]
  }

  function focusPanel(panelId: string): void {
    const api = dockviewApi.value
    if (!api) return
    const panel = findMountedPanel(api, panelId)
    if (panel) {
      expandRailOf(api, panel)
      panel.api.setActive()
    }
  }

  function cycleTab(step: 1 | -1): void {
    const group = dockviewApi.value?.activeGroup
    if (!group || group.panels.length < 2 || !group.activePanel) return
    const count = group.panels.length
    const idx = group.panels.indexOf(group.activePanel)
    group.panels[(idx + step + count) % count].api.setActive()
  }

  function cyclableGroups(api: DockviewApi): DockviewGroupPanel[] {
    return api.groups.filter((group) => {
      if (group.panels.length === 0) return false
      const loc = group.api.location
      if (loc.type === 'popout') return false
      if (loc.type === 'edge') {
        const edgeApi = api.getEdgeGroup((loc as { position: EdgeGroupPosition }).position)
        if (!edgeApi || edgeApi.isCollapsed()) return false
      }
      return true
    })
  }

  /**
   * Avoids Dockview's `moveToNext`/`moveToPrevious`, which throw a `parentElement` TypeError when
   * the active group is an edge rail, floating or detached.
   */
  function cycleGroup(step: 1 | -1): void {
    const api = dockviewApi.value
    if (!api) return
    const groups = cyclableGroups(api)
    if (groups.length === 0) return

    const active = api.activeGroup
    const currentIdx = active ? groups.indexOf(active) : -1

    let target: DockviewGroupPanel
    if (currentIdx === -1) {
      target = step > 0 ? groups[0] : groups[groups.length - 1]
    } else if (groups.length === 1) {
      return
    } else {
      target = groups[(currentIdx + step + groups.length) % groups.length]
    }

    const panel = target.activePanel ?? target.panels[0]
    if (panel) panel.api.setActive()
    else target.api.setActive()
  }

  function mountCatalogPanel(
    api: DockviewApi,
    panelId: string,
    inactive: boolean
  ): ReturnType<DockviewApi['getPanel']> {
    const meta = PANEL_METADATA[panelId]
    if (!meta) return undefined
    const home = railHomeFor(api, panelId, activePreset.value, inactive)
    if (home !== 'placed') {
      api.addPanel({
        id: panelId,
        component: panelId + 'Panel',
        title: meta.title,
        tabComponent: 'panelTab',
        position: home ?? resolvePosition(api, meta.defaultSlot),
        ...(inactive && { inactive: true })
      })
    }
    applyPanelConstraints(api, panelId)
    return api.getPanel(panelId)
  }

  /**
   * Never substitutes another panel of the same kind, unlike {@link ensurePanel}: the instance's
   * tabs live in its store under this id, so a sibling would leave the opened file in a tab
   * nothing renders.
   */
  function ensureInstancePanel(instanceId: string): void {
    const api = dockviewApi.value
    if (!api) return
    const existing = api.getPanel(instanceId)
    if (existing) {
      expandRailOf(api, existing)
      existing.api.setActive()
      return
    }
    const kind = panelKind(instanceId)
    const meta = PANEL_METADATA[kind]
    if (!meta || !guardPanel(kind)) return
    if (instanceId === kind) {
      mountCatalogPanel(api, kind, false)
      return
    }
    api.addPanel({
      id: instanceId,
      component: kind + 'Panel',
      title: meta.title,
      tabComponent: 'panelTab',
      params: { instanceId },
      position: resolvePosition(api, meta.defaultSlot)
    })
    applyPanelConstraints(api, instanceId)
  }

  function ensurePanel(panelId: string): void {
    if (panelId === 'chat') {
      void launchConversation()
      return
    }
    const api = dockviewApi.value
    if (!api) return
    // Another terminal would not show the tab that was asked for.
    if (useTerminalStore().getGroup(panelId)?.putAway) {
      ensureInstancePanel(panelId)
      return
    }
    const existing = findMountedPanel(api, panelId)
    if (existing) {
      expandRailOf(api, existing)
      existing.api.setActive()
    } else {
      const baseId = panelId.includes(':') ? panelId : panelKind(panelId)
      if (guardPanel(baseId)) {
        mountCatalogPanel(api, baseId, false)
      }
    }
  }

  /**
   * Show a panel's tab in its group (adding the panel if needed) without activating the group or
   * moving keyboard focus — for agent-driven reveals that must not pull the user out of chat. A
   * popped-out panel is left where it is.
   */
  function revealPanel(panelId: string): void {
    const api = dockviewApi.value
    if (!api || poppedOutPanels.value.has(panelId)) return
    const focused = document.activeElement as HTMLElement | null
    let panel = findMountedPanel(api, panelId)
    if (!panel) {
      const baseId = panelId.includes(':') ? panelId : panelKind(panelId)
      if (!guardPanel(baseId)) return
      panel = mountCatalogPanel(api, baseId, true)
      if (!panel) return
    }
    panel.group.model.openPanel(panel, { skipSetGroupActive: true })

    if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true })
  }

  function openPanelIds(): string[] {
    return [...(dockviewApi.value?.panels.map((p) => p.id) ?? []), ...poppedOutPanels.value]
  }

  function isPanelOpen(panelId: string): boolean {
    const api = dockviewApi.value
    if (!api) return false
    return !!findMountedPanel(api, panelId)
  }

  function openWidgetPanel(
    widgetId: string,
    opts?: { newInstance?: boolean; params?: WidgetPanelParams; beside?: string }
  ): string {
    const api = dockviewApi.value
    if (!api) return ''
    const first = widgetPanelId(widgetId)
    if (!guardPanel(first)) return ''
    const instance = useWidgetStore().widgets[widgetId]
    const multi = !!instance && widgetIsMultiInstance(instance.manifest)
    let id = first
    const existing = api.getPanel(first)
    if (existing) {
      if (!(multi && opts?.newInstance)) {
        existing.api.setActive()
        return first
      }
      let n = 2
      while (api.getPanel(widgetInstancePanelId(widgetId, n))) n++
      id = widgetInstancePanelId(widgetId, n)
    }
    if (!instance || !widgetHasPanelSurface(instance.manifest)) return ''
    const cfg = instance.manifest.panel
    const beside = opts?.beside ? api.getPanel(opts.beside)?.group : undefined
    api.addPanel({
      id,
      component: 'widgetPanel',
      title: cfg?.title ?? instance.manifest.name,
      tabComponent: 'panelTab',
      params: { widgetId, ...(opts?.params ? { widgetParams: { ...opts.params } } : {}) },

      renderer: 'always',
      position:
        beside && isMainGridGroup(beside)
          ? { referenceGroup: beside, direction: 'right' }
          : resolvePosition(api, cfg?.defaultSlot ?? 'right')
    })

    applyPanelConstraints(api, id)
    if (cfg?.minWidth || cfg?.minHeight) {
      api.getPanel(id)?.group.api.setConstraints({
        ...(cfg.minWidth ? { minimumWidth: cfg.minWidth } : {}),
        ...(cfg.minHeight ? { minimumHeight: cfg.minHeight } : {})
      })
    }
    return id
  }

  function openKanbanCardPanel(taskId: string, title?: string): string {
    const api = dockviewApi.value
    if (!api || !taskId) return ''
    const id = kanbanCardPanelId(taskId)
    if (!guardPanel(id)) return ''
    const existing = api.getPanel(id)
    if (existing) {
      existing.api.setActive()
      return id
    }
    api.addPanel({
      id,
      component: 'kanbanCardPanel',
      title: title || 'Card',
      tabComponent: 'panelTab',
      params: { taskId },
      position: resolvePosition(api, 'right')
    })
    applyPanelConstraints(api, id)
    return id
  }

  function openTimerPanel(timerId: string, name: string): string {
    const api = dockviewApi.value
    if (!api) return ''
    const id = `timer-${timerId}`
    const existing = api.getPanel(id)
    if (existing) {
      existing.api.setActive()
      return id
    }
    api.addPanel({
      id,
      component: 'dynamicTimerPanel',
      title: name,
      tabComponent: 'panelTab',
      params: { timerId },
      position: resolvePosition(api, 'right')
    })
    applyPanelConstraints(api, id)
    return id
  }

  function pinToEdge(panelId: string, position: EdgeGroupPosition): void {
    const api = dockviewApi.value
    if (!api || !panelCapabilitiesFor(api, panelId).pinnable) return

    const meta = PANEL_METADATA[panelKind(panelId)]
    if (!meta) return

    const edgeId = `edge-${position}`
    let edgeGroupApi = api.getEdgeGroup(position)

    const autoHide = edgeGroupApi
      ? autoHideEdges.value.has(position)
      : (useSettingsStore().get('layout.edgeAutoHide') as boolean)
    if (!edgeGroupApi) {
      edgeGroupApi = api.addEdgeGroup(position, {
        id: edgeId,
        initialSize: position === 'bottom' ? 240 : 280,
        minimumSize: 120,
        collapsedSize: EDGE_COLLAPSED_SIZE
      })
    }

    const edgeGroupPanel = api.groups.find((g) => g.api.id === edgeGroupApi!.id)
    if (!edgeGroupPanel) return

    let panel = api.getPanel(panelId)
    if (panel) {
      panel.api.moveTo({ group: edgeGroupPanel })
    } else {
      // Straight into the rail: a bare add would mount it in the active group first (possibly the chat
      // zone) and fire add/remove events there.
      panel = api.addPanel({
        id: panelId,
        component: panelKind(panelId) + 'Panel',
        title: meta.title,
        tabComponent: 'panelTab',
        position: { referenceGroup: edgeGroupPanel, direction: 'within' }
      })
    }

    if (autoHide) {
      autoHideEdges.value.add(position)
      if (!edgeGroupApi.isCollapsed()) edgeGroupApi.collapse()
    } else {
      autoHideEdges.value.delete(position)
      if (edgeGroupApi.isCollapsed()) edgeGroupApi.expand()
    }
    persistLayout()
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
    persistLayout()
  }

  function unpinFromEdge(panelId: string): void {
    const api = dockviewApi.value
    if (!api) return

    const panel = api.getPanel(panelId)
    const meta = PANEL_METADATA[panelKind(panelId)]
    if (!panel || !meta) return

    const edgePosition =
      panel.group?.api?.location?.type === 'edge'
        ? (panel.group.api.location as { type: 'edge'; position: EdgeGroupPosition }).position
        : undefined

    api.removePanel(panel)

    if (edgePosition) cleanupEmptyEdgeGroups(api)

    api.addPanel({
      id: panelId,
      component: panelKind(panelId) + 'Panel',
      title: meta.title,
      tabComponent: 'panelTab',
      position: resolvePosition(api, meta.defaultSlot)
    })
    applyPanelConstraints(api, panelId)
  }

  /**
   * Never persist a panel-less grid. `api.clear()` empties the dock mid-rebuild and the debounced
   * save can fire then; that snapshot would restore as a blank workspace every time.
   */
  function persistLayout(): boolean {
    if (layoutFlipInProgress.value) return true
    return persistLayoutNow()
  }

  function persistLayoutNow(): boolean {
    const api = dockviewApi.value
    if (!api) return false
    if (api.panels.length === 0) return true
    cleanupEmptyEdgeGroups(api)
    const state = serializeLayout(api)
    savedState.value = state
    return writeSnapshot(workspaceMode.value, state, currentProjectPath())
  }

  async function launchConversation(): Promise<void> {
    const chat = useChatStore()
    try {
      const convId =
        chat.spaceConversationId ??
        chat.sortedConversations[0]?.id ??
        (await chat.createConversation())
      await openConversationPanel(convId)
    } catch (error) {
      diagEvent(
        'layout',
        'launching a conversation failed',
        {
          error: serializeError(error)
        },
        'error'
      )
      notifyError({ title: "Couldn't open the chat", error })
    }
  }

  const poppedOutPanels = ref(new Set<string>())

  async function closeAllPopouts(): Promise<void> {
    if (poppedOutPanels.value.size === 0) return
    poppedOutPanels.value.clear()
    await window.api.popoutCloseAll()
  }

  async function dockBackAllPopouts(): Promise<void> {
    const listed = await window.api.popoutList().catch((err) => {
      diagEvent(
        'layout',
        'popout list failed; treating as empty',
        { error: serializeError(err) },
        'warn'
      )
      return [] as string[]
    })
    const ids = [...new Set([...poppedOutPanels.value, ...listed])]
    if (ids.length === 0) return
    for (const id of ids) {
      const parsed = parsePanelId(id)
      const params = parsed.conversationId
        ? { conversationId: parsed.conversationId }
        : parsed.taskId
          ? { taskId: parsed.taskId }
          : parsed.widgetId
            ? { widgetId: parsed.widgetId }
            : undefined
      dockBackPanel(id, params)
    }
    poppedOutPanels.value.clear()
    await window.api.popoutCloseAll().catch((err: unknown) => {
      diagEvent(
        'layout',
        'could not close popped-out windows after docking back',
        {
          error: serializeError(err)
        },
        'warn'
      )
    })
  }

  async function setWorkspaceMode(next: WorkspaceMode): Promise<boolean> {
    return applyWorkspaceMode(next, { persistMode: true })
  }

  async function applyWorkspaceMode(
    next: WorkspaceMode,
    opts: { persistMode: boolean }
  ): Promise<boolean> {
    if (next === workspaceMode.value) return true
    if (next === 'editor' && !editorModeAllowed.value) {
      toastTurnedOff('Editor Mode', 'i-tabler-layout-sidebar')
      return false
    }
    if (isPanelDragging.value) {
      pendingMode = next
      return true
    }
    pendingMode = null
    const spaceId = activeGridSpaceId() ?? layoutSpaceId ?? shownSpaceId.value
    const spaceKey = currentModeSpaceKey()
    const api = dockviewApi.value
    if (!api) {
      workspaceMode.value = next
      if (spaceId) modeBySpace.set(spaceId, next)
      if (opts.persistMode) writeStoredMode(next, spaceKey)
      return true
    }

    layoutFlipInProgress.value = true
    try {
      await dockBackAllPopouts()
      const saved = persistLayoutNow()
      if (!saved) {
        toastLayoutWarning('Could not save layout', 'Mode switch cancelled.')
        return false
      }
      // Read off the outgoing grid: the restore below replaces it.
      const outgoing = {
        kept: workspaceMode.value === 'chat' ? keptChatConvId(api) : null,
        latest: workspaceMode.value === 'editor' ? latestChatConvId(api) : null
      }
      workspaceMode.value = next
      if (spaceId) modeBySpace.set(spaceId, next)
      if (opts.persistMode) writeStoredMode(next, spaceKey)
      loadSavedStateForProject(currentProjectPath())
      await restoreLiveLayout()
      if (dockviewApi.value === api) {
        try {
          await handOffChat(api, next, outgoing)
        } catch (err) {
          // The flip itself landed; only the chat hand-off is missing.
          console.warn('[layout] chat hand-off after mode switch failed', err)
        }
      }
      const focus = api.activePanel ?? api.panels[0]
      focus?.api.setActive()
      persistLayoutNow()
      return true
    } finally {
      layoutFlipInProgress.value = false
    }
  }

  function toggleWorkspaceMode(): Promise<boolean> {
    return setWorkspaceMode(workspaceMode.value === 'chat' ? 'editor' : 'chat')
  }

  function flushPendingModeFlip(): void {
    if (!pendingMode || isPanelDragging.value) return
    const next = pendingMode
    pendingMode = null
    void setWorkspaceMode(next)
  }

  async function popOutPanel(
    panelId: string,
    bounds?: Partial<{ x: number; y: number; width: number; height: number }>
  ): Promise<void> {
    const api = dockviewApi.value
    if (!api) return
    if (!panelCapabilitiesFor(api, panelId).poppable) return

    const panel = api.getPanel(panelId)
    let panelParams: Record<string, unknown> | undefined
    if (panel) {
      const raw = panel.params as Record<string, unknown> | undefined
      if (raw && Object.keys(raw).length > 0) panelParams = raw
      api.removePanel(panel)
    }

    let result: unknown
    try {
      result = await window.api.popoutCreate(panelId, bounds, toPlain(panelParams))
    } catch (error) {
      // The panel already left the grid: put it back rather than lose it.
      dockBackPanel(panelId, panelParams)
      notifyError({ title: "Couldn't pop out the panel", error })
      return
    }
    if (result) {
      poppedOutPanels.value.add(panelId)
      if (panelKind(panelId) === 'insights') {
        useInsightsFeedStore().onStandalonePanelOpened()
      }
      persistLayout()
    }
  }

  function dockBackPanel(panelId: string, params?: Record<string, unknown>): void {
    poppedOutPanels.value.delete(panelId)

    const api = dockviewApi.value
    if (!api) return

    const kind = panelKind(panelId)
    const meta = PANEL_METADATA[kind]
    if (!meta || !panelAvailable(panelId)) return

    if (!api.getPanel(panelId)) {
      api.addPanel({
        id: panelId,
        component: kind + 'Panel',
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
    if (panelKind(panelId) === 'insights') {
      useInsightsFeedStore().onStandalonePanelClosed()
    }
  }

  function isPoppedOut(panelId: string): boolean {
    return poppedOutPanels.value.has(panelId)
  }

  function isChatZoneGroup(groupId: string): boolean {
    const api = dockviewApi.value
    if (!api) return false
    const zone = chatZoneGroup(api)
    return !!zone && zone.api.id === groupId
  }

  const panelPickerRequest = ref<{ groupId: string | null; nonce: number }>({
    groupId: null,
    nonce: 0
  })

  let lastStandardGroupId: string | null = null

  function isPickerGroup(api: DockviewApi, group: DockviewGroupPanel): boolean {
    return (
      group !== chatZoneGroup(api) && !group.header.hidden && group.api.location.type !== 'popout'
    )
  }

  function noteActiveGroup(group: DockviewGroupPanel | undefined): void {
    const api = dockviewApi.value
    if (api && group && isPickerGroup(api, group)) lastStandardGroupId = group.api.id
  }

  function requestPanelPicker(groupId?: string): void {
    const api = dockviewApi.value
    const byId = (id: string | null): DockviewGroupPanel | undefined =>
      api?.groups.find((g) => g.api.id === id)
    let target = groupId ? byId(groupId) : undefined
    if (api && !target) {
      target = [api.activeGroup, byId(lastStandardGroupId), ...api.groups].find(
        (g): g is DockviewGroupPanel => !!g && isPickerGroup(api, g)
      )
    }
    if (!target) {
      useToast().add({
        title: 'No panel group to add to',
        description: 'Split or open a panel outside the chat zone first.',
        color: 'neutral',
        icon: 'i-tabler-square-plus'
      })
      return
    }
    panelPickerRequest.value = { groupId: target.api.id, nonce: panelPickerRequest.value.nonce + 1 }
  }

  function capabilitiesFor(panelId: string): PanelCapabilities {
    const api = dockviewApi.value
    if (!api) return withHostingLimits(panelCapabilities('standard', workspaceMode.value), panelId)
    return panelCapabilitiesFor(api, panelId)
  }

  const modeBySpace = new Map<SpaceId, WorkspaceMode>()
  const autoHideBySpace = new Map<SpaceId, Set<EdgeGroupPosition>>()
  const mruBySpace = new Map<SpaceId, string[]>()

  let layoutSpaceId: SpaceId | null = null

  const restoredWaiters = new Map<SpaceId, Array<() => void>>()

  function settleRestored(spaceId: SpaceId): void {
    restoredWaiters.get(spaceId)?.forEach((resolve) => resolve())
    restoredWaiters.delete(spaceId)
  }

  function hasGrid(spaceId: SpaceId): boolean {
    return gridSlots.has(spaceId)
  }

  function activeGridSpaceId(): SpaceId | null {
    const api = dockviewApi.value
    if (!api) return null
    for (const [spaceId, slot] of gridSlots) {
      if (slot.api === api) return spaceId
    }
    return layoutSpaceId ?? shownSpaceId.value
  }

  function isGridActive(spaceId: SpaceId): boolean {
    const slot = gridSlots.get(spaceId)
    return !!slot && slot.restored && !slot.restoring && dockviewApi.value === slot.api
  }

  /**
   * Resolves once `spaceId`'s grid is the shown one and its layout is restored. A cold return
   * mounts the grid first, so this waits for it to attach too. Never rejects; the cold-return veil
   * caps its own wait.
   */
  function whenGridRestored(spaceId: SpaceId): Promise<void> {
    const slot = gridSlots.get(spaceId)
    if (slot && slot.restored && !slot.restoring && dockviewApi.value === slot.api) {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      restoredWaiters.set(spaceId, [...(restoredWaiters.get(spaceId) ?? []), resolve])
    })
  }

  function activateGrid(slot: GridSlot): void {
    dockviewApi.value = slot.api
    const thaw = slot.thaw
    slot.thaw = null
    thaw?.()
    slot.grid.shown.value = true
    lastStandardGroupId = null
    noteActiveGroup(slot.api.activeGroup)
    if (!slot.restored) {
      slot.restored = true
      slot.restoring = true
      void restoreLiveLayout().then(() => {
        slot.restoring = false

        if (dockviewApi.value !== slot.api) slot.restored = false
        else settleRestored(slot.grid.spaceId)
      })
    } else {
      syncChatZoneConvId(slot.api, 'show')
      const autoHide = autoHideBySpace.get(slot.grid.spaceId)
      if (autoHide) autoHideEdges.value = autoHide
      else restoreAutoHideEdges(slot.api)
      if (!slot.restoring) settleRestored(slot.grid.spaceId)
    }
    setActivePanel(slot.api.activePanel?.id ?? null)
  }

  /**
   * PanelHost's Dockview is ready. The shown space's grid comes up now; one that mounted ahead of
   * the store's show (the lifecycle runs its callbacks in turn) comes up from the show.
   */
  function attachGrid(grid: SpaceGrid, api: DockviewApi, host: HTMLElement | null): void {
    const slot: GridSlot = { grid, api, host, restored: false, restoring: false, thaw: null }
    gridSlots.set(grid.spaceId, slot)
    if (hydrated && grid.spaceId === layoutSpaceId) activateGrid(slot)
  }

  function detachGrid(spaceId: SpaceId, api: DockviewApi): void {
    if (gridSlots.get(spaceId)?.api === api) {
      gridSlots.delete(spaceId)
      settleRestored(spaceId)
    }
    if (dockviewApi.value === api) dockviewApi.value = null
  }

  const lifecycle = useProjectLifecycle()
  lifecycle.onSpaceLeave(async (spaceId) => {
    persistLayout()
    modeBySpace.set(spaceId, workspaceMode.value)
    autoHideBySpace.set(spaceId, autoHideEdges.value)
    mruBySpace.set(spaceId, panelMru.value)
    await closeAllPopouts()
    const slot = gridSlots.get(spaceId)
    if (slot) freezeGrid(slot)
  })
  lifecycle.onSpaceShow(async (next, prev) => {
    if (!hydrated) return
    if (prev && prev !== next) settleRestored(prev)
    dockviewApi.value = null
    layoutSpaceId = next
    if (!next) return
    const projectPath = currentProjectPath()
    const slot = gridSlots.get(next)
    const cachedMode = modeBySpace.get(next)
    const storedMode = readStoredMode(next)
    const targetMode =
      storedMode === null && slot?.restored && cachedMode
        ? editorModeAllowed.value
          ? cachedMode
          : 'chat'
        : resolveModeForSpace(next, projectPath)
    if (slot?.restored && cachedMode && cachedMode !== targetMode) {
      slot.restored = false
    }
    workspaceMode.value = targetMode
    modeBySpace.set(next, targetMode)
    loadActivePresets(projectPath)
    loadSavedStateForProject(projectPath)
    panelMru.value = mruBySpace.get(next) ?? []
    if (slot) activateGrid(slot)
  })
  lifecycle.onSpaceClose((spaceId) => {
    modeBySpace.delete(spaceId)
    autoHideBySpace.delete(spaceId)
    mruBySpace.delete(spaceId)
    forgetShown(spaceId)
    settleRestored(spaceId)
  })

  onAppEvent('layout:open-panel', ({ panelId }) => ensurePanel(panelId))

  // Deleting the chat zone's own conversation closes its panel, which is the one layout event that
  // can hand the zone role (history sidebar) to another group — see chatZoneTrace.ts. Record the
  // delete before anything moves.
  onAppEvent('chat:conversation-deleting', ({ convId, wasFocused }) => {
    traceChatZone({
      event: 'deleteConversation',
      api: dockviewApi.value,
      zoneConv: chatZoneConvId.value,
      data: {
        conv: convId,
        wasFocused,
        panelGroup: dockviewApi.value?.getPanel(chatPanelId(convId))?.group.api.id ?? null
      }
    })
  })
  onAppEvent('chat:conversation-deleted', ({ convId }) => releaseDeletedConversation(convId))

  async function releaseDeletedConversation(convId: string): Promise<void> {
    // Put the replacement in first: closing the zone's only chat drops the group, and the zone role
    // lands on another one. An open chat is never taken over.
    if (chatZoneConvId.value === convId) {
      const next = unmountedConversationId() ?? (await useChatStore().createConversation())
      await replaceChatZoneConversation(next)
    }
    const id = chatPanelId(convId)
    if (isPoppedOut(id)) {
      window.api.popoutClose(id).catch((err: unknown) => {
        diagEvent(
          'layout',
          'could not close the popped-out chat window',
          {
            id,
            error: serializeError(err)
          },
          'warn'
        )
      })
      handlePopoutClosed(id)
    }
    dockviewApi.value?.getPanel(id)?.api.close()
  }

  function setPanelDragging(dragging: boolean): void {
    isPanelDragging.value = dragging
  }

  return {
    workspaceMode: computed(() => workspaceMode.value),
    isPanelDragging: computed(() => isPanelDragging.value),
    autoHideEdges: computed(() => autoHideEdges.value),
    layoutFlipInProgress: computed(() => layoutFlipInProgress.value),
    setPanelDragging,
    activePreset,
    savedState,
    chatZoneConvId,
    activePanelId,
    activePanelIsChat,
    setActivePanel,
    panelMru,
    forgetPanel,
    customPresetNames,
    poppedOutPanels,
    hydrate,
    attachGrid,
    detachGrid,
    hasGrid,
    activeGridSpaceId,
    isGridActive,
    whenGridRestored,
    restoreLiveLayout,
    applyPreset,
    applyCustomPreset,
    resetActivePreset,
    keptPresets,
    saveCustomPreset,
    deleteCustomPreset,
    closePanel,
    togglePanel,
    addInstancePanel,
    openConversationPanel,
    openConversationInGroup,
    openChatGroup,
    showConversationPanel,
    replaceChatZoneConversation,
    unmountedConversationId,
    swapConversationPanel,
    closeInstancePanel,
    movePanelToGroup,
    expandPanelToWiderGroup,
    addTerminalGroupPanel,
    focusPanel,
    cycleTab,
    cycleGroup,
    ensurePanel,
    ensureInstancePanel,
    revealPanel,
    isPanelAvailable,
    isCommandOffered,
    editorModeAllowed,
    multipleChatsAllowed,
    guardPanel,
    openWidgetPanel,
    openKanbanCardPanel,
    openTimerPanel,
    isPanelOpen,
    openPanelIds,
    launchConversation,
    pinToEdge,
    toggleEdgeAutoHide,
    unpinFromEdge,
    persistLayout,
    popOutPanel,
    dockBackPanel,
    handlePopoutClosed,
    isPoppedOut,
    isChatZoneGroup,
    panelPickerRequest,
    noteActiveGroup,
    requestPanelPicker,
    capabilitiesFor,
    syncChatZoneConvId,
    ensureChatZoneAfterRemoval,
    deferEnsureChatZoneAfterRemoval,
    setWorkspaceMode,
    toggleWorkspaceMode,
    flushPendingModeFlip,
    repairChatPanels: async (api?: DockviewApi): Promise<void> => {
      const dv = api ?? dockviewApi.value
      if (!dv) return
      await repairChatPanels(dv)
      if (workspaceMode.value === 'chat') lockChatZone(dv)
      syncChatZoneConvId(dv, 'repairChatPanels')
    }
  }
})
