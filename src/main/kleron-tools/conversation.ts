// conversation.ts — conversation-scoped module state (the bound card, the task
// counter) and the nudges appended to successful tool results.

import { clearPreviewGrants, hasAnyPreviewGrant } from '../preview/previewGrants'
import { broadcastPreviewControl } from '../preview/previewAgentControl'
import { delegateJobService } from '../services/delegate'
import { earlierJobsLine } from '../services/delegate/jobSummary'
import { getBindingForConversation } from '../services/TaskWorktreeService'
import { SHELL_CHECKS_NUDGE } from '../../shared/checks'
import type { KanbanCard } from '../../shared/kanban'
import { boundRoot, kanbanFor, toolRoot, type KleronTool, type KleronToolContext } from './core'
import { safeBool } from './gate'
import { readyPreviewSession } from './preview'

/** The context fields the card-binding lookups need. */
type CardCtx = Pick<KleronToolContext, 'conversationId' | 'projectRoot' | 'spaceRoot'>

// ── Card-binding + nudge + task counters (conversation-scoped module state) ──

/**
 * taskId of the card a conversation is working, once resolved (stable for the
 * session). kanban_assign_to_me / kanban_unassign update it directly.
 */
export const boundTaskIdCache = new Map<string, string>()

/** Drop any cached binding pointing at `taskId` (or for `conversationId`). */
export function invalidateBoundTaskCache(taskId: string, conversationId?: string | null): void {
  if (conversationId) boundTaskIdCache.delete(conversationId)
  for (const [convId, boundId] of boundTaskIdCache) {
    if (boundId === taskId) boundTaskIdCache.delete(convId)
  }
}
/** Sequential task ids per conversation — mirrors "the Nth TaskCreate is id N". */
const taskCounters = new Map<string, number>()

/** Drop a conversation's cached binding + task counter (on revoke / session end). */
export function clearKleronToolConversation(conversationId: string): void {
  boundTaskIdCache.delete(conversationId)
  taskCounters.delete(conversationId)
  delegateJobService.sessionEnded(conversationId)
  // Tell the renderer when this drops a live grant, or a cleared chat leaves
  // "An agent is controlling this preview" up (WS18-7 B9).
  const hadPreviewControl = hasAnyPreviewGrant(conversationId)
  clearPreviewGrants(conversationId)
  if (hadPreviewControl) broadcastPreviewControl(conversationId)
}

export function nextTaskId(conversationId: string): number {
  const count = (taskCounters.get(conversationId) ?? 0) + 1
  taskCounters.set(conversationId, count)
  return count
}

/**
 * Resolve the kanban card a chat is working, via the D1 card↔worktree binding
 * (keyed by conversationId) in the session's project. Cached once found — the
 * taskId mapping is stable for the session (the card's *status* is not, so
 * callers re-read the card). Returns null for non-task chats; retries until a
 * binding exists.
 */
export function resolveBoundTaskId(ctx: CardCtx): string | null {
  const cached = boundTaskIdCache.get(ctx.conversationId)
  if (cached) return cached
  try {
    const projectPath = toolRoot(ctx)
    if (!projectPath) return null
    const bound = getBindingForConversation(projectPath, ctx.conversationId)
    if (bound) boundTaskIdCache.set(ctx.conversationId, bound.taskId)
    return bound?.taskId ?? null
  } catch {
    // the binding lookup feeds an optional lifecycle nudge on every tool result: unbound, no nudge (no log)
    return null
  }
}

/** The bound card, freshly read, or null when this chat isn't working a card. */
export async function boundCard(ctx: CardCtx): Promise<KanbanCard | null> {
  const taskId = resolveBoundTaskId(ctx)
  if (!taskId) return null
  try {
    return await kanbanFor(ctx).getCard(taskId)
  } catch {
    // the card read feeds an optional lifecycle nudge on every tool result: no card, no nudge (no log)
    return null
  }
}

/**
 * A one-line lifecycle reminder for the bound card, keyed off its current status.
 * Piggybacks on tool results the agent already reads (board/card reads, progress
 * notes) so the kickoff lifecycle rules stay salient as the transcript grows.
 * Null for non-task chats and terminal (done) states. Consumed by the adapters,
 * which append it to a successful result for tools flagged `appendNudge`.
 */
export async function lifecycleNudge(ctx: CardCtx): Promise<string | null> {
  const card = await boundCard(ctx)
  if (!card) return null
  const ref = card.workstreamId || card.taskId
  if (card.blocked) {
    const why = card.blockedReason ? ` (${card.blockedReason})` : ''
    return `Card ${ref} is marked Blocked${why}. Once unblocked, clear it with kleron_kanban_update_card (blocked: false).`
  }
  switch (card.status) {
    case 'in-progress':
      return (
        `You're working card ${ref} ("${card.title}"). When your branch is pushed, call ` +
        `kleron_task_in_review to move it to In Review — never set it Done yourself. ` +
        `If you get stuck, call kleron_task_blocked with a reason.\n` +
        SHELL_CHECKS_NUDGE
      )
    case 'in-review':
      return `Card ${ref} is In Review awaiting human sign-off — no further board action needed.`
    case 'done':
      return null
    default:
      return (
        `Heads up: you're working card ${ref} ("${card.title}") but it's still in ` +
        `"${card.status}". Move it to In Progress with kleron_kanban_move_card while you work it.\n` +
        SHELL_CHECKS_NUDGE
      )
  }
}

/**
 * Build the formatted nudge blocks a successful tool result should carry, in a
 * stable order. Shared by both dispatch paths (the http loop and the MCP server)
 * so the prefixes and ordering live in exactly one place.
 */
export async function nudgeBlocks(tool: KleronTool, ctx: CardCtx): Promise<string[]> {
  const blocks: string[] = []
  if (tool.appendNudge) {
    const n = await lifecycleNudge(ctx)
    if (n) blocks.push(`[Kleron lifecycle] ${n}`)
    // The preview belongs to the window's project, not a bound one.
    const p = boundRoot(ctx) ? null : previewNudge()
    if (p) blocks.push(`[Kleron preview] ${p}`)
  }
  // Delegate tools carry this line inside their JSON reply.
  if (!tool.name.startsWith('kleron_delegate')) {
    const line = earlierJobsLine(delegateJobService.takeEarlierJobs(ctx.conversationId))
    if (line) blocks.push(`[Kleron delegates] ${line}`)
  }
  return blocks
}

/**
 * Self-review reminder (WS18-5): when a live preview is running and agents are
 * allowed to drive it, nudge toward verifying user-visible changes rather than
 * asserting them. Rides the same `appendNudge` results the lifecycle nudge does
 * — the progress notes and board reads the agent already makes — so the loop
 * stays discoverable without a second prompt-injection path. Null when preview
 * control is off (the tools aren't advertised → no broken half-state) or nothing
 * is live.
 */
export function previewNudge(): string | null {
  if (!safeBool('agents.preview.control', true)) return null
  const session = readyPreviewSession()
  if (!session?.url) return null
  return (
    `A live preview is running at ${session.url}. After a user-visible change, verify it before ` +
    `reporting success: screenshot it with kleron_preview_screenshot — or, without vision, read it ` +
    `with kleron_preview_snapshot and check kleron_preview_console for errors — then iterate. If you ` +
    `can't verify (no session, dev server down, HMR stalled), say so rather than claiming it looks right.`
  )
}
