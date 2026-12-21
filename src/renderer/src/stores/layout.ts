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
import {
  hasV3Snapshot,
  parseSnapshot,
  parseWorkspaceMode,
  readLegacyLayout,
  readSnapshot,
  readStoredMode,
  readStoredPreset,
  removeLegacyKeys,
  writeSnapshot,
  writeStoredMode,
  writeStoredPreset
} from './layoutStorage'

// ── Dockview API ref ──────────────────────────────────────────────────────
// Lives in ./dockviewApi so stores below layout can read it; re-exported for
// the components and composables that import it from here.
export { dockviewApi }
let restoreGeneration = 0

// ── Panel drag state ────────────────────────────────────────────────────
// Set by PanelHost during Dockview drag operations. Read by
// useWebviewScreenSwap to hide native WebContentsViews during drag.
export const isPanelDragging = ref(false)

// ── Edge group auto-hide state ──────────────────────────────────────────
// Tracks which edge positions have auto-hide enabled (hover to reveal).
export const autoHideEdges = ref(new Set<EdgeGroupPosition>())

// ── Workspace mode ────────────────────────────────────────────────────────
// The active workspace mode. Kept as a module-level ref alongside the other
// layout-global refs above so the pure placement/topology helpers (which are
// not store methods) can read it. Dual-layout persistence and the mode toggle
// live in the layout store (WS17-4).
export const workspaceMode = ref<WorkspaceMode>('chat')

/** True while a mode-flip transaction is rewriting the dock. Debounced persist no-ops. */
export const layoutFlipInProgress = ref(false)

// Depth of in-flight `api.clear()` / `api.fromJSON()` rebuilds. Both fire
// `onDidRemovePanel` for every panel they tear down; a listener that re-adds a
// panel in response (PanelHost's chat-zone safety net) would plant it mid-clear —
// in an edge rail the clear already emptied, or in a fresh grid group that
// `gridview.clear()` then detaches while dockview still tracks it. The first
// surfaces as "panel … already exists", the second as "Invalid grid element" on
// every later clear. Plain counter: it is only ever read synchronously.
let dockRebuildDepth = 0

// The chat zone is pinned to one group so the role cannot follow Dockview's
// group order when groups are created and dropped. Keyed to the api instance:
// a remounted dock (or a test's fake) never inherits another dock's pin.
let chatZonePin: { api: DockviewApi; groupId: string } | null = null

/** True while the layout store is clearing and rebuilding the dock. */
export function isDockRebuilding(): boolean {
  return dockRebuildDepth > 0
}

// ── Grids (WS35-12, spec-hub H21) ─────────────────────────────────────────
// Every warm space has its own mounted grid (`PanelHost`) and Dockview API.
// `dockviewApi` is the shown space's; the rest are frozen and invisible.
interface GridSlot {
  grid: SpaceGrid
  api: DockviewApi
  /** The host element, for the header parts `api.panels` doesn't reach. */
  host: HTMLElement | null
  /** Its layout has been restored (a grid shown mid-restore and left re-restores). */
  restored: boolean
  /** Its restore is still running. */
  restoring: boolean
  /** Resumes its panels' effects; set while it is frozen. */
  thaw: (() => void) | null
}
const gridSlots = new Map<SpaceId, GridSlot>()

/** Every Vue root Dockview mounted for the grid: panel contents, tabs, header actions. */
function gridRoots(slot: GridSlot): Set<Element> {
  const roots = new Set<Element>()
  for (const panel of slot.api.panels) {
    roots.add(panel.view.content.element)
    roots.add(panel.view.tab.element)
  }
  slot.host?.querySelectorAll('.dv-vue-part').forEach((el) => roots.add(el))
  return roots
}

/** Hide a grid that stops being shown: native views first, then its panels freeze. */
function freezeGrid(slot: GridSlot): void {
  // The overlays watch the veil synchronously, so their views are down before
  // the freeze stops them reacting.
  slot.grid.shown.value = false
  if (!slot.thaw) slot.thaw = freezeVueRoots(gridRoots(slot))
}

/**
 * Run a dock teardown/rebuild with panel-removal side effects suppressed. The
 * zone pin is dropped, and the caller re-establishes it from the restored
 * snapshot or the next `chatZoneGroup` call.
 */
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
 * Put back each group's visible panel that `api.fromJSON` left off the page.
 * Dockview 6 renders an inactive `renderer: 'always'` panel (a widget tab)
 * through `renderPanel(…, { asActive: false })`, which detaches whatever the
 * group was showing. A widget tab restored behind the active tab therefore
 * leaves the group blank until its tab is clicked again. Re-opening the panel
 * through the group re-attaches it; its tab already exists, so order holds.
 */
function reattachActivePanels(api: DockviewApi): void {
  for (const group of api.groups) {
    const panel = group.activePanel
    if (!panel || panel.api.renderer !== 'onlyWhenVisible') continue
    if (panel.view.content.element.parentElement) continue
    group.model.openPanel(panel, { skipSetGroupActive: true })
  }
}

// The runtime id of the Chat Mode chat panel. Canonical conversation panels
// are `chat:<conversationId>` (WS17-3). `CHAT_PANEL_ID` remains only as the
// legacy/compat fallback `resolveSeed` emits when no conversation exists yet
// — `repairChatPanels` immediately migrates that bare id.
const CHAT_PANEL_ID = 'chat'

// Topology seed token for "the current conversation". `toEditorTopology` keys off
// it to drop the chat group; the builder resolves it to a real panel id.
const CHAT_SEED = 'currentConversation'

// ── Types ─────────────────────────────────────────────────────────────────

export type LayoutPresetName = 'Orchestration' | 'Minimal' | 'Writing' | 'Designer' | 'Agentic'
export const BUILT_IN_PRESETS: LayoutPresetName[] = [
  'Orchestration',
  'Minimal',
  'Writing',
  'Designer',
  'Agentic'
]
export const DEFAULT_PRESET: LayoutPresetName = 'Orchestration'
/** Built-in preset used to seed the first Editor Mode entry (spec §3). */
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

// ── Helpers ───────────────────────────────────────────────────────────────

/** A layout snapshot plus the id of the group pinned as the chat zone. */
export type LayoutSnapshot = SerializedDockview & { chatZoneGroupId?: string }

function isChatPanelIn(group: DockviewGroupPanel): boolean {
  return group.panels.some((p) => panelKind(p.id) === 'chat')
}

/** The pinned zone group, while it is still a main-grid group of this dock. */
function pinnedChatZoneGroup(api: DockviewApi): DockviewGroupPanel | undefined {
  if (!chatZonePin || chatZonePin.api !== api) return undefined
  const { groupId } = chatZonePin
  const group = api.groups.find((g) => g.api.id === groupId)
  return group && group.api.location.type === 'grid' ? group : undefined
}

/**
 * Pin the chat zone to `groupId`. Accepted only for a main-grid group that
 * holds a chat; anything else clears the pin, so the next `chatZoneGroup` call
 * searches again. Used after a snapshot restore and by PanelHost's safety net.
 */
export function pinChatZone(api: DockviewApi, groupId: string | null | undefined): void {
  const group = groupId ? api.groups.find((g) => g.api.id === groupId) : undefined
  chatZonePin =
    group && group.api.location.type === 'grid' && isChatPanelIn(group)
      ? { api, groupId: group.api.id }
      : null
}

/**
 * The group holding the protected `chat-zone` role, or undefined.
 *
 * Chat privilege belongs to the role, not to the id `'chat'`. In Chat Mode the
 * zone is pinned to one main-grid group and stays there for as long as that
 * group exists, whatever order Dockview lists its groups in. With no valid pin
 * the zone is searched for and the result pinned: a main-grid group holding
 * only chat wins, else the first main-grid group holding a chat. A chat in an
 * edge rail or a pop-out never carries the zone. Tab drops into the zone are
 * refused (PanelHost's `onWillShowOverlay` guard). Nothing is pinned during a
 * dock rebuild, because the restore re-applies the saved pin afterwards.
 * Editor Mode has no chat zone, so this is always undefined there.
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

/**
 * The chat panel the zone shows: its active panel when that is a chat, else
 * the first chat panel in the group. The zone can share its group with other
 * tabs, so "the active panel" alone is wrong whenever a prose tab is in front;
 * every reader of the zone's occupant goes through this.
 */
export function chatZoneOccupant(zone: DockviewGroupPanel): DockviewGroupPanel['activePanel'] {
  const active = zone.activePanel
  if (active && panelKind(active.id) === 'chat') return active
  return zone.panels.find((p) => panelKind(p.id) === 'chat')
}

/** Layout role of a panel by id — `chat-zone` only for the zone occupant. */
export function roleForPanel(api: DockviewApi, panelId: string): LayoutRole {
  const panel = api.getPanel(panelId)
  const zone = chatZoneGroup(api)
  return panel && zone && panel.group === zone ? 'chat-zone' : 'standard'
}

/** Capability policy for a panel, derived from its role and the current mode. */
export function panelCapabilitiesFor(api: DockviewApi, panelId: string): PanelCapabilities {
  return withHostingLimits(
    panelCapabilities(roleForPanel(api, panelId), workspaceMode.value),
    panelId
  )
}

/**
 * Limits that come from how a panel is hosted rather than from its role. A
 * widget runs as one iframe in this window; a pop-out window would need a
 * second instance whose badge and data drift from the first, so widget panels
 * stay docked.
 */
function withHostingLimits(caps: PanelCapabilities, panelId: string): PanelCapabilities {
  if (panelKind(panelId) === 'widget') caps.poppable = false
  return caps
}

const PANEL_MRU_CAP = 50

/** Move `id` to the front of an MRU list, capped at `cap` entries. */
export function touchMru(list: string[], id: string, cap = PANEL_MRU_CAP): string[] {
  if (list[0] === id) return list
  return [id, ...list.filter((p) => p !== id)].slice(0, cap)
}

/**
 * Hide the chat zone's tab strip so its occupant reads as a fixed pane, but only
 * while the zone holds nothing else: once another tab shares the group (a
 * layout saved before the zone was pinned; see `chatZoneGroup`) the strip is
 * the only way to reach it.
 * Every other main-grid group gets its strip back, which is what a group that
 * stopped being the zone needs; this is the only place that hides a header, so
 * restoring the rest is safe.
 */
export function lockChatZone(api: DockviewApi): void {
  const zone = chatZoneGroup(api)
  for (const group of api.groups) {
    if (group.api.location.type !== 'grid') continue
    const hidden = group === zone && group.panels.every((p) => panelKind(p.id) === 'chat')
    if (group.header.hidden !== hidden) group.header.hidden = hidden
  }
}

/** True for a group docked in the main grid — not an edge rail, a floating window, or a popout. */
export function isMainGridGroup(group: DockviewGroupPanel): boolean {
  return group.api.location.type === 'grid'
}

function directionForSlot(slot: PanelSlot): Direction {
  return slot === 'left' ? 'left' : slot === 'bottom' ? 'below' : 'right'
}

/**
 * Translate a panel's defaultSlot into a concrete Dockview position.
 *
 * Product rule (2026-10-09): an edge rail holds only what the active preset
 * seeds there (Agentic and Designer seed Explorer, Agents and Git; Minimal and
 * Writing seed Explorer alone) plus what the user places there deliberately — via
 * that rail's own `+` picker (`usePanelCatalog.ts`'s explicit `referenceGroup`)
 * or by dragging a tab in. Every programmatic open (a file click, a Settings
 * button, a palette command, an agent opening a doc) goes through this function
 * instead, and every step below considers only main-grid groups, so it can
 * never land in a rail — nor in a floating window or a popout. The other
 * sanctioned paths into a rail are preset edge seeding (`addEdgePlacement`) and
 * `pinToEdge`. The one exception is `railHomeFor`: a panel the active preset
 * seeds into a rail goes back to that rail when reopened by command, so
 * `togglePanel`, `ensurePanel` and `revealPanel` consult it before falling back
 * here.
 *
 * The fallback ladder (spec §4) — the intended default, not a frozen algorithm;
 * what matters is that it terminates in a valid placement that never stacks into
 * the protected zone and never depends on a specific main-grid anchor:
 *
 *   1. reuse a non-protected main-grid group already serving the slot (tab into it);
 *   2. otherwise split from the active group, when it is a main-grid group;
 *   3. otherwise split from the first main-grid group;
 *   4. with no main-grid group at all, open one and tab into it.
 *
 * Steps 2–3 split *adjacent to* their reference group, so splitting from the
 * chat zone yields a neighbour beside it — it never re-enters the zone.
 *
 * Step 4 must never degrade to an unpositioned add: Dockview resolves a
 * position-less `addPanel` against the active group, and when a rail is all
 * that is on screen the rail *is* the active group (2026-10-10, alpha13: Editor
 * Mode with an empty grid, a markdown click put Prose into the left rail).
 */
/**
 * Extra hints for {@link resolvePosition}.
 */
export interface ResolvePositionOptions {
  /**
   * For `chat:*` panels (WS57-2, AP4): when set, rung 0 scans main-grid groups
   * for any open `chat:<otherId>` belonging to the same chat group and tabs
   * into that group. Never scans edge rails, floating groups, or popouts.
   */
  chatGroupId?: string | null
  /**
   * Resolves a conversation id to its chat group id. Defaults to reading
   * `useChatStore()`; pure unit tests can inject a stub without Pinia.
   */
  groupOfConversation?: (conversationId: string) => string | null | undefined
}

/** Open-all confirmation threshold (spec-agents-panel-3 §5). */
export const OPEN_CHAT_GROUP_CONFIRM_THRESHOLD = 8

export function resolvePosition(
  api: DockviewApi,
  slot: PanelSlot,
  opts?: ResolvePositionOptions
): AddPanelPositionOptions {
  // 0. chat-group affinity (WS57-2, AP4): co-dock grouped `chat:*` panels into
  //    any main-grid group that already holds a sibling chat from the same group.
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

  // 1. reuse a non-protected main-grid group already serving this slot
  if (slot !== 'center') {
    for (const group of api.groups) {
      if (group === zone || !isMainGridGroup(group)) continue
      const serves = group.panels.some((p) => PANEL_METADATA[panelKind(p.id)]?.defaultSlot === slot)
      if (serves) return { referenceGroup: group, direction: 'within' }
    }
  }

  // 2. split from the active group, when it is a main-grid group
  const active = api.activeGroup
  if (active && isMainGridGroup(active)) {
    return { referenceGroup: active, direction: directionForSlot(slot) }
  }

  // 3. split from the first main-grid group
  const first = api.groups.find((g) => isMainGridGroup(g))
  if (first) {
    return { referenceGroup: first, direction: directionForSlot(slot) }
  }

  // 4. no main-grid group — open one. `addGroup()` with no options always
  // creates it at grid location [0], independent of the active group.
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
 * Rebuild `autoHideEdges` from a freshly-restored dockview.
 *
 * `api.fromJSON()` reconstructs each edge group and its collapsed state, but the
 * app-side auto-hide set that drives hover-to-reveal (see PanelHost) lives
 * outside the serialized grid and would otherwise stay empty after a restore —
 * leaving a collapsed edge rail that no hover can expand, which reads as a
 * vanished panel / orphan empty container. `pinToEdge` and `toggleEdgeAutoHide`
 * keep "auto-hide ⇔ collapsed", and {@link serializeLayout} writes `collapsed`
 * from the auto-hide set; so a restored *collapsed* edge group is an
 * auto-hidden one, while an *expanded* one is pinned open.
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

/**
 * Serialize the dock with each edge group's `collapsed` flag set from
 * `autoHideEdges` rather than its live state. An auto-hide edge that happens
 * to be hover-expanded at save time would otherwise restore as pinned open
 * (see {@link restoreAutoHideEdges}), losing the user's auto-hide choice. The
 * snapshot also carries the pinned chat-zone group id, which `fromJSON` keeps
 * valid because Dockview restores group ids.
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

/** Whether `panelId`'s feature flag lets it be opened (WS24-2). */
function panelAvailable(panelId: string): boolean {
  const settings = useSettingsStore()
  return isPanelAvailableFor(panelId, (key) => settings.get(key))
}

/**
 * Remove every docked panel `available` rejects — layout restore and custom
 * presets replay snapshots that may name a panel since turned off. Emptied
 * groups collapse with their last panel; emptied edge rails are dropped.
 * Returns the removed ids.
 */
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

// ── Preset topology ─────────────────────────────────────────────────────────
//
// A preset is a declarative topology, not an imperative sequence of
// `api.getPanel('chat')`-relative calls. Each grid group is added relative only
// to an id introduced earlier in the same topology, so no definition depends on
// a global runtime panel named `'chat'`. The Chat Mode root is the semantic
// `CHAT_SEED`; Editor Mode topologies are *derived* from these by
// `toEditorTopology`, never hand-authored per preset.

interface ConversationPanelOptions {
  referenceId?: string
  referenceGroup?: DockviewGroupPanel
  direction?: Direction
  title?: string
  /** Optional target space guard: refuse to open into a different space's grid. */
  spaceId?: SpaceId
  /** Optional chat group id for rung-0 co-docking affinity (WS57-2, AP4). */
  groupId?: string | null
}

/** One tabbed grid group. `ids[0]` is the group anchor; the rest tab into it. */
interface GroupPlacement {
  ids: string[]
  /** An id introduced earlier in this topology, or null for the root group. */
  relativeTo: string | null
  /** Split direction from `relativeTo`; ignored for the root. */
  direction?: Direction
}

/** A floating edge rail. */
interface EdgePlacement {
  position: EdgeGroupPosition
  ids: string[]
  collapsed: boolean
}

interface PresetTopology {
  /** Grid groups in creation order; the first is the root. */
  groups: GroupPlacement[]
  edges: EdgePlacement[]
}

/**
 * Built-in Chat Mode topologies for the preset set live at implementation time.
 * The mechanism — not these names — is the contract: WS9-7 reshapes this data,
 * not the code that consumes it.
 */
export const PRESET_TOPOLOGIES: Record<LayoutPresetName, PresetTopology> = {
  Orchestration: {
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
      // Insights sits beneath the Preview group as a dev-console-style dock.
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

/**
 * Derive the Editor Mode variant of a Chat Mode topology (spec §3): drop the
 * `currentConversation` (chat zone) group, promote the first remaining group to
 * root, re-anchor any group that referenced the dropped anchor onto the new
 * root, and leave edge rails untouched. One function, not N hand-maintained
 * topologies. A chat-only preset (nothing to promote) derives to edges only.
 */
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

/**
 * Drop unavailable panels from a topology (WS24-2) so a preset never seeds a
 * turned-off panel. An emptied group disappears, and anything placed relative
 * to a dropped id re-anchors onto what took its place: the group's surviving
 * anchor, else wherever that group itself would have gone. An emptied root
 * promotes the next surviving group. The chat seed is always kept.
 */
export function filterTopology(
  topology: PresetTopology,
  available: (panelId: string) => boolean
): PresetTopology {
  const keep = (id: string): boolean => id === CHAT_SEED || available(id)
  // Dropped id → the id now standing in for it (null: the root position).
  const standIn = new Map<string, string | null>()
  const resolve = (id: string | null): string | null =>
    id !== null && standIn.has(id) ? standIn.get(id)! : id

  const groups: GroupPlacement[] = []
  for (const group of topology.groups) {
    const ids = group.ids.filter(keep)
    let relativeTo = resolve(group.relativeTo)
    let direction = group.direction
    if (relativeTo === null && groups.length > 0) {
      // Its reference was an emptied root — hang it off the promoted one.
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

/** Built-in presets offered in the current mode. Chat-only topologies are omitted in Editor Mode. */
export function presetsForMode(mode: WorkspaceMode): LayoutPresetName[] {
  if (mode === 'chat') return [...BUILT_IN_PRESETS]
  return BUILT_IN_PRESETS.filter(
    (name) => toEditorTopology(PRESET_TOPOLOGIES[name]).groups.length > 0
  )
}

/**
 * The space's last-focused or most-recent conversation id, or null when none
 * exist yet. Never the Hub chat's, even when this runs while the Hub is up.
 */
function peekChatZoneConvId(): string | null {
  const chat = useChatStore()
  return chat.spaceConversationId ?? chat.sortedConversations[0]?.id ?? null
}

/** Resolve a topology seed to a concrete panel id (chat seed → chat:<convId>). */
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
 * A collapsed rail's width: the 36px tab strip plus the 1px it shifts onto the
 * line, with a pixel to spare. PanelHost also passes it as the theme's
 * `edgeGroupCollapsedSize`, because dockview's `fromJSON` re-adds rails with
 * only an id, and the 35px library default clips the tabs' outer edge.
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

/**
 * Where a preset-seeded rail panel goes when reopened by command. Returns the
 * rail's group when the active preset seeds `panelId` into an edge and that
 * rail is on screen; recreates the rail (with `panelId` already in it) and
 * returns `'placed'` when the preset seeds it but the rail was dropped because
 * it emptied; returns `null` for every other panel, including panels of a
 * custom preset, which then take the `resolvePosition` ladder.
 */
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
    // A command that asks for the panel must show it: a rail collapsed by
    // auto-hide or by emptying would otherwise swallow the reopen unseen.
    // An agent-driven reveal (`inactive`) leaves the rail as it was.
    if (!inactive && edgeApi.isCollapsed()) edgeApi.expand()
    return { referenceGroup: group, direction: 'within' }
  }
  // A dropped rail comes back expanded for a command, and in the preset's own
  // collapsed state for a reveal that must not shift the layout. A collapsed
  // rail is an auto-hidden one ("auto-hide ⇔ collapsed", see
  // restoreAutoHideEdges), so record it, or hover could never collapse it
  // again and a save would restore it pinned open.
  const collapsed = inactive && edge.collapsed === true
  addEdgePlacement(api, { position: edge.position, ids: [panelId], collapsed }, { inactive })
  if (collapsed) autoHideEdges.value.add(edge.position)
  return 'placed'
}

/**
 * Show the rail a mounted panel sits in when that rail is collapsed. A command
 * that asks for the panel must make it visible, the same as `railHomeFor` does
 * when it reopens one; activating a tab inside a 38px collapsed strip is not.
 */
function expandRailOf(
  api: DockviewApi,
  panel: NonNullable<ReturnType<DockviewApi['getPanel']>>
): void {
  const location = panel.group?.api?.location
  if (location?.type !== 'edge') return
  const edgeApi = api.getEdgeGroup((location as { position: EdgeGroupPosition }).position)
  if (edgeApi?.isCollapsed()) edgeApi.expand()
}

/**
 * Build a topology onto a cleared Dockview. The root grid group is added first,
 * then the edge rails, then the remaining grid groups — the order the imperative
 * builders used, so a Chat Mode preset restores identically and the last panel
 * added (a grid group) stays the active one.
 */
function buildTopology(api: DockviewApi, topology: PresetTopology, mode: WorkspaceMode): void {
  runDockRebuild(() => api.clear())
  // `api.clear()` treats edge groups as structural and only empties them — the
  // group itself survives. `addEdgeGroup` throws if one already exists at a
  // position, so a leftover rail from the previous preset would abort the build.
  // Drop the now-empty edge groups first so the rails can be recreated cleanly.
  cleanupEmptyEdgeGroups(api)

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

/**
 * Replace a live legacy panel with a canonical one *in place*: add the canonical
 * panel within the legacy panel's own group, activate it, then remove the legacy
 * view. Used by the v1/v2 → v3 migration (WS17-4) to swap a bare `chat` panel for
 * `chat:<conversationId>` without editing Dockview's serialized tree, so split
 * sizes and neighbouring groups survive untouched.
 */
export function replaceLegacyPanel(
  api: DockviewApi,
  legacyId: string,
  canonicalId: string,
  params?: Record<string, unknown>
): void {
  const legacy = api.getPanel(legacyId)
  if (!legacy) return
  if (api.getPanel(canonicalId)) {
    // Canonical panel already present — just drop the stale legacy view.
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

/**
 * After restore or a fresh preset build: migrate a bare `'chat'` (or leftover
 * numbered `chat-N`) panel to `chat:<conversationId>`, repair disagreeing
 * params from the id, and prune views whose conversation was deleted.
 */
export async function repairChatPanels(api: DockviewApi, isCurrent?: () => boolean): Promise<void> {
  const chat = useChatStore()
  if (chat.conversations.length === 0) await chat.loadConversations()
  if (isCurrent && !isCurrent()) return

  let seedConvId = peekChatZoneConvId()
  if (!seedConvId) seedConvId = await chat.createConversation()
  if (isCurrent && !isCurrent()) return
  const known = new Set(chat.conversations.map((c) => c.id))
  known.add(seedConvId)

  // Snapshot — we mutate the panel set as we walk.
  for (const panel of [...api.panels]) {
    if (panelKind(panel.id) !== 'chat') continue
    const parsed = parsePanelId(panel.id)
    const rawParams = panel.params as { conversationId?: string } | undefined
    const paramConv = rawParams?.conversationId

    if (!parsed.conversationId) {
      // Bare `'chat'` or leftover numbered `chat-N`. Bind to the param conv
      // when it still exists, otherwise the seed conversation.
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
      console.warn('[layout] pruning chat panel for deleted conversation', panel.id)
      runDockRebuild(() => api.removePanel(panel))
      continue
    }

    if (paramConv !== parsed.conversationId) {
      console.warn(
        '[layout] repairing chat panel conversationId',
        panel.id,
        'was',
        paramConv,
        'now',
        parsed.conversationId
      )
      panel.api.updateParameters({ conversationId: parsed.conversationId })
    }
  }

  // Chat Mode must keep a zone occupant. If prune emptied it, re-seed: inside
  // the zone group when it still exists, else through the ladder (a bare add
  // goes to the active group, and a chat landing in a rail is never the zone).
  if (workspaceMode.value === 'chat') {
    const zone = chatZoneGroup(api)
    const id = chatPanelId(seedConvId)
    if (!(zone && chatZoneOccupant(zone)) && !api.getPanel(id)) {
      api.addPanel({
        id,
        component: 'chatPanel',
        title: 'Chat',
        tabComponent: 'panelTab',
        params: { conversationId: seedConvId },
        position: zone
          ? { referenceGroup: zone, direction: 'within' }
          : resolvePosition(api, 'center')
      })
    }
  }
}

// ── Store ─────────────────────────────────────────────────────────────────

export const useLayoutStore = defineStore('layout', () => {
  const activePresetByMode = ref<Record<WorkspaceMode, string>>({
    chat: DEFAULT_PRESET,
    editor: EDITOR_SEED_PRESET
  })
  const activePreset = computed(() => activePresetByMode.value[workspaceMode.value])
  const savedState = ref<SerializedDockview | null>(null)
  /** Conversation id of the Chat Mode chat-zone occupant, or null. */
  const chatZoneConvId = ref<string | null>(null)

  // ── Active panel (Dockview authoritative) ─────────────────────────────
  // Dockview's active panel is the authority for "which conversation do global
  // chat shortcuts target" and which panel gets the visible focus treatment.
  // PanelHost feeds `onDidActivePanelChange` here; nothing else writes it.
  const activePanelId = ref<string | null>(null)
  // Most-recently-active panel ids, newest first — orders the picker's "Move
  // here" rows (panel picker D13). In-memory only; never persisted.
  const panelMru = ref<string[]>([])
  function setActivePanel(id: string | null): void {
    activePanelId.value = id
    if (id) panelMru.value = touchMru(panelMru.value, id)
  }
  // Diagnostics context for long-task reports (sampled at flush time only).
  window.__kleronDiag?.registerProbe('panel', () => ({
    active: activePanelId.value ? panelKind(activePanelId.value) : null
  }))
  /** PanelHost feeds `onDidRemovePanel` here so closed panels leave the MRU. */
  function forgetPanel(id: string): void {
    if (panelMru.value.includes(id)) panelMru.value = panelMru.value.filter((p) => p !== id)
  }
  /** True when the visibly active Dockview panel is a chat conversation panel. */
  const activePanelIsChat = computed(() => panelKind(activePanelId.value ?? '') === 'chat')
  /**
   * Conversation id of the active panel when it is a chat panel, else null.
   * Global chat shortcuts target this; a null value means no chat panel is
   * active and target-required actions must open the conversation launcher
   * instead of silently acting on the last-focused conversation.
   */
  const activeChatConversationId = computed(() =>
    activePanelIsChat.value
      ? (parsePanelId(activePanelId.value ?? '').conversationId ?? null)
      : null
  )
  // Flips true once the startup `hydrate()` has run. Until then, project-open
  // events belong to the initial launch (handled by hydrate + PanelHost's
  // onReady restore), so the lifecycle hook must not also re-apply the layout.
  let hydrated = false
  /** Legacy v1/v2 keys to delete after a successful v3 Chat Mode persist. */
  let pendingLegacyCleanup: string[] | null = null
  /** Mode to apply once the in-flight Dockview drag ends. */
  let pendingMode: WorkspaceMode | null = null

  const isBuiltInPreset = computed<boolean>(() =>
    BUILT_IN_PRESETS.includes(activePreset.value as LayoutPresetName)
  )

  const customPresetNames = computed<string[]>(() => {
    const settings = useSettingsStore()
    const customs = settings.get(customLayoutsKey(workspaceMode.value)) as Record<string, unknown>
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
    return ids.some((id) => !PANEL_METADATA[panelKind(id)])
  }

  function rememberActivePreset(name: string): void {
    const mode = workspaceMode.value
    activePresetByMode.value[mode] = name
    writeStoredPreset(mode, name)
    if (mode === 'chat') {
      void useSettingsStore().set(PRESET_SETTINGS_KEY, name)
    }
  }

  // Kept off notifyError on purpose (WS26-3): the app has already recovered
  // each time (default layout seeded, mode switch cancelled with nothing
  // lost), so these stay amber warnings rather than error toasts.
  function toastLayoutWarning(title: string, description: string): void {
    try {
      useToast().add({ title, description, color: 'warning', icon: 'i-tabler-layout-board' })
    } catch {
      console.warn('[layout]', title, description)
    }
  }

  // ── Panel availability (WS24-2) ───────────────────────────────────────
  // A panel whose feature flag resolves false can't be opened and isn't
  // offered; an open one closes when its flag flips off.

  /** Whether a panel may be opened. Resolves the kind from `<kind>-<n>` / `<kind>:<subid>`. */
  function isPanelAvailable(panelId: string): boolean {
    return panelAvailable(panelId)
  }

  /** True when `panelId` may open; otherwise explain why with a toast. */
  function guardPanel(panelId: string): boolean {
    if (panelAvailable(panelId)) return true
    const meta = PANEL_METADATA[panelKind(panelId)]
    toastTurnedOff(meta?.title ?? panelId, meta?.icon)
    return false
  }

  /** "<feature> is turned off in this mode", with an Open Settings → Layout action. */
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
              // No grid showing (no project, or the Hub) → use the slideover.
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
    } catch {
      console.warn('[layout]', title, 'is turned off')
    }
  }

  /** Close every docked or popped-out panel whose flag is now off, then persist. */
  function closeUnavailablePanels(): void {
    if (!panelAvailable('insights')) {
      useInsightsFeedStore().setHostMode('closed')
    }
    for (const id of [...poppedOutPanels.value]) {
      if (panelAvailable(id)) continue
      poppedOutPanels.value.delete(id)
      window.api.popoutClose(id).catch((err) => console.warn('[layout] popout close failed', err))
    }
    const api = dockviewApi.value
    if (!api || dropUnavailablePanels(api).length === 0) return
    // The other mode's snapshot is pruned when it is next restored.
    persistLayout()
  }

  const unavailableKinds = computed(() =>
    Object.keys(PANEL_METADATA)
      .filter((kind) => !panelAvailable(kind))
      .join(',')
  )
  watch(unavailableKinds, closeUnavailablePanels)

  /** Palette/menu filter: hides commands for turned-off panels, Editor Mode and chat bounds. */
  function isCommandOffered(commandId: string): boolean {
    if (commandId === 'settings:open-noctalia') return isLinux()
    if (commandId === 'layout:toggle-mode') return editorModeAllowed.value
    const gate = COMMAND_SETTING_GATES[commandId]
    if (gate) return useSettingsStore().get(gate) !== false
    const panelId = commandPanelId(commandId)
    return !panelId || panelAvailable(panelId)
  }

  // ── Lite locks (WS24-3) ───────────────────────────────────────────────
  // Chat Mode only and one open chat, as ordinary overridable settings.

  const editorModeAllowed = computed(
    () => useSettingsStore().get('layout.allowEditorMode') !== false
  )
  const multipleChatsAllowed = computed(
    () => useSettingsStore().get('chat.allowMultipleChats') !== false
  )

  // When Editor Mode is turned off (e.g. switching to Lite), clamp the live
  // workspace to Chat Mode in memory while saving the outgoing Editor snapshot,
  // without overwriting the user's saved mode. When turned back on (e.g.
  // returning to Advanced), restore the space's saved Editor preference.
  watch(editorModeAllowed, (allowed) => {
    if (!allowed && workspaceMode.value === 'editor') {
      void applyWorkspaceMode('chat', { persistMode: false })
    } else if (allowed && workspaceMode.value === 'chat') {
      if (readStoredMode(currentModeSpaceKey()) === 'editor') {
        void applyWorkspaceMode('editor', { persistMode: false })
      }
    }
  })

  /**
   * The conversation that stays open under one-chat: the chat-zone occupant,
   * else the active or first docked chat, else the first popped-out chat.
   */
  function keptChatConvId(api: DockviewApi | null): string | null {
    const docked = api?.panels.filter((p) => panelKind(p.id) === 'chat') ?? []
    const zone = api ? chatZoneGroup(api) : undefined
    const keep =
      // The zone's chat, even when a prose tab is in front of it; reading the
      // active panel here resolved to no conversation and closed every chat.
      (zone ? chatZoneOccupant(zone) : undefined)?.id ??
      docked.find((p) => p.api.isActive)?.id ??
      docked[0]?.id ??
      [...poppedOutPanels.value].find((id) => panelKind(id) === 'chat')
    return keep ? (parsePanelId(keep).conversationId ?? null) : null
  }

  /**
   * The conversation to put into the chat zone when its occupant goes away:
   * the current conversation, else the most recent one, skipping any that is
   * already open in a panel or a pop-out, so an open chat is never taken over.
   * Null when every conversation is open; the caller then creates a new one.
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
   * The chat Editor → Chat puts into the chat zone (Q7,
   * `workspace.editToChatFocusLatest`): a chat with a live turn (one open in
   * the outgoing grid first), else the chat focused in that grid, else the
   * space's most recently updated chat. Null when none can open here.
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
   * Run the Chat ↔ Editor hand-offs (Q7) once the incoming mode's layout is
   * live. `outgoing` is read off the outgoing grid before the flip.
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

  /**
   * One open chat: close every chat panel but the kept one. A chat with a live
   * turn stays open until the turn ends. Conversations stay in history.
   */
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
      window.api.popoutClose(id).catch((err) => console.warn('[layout] popout close failed', err))
    }
    const extras = api?.panels.filter((p) => shouldClose(p.id)) ?? []
    for (const panel of extras) api?.removePanel(panel)
    lingeringChats.value = lingering
    if (extras.length > 0) persistLayout()
  }

  watch(multipleChatsAllowed, closeExtraChatPanels)
  // Re-run once a lingering chat's turn ends.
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
    // A legacy layout migrates into Chat Mode in place (spec §9), but only for
    // an actual project (never at Hub) with no v3 snapshot in either mode and
    // no stored mode yet.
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
    const settings = useSettingsStore()
    const chatPreset = (settings.get(PRESET_SETTINGS_KEY) as string) || DEFAULT_PRESET
    activePresetByMode.value.chat = chatPreset
    const storedEditorPreset = readStoredPreset('editor')
    if (storedEditorPreset) activePresetByMode.value.editor = storedEditorPreset
    const storedChatPreset = readStoredPreset('chat')
    if (storedChatPreset) activePresetByMode.value.chat = storedChatPreset

    layoutSpaceId = shownSpaceId.value
    const projectPath = currentProjectPath()
    workspaceMode.value = resolveModeForSpace(currentModeSpaceKey(), projectPath)
    if (layoutSpaceId) modeBySpace.set(layoutSpaceId, workspaceMode.value)

    loadSavedStateForProject(projectPath)
    hydrated = true
  }

  /**
   * Load the persisted layout for the current workspace mode into `savedState`.
   *
   * v3 snapshots win. If Chat Mode has no v3 snapshot, a v1/v2 payload is
   * loaded for live restore-and-replace (legacy keys stay until that write
   * succeeds). Editor Mode with no snapshot stays empty so first entry seeds
   * the Agentic derivation. Retired panel types discard the snapshot rather
   * than render broken tiles.
   */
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

  /**
   * Re-apply `savedState` (or seed the mode's first-entry topology) to the
   * mounted dockview. Any failure falls back to the default preset and is logged;
   * a newer restore (PanelHost remounted mid-await) supersedes this one and the
   * stale continuation exits without touching the replaced api.
   */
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
            const snapshot = savedState.value
            const endFromJsonPerf = perfSpan('layout:fromJSON')
            const endFromJsonStartup = startStartupSpan('layout.fromJSON')
            try {
              runDockRebuild(() => api.fromJSON(snapshot))
            } finally {
              endFromJsonPerf()
              endFromJsonStartup({ panels: api.panels.length })
            }
            reattachActivePanels(api)
            if (workspaceMode.value === 'chat') {
              pinChatZone(api, (snapshot as LayoutSnapshot).chatZoneGroupId)
            }
            dropUnavailablePanels(api)
            // A snapshot that restores to an empty grid is a broken workspace, not a
            // valid layout — fall through to the default preset rather than present a
            // blank, un-interactable dock. (See the persistLayout floor below: an
            // empty grid should never have been saved, but restore defends anyway.)
            if (api.panels.length === 0) throw new Error('restored layout has no panels')
            restoredFromSnapshot = true
          } catch (err) {
            console.error('[layout] snapshot restore failed, seeding default layout', err)
            if (pendingLegacyCleanup) {
              toastLayoutWarning(
                'Layout could not be restored',
                'Using the default Chat Mode layout. Your previous layout was left untouched.'
              )
              pendingLegacyCleanup = null
            }
          }
        }
        if (!restoredFromSnapshot) await seedIncomingLayout(api)
        await finishRestore(
          api,
          { migratedLegacy: restoredFromSnapshot && pendingLegacyCleanup != null },
          isCurrent
        )
      } catch (err) {
        console.error('[layout] restore failed', err)
      }

      // Floor: never leave a mounted dock empty. Covers a throwing seed as well as
      // a snapshot that restored to nothing. Built-in preset only (a custom preset
      // may be what just failed), and NOT via applyPreset: that calls
      // rememberActivePreset and would overwrite the user's chosen preset on a
      // transient failure.
      if (isCurrent() && api.panels.length === 0) {
        console.error('[layout] dock empty after restore, building default preset')
        try {
          buildPreset(api, defaultPresetForMode())
          cleanupEmptyEdgeGroups(api)
          await finishRestore(api, { migratedLegacy: false }, isCurrent)
        } catch (err) {
          console.error('[layout] default preset failed too', err)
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

  async function seedIncomingLayout(api: DockviewApi): Promise<void> {
    if (workspaceMode.value === 'editor') {
      rememberActivePreset(EDITOR_SEED_PRESET)
      buildPreset(api, EDITOR_SEED_PRESET)
      return
    }
    await buildDefaultLayout(api)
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

  function buildDefaultLayout(api: DockviewApi): Promise<void> | void {
    if (BUILT_IN_PRESETS.includes(activePreset.value as LayoutPresetName)) {
      buildPreset(api, activePreset.value as LayoutPresetName)
      return
    }
    // A named custom preset restores from its snapshot; anything else (including
    // a persisted-but-retired built-in name like the pre-rework 'Building') is
    // stale and would otherwise build an empty grid — fall back to the default.
    const settings = useSettingsStore()
    const customs = settings.get(customLayoutsKey(workspaceMode.value)) as Record<string, unknown>
    if (customs?.[activePreset.value]) {
      return applyCustomPreset(activePreset.value)
    } else {
      buildPreset(api, defaultPresetForMode())
    }
  }

  /** Rebuild the grid as a built-in preset. Reports its own failures and never rejects. */
  async function applyPreset(name: LayoutPresetName): Promise<void> {
    try {
      await buildBuiltInPreset(name)
    } catch (error) {
      notifyError({ title: `Couldn't apply the ${name} layout`, error })
    }
  }

  async function buildBuiltInPreset(name: LayoutPresetName): Promise<void> {
    const api = dockviewApi.value
    if (!api) return
    await closeAllPopouts()
    rememberActivePreset(name)
    buildPreset(api, name)
    // buildPreset's api.clear() leaves prior edge groups behind as empty
    // containers; drop them before they read as orphan rails.
    cleanupEmptyEdgeGroups(api)
    restoreAutoHideEdges(api)
    await repairChatPanels(api)
    if (workspaceMode.value === 'chat') lockChatZone(api)
    syncChatZoneConvId(api, 'applyPreset')
    persistLayout()
  }

  /** Restore a saved layout. Reports its own failures and never rejects. */
  async function applyCustomPreset(name: string): Promise<void> {
    try {
      await restoreCustomPreset(name)
    } catch (error) {
      notifyError({ title: `Couldn't apply the ${name} layout`, error })
    }
  }

  async function restoreCustomPreset(name: string): Promise<void> {
    const api = dockviewApi.value
    if (!api) return
    const settings = useSettingsStore()
    const key = customLayoutsKey(workspaceMode.value)
    const customs = settings.get(key) as Record<string, SerializedDockview>
    const layout = customs?.[name]
    if (!layout) return
    // A custom preset saved before a panel type was retired restores broken
    // tiles; fall back to the default rather than replay it. See
    // `referencesUnknownPanel`.
    if (referencesUnknownPanel(layout)) {
      buildPreset(api, defaultPresetForMode())
      cleanupEmptyEdgeGroups(api)
      return
    }
    await closeAllPopouts()
    rememberActivePreset(name)
    runDockRebuild(() => api.fromJSON(layout))
    reattachActivePanels(api)
    if (workspaceMode.value === 'chat') {
      pinChatZone(api, (layout as LayoutSnapshot).chatZoneGroupId)
    }
    dropUnavailablePanels(api)
    await repairChatPanels(api)
    if (workspaceMode.value === 'chat') lockChatZone(api)
    syncChatZoneConvId(api, 'applyCustomPreset')
    cleanupEmptyEdgeGroups(api)
    restoreAutoHideEdges(api)
    persistLayout()
    // Legacy custom presets that still contained a bare `'chat'` panel were
    // live-replaced by repairChatPanels. Write the repaired snapshot back into
    // Chat Mode scope so the next apply is already canonical.
    if (workspaceMode.value === 'chat') {
      const repaired = {
        ...(customs ?? {}),
        [name]: serializeLayout(api)
      }
      await settings.set(CHAT_CUSTOM_LAYOUTS_KEY, repaired)
    }
  }

  async function saveCustomPreset(name: string): Promise<void> {
    const api = dockviewApi.value
    if (!api) return
    // Drop empty edge groups before snapshotting: dockview's fromJSON re-creates
    // an edge group for every position present in `edgeGroups`, even a panel-less
    // one, so a serialized empty edge group restores as an orphan container.
    cleanupEmptyEdgeGroups(api)
    const settings = useSettingsStore()
    const key = customLayoutsKey(workspaceMode.value)
    const existing = settings.get(key) as Record<string, SerializedDockview>
    const customs = JSON.parse(
      JSON.stringify({ ...(existing ?? {}), [name]: serializeLayout(api) })
    ) as Record<string, SerializedDockview>
    if (await settings.set(key, customs, { errorTitle: `Couldn't save the ${name} layout` })) {
      rememberActivePreset(name)
    }
  }

  async function deleteCustomPreset(name: string): Promise<void> {
    const settings = useSettingsStore()
    const key = customLayoutsKey(workspaceMode.value)
    const customs = {
      ...((settings.get(key) as Record<string, SerializedDockview>) ?? {})
    }
    delete customs[name]
    await settings.set(key, customs)
    if (activePreset.value === name) {
      await applyPreset(defaultPresetForMode())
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
    if (!meta?.multiInstance || !guardPanel(baseId)) return ''

    let n = 2
    while (api.getPanel(`${baseId}-${n}`)) n++
    const id = `${baseId}-${n}`

    let position: Parameters<typeof api.addPanel>[0]['position']
    if (opts?.referenceGroup) {
      position = { referenceGroup: opts.referenceGroup, direction: opts.direction ?? 'right' }
    } else {
      const referenceId = opts?.referenceId ?? baseId
      const reference = api.getPanel(referenceId)
      // A reference panel sitting in an edge rail (or a floating/popped-out
      // group) is not a valid split anchor for a programmatic open — fall back
      // to the same main-grid ladder used when there is no reference at all.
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

  // Zone identity (group id + conversation id) of the last `chat-zone` trace.
  // `syncChatZoneConvId` runs on every layout change, so it only logs when the
  // role actually moves; `reason` names the path that moved it.
  let lastZoneTraceKey: string | null = null

  function syncChatZoneConvId(api?: DockviewApi | null, reason = 'sync'): void {
    const dv = api ?? dockviewApi.value
    const zone = dv ? chatZoneGroup(dv) : undefined
    if (!zone) {
      chatZoneConvId.value = null
      return
    }
    // A prose tab going active in the zone must not null the zone conversation
    // (that killed the history toggle on every chat panel).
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

  /**
   * Open or focus the canonical chat panel for a conversation.
   *
   * If the panel is already docked, focus it. If it is popped out, raise that
   * window. Otherwise add `chat:<conversationId>` — into the empty chat zone
   * in Chat Mode, or as a standard neighbour when the zone is already occupied
   * (so "+ New Chat Panel" / "Open in new panel" never stack into the zone).
   *
   * With `chat.allowMultipleChats` off, a new conversation replaces the open
   * chat in its group instead of spawning a second panel (WS24-3).
   */
  function openConversationPanel(
    conversationId: string,
    opts?: ConversationPanelOptions
  ): Promise<string> {
    return mountConversationPanel(conversationId, opts, !multipleChatsAllowed.value)
  }

  /**
   * Open a conversation with chat-group co-docking affinity (WS57-2, AP4).
   *
   * Placement lives in `resolvePosition` (rung 0): if another chat from
   * `groupId` is already open in a main-grid group, this tabs into that group;
   * otherwise it falls through to normal `'center'` placement (never a rail).
   *
   * In Lite / single-chat mode (`chat.allowMultipleChats === false`), falls
   * back cleanly to `replaceChatZoneConversation(convId)`.
   */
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

  /**
   * Open every conversation in `groupId` (pinned first, then most recent) into
   * one tabbed main-grid Dockview group (WS57-2, AP4).
   *
   * - In Lite single-chat mode (`chat.allowMultipleChats === false`), opens the
   *   top conversation via `replaceChatZoneConversation`.
   * - If the group holds more than {@link OPEN_CHAT_GROUP_CONFIRM_THRESHOLD}
   *   chats, prompts for confirmation before opening all of them.
   */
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

  /** {@link openConversationPanel} for a click or menu pick: reports its own failure and never rejects. */
  async function showConversationPanel(
    conversationId: string,
    opts?: ConversationPanelOptions
  ): Promise<void> {
    try {
      await openConversationPanel(conversationId, opts)
    } catch (error) {
      notifyError({ title: "Couldn't open the chat", error })
    }
  }

  /**
   * Guard against cross-space chat bleed: refuse to mount a Hub chat or a
   * conversation belonging to another space inside the currently active space's
   * Dockview grid.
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
        console.warn('[layout] refusing to open conversation in wrong space', {
          conversationId,
          expectedSpaceId,
          shownSpaceId: shownSpaceId.value,
          activeGridSpaceId: activeSpace
        })
        return false
      }
    }
    const chat = useChatStore()
    const inShownSpaceList = chat.conversations.some((c) => c.id === conversationId)
    if (chat.inHub(conversationId) && !inShownSpaceList) {
      console.warn('[layout] refusing to open hub conversation in space grid', {
        conversationId,
        activeGridSpaceId: activeSpace
      })
      return false
    }
    const ownerSpace = chat.spaceOfConversation(conversationId)
    if (ownerSpace && activeSpace && ownerSpace !== activeSpace) {
      console.warn('[layout] refusing to open conversation owned by another space', {
        conversationId,
        ownerSpace,
        activeGridSpaceId: activeSpace
      })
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
      const listed = await window.api.popoutList().catch(() => [] as string[])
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
      // Replacing the only chat leaves it: unapplied worktree changes get a
      // prompt first (WS24-13). Staying keeps the current chat in place.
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
    // A reference panel sitting in an edge rail (or a floating/popped-out
    // group) is not a valid split anchor: the branch below only fires for a
    // genuine main-grid reference, otherwise this falls through to the same
    // main-grid branches used when there is no reference at all.
    const reference = opts?.referenceId ? api.getPanel(opts.referenceId) : undefined
    let position: Parameters<typeof api.addPanel>[0]['position']
    // Which branch placed the panel — carried on the `chat-zone` trace below.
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
        // Zone already occupied by a different conversation — resolve via
        // ladder (rung 0 co-docks with same-group siblings; otherwise splits).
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
    // Only a popped-out chat was open; the new docked one replaces it.
    if (singleChat) closeExtraChatPanels()
    return id
  }

  /**
   * Chat Mode sidebar select: open `chat:<convId>` as the chat-zone occupant
   * and close the previous occupant. If the conversation is already mounted
   * (docked or popped out), focus/raise it instead of duplicating.
   */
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
      const listed = await window.api.popoutList().catch(() => [] as string[])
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

  /**
   * Bring a docked panel into `groupId` and focus it (panel picker D5). Already
   * in that group → just focus. Moving the last panel out of an edge group
   * drops the emptied rail, as `unpinFromEdge` does.
   */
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
      const ts = useTerminalStore()
      ts.openTab({
        // New terminals open in the active repo (WS19-14), staying pending until
        // first use so their cwd is retargetable, then pin it.
        cwd: ts.resolveNewTerminalCwd(),
        groupId: id,
        pending: true
      })
    }
    return id
  }

  /**
   * Find an already-mounted panel matching `panelId`: exact id first, then —
   * for non-entity ids (base kinds like `'wiki'` / `'terminal'` or stale
   * numbered ids like `'wiki-2'`) — any mounted panel of the same kind,
   * preferring the active panel, then most-recently-used (`panelMru`), then
   * the first mounted instance. Entity ids (`chat:<conv>`, `widget:<id>`,
   * `kanbanCard:<task>`) never cross-match another entity.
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

  /** Activate the next (1) or previous (-1) tab in the active group, wrapping. */
  function cycleTab(step: 1 | -1): void {
    const group = dockviewApi.value?.activeGroup
    if (!group || group.panels.length < 2 || !group.activePanel) return
    const count = group.panels.length
    const idx = group.panels.indexOf(group.activePanel)
    group.panels[(idx + step + count) % count].api.setActive()
  }

  /**
   * Groups eligible for keyboard group cycling: non-empty and visible in this
   * window (skipping popouts and collapsed/missing edge rails).
   */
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
   * Move to the next (1) or previous (-1) visible group, wrapping around.
   * Avoids Dockview's `moveToNext`/`moveToPrevious`, whose `getGridLocation`
   * walks DOM ancestors looking for `.dv-grid-view` and throws a `parentElement`
   * TypeError whenever the active group is an edge rail, floating, or detached.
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

  /**
   * Add a catalog panel that is not open yet: into its preset rail when
   * `railHomeFor` claims it, else through the `resolvePosition` ladder. The one
   * add path behind togglePanel, ensurePanel and revealPanel; `inactive` keeps
   * the add from taking the active group (agent-driven reveals).
   */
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
   * Show the panel that renders one store-backed instance (an Editor or Wiki
   * instance id), mounting it under that exact id when it is gone. Unlike
   * {@link ensurePanel} it never substitutes another panel of the same kind:
   * the instance's tabs live in its store under this id, so showing a sibling
   * (`wiki-2` for `wiki`) left the file just opened in a tab nothing rendered.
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
   * Show a panel's tab in its group (adding the panel if needed) without
   * activating the group or moving keyboard focus — for agent-driven reveals
   * (WS18-7 D6) that must not pull the user out of chat. A popped-out panel is
   * left where it is.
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
    // Belt and braces: if anything above moved DOM focus, hand it back.
    if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true })
  }

  /** Ids of every open panel, docked or popped out. */
  function openPanelIds(): string[] {
    return [...(dockviewApi.value?.panels.map((p) => p.id) ?? []), ...poppedOutPanels.value]
  }

  function isPanelOpen(panelId: string): boolean {
    const api = dockviewApi.value
    if (!api) return false
    return !!findMountedPanel(api, panelId)
  }

  /**
   * Open (or focus, if already docked) the panel surface of a widget, served by
   * the single generic `widgetPanel` component (WS3-5). Its first panel is
   * `widget:<id>` (WS3-4). A `singleton: false` widget (W7) opens a further
   * `widget:<id>:<n>` when `newInstance` is set and its first panel is already
   * docked; `params` ride in the panel's Dockview params, so the layout
   * snapshot keeps them. No-op for a widget that isn't registered or doesn't
   * offer a panel surface. `beside` names a panel to open next to when that
   * panel sits in the main grid; otherwise the usual ladder places it. Returns the
   * panel id, or ''.
   */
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
      // Keep the content in the document while another tab is showing: the
      // default renderer detaches it, which unloads the widget's iframe.
      renderer: 'always',
      position:
        beside && isMainGridGroup(beside)
          ? { referenceGroup: beside, direction: 'right' }
          : resolvePosition(api, cfg?.defaultSlot ?? 'right')
    })
    // Generic `widget` metadata carries a baseline minWidth; a manifest may
    // tighten it per widget.
    applyPanelConstraints(api, id)
    if (cfg?.minWidth || cfg?.minHeight) {
      api.getPanel(id)?.group.api.setConstraints({
        ...(cfg.minWidth ? { minimumWidth: cfg.minWidth } : {}),
        ...(cfg.minHeight ? { minimumHeight: cfg.minHeight } : {})
      })
    }
    return id
  }

  /**
   * Open (or focus, if already docked) a Kanban card as its own native Dockview
   * main-grid tab (`kanbanCard:<taskId>`, WS51-4). Always resolves through the
   * `resolvePosition` ladder so programmatic opens stay off the edge rails.
   */
  function openKanbanCardPanel(taskId: string, title?: string): string {
    const api = dockviewApi.value
    if (!api || !taskId) return ''
    const id = kanbanCardPanelId(taskId)
    if (!guardPanel(id)) return ''
    const existing = api.getPanel(id)
    if (existing) {
      if (title && existing.title !== title) existing.api.setTitle?.(title)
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

  /**
   * Open (or focus, if already docked) a dynamic timer panel (WellbeingPanel's
   * pop-to-panel button). Ids are `timer-<timerId>` with no corresponding
   * `PANEL_METADATA` kind, so nothing gates availability. `applyPanelConstraints`
   * is still called for parity with every other panel-adding function here —
   * it no-ops until a timer kind ever gets real metadata.
   */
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
    // A new edge group takes the `layout.edgeAutoHide` default; pinning into an
    // existing one keeps whatever auto-hide state that edge already has.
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
      // Straight into the rail: a bare add would mount it in the active group
      // first (possibly the chat zone) and fire add/remove events there.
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
   * Persist the current dock to the active mode's v3 snapshot.
   *
   * Never persist a panel-less grid. The debounced auto-save (see PanelHost's
   * onDidLayoutChange) also fires on the transient empty state in the middle of
   * a rebuild — `api.clear()` momentarily empties the dock before the new tree
   * is added. Saving that snapshot creates a sticky blank workspace that every
   * subsequent restore faithfully reproduces. Chat Mode always has a zone
   * occupant; Editor Mode may have zero chat panels but still has other panels
   * after a seed. Zero panels is only ever a mid-flight artefact — skip it.
   *
   * During a mode flip, the debounced path no-ops (`layoutFlipInProgress`);
   * the flip transaction writes via {@link persistLayoutNow}.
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

  /** Open the space's chat, or a new one. Reports its own failures, so callers may `void` it. */
  async function launchConversation(): Promise<void> {
    const chat = useChatStore()
    try {
      const convId =
        chat.spaceConversationId ??
        chat.sortedConversations[0]?.id ??
        (await chat.createConversation())
      await openConversationPanel(convId)
    } catch (error) {
      notifyError({ title: "Couldn't open the chat", error })
    }
  }

  // ── Popout windows ─────────────────────────────────────────────────────

  const poppedOutPanels = ref(new Set<string>())

  async function closeAllPopouts(): Promise<void> {
    if (poppedOutPanels.value.size === 0) return
    poppedOutPanels.value.clear()
    await window.api.popoutCloseAll()
  }

  /**
   * Dock every popped-out panel back into the live layout so an outgoing
   * snapshot cannot lose them. External window bounds are not preserved.
   */
  async function dockBackAllPopouts(): Promise<void> {
    const listed = await window.api.popoutList().catch(() => [] as string[])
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
      console.warn('[layout:popout] could not close popped-out windows after docking back', err)
    })
  }

  /**
   * Flip Chat Mode ↔ Editor Mode. Saves the outgoing snapshot first; a failed
   * write cancels the flip. Defers while a Dockview drag is in flight. Refuses
   * Editor Mode when `layout.allowEditorMode` is off.
   */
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
      result = await window.api.popoutCreate(panelId, bounds, panelParams)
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

  // ── layout-role / capability queries (for header + tab chrome) ────────────
  // Thin store wrappers over the module helpers so components can ask about the
  // live dockview without reaching for the api or replicating role detection.

  /** True when `groupId` is the group currently holding the chat-zone role. */
  function isChatZoneGroup(groupId: string): boolean {
    const api = dockviewApi.value
    if (!api) return false
    const zone = chatZoneGroup(api)
    return !!zone && zone.api.id === groupId
  }

  // ── Panel picker (keyboard) ─────────────────────────────────────────────
  // A shortcut can't reach into a specific group's PanelTabAdd popover, so it
  // bumps this nonce carrying the target group id; the matching "+" opens.
  const panelPickerRequest = ref<{ groupId: string | null; nonce: number }>({
    groupId: null,
    nonce: 0
  })
  /** Last active group that could host the picker — the chat-zone fallback. */
  let lastStandardGroupId: string | null = null

  /** A group whose "+" is mounted and reachable: not the chat zone, not popped out. */
  function isPickerGroup(api: DockviewApi, group: DockviewGroupPanel): boolean {
    return (
      group !== chatZoneGroup(api) && !group.header.hidden && group.api.location.type !== 'popout'
    )
  }

  /** PanelHost feeds `onDidActiveGroupChange` here. */
  function noteActiveGroup(group: DockviewGroupPanel | undefined): void {
    const api = dockviewApi.value
    if (api && group && isPickerGroup(api, group)) lastStandardGroupId = group.api.id
  }

  /**
   * Open the add-panel picker on `groupId`, or on the resolved target: the
   * active group if standard, else the last active standard group, else the
   * first standard group. Toasts when no group can host it.
   */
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

  /** Capability policy for a panel in the live dockview (open panels otherwise). */
  function capabilitiesFor(panelId: string): PanelCapabilities {
    const api = dockviewApi.value
    if (!api) return withHostingLimits(panelCapabilities('standard', workspaceMode.value), panelId)
    return panelCapabilitiesFor(api, panelId)
  }

  // ── grids + space lifecycle ─────────────────────────────────────────────────
  // Each warm space has its own grid (WS35-12). The store's mode, saved state,
  // auto-hide edges and MRU are the shown grid's; a grid's are stashed when its
  // space is left and put back when it is shown.
  //
  // On leave: snapshot the *outgoing* space's layout under its key
  // (`currentProject` is still the outgoing one during emitLeave), stash its
  // state, close its popouts, then hide and freeze its grid. On show: load the
  // *incoming* space's mode and saved state, then show its warm grid, or wait
  // for its new `PanelHost` to attach and restore from the saved state. The
  // initial launch is driven by hydrate() + the grid's attach, guarded by
  // `hydrated`.
  const modeBySpace = new Map<SpaceId, WorkspaceMode>()
  const autoHideBySpace = new Map<SpaceId, Set<EdgeGroupPosition>>()
  const mruBySpace = new Map<SpaceId, string[]>()
  /** The space whose mode and saved state the store holds: the one its grid restores into. */
  let layoutSpaceId: SpaceId | null = null

  /** Callers of `whenGridRestored`, by space, until its grid is up. */
  const restoredWaiters = new Map<SpaceId, Array<() => void>>()

  function settleRestored(spaceId: SpaceId): void {
    restoredWaiters.get(spaceId)?.forEach((resolve) => resolve())
    restoredWaiters.delete(spaceId)
  }

  /** The space's grid is mounted (warm): showing it is a show, not a rebuild. */
  function hasGrid(spaceId: SpaceId): boolean {
    return gridSlots.has(spaceId)
  }

  /** The space that owns the currently active `dockviewApi`, if known. */
  function activeGridSpaceId(): SpaceId | null {
    const api = dockviewApi.value
    if (!api) return null
    for (const [spaceId, slot] of gridSlots) {
      if (slot.api === api) return spaceId
    }
    return layoutSpaceId ?? shownSpaceId.value
  }

  /** True when `spaceId`'s grid is attached, active, and finished restoring. */
  function isGridActive(spaceId: SpaceId): boolean {
    const slot = gridSlots.get(spaceId)
    return !!slot && slot.restored && !slot.restoring && dockviewApi.value === slot.api
  }

  /**
   * Resolves once `spaceId`'s grid is the shown one and its layout is restored.
   * A cold return mounts the grid first, so this waits for it to attach too.
   * Never rejects; the cold-return veil caps its own wait.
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

  /** Point the store at a grid's API and bring the grid up. */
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
        // Left before it settled: restore again when it is shown next.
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
   * PanelHost's Dockview is ready. The shown space's grid comes up now; one
   * that mounted ahead of the store's show (the lifecycle runs its callbacks
   * in turn) comes up from the show.
   */
  function attachGrid(grid: SpaceGrid, api: DockviewApi, host: HTMLElement | null): void {
    const slot: GridSlot = { grid, api, host, restored: false, restoring: false, thaw: null }
    gridSlots.set(grid.spaceId, slot)
    if (hydrated && grid.spaceId === layoutSpaceId) activateGrid(slot)
  }

  /** PanelHost is unmounting: its space was evicted from the warm set, or closed. */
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
    loadSavedStateForProject(projectPath)
    panelMru.value = mruBySpace.get(next) ?? []
    if (slot) activateGrid(slot)
  })
  lifecycle.onSpaceClose((spaceId) => {
    modeBySpace.delete(spaceId)
    autoHideBySpace.delete(spaceId)
    mruBySpace.delete(spaceId)
    forgetShown(spaceId)
    settleRestored(spaceId) // nothing left to wait for
  })

  // ── Requests from stores below layout (WS47-6) ────────────────────────
  onAppEvent('layout:open-panel', ({ panelId }) => ensurePanel(panelId))
  // Deleting the chat zone's own conversation closes its panel, which is the
  // one layout event that can hand the zone role (history sidebar) to another
  // group — see chatZoneTrace.ts. Record the delete before anything moves.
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

  /**
   * After a delete: keep the chat zone filled, then close the deleted chat's
   * mounted view without stopping its stream. A popped-out window is closed
   * too. Repair-on-restore already prunes snapshots whose conversation no
   * longer exists.
   */
  async function releaseDeletedConversation(convId: string): Promise<void> {
    // The chat zone must never empty: closing its only chat drops the group and
    // the zone role (history sidebar) lands on another one. Put the replacement
    // in first; that swap also removes the deleted chat's panel. An open chat is
    // never taken over, so with every other conversation open this is a new one.
    if (chatZoneConvId.value === convId) {
      const next = unmountedConversationId() ?? (await useChatStore().createConversation())
      await replaceChatZoneConversation(next)
    }
    const id = chatPanelId(convId)
    if (isPoppedOut(id)) {
      window.api.popoutClose(id).catch((err: unknown) => {
        console.warn('[chat:delete] could not close the popped-out chat window', err, { id })
      })
      handlePopoutClosed(id)
    }
    dockviewApi.value?.getPanel(id)?.api.close()
  }

  // The module-level globals, for code outside this file (WS47-6). Only the
  // store and its pure helpers write them; components read these getters.
  /** Set by PanelHost while a Dockview drag runs; native views hide meanwhile. */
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
    activeChatConversationId,
    setActivePanel,
    panelMru,
    forgetPanel,
    isBuiltInPreset,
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
    buildDefaultLayout,
    applyPreset,
    applyCustomPreset,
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
