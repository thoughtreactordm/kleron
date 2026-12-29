import type { Component } from 'vue'
import { panelKind } from './panelId'
import type { ExperienceMode } from './settings/modes'
import type { SettingsSchema } from './settings/types'

export type PanelSlot = 'left' | 'right' | 'bottom' | 'center'

// Chat's privilege comes from a layout role, not the panel id `'chat'` or a static `closeable` or
// `singleton` flag. A panel's capabilities derive from (role, mode) only: whether it occupies the
// protected chat zone and which workspace mode is active.

export type WorkspaceMode = 'chat' | 'editor'

/**
 * A group's layout role. `chat-zone` is the one protected role: in Chat Mode exactly one group
 * holds it, every other group is `standard`, and Editor Mode has no `chat-zone` group.
 */
export type LayoutRole = 'chat-zone' | 'standard'

export interface PanelCapabilities {
  closable: boolean
  movable: boolean
  pinnable: boolean
  poppable: boolean
  /** Whether foreign panels may be tab-stacked into this panel's group. */
  acceptsTabs: boolean
}

const LOCKED_CAPABILITIES: PanelCapabilities = {
  closable: false,
  movable: false,
  pinnable: false,
  poppable: false,
  acceptsTabs: false
}

const OPEN_CAPABILITIES: PanelCapabilities = {
  closable: true,
  movable: true,
  pinnable: true,
  poppable: true,
  acceptsTabs: true
}

/**
 * Derived purely from layout role and workspace mode, never from the panel id or a metadata flag.
 * In Chat Mode the chat zone's occupant can't be closed, moved, edge-pinned or popped out, and no
 * foreign panel may stack into its group.
 */
export function panelCapabilities(role: LayoutRole, mode: WorkspaceMode): PanelCapabilities {
  if (role === 'chat-zone' && mode === 'chat') return { ...LOCKED_CAPABILITIES }
  return { ...OPEN_CAPABILITIES }
}

export interface PanelDef {
  id: string
  title: string
  icon: string
  component: Component
  defaultSlot: PanelSlot
  singleton?: boolean
  closeable?: boolean
}

/** Metadata-only panel descriptor — no Vue component reference. Safe to import from shared. */
export interface PanelMeta {
  id: string
  title: string
  icon: string
  defaultSlot: PanelSlot
  singleton?: boolean
  closeable?: boolean
  multiInstance?: boolean
  minWidth?: number
  minHeight?: number
  /**
   * A generic host kind that exists only so its `<kind>:<subid>` panel ids stay legal for layout
   * restore, never a panel a user spawns or focuses. Excluded from the add-tab menu and focus
   * seeds. The `widget` kind uses it; its spawnable entries are seeded per enabled widget.
   */
  internal?: boolean
  /** Search aliases for the add-panel picker (matched alongside the title). */
  keywords?: string[]
  /**
   * The boolean setting that makes this panel available. Absent means always available. A panel
   * whose flag resolves false can't be opened, isn't offered anywhere, and is closed when the flag
   * flips off.
   */
  featureKey?: keyof SettingsSchema
  /**
   * Lowest experience mode the panel is on in by default — documentation, kept
   * honest by a test against `featureKey`'s metadata tier. `lite` with no
   * `featureKey` is the explicit always-available declaration.
   */
  minTier: ExperienceMode
}

export const PANEL_METADATA: Record<string, PanelMeta> = {
  chat: {
    id: 'chat',
    minTier: 'lite',
    title: 'Chat',
    icon: 'i-tabler-message',
    keywords: ['conversation', 'agent', 'message'],
    defaultSlot: 'center',
    singleton: true,
    closeable: false,
    multiInstance: true,
    minWidth: 320,
    minHeight: 200
  },
  explorer: {
    id: 'explorer',
    minTier: 'lite',
    title: 'Explorer',
    icon: 'i-tabler-binary-tree',
    keywords: ['files', 'tree', 'folder', 'sidebar'],
    defaultSlot: 'left',
    minWidth: 160
  },
  terminal: {
    id: 'terminal',
    featureKey: 'panels.enabled.terminal',
    minTier: 'nimble',
    title: 'Terminal',
    icon: 'i-tabler-terminal-2',
    keywords: ['shell', 'console', 'pty'],
    defaultSlot: 'bottom',
    multiInstance: true,
    minHeight: 100
  },
  agents: {
    id: 'agents',
    featureKey: 'panels.enabled.agents',
    minTier: 'nimble',
    title: 'Agents',
    icon: 'i-tabler-robot',
    keywords: ['subagents', 'orchestration'],
    defaultSlot: 'right',
    minWidth: 360
  },
  git: {
    id: 'git',
    featureKey: 'panels.enabled.git',
    minTier: 'nimble',
    title: 'Git',
    icon: 'i-tabler-git-branch',
    keywords: ['source control', 'scm', 'commit', 'branch'],
    defaultSlot: 'right',
    minWidth: 200
  },
  // Docks wide by default — a commit graph needs room across, not a sidebar.
  // Shares Git's availability flag.
  history: {
    id: 'history',
    featureKey: 'panels.enabled.git',
    minTier: 'nimble',
    title: 'History',
    icon: 'i-tabler-git-fork',
    keywords: ['git', 'log', 'graph', 'commits', 'branches'],
    defaultSlot: 'bottom',
    minWidth: 360,
    minHeight: 160
  },
  prose: {
    id: 'prose',
    minTier: 'lite',
    title: 'Prose',
    icon: 'i-tabler-feather',
    keywords: ['markdown', 'notes', 'md', 'document', 'writing'],
    defaultSlot: 'right',
    minWidth: 240
  },
  wiki: {
    id: 'wiki',
    featureKey: 'wiki.enabled',
    minTier: 'lite',
    title: 'Wiki',
    icon: 'i-tabler-book-2',
    keywords: ['docs', 'knowledge', 'notes'],
    defaultSlot: 'right',
    multiInstance: true,
    minWidth: 320
  },
  editor: {
    id: 'editor',
    featureKey: 'panels.enabled.editor',
    minTier: 'nimble',
    title: 'Editor',
    icon: 'i-tabler-code',
    keywords: ['code', 'file'],
    defaultSlot: 'right',
    multiInstance: true,
    minWidth: 280
  },
  preview: {
    id: 'preview',
    featureKey: 'panels.enabled.preview',
    minTier: 'nimble',
    title: 'Browser',
    icon: 'i-tabler-device-desktop',
    keywords: ['preview', 'browser', 'web', 'app'],
    defaultSlot: 'right',
    minWidth: 280
  },
  media: {
    id: 'media',
    featureKey: 'panels.enabled.media',
    minTier: 'lite',
    title: 'Media',
    icon: 'i-tabler-photo',
    keywords: ['image', 'video', 'viewer'],
    defaultSlot: 'right',
    multiInstance: true,
    minWidth: 280
  },
  artifact: {
    id: 'artifact',
    featureKey: 'artifacts.enabled',
    minTier: 'lite',
    title: 'Artifact',
    icon: 'i-tabler-category',
    keywords: ['html', 'render', 'canvas'],
    defaultSlot: 'right',
    multiInstance: true,
    minWidth: 320
  },
  insights: {
    id: 'insights',
    featureKey: 'panels.enabled.insights',
    minTier: 'nimble',
    title: 'Insights',
    icon: 'i-tabler-bolt',
    keywords: ['devtools', 'network', 'console'],
    defaultSlot: 'right',
    minWidth: 200
  },
  wellbeing: {
    id: 'wellbeing',
    featureKey: 'panels.enabled.wellbeing',
    minTier: 'lite',
    title: 'Wellbeing',
    icon: 'i-tabler-heartbeat',
    keywords: ['breaks', 'health', 'timer'],
    defaultSlot: 'right'
  },
  settings: {
    id: 'settings',
    minTier: 'lite',
    title: 'Settings',
    icon: 'i-tabler-settings',
    keywords: ['preferences', 'config', 'options'],
    defaultSlot: 'right',
    singleton: true
  },
  kanban: {
    id: 'kanban',
    featureKey: 'kanban.enabled',
    minTier: 'lite',
    title: 'Kanban',
    icon: 'i-tabler-layout-kanban',
    keywords: ['board', 'tasks', 'cards'],
    defaultSlot: 'right',
    singleton: true,
    minWidth: 480
  },
  checks: {
    id: 'checks',
    minTier: 'lite',
    title: 'Checks',
    icon: 'i-tabler-shield-check',
    keywords: ['verify', 'test', 'lint', 'typecheck', 'ci', 'log'],
    defaultSlot: 'bottom',
    singleton: true,
    minHeight: 160
  },
  // Generic host kind for individual kanban cards docked as Dockview tabs (`kanbanCard:<taskId>`).
  // Mirrors `widget`: `internal` keeps it out of the add-tab menu and focus seeds; `multiInstance`
  // legalizes colon ids.
  kanbanCard: {
    id: 'kanbanCard',
    featureKey: 'kanban.enabled',
    minTier: 'lite',
    title: 'Card',
    icon: 'i-tabler-layout-kanban',
    defaultSlot: 'right',
    multiInstance: true,
    internal: true,
    minWidth: 360
  },
  // Host kind for widgets docked as panels (`widget:<widgetId>`). It exists so
  // `panelKind('widget:todo')` resolves to `widget` and `referencesUnknownPanel` does not discard
  // saved layouts that reference one. `internal` keeps it out of the add-tab menu and focus seeds.
  widget: {
    id: 'widget',
    featureKey: 'panels.enabled.widget',
    minTier: 'advanced',
    title: 'Widget',
    icon: 'i-tabler-components',
    defaultSlot: 'right',
    multiInstance: true,
    internal: true,
    minWidth: 280
  },
  // The same for custom wellbeing timers docked as panels (`timer-<timerId>`).
  dynamicTimer: {
    id: 'dynamicTimer',
    minTier: 'lite',
    title: 'Timer',
    icon: 'i-tabler-stopwatch',
    defaultSlot: 'right',
    multiInstance: true,
    internal: true
  }
}

/**
 * Whether a panel may be opened given the resolved settings. Resolves the base kind from
 * `<kind>-<n>` / `<kind>:<subid>` ids.
 */
export function isPanelAvailable(
  panelId: string,
  get: (key: keyof SettingsSchema) => unknown
): boolean {
  const key = PANEL_METADATA[panelKind(panelId)]?.featureKey
  return !key || get(key) !== false
}
