// ---------------------------------------------------------------------------
// Kanban store — shared types
// ---------------------------------------------------------------------------
// The `.kleron/` project data layer: a git-tracked, Obsidian-compatible kanban
// board. `board.json` holds column definitions; each card is a frontmatter-
// markdown file under `board/`. These types are the contract shared by the main
// process (KanbanService, IPC, MCP tools) and the renderer (future board panel).
// ---------------------------------------------------------------------------

import type { ReasoningEffort } from './modelCapabilities'
import type { ChecksState } from './checks'
import type { WorkstreamTicketBinding } from './trackers'

/** Reasoning-effort tokens accepted on a card's `effort` field (validation set). */
export const KANBAN_AGENT_EFFORTS: ReasoningEffort[] = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultracode'
]

/** Card priority. `none` is the default and is omitted from frontmatter. */
export type KanbanPriority = 'none' | 'low' | 'medium' | 'high' | 'urgent'
export type KanbanTriageKind = 'bug' | 'suggestion' | 'human-verify'

/**
 * Individual metadata properties toggleable on board cards (WS51-1, replacing
 * the legacy `compact` / `comfortable` / `detailed` density enum).
 */
export type KanbanCardProperty =
  | 'id'
  | 'workstream'
  | 'priority'
  | 'signals'
  | 'live'
  | 'labels'
  | 'pr'
  | 'wave'
  | 'ticket'
  | 'agent'
  | 'excerpt'

/** Ordered list of all configurable card properties. */
export const KANBAN_CARD_PROPERTIES: readonly KanbanCardProperty[] = [
  'id',
  'workstream',
  'priority',
  'signals',
  'live',
  'labels',
  'pr',
  'wave',
  'ticket',
  'agent',
  'excerpt'
] as const

/** Visibility map for board card properties, persisted in `kanban.cardProperties`. */
export type KanbanCardProperties = Record<KanbanCardProperty, boolean>

/** Logical grouping for card-property toggles in Settings. */
export type KanbanCardPropertyGroup = 'identity' | 'workflow' | 'live'

export interface KanbanCardPropertyMeta {
  key: KanbanCardProperty
  label: string
  description: string
  icon: string
  group: KanbanCardPropertyGroup
}

export const KANBAN_CARD_PROPERTY_GROUPS: ReadonlyArray<{
  id: KanbanCardPropertyGroup
  label: string
}> = [
  { id: 'identity', label: 'Identity' },
  { id: 'workflow', label: 'Workflow' },
  { id: 'live', label: 'Live Signals' }
]

/** Metadata for rendering card-property toggles in Settings and the Properties popover. */
export const KANBAN_CARD_PROPERTY_META: ReadonlyArray<KanbanCardPropertyMeta> = [
  {
    key: 'id',
    label: 'Card ID',
    description: 'Workstream static ID (e.g. WS51-1)',
    icon: 'i-tabler-hash',
    group: 'identity'
  },
  {
    key: 'workstream',
    label: 'Workstream',
    description: 'Workstream tag badge (auto-hidden when scoped or grouped)',
    icon: 'i-tabler-stack-2',
    group: 'identity'
  },
  {
    key: 'priority',
    label: 'Priority',
    description: 'Priority indicator icon',
    icon: 'i-tabler-antenna-bars-5',
    group: 'workflow'
  },
  {
    key: 'signals',
    label: 'Attention signals',
    description: 'Blocked state, check failures, and squad questions',
    icon: 'i-tabler-alert-triangle',
    group: 'live'
  },
  {
    key: 'live',
    label: 'Live status',
    description: 'Running worktree, merge-ready state, and active Familiar',
    icon: 'i-tabler-activity',
    group: 'live'
  },
  {
    key: 'labels',
    label: 'Labels',
    description: 'Freeform card labels',
    icon: 'i-tabler-tag',
    group: 'identity'
  },
  {
    key: 'pr',
    label: 'Pull request',
    description: 'Linked pull request indicator',
    icon: 'i-tabler-git-pull-request',
    group: 'workflow'
  },
  {
    key: 'wave',
    label: 'Wave',
    description: 'Optional wave or phase tag',
    icon: 'i-tabler-road-sign',
    group: 'workflow'
  },
  {
    key: 'ticket',
    label: 'External ticket',
    description: 'Linked external issue key',
    icon: 'i-tabler-ticket',
    group: 'workflow'
  },
  {
    key: 'agent',
    label: 'Agent',
    description: 'Preferred kickoff agent badge',
    icon: 'i-tabler-robot',
    group: 'live'
  },
  {
    key: 'excerpt',
    label: 'Body excerpt',
    description: 'Short preview of the card description',
    icon: 'i-tabler-align-left',
    group: 'identity'
  }
]

/** One-click presets for `kanban.cardProperties`. */
export type KanbanCardPropertyPreset = 'minimal' | 'default' | 'all'

export const KANBAN_CARD_PROPERTY_PRESETS: Record<KanbanCardPropertyPreset, KanbanCardProperties> =
  {
    minimal: {
      id: false,
      workstream: false,
      priority: true,
      signals: true,
      live: true,
      labels: false,
      pr: false,
      wave: false,
      ticket: false,
      agent: false,
      excerpt: false
    },
    default: {
      id: true,
      workstream: true,
      priority: true,
      signals: true,
      live: true,
      labels: true,
      pr: true,
      wave: false,
      ticket: false,
      agent: true,
      excerpt: false
    },
    all: {
      id: true,
      workstream: true,
      priority: true,
      signals: true,
      live: true,
      labels: true,
      pr: true,
      wave: true,
      ticket: true,
      agent: true,
      excerpt: true
    }
  }

/** Default card properties for new profiles (matches the `default` preset). */
export const DEFAULT_KANBAN_CARD_PROPERTIES: KanbanCardProperties = {
  ...KANBAN_CARD_PROPERTY_PRESETS.default
}

/** Merge a partial/unknown stored record with defaults so every property key is boolean. */
export function normalizeKanbanCardProperties(raw: unknown): KanbanCardProperties {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const result = { ...DEFAULT_KANBAN_CARD_PROPERTIES }
  for (const key of KANBAN_CARD_PROPERTIES) {
    if (typeof source[key] === 'boolean') result[key] = source[key]
  }
  return result
}

/** Map legacy `kanban.cardDensity` (`compact` | `comfortable` | `detailed`) to card properties. */
export function migrateLegacyCardDensity(density: unknown): KanbanCardProperties | null {
  switch (density) {
    case 'compact':
      return { ...KANBAN_CARD_PROPERTY_PRESETS.minimal }
    case 'comfortable':
      return { ...KANBAN_CARD_PROPERTY_PRESETS.default }
    case 'detailed':
      return { ...KANBAN_CARD_PROPERTY_PRESETS.all }
    default:
      return null
  }
}

/** Kanban panel layout: the column board, or the fluid grouped list view. */
export type KanbanViewMode = 'board' | 'list'

/** Optional in-column clustering on the board. */
export type KanbanBoardGroupBy = 'none' | 'workstream'

/** Grouping mode for the fluid List view. */
export type KanbanListGroupBy = 'status' | 'workstream'

/** How the non-modal card inspector docks inside the Kanban panel. */
export type KanbanInspectorMode = 'bottom' | 'push'

/** Built-in navigation scopes in the Scope Deck. */
export type KanbanBuiltInScope = 'all' | 'live' | 'triage' | 'workstreams'

/** Active Kanban navigation scope: a built-in view or a specific workstream tag. */
export type KanbanScope = KanbanBuiltInScope | (string & {})

/**
 * Board-wide card filter (renderer view state — never persisted to a card).
 * Values within one facet OR together and facets AND, so "High or Urgent in
 * WS31" is two facets. An empty facet imposes no constraint. `text` is split on
 * whitespace and every term must appear in the card's id, workstream, title,
 * labels, agent, wave, repo, branch, ticketKey or body.
 */
export interface KanbanBoardFilter {
  text: string
  priorities: KanbanPriority[]
  /** AgentConfig ids, or {@link KANBAN_FILTER_UNSET} for cards with none. */
  agents: string[]
  /** Reasoning efforts, or {@link KANBAN_FILTER_UNSET}. */
  efforts: string[]
  /** Workstream tags, or {@link KANBAN_FILTER_UNSET}. */
  workstreams: string[]
  labels: string[]
  /** Live state of the card's work (worktree binding, agent or Familiar run). */
  workStates: KanbanCardWorkState[]
  readiness: KanbanCardReadiness[]
  updated: KanbanCardRecency[]
}

/** Lifecycle of a card's work: no binding, bound, an agent running, or changes ready to merge. */
export type KanbanCardWorkState = 'unbound' | 'bound' | 'running' | 'merge-ready'

/** `ready`: not done, and every card it depends on is done (or gone). `blocked`: waiting on one. */
export type KanbanCardReadiness = 'ready' | 'blocked'

/** Updated since local midnight, within the last 7 days, or untouched for 30+ days. */
export type KanbanCardRecency = 'today' | 'week' | 'stale'

/** Facet value matching cards that leave the field unset ('none' is a real effort). */
export const KANBAN_FILTER_UNSET = '__unset__'

/** The column a finished card lands in (merge→done automation targets it too). */
export const DONE_STATUS = 'done'

/**
 * The cards in `dependsOn` that are still open: on the board and not Done. A
 * dependency that no longer exists (deleted, archived) counts as satisfied.
 * One rule for the board's readiness filter and the squad's routing gate.
 */
export function openDependencies(
  dependsOn: readonly string[] | undefined,
  statusOf: (id: string) => string | undefined
): string[] {
  return [...new Set(dependsOn ?? [])].filter((id) => {
    const status = statusOf(id)
    return status !== undefined && status !== DONE_STATUS
  })
}

/**
 * A dependency cycle reachable from one of `from`, closed (`[a, b, a]`), or
 * null. `blockersOf` names a card's open dependencies; an unknown id has none.
 */
export function findDependencyCycle(
  from: readonly string[],
  blockersOf: (id: string) => readonly string[]
): string[] | null {
  const done = new Set<string>()
  const path: string[] = []
  const onPath = new Set<string>()
  const visit = (id: string): string[] | null => {
    if (onPath.has(id)) return [...path.slice(path.indexOf(id)), id]
    if (done.has(id)) return null
    path.push(id)
    onPath.add(id)
    for (const next of blockersOf(id)) {
      const found = visit(next)
      if (found) return found
    }
    path.pop()
    onPath.delete(id)
    done.add(id)
    return null
  }
  for (const id of from) {
    const found = visit(id)
    if (found) return found
  }
  return null
}

export const EMPTY_KANBAN_BOARD_FILTER: KanbanBoardFilter = Object.freeze({
  text: '',
  priorities: [],
  agents: [],
  efforts: [],
  workstreams: [],
  labels: [],
  workStates: [],
  readiness: [],
  updated: []
}) as KanbanBoardFilter

/**
 * Per-column display sort key. `order` is the manual drag order (the default) —
 * choosing any other key overlays a non-destructive display sort that leaves the
 * persisted `order` untouched.
 */
export type KanbanColumnSortKey = 'order' | 'created' | 'title' | 'priority'

/** Sort direction for a column's display sort. */
export type KanbanSortDir = 'asc' | 'desc'

/** Per-column display sort (renderer view state — never persisted to a card). */
export interface KanbanColumnSort {
  key: KanbanColumnSortKey
  dir: KanbanSortDir
}

/** The default sort: manual drag order, ascending. */
export const DEFAULT_KANBAN_COLUMN_SORT: KanbanColumnSort = { key: 'order', dir: 'asc' }

/** Priority ordering for sorts/comparisons: none < low < medium < high < urgent. */
export const KANBAN_PRIORITY_RANK: Record<KanbanPriority, number> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
  urgent: 4
}

/** A board column (kanban lane). `id` is the value stored in a card's `status`. */
export interface KanbanColumn {
  id: string
  title: string
  /** Display order, ascending. */
  order: number
  /** Optional work-in-progress limit (cards in the column); undefined = no limit. */
  wipLimit?: number
}

/** The board definition persisted to `.kleron/board.json`. */
export interface KanbanBoard {
  /** Schema version for forward migrations. */
  version: number
  columns: KanbanColumn[]
}

/**
 * A single card. `taskId` is a stable ULID — the identity that a future
 * `RunAnchor { type: 'task' }` will reference. `body` is the markdown content
 * below the frontmatter. `extra` preserves any frontmatter keys Kleron does not
 * own (Obsidian users add their own) so writes never clobber them.
 */
export interface KanbanCard {
  taskId: string
  title: string
  /** Column id this card belongs to. */
  status: string
  triageKind?: KanbanTriageKind
  priority: KanbanPriority
  labels: string[]
  /**
   * Tag of the workstream this card is assigned to (e.g. `WA`). One per card.
   * Omitted from frontmatter when empty (precedent: {@link triageKind}).
   */
  workstream?: string
  /**
   * Re-sequenced static tag id allocated by `WorkstreamService` (e.g. `WA-12`).
   * Retired and re-minted from the target stream's counter on reassignment;
   * retired numbers are never reused.
   */
  workstreamId?: string
  /** Workstream tags this card depends on (many). Informational in v1. */
  workstreamDependsOn?: string[]
  /** taskIds of other cards this card depends on / is blocked by (many). Informational in v1. */
  dependsOn?: string[]
  /**
   * Preferred agent for kicking this card off — an `AgentConfig` id from the
   * renderer's agent catalog (e.g. `claude-opus-4.8`). Pre-selects the kickoff
   * picker; omitted when unset.
   */
  agent?: string
  /** Preferred reasoning effort for kickoff, paired with {@link agent}. */
  effort?: ReasoningEffort
  /** Card is blocked in its current column (spec-kanban-v2 V4). */
  blocked?: boolean
  /** Short explanation of what is blocking this card. */
  blockedReason?: string
  /** Optional wave / phase tag within a workstream (e.g. "Wave 1", "Backend"). */
  wave?: string
  /** Workspace folder name/id this card targets in a multi-repo workspace (spec-kanban-v2 V10). */
  repo?: string
  /** Git branch associated with this card. */
  branch?: string
  /** Pull request URL associated with this card. */
  prUrl?: string
  /** Optional external sub-task key (e.g. "PROJ-124"). */
  ticketKey?: string
  /** ISO-8601 timestamps. */
  created: string
  updated: string
  /** Sort order within the column, ascending. */
  order: number
  /** Markdown body (card description). */
  body: string
  /** Foreign frontmatter keys preserved verbatim on round-trip. */
  extra: Record<string, unknown>
}

/** A board plus all its cards — the shape returned by `getBoard`. */
export interface KanbanBoardSnapshot {
  board: KanbanBoard
  cards: KanbanCard[]
  /** The project's `.kleron/checks.json` (WS43-3); a change to it refreshes the snapshot. */
  checks: ChecksState
}

/** Fields accepted when creating a card. Only `title` is required. */
export interface KanbanCardCreate {
  title: string
  /** Defaults to the first column when omitted. */
  status?: string
  triageKind?: KanbanTriageKind
  priority?: KanbanPriority
  labels?: string[]
  /** Workstream tag to assign — allocates a `workstreamId` from that stream. */
  workstream?: string
  workstreamDependsOn?: string[]
  /** taskIds of other cards this card depends on / is blocked by. */
  dependsOn?: string[]
  /** Preferred agent for kickoff — an `AgentConfig` id (e.g. `claude-opus-4.8`). */
  agent?: string
  /** Preferred reasoning effort for kickoff, paired with `agent`. */
  effort?: ReasoningEffort
  /** Mark the card blocked in its current column (spec-kanban-v2 V4). */
  blocked?: boolean
  /** Short explanation of what is blocking this card. */
  blockedReason?: string
  /** Optional wave / phase tag within a workstream (e.g. "Wave 1", "Backend"). */
  wave?: string
  /** Workspace folder name/id this card targets in a multi-repo workspace (spec-kanban-v2 V10). */
  repo?: string
  /** Git branch associated with this card. */
  branch?: string
  /** Pull request URL associated with this card. */
  prUrl?: string
  /** Optional external sub-task key (e.g. "PROJ-124"). */
  ticketKey?: string
  body?: string
  /** Defaults to the end of the target column. */
  order?: number
}

/** Mutable fields on an existing card. All optional — only provided keys change. */
export interface KanbanCardUpdate {
  title?: string
  status?: string
  triageKind?: KanbanTriageKind
  priority?: KanbanPriority
  labels?: string[]
  /**
   * Reassign the card's workstream. Passing a different tag re-sequences the
   * `workstreamId` from the target stream; passing an empty value clears both.
   */
  workstream?: string
  workstreamDependsOn?: string[]
  /** taskIds of other cards this card depends on / is blocked by. */
  dependsOn?: string[]
  /** Preferred agent for kickoff — an `AgentConfig` id (e.g. `claude-opus-4.8`). */
  agent?: string
  /** Preferred reasoning effort for kickoff, paired with `agent`. */
  effort?: ReasoningEffort
  /** Mark or clear the card's blocked flag (spec-kanban-v2 V4). Clearing also clears `blockedReason`. */
  blocked?: boolean
  /** Short explanation of what is blocking this card. An empty string clears it. */
  blockedReason?: string
  /** Optional wave / phase tag within a workstream. An empty string clears it. */
  wave?: string
  /** Workspace folder name/id this card targets in a multi-repo workspace. An empty string clears it. */
  repo?: string
  /** Git branch associated with this card. An empty string clears it. */
  branch?: string
  /** Pull request URL associated with this card. An empty string clears it. */
  prUrl?: string
  /** Optional external sub-task key (e.g. "PROJ-124"). An empty string clears it. */
  ticketKey?: string
  body?: string
  order?: number
}

/** Default columns created on board init (spec-kanban-v2 V1, V3). */
export const DEFAULT_KANBAN_COLUMNS: KanbanColumn[] = [
  { id: 'backlog', title: 'Backlog', order: 0 },
  { id: 'todo', title: 'To Do', order: 1 },
  { id: 'agent-todo', title: 'Agent To Do', order: 2 },
  { id: 'in-progress', title: 'In Progress', order: 3 },
  { id: 'in-review', title: 'In Review', order: 4 },
  { id: 'done', title: 'Done', order: 5 }
]

/** The squad's column (spec-familiar-squad R5): cards here are routed to a Familiar. */
export const AGENT_TODO_STATUS = 'agent-todo'

/** Current board schema version. v5 retires Blocked, Agent Planning and Verify columns (spec-kanban-v2). */
export const KANBAN_BOARD_VERSION = 5

/** Special card status used for off-board triage items. */
export const TRIAGE_STATUS = 'triage'

/** Custom MIME identifying a kanban-card drag payload on the native dataTransfer. */
export const KANBAN_CARD_MIME = 'application/x-kleron-kanban-card'

export interface KanbanCardDragPayload {
  taskId: string
  fromStatus: string
  /** All dragged taskIds when a multi-selection is moved together (includes `taskId`). */
  taskIds?: string[]
}

/** Directory name for the kanban store inside a project. */
export const KLERON_DIR = '.kleron'
/** Board definition file, relative to `KLERON_DIR`. */
export const KANBAN_BOARD_FILE = 'board.json'
/** Card directory, relative to `KLERON_DIR`. */
export const KANBAN_CARDS_DIR = 'board'

/**
 * Default git exclude entries for a local Kanban board (spec-kanban-v2 V6).
 * Keeps `.kleron/checks.json` and `.kleron/wiki/` independent by default.
 */
export const KANBAN_LOCAL_GIT_ENTRIES = [
  '.kleron/board.json',
  '.kleron/board/',
  '.kleron/workstreams.json'
] as const

/** Wholesale exclude entry for strict employer repos that must hide all `.kleron/` files. */
export const KLERON_ALL_GIT_ENTRY = '.kleron/'

/**
 * How a project's Kanban board files are handled in git (spec-kanban-v2 V6):
 * - `exclude`   — `.git/info/exclude` (default; zero repo diff)
 * - `gitignore` — `.gitignore` (personal repos)
 * - `tracked`   — committed alongside project files
 */
export type KanbanBoardStorage = 'exclude' | 'gitignore' | 'tracked'

/** Target exclude file when keeping a board local (never `'tracked'`). */
export type KanbanLocalExcludeTarget = 'exclude' | 'gitignore'

/** Options accepted by `KanbanService.init()` and `kanban:init`. */
export interface KanbanInitOptions {
  storage?: KanbanBoardStorage
}

/** Git tracking / exclude status for the active project's Kanban board. */
export interface KanbanLocalBoardStatus {
  /** True when the PM root is inside a git repository. */
  inGitRepo: boolean
  /** Repo-relative board paths currently tracked by git (`git ls-files`). */
  trackedFiles: string[]
  /**
   * Which ignore source currently covers the board files, if any:
   * `'exclude'` (`.git/info/exclude`), `'gitignore'` (`.gitignore` / another ignore file),
   * or `null` when not excluded.
   */
  excludedBy: KanbanLocalExcludeTarget | null
  /**
   * True when the board has tracked files in git and the user has not dismissed
   * the one-time "Keep this board local?" banner for this project.
   */
  offerMigration: boolean
}

/** Input for opting an existing board into local-only git exclusion. */
export interface KanbanMigrateToLocalInput {
  target: KanbanLocalExcludeTarget
  /** When true, exclude `.kleron/` wholesale instead of only board files. */
  excludeAllKleron?: boolean
}

/** Result returned by `kanban:migrateToLocal`. */
export interface KanbanMigrateToLocalResult {
  /** Board files untracked via `git rm --cached` (still intact on disk). */
  untrackedFiles: string[]
  /** Ignore entries written to the chosen target file. */
  excludedEntries: string[]
  target: KanbanLocalExcludeTarget
}

/** Renderer ⇆ main broadcast channel fired when the on-disk store changes. */
export const KANBAN_CHANGED_CHANNEL = 'kanban:changed'

// ---------------------------------------------------------------------------
// Workstreams (Phase W) — a higher-order grouping bucket (JIRA Epic/Story style)
// ---------------------------------------------------------------------------
// A workstream groups related cards and gives each a stable, human-readable
// static tag (`WA-12` = the 12th card assigned to Workstream A). The registry +
// per-stream card counters live in `.kleron/workstreams.json` (git-tracked,
// lazy-created on first write, like `board.json`). A card belongs to one
// workstream and may depend on many. See WorkstreamService for the data layer.
// ---------------------------------------------------------------------------

/**
 * How a workstream's tag suffix renders. This is a flat label format, NOT a
 * hierarchy — all workstreams are siblings regardless of model.
 * - `alpha`   — bijective base-26: 1→A, 26→Z, 27→AA, 28→AB (28th stream = `WAB`)
 * - `integer` — `W1`, `W2`, …
 * - `decimal` — auto-increments the integer major (`W1`, `W2`); the user may
 *   manually enter a `major.minor` subsection (`W2.4`). Siblings sort by parse.
 */
export type WorkstreamNumberingModel = 'alpha' | 'integer' | 'decimal'

/** A single workstream in the registry. */
export interface Workstream {
  /** Stable, human-readable tag (e.g. `WA`). Unique within the registry. */
  tag: string
  name: string
  description?: string
  /** Nuxt UI color token (e.g. `blue`). */
  color?: string
  /** Display order, ascending. */
  order: number
  /** Monotonic per-stream counter; the static id is `${tag}-${cardCounter}`. */
  cardCounter: number
  /** Workstream tags this workstream depends on (many). */
  dependsOn?: string[]
  /**
   * The local branch this workstream's card work lands on (e.g. `ws37/integration`).
   * Squad jobs on its cards branch from it and fast-forward it when they finish.
   */
  integrationBranch?: string
  /** The wiki doc name of this workstream's spec (e.g. `spec-spec-to-ship`). */
  spec?: string
  /** Optional external Story / ticket key (e.g. `PROJ-123`; spec-kanban-v2 V5, V8). */
  ticketKey?: string
  /** Optional pull-only binding to an external Story/Issue (spec-kanban-v2 §5.1, V7). */
  ticket?: WorkstreamTicketBinding
}

/**
 * The workstream type's naming + numbering behaviour. Sourced from global
 * settings defaults, optionally overridden per-project (see {@link WorkstreamStore}).
 */
export interface WorkstreamConfig {
  /** Display noun, e.g. `Workstream` / `Phase` / `Epic`. */
  typeName: string
  /** Tag prefix, e.g. `W`. */
  typeInitial: string
  numberingModel: WorkstreamNumberingModel
  /** When true, every card must be assigned to a workstream. */
  forceAssignment: boolean
}

/** The registry persisted to `.kleron/workstreams.json`. */
export interface WorkstreamStore {
  /** Schema version for forward migrations. */
  version: number
  /**
   * Per-project partial config override. Only fields that differ from the
   * global settings are stored; omitted when no overrides are active.
   */
  config?: Partial<WorkstreamConfig>
  /**
   * Monotonic high-water mark for auto-generated workstream tags (1-based next
   * ordinal). Deleting or retiring the highest workstream preserves this value
   * so its tag is never silently reused (WS53-13, WS53-16).
   */
  nextOrdinal?: number
  workstreams: Workstream[]
}

/** Fields accepted when creating a workstream. `name` is required. */
export interface WorkstreamCreate {
  name: string
  /**
   * Explicit tag (e.g. a `decimal` manual minor `W2.4`). When omitted the tag
   * is auto-generated from the numbering model and the next ordinal.
   */
  tag?: string
  description?: string
  color?: string
  dependsOn?: string[]
  integrationBranch?: string
  /** Wiki doc name of the workstream's spec. */
  spec?: string
  /** Optional external Story / ticket key (e.g. `PROJ-123`). */
  ticketKey?: string
  /** Optional pull-only binding to an external Story/Issue. */
  ticket?: WorkstreamTicketBinding
}

/** Mutable fields on an existing workstream. All optional. The tag is immutable. */
export interface WorkstreamUpdate {
  name?: string
  description?: string
  color?: string
  order?: number
  dependsOn?: string[]
  /** An empty string clears it. */
  integrationBranch?: string
  /** Wiki doc name of the workstream's spec. An empty string clears it. */
  spec?: string
  /** Optional external Story / ticket key (e.g. `PROJ-123`). An empty string clears it. */
  ticketKey?: string
  /** Bind or update the external Story/Issue; pass `null` to unbind. */
  ticket?: WorkstreamTicketBinding | null
}

/**
 * The effective registry: workstreams plus the *resolved* config (global
 * defaults merged with any active project overrides). Returned to the renderer / MCP.
 */
export interface WorkstreamSnapshot {
  version: number
  config: WorkstreamConfig
  /** Raw partial overrides stored in `.kleron/workstreams.json` (omitted when empty). */
  projectConfig?: Partial<WorkstreamConfig>
  /** Next monotonic 1-based ordinal for auto-generated workstream tags. */
  nextOrdinal?: number
  workstreams: Workstream[]
  /** True when `allowProjectOverride` is on and at least one project field is set. */
  projectOverrideActive: boolean
}

/** How to handle open (non-done) cards when retiring a workstream (WS53-16). */
export type WorkstreamRetireOpenCardsStrategy = 'reassign' | 'unassign' | 'archive'

/** Options for retiring a workstream (moves done cards to `.arch/`, handles open cards). */
export interface WorkstreamRetireOptions {
  /** Required when the workstream still has open (non-`done`) cards. */
  openCards?: WorkstreamRetireOpenCardsStrategy
  /** Required when `openCards === 'reassign'`: tag of an active target workstream. */
  reassignTo?: string
  /** When true, move the workstream's unshared linked spec doc into `.kleron/wiki/.arch/`. */
  archiveSpec?: boolean
}

/** Summary returned by `workstream:retire`. */
export interface WorkstreamRetireResult {
  tag: string
  /** Number of `done` cards moved to `.kleron/board/.arch/`. */
  archivedDoneCards: number
  /** Number of open (non-`done`) cards handled according to `openCards`. */
  handledOpenCards: number
  openCardsStrategy?: WorkstreamRetireOpenCardsStrategy
  reassignedTo?: string
  /** Whether the linked spec wiki doc was moved to `.kleron/wiki/.arch/`. */
  specArchived: boolean
  /** Why the spec was not archived when `archiveSpec` was requested. */
  specSkippedReason?: 'shared' | 'missing' | 'none'
  /** Number of remaining workstreams whose `dependsOn` had `tag` scrubbed. */
  scrubbedWorkstreams: number
  /** Number of remaining board cards whose `workstreamDependsOn` had `tag` scrubbed. */
  scrubbedCards: number
}

/** How to handle attached cards when deleting a non-empty workstream (WS53-16). */
export type WorkstreamDeleteCardsStrategy = 'unassign' | 'reassign' | 'archive' | 'delete'

/** Options for deleting a workstream. Required when any board card is assigned to it. */
export interface WorkstreamDeleteOptions {
  /** Strategy for attached cards; required when the stream has >= 1 board card. */
  cards?: WorkstreamDeleteCardsStrategy
  /** Required when `cards === 'reassign'`: tag of an active target workstream. */
  reassignTo?: string
}

/** The global config + override gate that drives effective-config resolution. */
export interface GlobalWorkstreamConfig extends WorkstreamConfig {
  /** Whether projects are permitted to override the global config. */
  allowProjectOverride: boolean
}

/** Built-in fallback global config — mirrors the `workstreams.*` settings defaults. */
export const DEFAULT_WORKSTREAM_CONFIG: GlobalWorkstreamConfig = {
  typeName: 'Workstream',
  typeInitial: '',
  numberingModel: 'alpha',
  forceAssignment: false,
  allowProjectOverride: true
}

/** Current workstream store schema version (v2 stores partial project config overrides). */
export const WORKSTREAM_STORE_VERSION = 2

/** Workstream registry file, relative to `KLERON_DIR`. */
export const WORKSTREAMS_FILE = 'workstreams.json'

/** Renderer ⇆ main broadcast channel fired when the workstream registry changes. */
export const WORKSTREAMS_CHANGED_CHANNEL = 'workstreams:changed'

// ---------------------------------------------------------------------------
// Task ↔ worktree bindings (D1)
// ---------------------------------------------------------------------------
// Which kanban task an agent worktree is working on, persisted app-locally in
// the per-project SQLite store (NEVER in card frontmatter). The binding drives
// merge→done automation: on a verified worktree merge, the bound card moves to
// `done` and the binding is removed; on discard, the binding is removed but the
// card status is left untouched.
// ---------------------------------------------------------------------------

/**
 * A persisted card↔session binding. `taskId` is the kanban card ULID.
 *
 * Two flavours share this record (one binding per card, keyed by `taskId`):
 *  - **worktree binding** — `worktreeId` is a real worktree id; drives the
 *    merge→done automation and is pruned when its git worktree disappears.
 *  - **chat-only checkout** — `worktreeId` is `null`; a chat "checks out" a card
 *    without an isolated worktree (WS1-15). Survives project open (never pruned)
 *    and is released when the card reaches In Review.
 */
export interface TaskWorktreeBinding {
  taskId: string
  /**
   * Worktree id (e.g. `wt-1711234567890-a1b2c3`), matching `WorktreeInfo.id`, or
   * `null` for a chat-only checkout with no isolated worktree.
   */
  worktreeId: string | null
  /** The chat this card is bound to; null only for legacy worktree binds. */
  conversationId: string | null
  /** ISO-8601 creation timestamp. */
  createdAt: string
}

/** Fields accepted when creating a binding. `conversationId` is optional. */
export interface TaskWorktreeBindInput {
  taskId: string
  /** `null`/omitted creates a chat-only checkout (no worktree). */
  worktreeId?: string | null
  conversationId?: string | null
}

/** True when a binding is a chat-only checkout (WS1-15) rather than a worktree. */
export function isChatOnlyBinding(binding: TaskWorktreeBinding): boolean {
  return binding.worktreeId == null
}

/** Renderer ⇆ main broadcast channel fired when bindings change. */
export const TASK_BINDINGS_CHANGED_CHANNEL = 'task:bindings-changed'

/**
 * Payload of {@link TASK_BINDINGS_CHANGED_CHANNEL}. Carries the full current
 * binding list (the renderer reconciles wholesale) plus an optional user-facing
 * notice — e.g. the toast shown when a discard unlinks a card without moving it.
 */
export interface TaskBindingsChangedPayload {
  bindings: TaskWorktreeBinding[]
  notice?: {
    color: 'info' | 'success' | 'neutral'
    title: string
    description?: string
  }
}
