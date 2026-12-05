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
import { getCurrentProjectPath, workspaceForPmRoot } from './projectState'
import { getChatDatabase } from './ChatDatabase'
import { kanbanServiceFor } from './KanbanService'
import { settingsService } from './SettingsService'
import { listWorktrees } from '../git/WorktreeService'
import { noteGitFailure } from '../git/repoHealth'
import { createGit } from '../git/gitService'
import { FAMILIAR_BRANCH_PREFIX } from '../../shared/familiar/helpers'
import { worktreeDirFor } from '../../shared/familiar/squad'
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
  isChatOnlyBinding,
  type TaskBindingsChangedPayload,
  type TaskWorktreeBinding,
  type TaskWorktreeBindInput
} from '../../shared/kanban'

function storeFor(projectPath: string): BindingStore {
  return new SqliteBindingStore(getChatDatabase(projectPath))
}

/**
 * Broadcast the current binding list (+ optional toast) to all windows. Only for
 * the open PM root: the payload carries no path, so a bound session writing
 * another project's bindings would replace the window's list with that one's.
 */
function emitChanged(projectPath: string, notice?: TaskBindingsChangedPayload['notice']): void {
  if (projectPath !== getCurrentProjectPath()) return
  const payload: TaskBindingsChangedPayload = {
    bindings: listBindings(storeFor(projectPath)),
    notice
  }
  broadcast(TASK_BINDINGS_CHANGED_CHANNEL, payload)
}

/**
 * Worktree id derived from a branch name, mirroring `WorktreeService.listWorktrees`
 * (`wt/<ts>-<hash>` → `wt-<ts>-<hash>`, `feat/PROJ-123-foo` → `feat-PROJ-123-foo`).
 * The merge/discard handlers only know the branch; the binding is keyed by the
 * worktree id the renderer bound.
 */
function worktreeIdFromBranch(branch: string): string {
  return worktreeDirFor(branch)
}

/**
 * Familiar shares one worktree across cards and detaches it between runs, so
 * a card's binding stays live while its `wt/familiar-<card>` branch exists.
 */
async function familiarBranchIds(projectPath: string): Promise<string[]> {
  const out = await createGit(projectPath).raw([
    'for-each-ref',
    '--format=%(refname:short)',
    `refs/heads/${FAMILIAR_BRANCH_PREFIX}*`
  ])
  return out
    .split('\n')
    .map((b) => b.trim())
    .filter(Boolean)
    .map(worktreeIdFromBranch)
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
    // no chat.db open for this project (read-only lookup): no binding
    return null
  }
}

// --- Chat-only checkouts (WS1-15) -------------------------------------------

/** Outcome of an attempt to check out a card for a chat conversation. */
export type AssignResult =
  | { ok: true; binding: TaskWorktreeBinding; reassignedFrom?: string }
  | { ok: false; reason: 'held-by-other'; heldBy: string }

/**
 * Check out a kanban card for a chat conversation with no isolated worktree.
 * Soft "checkout" semantics (WS1-15): if the card is already held by a
 * *different* conversation, refuse unless `reassign` is set — this stops
 * disparate agents from silently crossing streams. Re-checking out the card for
 * the same conversation is idempotent.
 */
export function assignTaskToConversation(
  projectPath: string,
  input: { taskId: string; conversationId: string; reassign?: boolean }
): AssignResult {
  const store = storeFor(projectPath)
  const existing = findByConversationOwner(store, input.taskId)
  const heldByOther =
    existing && existing.conversationId && existing.conversationId !== input.conversationId
  if (heldByOther && !input.reassign) {
    return { ok: false, reason: 'held-by-other', heldBy: existing!.conversationId! }
  }

  // Never downgrade an existing worktree binding for the *same* chat to a
  // chat-only one: the card is already (more strongly) checked out. Idempotent.
  if (existing && !heldByOther && !isChatOnlyBinding(existing)) {
    return { ok: true, binding: existing }
  }

  const binding = bindWorktree(store, {
    taskId: input.taskId,
    worktreeId: null,
    conversationId: input.conversationId,
    createdAt: new Date().toISOString()
  })
  emitChanged(projectPath)
  return { ok: true, binding, reassignedFrom: heldByOther ? existing!.conversationId! : undefined }
}

/** The current binding for a card, or null. */
function findByConversationOwner(store: BindingStore, taskId: string): TaskWorktreeBinding | null {
  return listBindings(store).find((b) => b.taskId === taskId) ?? null
}

/**
 * Release a chat-only checkout. A no-op unless the card is currently checked out
 * by `conversationId` via a chat-only binding — worktree bindings (which drive
 * merge automation) are never touched here. Returns whether it released.
 */
export function releaseChatAssignment(
  projectPath: string,
  taskId: string,
  conversationId?: string
): boolean {
  const store = storeFor(projectPath)
  const binding = findByConversationOwner(store, taskId)
  if (!binding || !isChatOnlyBinding(binding)) return false
  if (conversationId && binding.conversationId !== conversationId) return false
  unbindWorktree(store, taskId)
  emitChanged(projectPath)
  return true
}

/**
 * Release a card's chat-only checkout when it reaches In Review — the agent is
 * handing the card back to the user (WS1-15). Best-effort; only fires for the
 * `in-review` status and only on chat-only bindings. Safe to call from any card
 * write path (MCP tools, IPC drag/drop).
 */
export function releaseChatAssignmentOnReview(projectPath: string, taskId: string): void {
  try {
    releaseChatAssignment(projectPath, taskId)
  } catch (err) {
    console.error('[TaskWorktreeService] in-review release failed:', err)
  }
}

// --- Worktree lifecycle automation ------------------------------------------

/**
 * A worktree branch was merged into the base. If a card is bound to it, move
 * the card to `done` and remove the binding. Best-effort and self-contained —
 * never throws into the merge handler. `projectPath` may not be the open
 * project (a Familiar run merging off-window).
 */
export async function handleWorktreeMerged(
  projectPath: string | null,
  branch: string
): Promise<void> {
  try {
    if (!projectPath) return
    const store = storeFor(projectPath)
    const binding = findByWorktreeId(store, worktreeIdFromBranch(branch))
    if (!binding) return

    // Gated by `kanban.autoDoneOnMerge`: when off, the merge still unbinds the
    // card (its worktree is gone) but leaves the card's status for the human to
    // advance. Defaults true.
    if (settingsService.get('kanban.autoDoneOnMerge')) {
      try {
        await kanbanServiceFor(projectPath).updateCard(binding.taskId, { status: 'done' })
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
 * The commit message for a task worktree's auto-commit on Merge: the bound card's
 * title when there is one, otherwise the branch. Never throws.
 */
export async function mergeCommitMessageFor(
  projectPath: string | null,
  branch: string
): Promise<string> {
  try {
    const binding = projectPath
      ? findByWorktreeId(storeFor(projectPath), worktreeIdFromBranch(branch))
      : null
    const card =
      binding && projectPath ? await kanbanServiceFor(projectPath).getCard(binding.taskId) : null
    if (card) {
      const ref = card.workstreamId ? ` (${card.workstreamId})` : ''
      return `chore: ${card.title}${ref}`
    }
  } catch (err) {
    console.error('[TaskWorktreeService] merge message lookup failed:', err)
  }
  return `chore: worktree changes from ${branch}`
}

/**
 * A worktree branch was discarded. If a card is bound to it, remove the binding
 * but leave the card status untouched, and surface a toast explaining the card
 * was left as-is. Best-effort — never throws into the discard handler.
 * `description` overrides the toast text (an Apply is not a discard).
 */
export function handleWorktreeDiscarded(
  projectPath: string | null,
  branch: string,
  description = 'The worktree was discarded — its linked card was left unchanged.'
): void {
  try {
    if (!projectPath) return
    const store = storeFor(projectPath)
    const binding = findByWorktreeId(store, worktreeIdFromBranch(branch))
    if (!binding) return

    unbindWorktree(store, binding.taskId)
    emitChanged(projectPath, {
      color: 'info',
      title: 'Card unlinked from worktree',
      description
    })
  } catch (err) {
    console.error('[TaskWorktreeService] discard unbind failed:', err)
  }
}

/**
 * Prune bindings whose worktree no longer exists. Called on project open: a
 * worktree deleted while the app was closed leaves a stale binding behind.
 * Best-effort — git not being ready or the db being unavailable is non-fatal.
 *
 * A card may be bound to a worktree of any workspace folder (WS19-13), so the
 * live set is every folder's worktrees, with the folders read before the first
 * await. All git work finishes before the store is built: a project switch
 * mid-prune closes this project's chat.db, so a store built earlier would hold
 * the closed handle and one built after the switch would reopen the db of a
 * project that is no longer open.
 */
/**
 * Await a git read for `repo`. A folder that isn't a repo has no worktrees or
 * branches (`[]`); any other refusal (e.g. dubious ownership) is reported once
 * through repo health, like the git:status poll, and comes back as `null`.
 */
async function readGit<T>(repo: string, read: Promise<T[]>): Promise<T[] | null> {
  try {
    return await read
  } catch (err) {
    // surfaced: noteGitFailure reports it once through repo health
    return noteGitFailure(repo, err).kind === 'not-a-repo' ? [] : null
  }
}

/**
 * Drop `projectPath`'s bindings whose worktree is gone. Runs as its space
 * opens, before that space is shown, so it reads the space it belongs to
 * (WS35-10), never the visible one. Stops when that space ends meanwhile.
 */
export async function pruneStaleBindings(projectPath: string): Promise<void> {
  const workspace = workspaceForPmRoot(projectPath)
  if (!workspace) return
  try {
    // Every folder, even one claimed by another window: `worktree list` is a
    // read, and skipping a folder would prune the bindings of its worktrees.
    const roots = workspace.folders.map((f) => f.path)
    const listings = await Promise.all(
      (roots.length > 0 ? roots : [projectPath]).map((root) => readGit(root, listWorktrees(root)))
    )
    const familiar = await readGit(projectPath, familiarBranchIds(projectPath))
    // A repo git refuses to read (reported once through repo health): prune
    // nothing rather than drop the bindings of worktrees it can't see.
    if (listings.includes(null) || familiar === null) return
    const live = listings.flatMap((l) => l ?? [])
    if (!workspaceForPmRoot(projectPath)) return
    const removed = pruneBindings(storeFor(projectPath), [...live.map((w) => w.id), ...familiar])
    if (removed.length > 0) emitChanged(projectPath)
  } catch (err) {
    console.warn(
      '[worktree:prune] could not prune stale bindings on space open',
      { projectPath },
      err
    )
  }
}
