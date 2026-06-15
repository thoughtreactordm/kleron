// =============================================================================
// TaskWorktreeService (D1) — card↔worktree binding orchestration.
// =============================================================================
// Wraps the storage-agnostic binding ops (taskWorktreeBindings.ts) with the
// Electron-coupled concerns: the per-project SQLite handle, the renderer
// broadcast, the live git worktree list, and the KanbanService write that
// powers merge→done automation.
//
// Design notes:
//  - The merge→done write happens AFTER merge finality. We never push an
//    optimistic UI update from main — writing the card file fires the kanban
//    watcher, and the renderer store refetches to reconcile.
//  - Automation handlers never throw: a binding/kanban failure must not break
//    the worktree merge/discard it rides on.
// =============================================================================

import { broadcast } from './windowBroadcast'
import { getCurrentProjectPath } from './projectState'
import { getChatDatabase } from './ChatDatabase'
import { kanbanService } from './KanbanService'
import { settingsService } from './SettingsService'
import { listWorktrees } from '../git/WorktreeService'
import {
  SqliteBindingStore,
  bindWorktree,
  unbindWorktree,
  listBindings,
  findByWorktreeId,
  findByConversationId,
  pruneBindings,
  type BindingStore
} from './taskWorktreeBindings'
import {
  TASK_BINDINGS_CHANGED_CHANNEL,
  type TaskBindingsChangedPayload,
  type TaskWorktreeBinding,
  type TaskWorktreeBindInput
} from '../../shared/kanban'

function storeFor(projectPath: string): BindingStore {
  return new SqliteBindingStore(getChatDatabase(projectPath))
}

/** Broadcast the current binding list (+ optional toast) to all windows. */
function emitChanged(projectPath: string, notice?: TaskBindingsChangedPayload['notice']): void {
  const payload: TaskBindingsChangedPayload = {
    bindings: listBindings(storeFor(projectPath)),
    notice
  }
  broadcast(TASK_BINDINGS_CHANGED_CHANNEL, payload)
}

/**
 * Worktree id derived from a branch name, mirroring `WorktreeService.listWorktrees`
 * (`wt/<ts>-<hash>` → `wt-<ts>-<hash>`). The merge/discard handlers only know the
 * branch; the binding is keyed by the worktree id the renderer bound.
 */
function worktreeIdFromBranch(branch: string): string {
  return branch.replace('/', '-')
}

// --- IPC-facing CRUD --------------------------------------------------------

export function bindTaskWorktree(
  projectPath: string,
  input: TaskWorktreeBindInput
): TaskWorktreeBinding {
  const binding = bindWorktree(storeFor(projectPath), {
    ...input,
    createdAt: new Date().toISOString()
  })
  emitChanged(projectPath)
  return binding
}

export function unbindTaskWorktree(projectPath: string, taskId: string): void {
  unbindWorktree(storeFor(projectPath), taskId)
  emitChanged(projectPath)
}

export function listTaskBindings(projectPath: string): TaskWorktreeBinding[] {
  return listBindings(storeFor(projectPath))
}

/**
 * The card binding for a kickoff conversation, or null. Lets the MCP layer
 * resolve which kanban card a chat session is working without the agent passing
 * a taskId. Read-only and best-effort — never throws.
 */
export function getBindingForConversation(
  projectPath: string,
  conversationId: string
): TaskWorktreeBinding | null {
  try {
    return findByConversationId(storeFor(projectPath), conversationId)
  } catch {
    return null
  }
}

// --- Worktree lifecycle automation ------------------------------------------

/**
 * A worktree branch was merged into the base. If a card is bound to it, move
 * the card to `done` and remove the binding. Best-effort and self-contained —
 * never throws into the merge handler.
 */
export function handleWorktreeMerged(branch: string): void {
  try {
    const projectPath = getCurrentProjectPath()
    if (!projectPath) return
    const store = storeFor(projectPath)
    const binding = findByWorktreeId(store, worktreeIdFromBranch(branch))
    if (!binding) return

    // Gated by `kanban.autoDoneOnMerge`: when off, the merge still unbinds the
    // card (its worktree is gone) but leaves the card's status for the human to
    // advance. Defaults true.
    if (settingsService.get('kanban.autoDoneOnMerge')) {
      try {
        kanbanService.updateCard(binding.taskId, { status: 'done' })
      } catch {
        // Card was deleted, or the board has no `done` column — still unbind so a
        // dangling binding never lingers.
      }
    }
    unbindWorktree(store, binding.taskId)
    emitChanged(projectPath)
  } catch (err) {
    console.error('[TaskWorktreeService] merge→done automation failed:', err)
  }
}

/**
 * A worktree branch was discarded. If a card is bound to it, remove the binding
 * but leave the card status untouched, and surface a toast explaining the card
 * was left as-is. Best-effort — never throws into the discard handler.
 */
export function handleWorktreeDiscarded(branch: string): void {
  try {
    const projectPath = getCurrentProjectPath()
    if (!projectPath) return
    const store = storeFor(projectPath)
    const binding = findByWorktreeId(store, worktreeIdFromBranch(branch))
    if (!binding) return

    unbindWorktree(store, binding.taskId)
    emitChanged(projectPath, {
      color: 'info',
      title: 'Card unlinked from worktree',
      description: 'The worktree was discarded — its linked card was left unchanged.'
    })
  } catch (err) {
    console.error('[TaskWorktreeService] discard unbind failed:', err)
  }
}

/**
 * Prune bindings whose worktree no longer exists. Called on project open: a
 * worktree deleted while the app was closed leaves a stale binding behind.
 * Best-effort — git not being ready or the db being unavailable is non-fatal.
 */
export async function pruneStaleBindings(projectPath: string): Promise<void> {
  try {
    const live = await listWorktrees()
    const removed = pruneBindings(
      storeFor(projectPath),
      live.map((w) => w.id)
    )
    if (removed.length > 0) emitChanged(projectPath)
  } catch (err) {
    console.error('[TaskWorktreeService] prune on project open failed:', err)
  }
}
