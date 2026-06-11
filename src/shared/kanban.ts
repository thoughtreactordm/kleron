// ---------------------------------------------------------------------------
// Kanban store — shared types
// ---------------------------------------------------------------------------
// The `.kleron/` project data layer: a git-tracked, Obsidian-compatible kanban
// board. `board.json` holds column definitions; each card is a frontmatter-
// markdown file under `board/`. These types are the contract shared by the main
// process (KanbanService, IPC, MCP tools) and the renderer (future board panel).
// ---------------------------------------------------------------------------

/** Card priority. `none` is the default and is omitted from frontmatter. */
export type KanbanPriority = 'none' | 'low' | 'medium' | 'high' | 'urgent'
export type KanbanTriageKind = 'bug' | 'suggestion' | 'human-verify'

/**
 * How much information a card surfaces on the board.
 * - `compact` — title + priority only (maximize cards visible)
 * - `comfortable` — title, labels, key meta (the default)
 * - `detailed` — adds a body excerpt and dependency/branch chips
 */
export type KanbanCardDensity = 'compact' | 'comfortable' | 'detailed'

/** Selectable densities, ordered least → most information. */
export const KANBAN_CARD_DENSITIES: KanbanCardDensity[] = ['compact', 'comfortable', 'detailed']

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
}

/** Fields accepted when creating a card. Only `title` is required. */
export interface KanbanCardCreate {
  title: string
  /** Defaults to the first column when omitted. */
  status?: string
  triageKind?: KanbanTriageKind
  priority?: KanbanPriority
  labels?: string[]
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
  body?: string
  order?: number
}

/** Default columns created on board init. */
export const DEFAULT_KANBAN_COLUMNS: KanbanColumn[] = [
  { id: 'backlog', title: 'Backlog', order: 0 },
  { id: 'blocked', title: 'Blocked', order: 1 },
  { id: 'todo', title: 'To Do', order: 2 },
  { id: 'in-progress', title: 'In Progress', order: 3 },
  { id: 'in-review', title: 'In Review', order: 4 },
  { id: 'done', title: 'Done', order: 5 }
]

/** Current board schema version. */
export const KANBAN_BOARD_VERSION = 2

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

/** Renderer ⇆ main broadcast channel fired when the on-disk store changes. */
export const KANBAN_CHANGED_CHANNEL = 'kanban:changed'

// ---------------------------------------------------------------------------
// Task ↔ worktree bindings (D1)
// ---------------------------------------------------------------------------
// Which kanban task an agent worktree is working on, persisted app-locally in
// the per-project SQLite store (NEVER in card frontmatter). The binding drives
// merge→done automation: on a verified worktree merge, the bound card moves to
// `done` and the binding is removed; on discard, the binding is removed but the
// card status is left untouched.
// ---------------------------------------------------------------------------

/** A persisted card↔worktree binding. `taskId` is the kanban card ULID. */
export interface TaskWorktreeBinding {
  taskId: string
  /** Worktree id (e.g. `wt-1711234567890-a1b2c3`), matching `WorktreeInfo.id`. */
  worktreeId: string
  /** Optional chat that kicked the worktree off; null when unknown. */
  conversationId: string | null
  /** ISO-8601 creation timestamp. */
  createdAt: string
}

/** Fields accepted when creating a binding. `conversationId` is optional. */
export interface TaskWorktreeBindInput {
  taskId: string
  worktreeId: string
  conversationId?: string | null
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
