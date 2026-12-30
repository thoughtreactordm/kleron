// Card-worktree binding orchestration: checkout, merge/discard automation, and stale-binding prune.
import { createReportBudget, serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { broadcast } from './windowBroadcast'

const automationBudget = createReportBudget(10, 60_000)
import { getCurrentProjectPath, workspaceForPmRoot } from './projectState'
import { getChatDatabase } from './ChatDatabase'
import { kanbanServiceFor } from './KanbanService'
import { settingsService } from './SettingsService'
import { listAllWorktrees } from '../git/WorktreeService'
import { noteGitFailure } from '../git/repoHealth'
import { createGit } from '../git/gitService'
import { FAMILIAR_BRANCH_PREFIX } from '../../shared/familiar/helpers'
import { worktreeDirFor } from '../../shared/familiar/squad'
import {
  SqliteBindingStore,
  bindWorktree,
  claimPinnedTask,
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
  type TaskClaimPinnedInput,
  type TaskWorktreeBinding,
  type TaskWorktreeBindInput
} from '../../shared/kanban'

type BindingInvalidator = (taskId: string, conversationId?: string | null) => void

let bindingInvalidator: BindingInvalidator | null = null

/**
 * Registered at wiring time in `src/main/index.ts` with `invalidateBoundTaskCache`.
 * Injected rather than imported because `conversation.ts` imports this module.
 */
export function registerBindingInvalidator(fn: BindingInvalidator): void {
  bindingInvalidator = fn
}

function storeFor(projectPath: string): BindingStore {
  return new SqliteBindingStore(getChatDatabase(projectPath))
}

/**
 * Broadcast the current binding list (+ optional toast) to all windows. Only for the open PM
 * root: the payload carries no path, so a bound session writing another project's bindings would
 * replace the window's list with that one's.
 */
function emitChanged(projectPath: string, notice?: TaskBindingsChangedPayload['notice']): void {
  if (projectPath !== getCurrentProjectPath()) return
  const payload: TaskBindingsChangedPayload = {
    bindings: listBindings(storeFor(projectPath)),
    notice
  }
  broadcast(TASK_BINDINGS_CHANGED_CHANNEL, payload)
}

function worktreeIdFromBranch(branch: string): string {
  return worktreeDirFor(branch)
}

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

export function bindTaskWorktree(
  projectPath: string,
  input: TaskWorktreeBindInput
): TaskWorktreeBinding {
  const store = storeFor(projectPath)
  const previous = findByConversationOwner(store, input.taskId)
  const binding = bindWorktree(store, {
    ...input,
    createdAt: new Date().toISOString()
  })
  bindingInvalidator?.(input.taskId, previous?.conversationId)
  emitChanged(projectPath)
  return binding
}

export function unbindTaskWorktree(projectPath: string, taskId: string): void {
  const store = storeFor(projectPath)
  const existing = findByConversationOwner(store, taskId)
  unbindWorktree(store, taskId)
  bindingInvalidator?.(taskId, existing?.conversationId)
  emitChanged(projectPath)
}

export function listTaskBindings(projectPath: string): TaskWorktreeBinding[] {
  return listBindings(storeFor(projectPath))
}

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

export type AssignResult =
  | { ok: true; binding: TaskWorktreeBinding; reassignedFrom?: string }
  | { ok: false; reason: 'held-by-other'; heldBy: string }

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

  // Never downgrade an existing worktree binding for the *same* chat to a chat-only one: the card
  // is already (more strongly) checked out. Idempotent.
  if (existing && !heldByOther && !isChatOnlyBinding(existing)) {
    return { ok: true, binding: existing }
  }

  const binding = bindWorktree(store, {
    taskId: input.taskId,
    worktreeId: null,
    conversationId: input.conversationId,
    createdAt: new Date().toISOString()
  })
  if (heldByOther) bindingInvalidator?.(input.taskId, existing!.conversationId)
  emitChanged(projectPath)
  return { ok: true, binding, reassignedFrom: heldByOther ? existing!.conversationId! : undefined }
}

function findByConversationOwner(store: BindingStore, taskId: string): TaskWorktreeBinding | null {
  return listBindings(store).find((b) => b.taskId === taskId) ?? null
}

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
  bindingInvalidator?.(taskId, binding.conversationId)
  emitChanged(projectPath)
  return true
}

/**
 * Claim the first eligible pinned card on `projectPath`'s board for `input.conversationId`
 * without moving the card between columns.
 */
export async function claimPinnedCardForConversation(
  projectPath: string,
  input: TaskClaimPinnedInput
): Promise<TaskWorktreeBinding | null> {
  if (input.taskIds.length === 0) return null
  const initialStore = storeFor(projectPath)
  if (findByConversationId(initialStore, input.conversationId)) return null
  const initialBound = new Set(listBindings(initialStore).map((b) => b.taskId))
  const candidates = input.taskIds.filter((id) => id && !initialBound.has(id))
  if (candidates.length === 0) return null

  const kanban = kanbanServiceFor(projectPath)
  for (const taskId of candidates) {
    const card = await kanban.getCard(taskId)
    if (!card) continue
    // Re-check synchronously after awaiting getCard so concurrent submits cannot double-bind.
    const binding = claimPinnedTask(storeFor(projectPath), {
      conversationId: input.conversationId,
      taskIds: [taskId],
      createdAt: new Date().toISOString()
    })
    if (binding) {
      bindingInvalidator?.(binding.taskId, binding.conversationId)
      emitChanged(projectPath)
      return binding
    }
    if (findByConversationId(storeFor(projectPath), input.conversationId)) return null
  }
  return null
}

export function releaseChatAssignmentOnReview(projectPath: string, taskId: string): void {
  try {
    releaseChatAssignment(projectPath, taskId)
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'worktree:automation',
      msg: 'in-review chat-assignment release failed',
      data: { projectPath, taskId, error: serializeError(err) }
    })
  }
}

/** `kept`: the worktree is still there with new work, so its card stays linked and can merge again. */
export async function handleWorktreeMerged(
  projectPath: string | null,
  branch: string,
  kept = false
): Promise<void> {
  try {
    if (!projectPath) return
    const store = storeFor(projectPath)
    const binding = findByWorktreeId(store, worktreeIdFromBranch(branch))
    if (!binding) return

    if (settingsService.get('kanban.autoDoneOnMerge')) {
      try {
        await kanbanServiceFor(projectPath).updateCard(binding.taskId, { status: 'done' })
      } catch (err) {
        if (automationBudget(Date.now())) {
          recordDiagnostic({
            level: 'debug',
            tag: 'worktree:automation',
            msg: 'merge-to-done card update failed; unbinding anyway',
            data: { projectPath, branch, taskId: binding.taskId, error: serializeError(err) }
          })
        }
      }
    }
    if (kept) return
    unbindWorktree(store, binding.taskId)
    bindingInvalidator?.(binding.taskId, binding.conversationId)
    emitChanged(projectPath)
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'worktree:automation',
      msg: 'merge-to-done automation failed',
      data: { projectPath, branch, error: serializeError(err) }
    })
  }
}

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
    recordDiagnostic({
      level: 'warn',
      tag: 'worktree:automation',
      msg: 'merge commit message lookup failed; using the branch name',
      data: { projectPath, branch, error: serializeError(err) }
    })
  }
  return `chore: worktree changes from ${branch}`
}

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
    bindingInvalidator?.(binding.taskId, binding.conversationId)
    emitChanged(projectPath, {
      color: 'info',
      title: 'Card unlinked from worktree',
      description
    })
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'worktree:automation',
      msg: 'discard unbind failed',
      data: { projectPath, branch, error: serializeError(err) }
    })
  }
}

/**
 * All git work finishes before the store is built: a project switch mid-prune closes this
 * project's chat.db, so an earlier store would hold a closed handle and a later one would reopen
 * it.
 */
async function readGit<T>(repo: string, read: Promise<T[]>): Promise<T[] | null> {
  try {
    return await read
  } catch (err) {
    return noteGitFailure(repo, err).kind === 'not-a-repo' ? [] : null
  }
}

export async function pruneStaleBindings(projectPath: string): Promise<void> {
  const workspace = workspaceForPmRoot(projectPath)
  if (!workspace) return
  try {
    const roots = workspace.folders.map((f) => f.path)
    const listings = await Promise.all(
      (roots.length > 0 ? roots : [projectPath]).map((root) =>
        readGit(root, listAllWorktrees(root))
      )
    )
    const familiar = await readGit(projectPath, familiarBranchIds(projectPath))

    // A repo git refuses to read (reported once through repo health): prune nothing rather than drop
    // the bindings of worktrees it can't see.
    if (listings.includes(null) || familiar === null) return
    const live = listings.flatMap((l) => l ?? [])
    if (!workspaceForPmRoot(projectPath)) return
    const removed = pruneBindings(storeFor(projectPath), [...live.map((w) => w.id), ...familiar])
    if (removed.length > 0) {
      for (const binding of removed) bindingInvalidator?.(binding.taskId, binding.conversationId)
      emitChanged(projectPath)
    }
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'worktree:prune',
      msg: 'could not prune stale bindings on space open',
      data: { projectPath, error: serializeError(err) }
    })
  }
}
