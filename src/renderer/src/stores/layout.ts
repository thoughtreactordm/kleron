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
import {
  PANEL_METADATA,
  panelCapabilities,
  type PanelSlot,
  type WorkspaceMode,
  type LayoutRole,
  type PanelCapabilities
} from '@shared/panels'
import { panelKind, parsePanelId, chatPanelId } from '@shared/panelId'
import { useChatStore } from './chat'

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

// ── Workspace mode ────────────────────────────────────────────────────────
// The active workspace mode. Kept as a module-level ref alongside the other
// layout-global refs above so the pure placement/topology helpers (which are
// not store methods) can read it. WS17-2 only ever holds 'chat'; the mode
// toggle and dual-layout persistence that make it change land in WS17-4.
export const workspaceMode = ref<WorkspaceMode>('chat')

// The runtime id of the Chat Mode chat panel. Canonical conversation panels
// are `chat:<conversationId>` (WS17-3). `CHAT_PANEL_ID` remains only as the
// legacy/compat fallback `resolveSeed` emits when no conversation exists yet
// — `repairChatPanels` immediately migrates that bare id.
const CHAT_PANEL_ID = 'chat'

// Topology seed token for "the current conversation". `toAgentTopology` keys off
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

/**
 * The group holding the protected `chat-zone` role, or undefined.
 *
 * Chat privilege belongs to the role, not to the id `'chat'`: in Chat Mode the
 * zone is the group whose occupant is a chat-kind panel. Agent Mode has no chat
 * zone, so this is always undefined there.
 */
export function chatZoneGroup(api: DockviewApi): DockviewGroupPanel | undefined {
  if (workspaceMode.value !== 'chat') return undefined
  for (const panel of api.panels) {
    if (panelKind(panel.id) === 'chat') return panel.group
  }
  return undefined
}

/** Layout role of a panel by id — `chat-zone` only for the zone occupant. */
export function roleForPanel(api: DockviewApi, panelId: string): LayoutRole {
  const panel = api.getPanel(panelId)
  const zone = chatZoneGroup(api)
  return panel && zone && panel.group === zone ? 'chat-zone' : 'standard'
}

/** Capability policy for a panel, derived from its role and the current mode. */
export function panelCapabilitiesFor(api: DockviewApi, panelId: string): PanelCapabilities {
  return panelCapabilities(roleForPanel(api, panelId), workspaceMode.value)
}

/** Hide the chat-zone group's header so its occupant reads as a fixed zone. */
function lockChatZone(api: DockviewApi): void {
  const group = chatZoneGroup(api)
  if (group) group.header.hidden = true
}

function isEdgeGroup(group: DockviewGroupPanel): boolean {
  return group.api.location.type === 'edge'
}

function directionForSlot(slot: PanelSlot): Direction {
  return slot === 'left' ? 'left' : slot === 'bottom' ? 'below' : 'right'
}

/**
 * Translate a panel's defaultSlot into a concrete Dockview position.
 *
 * The fallback ladder (spec §4) — the intended default, not a frozen algorithm;
 * what matters is that it terminates in a valid placement that never stacks into
 * the protected zone and never depends on a specific main-grid anchor:
 *
 *   1. reuse a non-protected group already serving the slot (tab into it);
 *   2. otherwise split from the active non-edge group;
 *   3. otherwise split from the first non-edge group;
 *   4. with no main-grid group at all, add without a position (becomes root).
 *
 * Steps 2–3 split *adjacent to* their reference group, so splitting from the
 * chat zone yields a neighbour beside it — it never re-enters the zone.
 */
export function resolvePosition(
  api: DockviewApi,
  slot: PanelSlot
): AddPanelPositionOptions | undefined {
  const zone = chatZoneGroup(api)

  // 1. reuse a non-protected group already serving this slot
  if (slot !== 'center') {
    for (const group of api.groups) {
      if (group === zone) continue
      const serves = group.panels.some((p) => PANEL_METADATA[panelKind(p.id)]?.defaultSlot === slot)
      if (serves) return { referenceGroup: group, direction: 'within' }
    }
  }

  // 2. split from the active non-edge group
  const active = api.activeGroup
  if (active && !isEdgeGroup(active)) {
    return { referenceGroup: active, direction: directionForSlot(slot) }
  }

  // 3. split from the first non-edge group
  const first = api.groups.find((g) => !isEdgeGroup(g))
  if (first) {
    return { referenceGroup: first, direction: directionForSlot(slot) }
  }

  // 4. no main-grid group — add unpositioned; Dockview makes it the root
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
// `CHAT_SEED`; Agent Mode topologies are *derived* from these by
// `toAgentTopology`, never hand-authored per preset.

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
 * Derive the Agent Mode variant of a Chat Mode topology (spec §3): drop the
 * `currentConversation` (chat zone) group, promote the first remaining group to
 * root, re-anchor any group that referenced the dropped anchor onto the new
 * root, and leave edge rails untouched. One function, not N hand-maintained
 * topologies. A chat-only preset (nothing to promote) derives to edges only.
 */
export function toAgentTopology(chat: PresetTopology): PresetTopology {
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

/** Last-focused or most-recent conversation id, or null when none exist yet. */
function peekChatZoneConvId(): string | null {
  const chat = useChatStore()
  return chat.currentConversationId ?? chat.sortedConversations[0]?.id ?? null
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

function addEdgePlacement(api: DockviewApi, edge: EdgePlacement): void {
  const edgeApi = api.addEdgeGroup(edge.position, {
    id: `edge-${edge.position}`,
    initialSize: edge.position === 'bottom' ? 240 : 280,
    minimumSize: 120,
    collapsedSize: 38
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
      inactive: i > 0
    })
  })
  if (edge.collapsed) edgeApi.collapse()
}

/**
 * Build a topology onto a cleared Dockview. The root grid group is added first,
 * then the edge rails, then the remaining grid groups — the order the imperative
 * builders used, so a Chat Mode preset restores identically and the last panel
 * added (a grid group) stays the active one.
 */
function buildTopology(api: DockviewApi, topology: PresetTopology, mode: WorkspaceMode): void {
  api.clear()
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
  const active = workspaceMode.value === 'agent' ? toAgentTopology(topology) : topology
  buildTopology(api, active, workspaceMode.value)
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
export async function repairChatPanels(api: DockviewApi): Promise<void> {
  const chat = useChatStore()
  if (chat.conversations.length === 0) await chat.loadConversations()

  let seedConvId = peekChatZoneConvId()
  if (!seedConvId) seedConvId = await chat.createConversation()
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
        api.removePanel(panel)
      } else {
        replaceLegacyPanel(api, panel.id, canonical, { conversationId: convId })
      }
      continue
    }

    if (!known.has(parsed.conversationId)) {
      console.warn('[layout] pruning chat panel for deleted conversation', panel.id)
      api.removePanel(panel)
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

  // Chat Mode must keep a zone occupant. If prune emptied it, re-seed.
  if (workspaceMode.value === 'chat' && !chatZoneGroup(api)) {
    const id = chatPanelId(seedConvId)
    if (!api.getPanel(id)) {
      api.addPanel({
        id,
        component: 'chatPanel',
        title: 'Chat',
        tabComponent: 'panelTab',
        params: { conversationId: seedConvId }
      })
    }
  }
}

// ── Store ─────────────────────────────────────────────────────────────────

export const useLayoutStore = defineStore('layout', () => {
  const activePreset = ref<string>(DEFAULT_PRESET)
  const savedState = ref<SerializedDockview | null>(null)
  /** Conversation id of the Chat Mode chat-zone occupant, or null. */
  const chatZoneConvId = ref<string | null>(null)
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
    return ids.some((id) => !PANEL_METADATA[panelKind(id)])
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
        // A snapshot that restores to an empty grid is a broken workspace, not a
        // valid layout — fall through to the default preset rather than present a
        // blank, un-interactable dock. (See the persistLayout floor below: an
        // empty grid should never have been saved, but restore defends anyway.)
        if (api.panels.length === 0) throw new Error('restored layout has no panels')
        void repairChatPanels(api).then(() => {
          lockChatZone(api)
          syncChatZoneConvId(api)
        })
        lockChatZone(api)
        applyAllConstraints(api)
        cleanupEmptyEdgeGroups(api)
        restoreAutoHideEdges(api)
        return
      } catch {
        // Corrupt/incompatible/empty snapshot — fall back to the default preset.
      }
    }
    buildDefaultLayout(api)
    void repairChatPanels(api).then(() => {
      lockChatZone(api)
      syncChatZoneConvId(api)
    })
    applyAllConstraints(api)
    cleanupEmptyEdgeGroups(api)
    restoreAutoHideEdges(api)
  }

  function buildDefaultLayout(api: DockviewApi): void {
    if (BUILT_IN_PRESETS.includes(activePreset.value as LayoutPresetName)) {
      buildPreset(api, activePreset.value as LayoutPresetName)
      return
    }
    // A named custom preset restores from its snapshot; anything else (including
    // a persisted-but-retired built-in name like the pre-rework 'Building') is
    // stale and would otherwise build an empty grid — fall back to the default.
    const settings = useSettingsStore()
    const customs = settings.get('layout.customLayouts') as Record<string, unknown>
    if (customs?.[activePreset.value]) {
      applyCustomPreset(activePreset.value)
    } else {
      buildPreset(api, DEFAULT_PRESET)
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
    await repairChatPanels(api)
    lockChatZone(api)
    syncChatZoneConvId(api)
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
      buildPreset(api, DEFAULT_PRESET)
      cleanupEmptyEdgeGroups(api)
      return
    }
    await closeAllPopouts()
    activePreset.value = name
    api.fromJSON(layout)
    await repairChatPanels(api)
    lockChatZone(api)
    syncChatZoneConvId(api)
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
      await applyPreset(DEFAULT_PRESET)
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

  function syncChatZoneConvId(api?: DockviewApi | null): void {
    const dv = api ?? dockviewApi.value
    if (!dv) {
      chatZoneConvId.value = null
      return
    }
    const zone = chatZoneGroup(dv)
    const occupant = zone?.activePanel ?? zone?.panels[0]
    chatZoneConvId.value = occupant ? (parsePanelId(occupant.id).conversationId ?? null) : null
  }

  /**
   * Open or focus the canonical chat panel for a conversation.
   *
   * If the panel is already docked, focus it. If it is popped out, raise that
   * window. Otherwise add `chat:<conversationId>` — into the empty chat zone
   * in Chat Mode, or as a standard neighbour when the zone is already occupied
   * (so "+ New Chat Panel" / "Open in new panel" never stack into the zone).
   */
  async function openConversationPanel(
    conversationId: string,
    opts?: {
      referenceId?: string
      referenceGroup?: DockviewGroupPanel
      direction?: Direction
      title?: string
    }
  ): Promise<string> {
    const api = dockviewApi.value
    const id = chatPanelId(conversationId)
    useChatStore().ensureConvState(conversationId)

    if (api?.getPanel(id)) {
      focusPanel(id)
      syncChatZoneConvId(api)
      return id
    }

    if (poppedOutPanels.value.has(id)) {
      const listed = await window.api.popoutList().catch(() => [] as string[])
      if (listed.includes(id)) {
        await window.api.popoutCreate(id)
        return id
      }
      poppedOutPanels.value.delete(id)
    }

    if (!api) return ''

    const meta = PANEL_METADATA.chat
    let position: Parameters<typeof api.addPanel>[0]['position']
    if (opts?.referenceGroup) {
      position = { referenceGroup: opts.referenceGroup, direction: opts.direction ?? 'right' }
    } else if (opts?.referenceId && api.getPanel(opts.referenceId)) {
      position = { referencePanel: opts.referenceId, direction: opts.direction ?? 'right' }
    } else if (workspaceMode.value === 'chat') {
      const zone = chatZoneGroup(api)
      if (zone && zone.panels.length > 0) {
        // Zone already occupied by a different conversation — place outside.
        position = resolvePosition(api, 'center')
      } else if (zone) {
        position = { referenceGroup: zone, direction: 'within' }
      } else {
        position = resolvePosition(api, meta.defaultSlot)
      }
    } else {
      position = resolvePosition(api, meta.defaultSlot)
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
    syncChatZoneConvId(api)
    return id
  }

  /**
   * Chat Mode sidebar select: open `chat:<convId>` as the chat-zone occupant
   * and close the previous occupant. If the conversation is already mounted
   * (docked or popped out), focus/raise it instead of duplicating.
   */
  async function replaceChatZoneConversation(conversationId: string): Promise<void> {
    const api = dockviewApi.value
    if (!api) return
    const id = chatPanelId(conversationId)
    useChatStore().ensureConvState(conversationId)

    const existing = api.getPanel(id)
    if (existing) {
      existing.api.setActive()
      syncChatZoneConvId(api)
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
    const previous = zone?.activePanel ?? zone?.panels[0]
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
    syncChatZoneConvId(api)
  }

  /**
   * Replace a mounted conversation's panel with another conversation in the
   * same group. Fresh Mode uses this so a send forks a new thread without
   * leaving a second panel behind. Chat-zone occupancy is preserved when
   * `from` is the zone occupant. If `to` is already mounted, focus it.
   */
  async function swapConversationPanel(fromConvId: string, toConvId: string): Promise<void> {
    if (fromConvId === toConvId) return
    const api = dockviewApi.value
    useChatStore().ensureConvState(toConvId)

    if (!api) {
      await openConversationPanel(toConvId)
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

    await openConversationPanel(
      toConvId,
      from?.group ? { referenceGroup: from.group, direction: 'within' } : undefined
    )
    if (from) api.removePanel(from)
    syncChatZoneConvId(api)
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
    if (!api || !panelCapabilitiesFor(api, panelId).pinnable) return

    const meta = PANEL_METADATA[panelKind(panelId)]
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
        component: panelKind(panelId) + 'Panel',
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

  function persistLayout(): void {
    const api = dockviewApi.value
    if (!api) return
    // Never persist a panel-less grid. The debounced auto-save (see PanelHost's
    // onDidLayoutChange) also fires on the transient empty state in the middle of
    // a rebuild — `api.clear()` momentarily empties the dock before the new tree
    // is added. Saving that snapshot creates a sticky blank workspace that every
    // subsequent restore faithfully reproduces (with no error, since an empty
    // grid isn't a failure). The workspace always has at least the chat zone in
    // Chat Mode, so zero panels is only ever a mid-flight artefact — skip it.
    if (api.panels.length === 0) return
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

    const kind = panelKind(panelId)
    const meta = PANEL_METADATA[kind]
    if (!meta) return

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

  /** Capability policy for a panel in the live dockview (open panels otherwise). */
  function capabilitiesFor(panelId: string): PanelCapabilities {
    const api = dockviewApi.value
    if (!api) return panelCapabilities('standard', workspaceMode.value)
    return panelCapabilitiesFor(api, panelId)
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
    chatZoneConvId,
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
    openConversationPanel,
    replaceChatZoneConversation,
    swapConversationPanel,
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
    isPoppedOut,
    isChatZoneGroup,
    capabilitiesFor,
    syncChatZoneConvId,
    repairChatPanels: async (api?: DockviewApi): Promise<void> => {
      const dv = api ?? dockviewApi.value
      if (!dv) return
      await repairChatPanels(dv)
      lockChatZone(dv)
      syncChatZoneConvId(dv)
    }
  }
})
