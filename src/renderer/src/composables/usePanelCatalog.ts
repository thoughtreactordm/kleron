import { notifyError } from '@renderer/utils/notifyError'
import { computed, ref, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue'
import type { DockviewGroupPanel, IDockviewPanel } from 'dockview-core'
import { PANEL_METADATA } from '@shared/panels'
import type { ShortcutAction } from '@shared/shortcuts'
import { widgetHasPanelSurface, widgetIsMultiInstance, type WidgetManifest } from '@shared/widgets'
import { panelKind, widgetInstancePanelId, widgetPanelId } from '@shared/panelId'
import type { DynamicTimerConfig } from '@shared/wellbeing'
import { useSettingsStore } from '@renderer/stores/settings'
import { dockviewApi, panelCapabilitiesFor, useLayoutStore } from '@renderer/stores/layout'
import { useWidgetStore } from '@renderer/stores/widgets'
import { useChatStore } from '@renderer/stores/chat'
import { useShortcuts } from './useShortcuts'

// ---------------------------------------------------------------------------
// Panel catalog — the categorized, ordered, numbered list behind the "+"
// add-panel picker (spec-panel-picker § Taxonomy, D2–D6, D9).
//
// `buildPanelCatalog` is pure (no stores, no Dockview) so ordering, numbering
// and open-state logic are unit-testable; `usePanelCatalog` feeds it live state
// and owns the spawn functions.
// ---------------------------------------------------------------------------

export type PanelCatalogKind = 'editor' | 'panel' | 'widget'

/** `here` = docked in this group, `open` = docked in another group. */
export type PanelOpenState = 'closed' | 'open' | 'here'

export interface PanelCatalogEntry {
  /** Base kind id for editors, the concrete panel id for panels and widgets. */
  id: string
  kind: PanelCatalogKind
  label: string
  icon: string
  keywords: string[]
  openState: PanelOpenState
  /** Resolved binding of the entry's existing toggle/new shortcut (D10). */
  shortcut?: string
  /** 1–9 quick-pick number, across group boundaries (D6). */
  number?: number
  spawn: () => void
}

/**
 * Fixed Editors order (D3). Explicit rather than `PANEL_METADATA` key order so
 * 1–6 never drift when metadata is edited. Multi-instance kinds missing here
 * are appended after these.
 */
export const EDITOR_ORDER = ['chat', 'terminal', 'editor', 'wiki', 'artifact', 'media'] as const

/**
 * Existing bindings surfaced in the trailing slot. Only actions that do what
 * selecting the entry does — `editor.toggle` shows/hides the editor, it doesn't
 * spawn one, so the "New Editor" entry carries no shortcut.
 */
const ENTRY_SHORTCUTS: Record<string, ShortcutAction> = {
  terminal: 'terminal.newPanel',
  checks: 'checks.toggle',
  explorer: 'fileExplorer.toggle',
  agents: 'agents.toggle',
  git: 'git.toggle',
  history: 'history.toggle',
  prose: 'prose.toggle',
  preview: 'preview.toggle',
  insights: 'insights.toggle',
  settings: 'settings.toggle'
}

const MAX_NUMBERED = 9

export interface CatalogTimer {
  id: string
  name: string
}

export interface CatalogWidget {
  id: string
  title: string
  icon: string
}

/**
 * Widgets eligible for the catalog: those with a panel surface. Seeded per
 * widget, not from the generic PANEL_METADATA.widget kind — see
 * panel-widgets-api-design Q2.
 */
export function panelSurfaceWidgets(widgets: Array<{ manifest: WidgetManifest }>): CatalogWidget[] {
  return widgets
    .filter((w) => widgetHasPanelSurface(w.manifest))
    .map((w) => ({
      id: w.manifest.id,
      title: w.manifest.panel?.title ?? w.manifest.name,
      icon: w.manifest.icon
    }))
}

/** What selecting an entry does, by entry type. */
export interface CatalogSpawners {
  instance: (baseId: string) => void
  panel: (panelId: string) => void
  timer: (timerId: string, name: string) => void
  widget: (widgetId: string, title: string) => void
}

export interface PanelCatalogInput {
  /** Group the picker was opened on. */
  groupId: string
  /** Group a panel is docked in, or undefined when not docked. */
  groupOf: (panelId: string) => string | undefined
  /** Enabled wellbeing dynamic timers (already filtered). */
  timers: CatalogTimer[]
  /** Enabled widgets with a panel surface (already filtered). */
  widgets: CatalogWidget[]
  /** Resolve a shortcut action to its binding; '' when unbound. */
  resolveShortcut: (action: ShortcutAction) => string
  /** Whether a panel kind may be opened (WS24-2); defaults to all. */
  isAvailable?: (panelId: string) => boolean
  spawners: CatalogSpawners
}

export function buildPanelCatalog(input: PanelCatalogInput): PanelCatalogEntry[] {
  const { groupId, groupOf, resolveShortcut, spawners } = input

  const openState = (panelId: string): PanelOpenState => {
    const g = groupOf(panelId)
    if (g === undefined) return 'closed'
    return g === groupId ? 'here' : 'open'
  }
  const shortcutFor = (id: string): string | undefined => {
    const action = ENTRY_SHORTCUTS[id]
    return (action && resolveShortcut(action)) || undefined
  }

  const available = input.isAvailable ?? ((): boolean => true)
  const metas = Object.values(PANEL_METADATA).filter((m) => !m.internal && available(m.id))
  const rank = (id: string): number => {
    const i = (EDITOR_ORDER as readonly string[]).indexOf(id)
    return i === -1 ? EDITOR_ORDER.length : i
  }

  // Editors — every multi-instance kind; selecting always spawns a new instance.
  // Sort is stable, so unlisted kinds keep metadata order after EDITOR_ORDER.
  const editors: PanelCatalogEntry[] = metas
    .filter((m) => m.multiInstance)
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((m) => ({
      id: m.id,
      kind: 'editor',
      label: `New ${m.title}`,
      icon: m.icon,
      keywords: m.keywords ?? [],
      openState: 'closed',
      shortcut: shortcutFor(m.id),
      spawn: () => spawners.instance(m.id)
    }))

  // Panels — single-instance kinds in metadata order, then timers so they never
  // shift built-in numbers. Docked entries stay listed (D5) for stable positions.
  const panels: PanelCatalogEntry[] = [
    ...metas
      .filter((m) => !m.multiInstance)
      .map<PanelCatalogEntry>((m) => ({
        id: m.id,
        kind: 'panel',
        label: m.title,
        icon: m.icon,
        keywords: m.keywords ?? [],
        openState: openState(m.id),
        shortcut: shortcutFor(m.id),
        spawn: () => spawners.panel(m.id)
      })),
    ...(available('wellbeing') ? input.timers : []).map<PanelCatalogEntry>((t) => ({
      id: `timer-${t.id}`,
      kind: 'panel',
      label: t.name,
      icon: 'i-tabler-stopwatch',
      keywords: ['timer', 'wellbeing'],
      openState: openState(`timer-${t.id}`),
      spawn: () => spawners.timer(t.id, t.name)
    }))
  ]

  const widgets: PanelCatalogEntry[] = (available('widget') ? input.widgets : []).map((w) => ({
    id: widgetPanelId(w.id),
    kind: 'widget',
    label: w.title,
    icon: w.icon,
    keywords: [],
    openState: openState(widgetPanelId(w.id)),
    spawn: () => spawners.widget(w.id, w.title)
  }))

  return [...editors, ...panels, ...widgets].map((entry, i) =>
    i < MAX_NUMBERED ? { ...entry, number: i + 1 } : entry
  )
}

// ---------------------------------------------------------------------------
// "Move here" — live instances docked elsewhere (D13)
// ---------------------------------------------------------------------------

/** A docked panel as seen by the "Move here" section. */
export interface MovablePanel {
  id: string
  /** Live tab title (`panel.api.title`). */
  title: string
  groupId: string
  /** Where it lives now: "Left edge", "with auth.ts", … */
  source: string
  /** `panelCapabilities(role, mode).movable`. */
  movable: boolean
  poppedOut: boolean
}

export interface MovableEntry {
  id: string
  label: string
  icon: string
  source: string
  spawn: () => void
}

export interface MovableInput {
  groupId: string
  panels: MovablePanel[]
  /** Most-recently-active panel ids, newest first. */
  mru: string[]
  move: (panelId: string) => void
}

/**
 * Multi-instance panels docked in other groups, MRU-first. Singletons, widgets
 * and timers are left out — their D5 `Open` rows already bring them here.
 * Never numbered, so it can't shift 1–9 (D6).
 */
export function buildMovableEntries(input: MovableInput): MovableEntry[] {
  const rank = (id: string): number => {
    const i = input.mru.indexOf(id)
    return i === -1 ? input.mru.length : i
  }
  return input.panels
    .filter((p) => {
      const meta = PANEL_METADATA[panelKind(p.id)]
      return (
        !!meta?.multiInstance &&
        !meta.internal &&
        p.groupId !== input.groupId &&
        p.movable &&
        !p.poppedOut
      )
    })
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((p) => ({
      id: p.id,
      label: p.title,
      icon: PANEL_METADATA[panelKind(p.id)].icon,
      source: p.source,
      spawn: () => input.move(p.id)
    }))
}

// ---------------------------------------------------------------------------
// Live composable
// ---------------------------------------------------------------------------

interface CatalogPanel {
  id: string
  group?: { id: string }
}

export interface CatalogContainerApi {
  panels: CatalogPanel[]
  addPanel: (options: Record<string, unknown>) => void
  getPanel?: (id: string) => CatalogPanel | undefined
}

const EDGE_LABELS: Record<string, string> = {
  left: 'Left edge',
  right: 'Right edge',
  top: 'Top edge',
  bottom: 'Bottom edge'
}

/** Where a docked panel lives now: its edge side, else "with <front tab>". */
function sourceLabel(panel: IDockviewPanel): string {
  const group = panel.group
  const location = group?.api.location
  if (location?.type === 'edge') return EDGE_LABELS[location.position] ?? 'Edge'
  const front =
    group?.activePanel && group.activePanel !== panel
      ? group.activePanel
      : group?.panels.find((p) => p !== panel)
  return front ? `with ${front.api.title ?? front.id}` : 'alone'
}

export interface PanelCatalog {
  entries: ComputedRef<PanelCatalogEntry[]>
  /** "Move here" rows (D13) — separate so they never take a 1–9 number. */
  movable: ComputedRef<MovableEntry[]>
  /**
   * Re-read open state. Dockview's panel list isn't reactive, so call this when
   * the picker opens — otherwise `Open` badges reflect the last read.
   */
  refresh: () => void
}

export function usePanelCatalog(
  containerApi: MaybeRefOrGetter<CatalogContainerApi | undefined>,
  groupId: MaybeRefOrGetter<string>
): PanelCatalog {
  const settingsStore = useSettingsStore()
  const layout = useLayoutStore()
  const widgetStore = useWidgetStore()
  const { resolve } = useShortcuts()
  const version = ref(0)

  const findPanel = (panelId: string): CatalogPanel | undefined => {
    const api = toValue(containerApi)
    return api?.getPanel?.(panelId) ?? api?.panels.find((p) => p.id === panelId)
  }

  /** New tabs land inside the group the picker was opened on (D8). */
  const here = (): { referenceGroup: DockviewGroupPanel; direction: 'within' } | undefined => {
    const id = toValue(groupId)
    const group = dockviewApi.value?.groups.find((g) => g.id === id)
    return group && { referenceGroup: group, direction: 'within' }
  }

  /** Move the panel here if docked (D5), else add it as a tab in this group. */
  function openHere(
    panelId: string,
    options: { component: string; title: string; params?: Record<string, unknown> }
  ): void {
    const api = toValue(containerApi)
    if (!api) return
    if (findPanel(panelId)) {
      layout.movePanelToGroup(panelId, toValue(groupId))
      return
    }
    const position = here()
    api.addPanel({
      id: panelId,
      tabComponent: 'panelTab',
      ...options,
      ...(position && { position })
    })
  }

  const spawners: CatalogSpawners = {
    instance(baseId) {
      const position = here()
      if (baseId === 'terminal') {
        layout.addTerminalGroupPanel({ ...position })
      } else if (baseId === 'chat') {
        useChatStore()
          .createConversation()
          .then((id) => layout.openConversationPanel(id, here()))
          .catch((error: unknown) => notifyError({ title: "Couldn't open a new chat", error }))
      } else {
        layout.addInstancePanel(baseId, { ...position })
      }
    },
    panel(panelId) {
      const meta = PANEL_METADATA[panelId]
      if (!meta) return
      openHere(panelId, { component: panelId + 'Panel', title: meta.title })
    },
    timer(timerId, name) {
      openHere(`timer-${timerId}`, {
        component: 'dynamicTimerPanel',
        title: name,
        params: { timerId }
      })
    },
    widget(widgetId, title) {
      // A `singleton: false` widget (W7) adds another instance here once its
      // first panel is docked; any other widget moves its one panel here.
      const manifest = widgetStore.widgets[widgetId]?.manifest
      let panelId = widgetPanelId(widgetId)
      if (manifest && widgetIsMultiInstance(manifest) && findPanel(panelId)) {
        let n = 2
        while (findPanel(widgetInstancePanelId(widgetId, n))) n++
        panelId = widgetInstancePanelId(widgetId, n)
      }
      openHere(panelId, {
        component: 'widgetPanel',
        title,
        params: { widgetId }
      })
    }
  }

  const timers = computed<CatalogTimer[]>(() => {
    if (!settingsStore.get('wellbeing.enabled')) return []
    const all = settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>
    return Object.entries(all)
      .filter(([, t]) => t.enabled)
      .map(([id, t]) => ({ id, name: t.name }))
  })

  const widgets = computed(() => panelSurfaceWidgets(widgetStore.activeWidgets))

  const entries = computed(() => {
    void version.value
    return buildPanelCatalog({
      groupId: toValue(groupId),
      groupOf: (id) => {
        const panel = findPanel(id)
        // A docked panel whose group is unknown still counts as open elsewhere.
        return panel ? (panel.group?.id ?? '') : undefined
      },
      timers: timers.value,
      widgets: widgets.value,
      resolveShortcut: resolve,
      // One-chat mode offers no "New Chat" panel (WS24-3).
      isAvailable: (id) =>
        layout.isPanelAvailable(id) && (id !== 'chat' || layout.multipleChatsAllowed),
      spawners
    })
  })

  const movable = computed(() => {
    void version.value
    const api = dockviewApi.value
    if (!api) return []
    return buildMovableEntries({
      groupId: toValue(groupId),
      panels: api.panels.map((panel) => ({
        id: panel.id,
        title: panel.api.title ?? panel.id,
        groupId: panel.group?.id ?? '',
        source: sourceLabel(panel),
        movable: panelCapabilitiesFor(api, panel.id).movable,
        poppedOut: layout.isPoppedOut(panel.id) || panel.group?.api.location.type === 'popout'
      })),
      mru: layout.panelMru,
      move: (panelId) => layout.movePanelToGroup(panelId, toValue(groupId))
    })
  })

  return {
    entries,
    movable,
    refresh: () => {
      version.value++
    }
  }
}
