// Task-worktree binding operations over a `BindingStore`: production uses `SqliteBindingStore` on
// the project chat.db, tests an in-memory store. Kept free of the native better-sqlite3 module,
// which is built for Electron's ABI and will not load under node tests.

import type Database from 'better-sqlite3'
import type { TaskWorktreeBinding } from '../../shared/kanban'

export interface BindingStore {
  /** Insert or replace the binding for `binding.taskId` (idempotent). */
  upsert(binding: TaskWorktreeBinding): void
  /** Remove the binding for `taskId`; a no-op when none exists. */
  remove(taskId: string): void
  /** All bindings, oldest first. */
  all(): TaskWorktreeBinding[]
  /** The binding for a worktree id, or null. */
  byWorktreeId(worktreeId: string): TaskWorktreeBinding | null
  /** The binding whose kickoff conversation matches, or null. */
  byConversationId(conversationId: string): TaskWorktreeBinding | null
}

export function listBindings(store: BindingStore): TaskWorktreeBinding[] {
  return store.all()
}

/**
 * Create or update the binding for a task. Idempotent: re-binding a task simply
 * overwrites its worktree/conversation. Returns the resulting binding.
 */
export function bindWorktree(
  store: BindingStore,
  input: {
    taskId: string
    worktreeId?: string | null
    conversationId?: string | null
    createdAt: string
  }
): TaskWorktreeBinding {
  const binding: TaskWorktreeBinding = {
    taskId: input.taskId,
    worktreeId: input.worktreeId ?? null,
    conversationId: input.conversationId ?? null,
    createdAt: input.createdAt
  }
  store.upsert(binding)
  return binding
}

/** Remove a task's binding. Unbinding a missing binding is a no-op. */
export function unbindWorktree(store: BindingStore, taskId: string): void {
  store.remove(taskId)
}

/** Look up the binding owning a worktree id (drives merge/discard automation). */
export function findByWorktreeId(
  store: BindingStore,
  worktreeId: string
): TaskWorktreeBinding | null {
  return store.byWorktreeId(worktreeId)
}

/** Look up the binding for a kickoff conversation id (drives MCP card-awareness). */
export function findByConversationId(
  store: BindingStore,
  conversationId: string
): TaskWorktreeBinding | null {
  return store.byConversationId(conversationId)
}

/**
 * Claim the first eligible pinned card for a conversation as a chat-only checkout.
 * Returns null if the conversation already has any bound card, or if none of the
 * candidate taskIds are unbound — never steals another chat's card or replaces a
 * worktree binding.
 */
export function claimPinnedTask(
  store: BindingStore,
  input: {
    conversationId: string
    taskIds: readonly string[]
    createdAt: string
  }
): TaskWorktreeBinding | null {
  if (input.taskIds.length === 0) return null
  if (store.byConversationId(input.conversationId) !== null) return null
  const boundTaskIds = new Set(store.all().map((b) => b.taskId))
  for (const taskId of input.taskIds) {
    if (!taskId || boundTaskIds.has(taskId)) continue
    return bindWorktree(store, {
      taskId,
      worktreeId: null,
      conversationId: input.conversationId,
      createdAt: input.createdAt
    })
  }
  return null
}

/**
 * Removes every binding whose worktree id is not in the live set and returns the pruned bindings.
 * Runs on project open to drop bindings whose worktree was deleted while the app was closed.
 * Chat-only checkouts (`worktreeId` null) are skipped.
 */
export function pruneBindings(
  store: BindingStore,
  liveWorktreeIds: Iterable<string>
): TaskWorktreeBinding[] {
  const live = new Set(liveWorktreeIds)
  const stale = store.all().filter((b) => b.worktreeId != null && !live.has(b.worktreeId))
  for (const binding of stale) store.remove(binding.taskId)
  return stale
}

interface TaskWorktreeRow {
  task_id: string
  worktree_id: string | null
  conversation_id: string | null
  created_at: string
}

function rowToBinding(row: TaskWorktreeRow): TaskWorktreeBinding {
  return {
    taskId: row.task_id,
    worktreeId: row.worktree_id,
    conversationId: row.conversation_id,
    createdAt: row.created_at
  }
}

/** `BindingStore` backed by the `task_worktrees` table of a project `chat.db`. */
export class SqliteBindingStore implements BindingStore {
  constructor(private readonly db: Database.Database) {}

  upsert(binding: TaskWorktreeBinding): void {
    // On a re-bind, keep the original created_at — only the worktree/conversation
    // change. The binding's identity is its task; its age is when it first bound.
    this.db
      .prepare(
        `INSERT INTO task_worktrees (task_id, worktree_id, conversation_id, created_at)
         VALUES (@taskId, @worktreeId, @conversationId, @createdAt)
         ON CONFLICT(task_id) DO UPDATE SET
           worktree_id     = excluded.worktree_id,
           conversation_id = excluded.conversation_id`
      )
      .run({
        taskId: binding.taskId,
        worktreeId: binding.worktreeId,
        conversationId: binding.conversationId,
        createdAt: binding.createdAt
      })
  }

  remove(taskId: string): void {
    this.db.prepare('DELETE FROM task_worktrees WHERE task_id = ?').run(taskId)
  }

  all(): TaskWorktreeBinding[] {
    const rows = this.db
      .prepare('SELECT * FROM task_worktrees ORDER BY created_at ASC')
      .all() as TaskWorktreeRow[]
    return rows.map(rowToBinding)
  }

  byWorktreeId(worktreeId: string): TaskWorktreeBinding | null {
    const row = this.db
      .prepare('SELECT * FROM task_worktrees WHERE worktree_id = ? ORDER BY created_at ASC LIMIT 1')
      .get(worktreeId) as TaskWorktreeRow | undefined
    return row ? rowToBinding(row) : null
  }

  byConversationId(conversationId: string): TaskWorktreeBinding | null {
    // Most recent first: a re-kickoff repoints the binding, and the latest
    // conversation→card mapping is the live one.
    const row = this.db
      .prepare(
        'SELECT * FROM task_worktrees WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1'
      )
      .get(conversationId) as TaskWorktreeRow | undefined
    return row ? rowToBinding(row) : null
  }
}
