// kanban.ts — kleron_kanban_* / kleron_task_{status,in_review,blocked} /
// kleron_workstream_* tools, plus the card validation and assignment helpers.

import { z } from 'zod'
import { broadcast } from '../services/windowBroadcast'
import { settingsService } from '../services/SettingsService'
import {
  assignTaskToConversation,
  releaseChatAssignment,
  listTaskBindings
} from '../services/TaskWorktreeService'
import { releaseCheckoutOnReview } from '../services/KanbanService'
import { checkRunner } from '../services/checks'
import type { VerifySettlement } from '../services/checks/verifyFlow'
import { startVerifyOnEntry, verifyFlow } from '../services/checks/verifyFlowMain'
import type { CheckResult, CheckRun } from '../../shared/checks'
import { OPEN_JOB_STATES } from '../../shared/familiar/squad'
import {
  TRIAGE_STATUS,
  type KanbanCard,
  type KanbanTriageKind,
  type TaskWorktreeBinding
} from '../../shared/kanban'
import {
  slog,
  textResult,
  errMessage,
  declined,
  gateOr,
  defineTool,
  toolRoot,
  kanbanFor,
  workstreamsFor,
  type KleronToolContext
} from './core'
import type { ToolResult } from './toolResult'
import { gateKanban, gateWorkstreams } from './gate'
import {
  resolveBoundTaskId,
  boundCard,
  boundTaskIdCache,
  invalidateBoundTaskCache
} from './conversation'
import { squadJobOf } from './squad'

// ── Shared lifecycle hints (verbatim from the former KleronMcpService) ─────────

const KANBAN_STATUS_LIFECYCLE_HINT =
  'Use blocked:true (or kleron_task_blocked) when stuck and status:"in-review" after work is pushed.'
const KANBAN_TRIAGE_LIFECYCLE_HINT =
  'Use status:"triage" with triageKind "bug", "suggestion", or "human-verify".'
const KANBAN_DONE_LIFECYCLE_HINT =
  '"done" stays human-gated; agents need humanInstructed:true only when the user explicitly asked in-conversation.'

const KLERON_OPEN_CARD_CHANNEL = 'kleron:open-card'

/** Trim a card to the fields worth echoing back to the agent after a write. */
function kanbanCardSummary(card: KanbanCard): Record<string, unknown> {
  return {
    taskId: card.taskId,
    title: card.title,
    status: card.status,
    priority: card.priority,
    labels: card.labels,
    order: card.order,
    ...(card.blocked ? { blocked: true } : {}),
    ...(card.blocked && card.blockedReason ? { blockedReason: card.blockedReason } : {}),
    ...(card.wave ? { wave: card.wave } : {}),
    ...(card.repo ? { repo: card.repo } : {}),
    ...(card.branch ? { branch: card.branch } : {}),
    ...(card.prUrl ? { prUrl: card.prUrl } : {}),
    ...(card.ticketKey ? { ticketKey: card.ticketKey } : {})
  }
}

/**
 * A card for list-style reads (list_cards, get_board): every field except the
 * markdown body and foreign frontmatter, which made whole-column lists blow
 * past the agent's tool-result limit (a 212K-char in-review list was observed).
 * `hasBody` tells the agent when kleron_kanban_get_card has more to read.
 */
function kanbanCardListing(card: KanbanCard): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { body, extra, ...rest } = card
  return { ...rest, hasBody: body.trim().length > 0 }
}

/**
 * Cross-session assignment annotation for a card read (WS1-15). Lets an agent see
 * that another chat has already checked out a card before it starts working it,
 * without any enforcement. Undefined when the card is unassigned.
 */
function assignmentFor(
  taskId: string,
  bindingsByTask: Map<string, TaskWorktreeBinding>,
  selfConversationId: string
): Record<string, unknown> | undefined {
  const binding = bindingsByTask.get(taskId)
  if (!binding || !binding.conversationId) return undefined
  return {
    assignedConversationId: binding.conversationId,
    assignedToYou: binding.conversationId === selfConversationId,
    assignmentKind: binding.worktreeId ? 'worktree' : 'chat'
  }
}

/** Map of every current card binding, keyed by taskId, for the session's project. */
function bindingsByTask(ctx: KleronToolContext): Map<string, TaskWorktreeBinding> {
  const projectPath = toolRoot(ctx)
  if (!projectPath) return new Map()
  try {
    return new Map(listTaskBindings(projectPath).map((b) => [b.taskId, b]))
  } catch (err) {
    console.warn('[kanban:bindings] could not read card bindings', { projectPath }, err)
    return new Map()
  }
}

function validateTriageCardCreate(
  status: string | undefined,
  triageKind: KanbanTriageKind | undefined
): string | null {
  if (status === TRIAGE_STATUS && !triageKind) {
    return 'Triage cards require triageKind: "bug", "suggestion", or "human-verify".'
  }
  if (status !== TRIAGE_STATUS && triageKind) {
    return `triageKind is only allowed when status is "${TRIAGE_STATUS}". Omit it for board columns.`
  }
  return null
}

function validateDoneStatusChange(
  status: string | undefined,
  humanInstructed: boolean | undefined
): string | null {
  if (status !== 'done' || humanInstructed) return null
  return (
    'Agents cannot set status to "done" without humanInstructed:true. Legitimate done paths: ' +
    'Kleron merge automation after a verified merge, a human drag in the UI, or ' +
    'humanInstructed:true only when the user asked in-conversation.'
  )
}

/**
 * When the effective `forceAssignment` is on, every card must belong to a
 * workstream. Returns an instructive error (listing the existing streams) when a
 * create omits `workstream`, so the agent assigns one or mints a new stream via
 * `kleron_workstream_create` instead of silently creating an unassigned card.
 */
function validateForceAssignment(
  workstream: string | undefined,
  ctx: KleronToolContext
): string | null {
  if (workstream?.trim()) return null
  let forceAssignment = false
  let streams: { tag: string; name: string }[] = []
  try {
    if (!settingsService.get('workstreams.enabled')) return null
    const snapshot = workstreamsFor(ctx).getSnapshot()
    forceAssignment = snapshot.config.forceAssignment
    streams = snapshot.workstreams.map((w) => ({ tag: w.tag, name: w.name }))
  } catch {
    // advisory check: with no readable workstream config there is nothing to enforce
    return null
  }
  if (!forceAssignment) return null
  const existing = streams.length
    ? `Existing workstreams: ${streams.map((w) => `${w.tag} (${w.name})`).join(', ')}.`
    : 'No workstreams exist yet.'
  return (
    'Workstream assignment is required: every card must belong to a workstream. ' +
    `Pass "workstream" with one of the existing tags, or create a new one via ` +
    `kleron_workstream_create first. ${existing}`
  )
}

// Shared enums.
const priorityEnum = z.enum(['none', 'low', 'medium', 'high', 'urgent'])
const triageKindEnum = z.enum(['bug', 'suggestion', 'human-verify'])
const effortEnum = z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'])

const specField = z
  .string()
  .optional()
  .describe('Wiki doc name of this workstream\'s spec (e.g. "spec-kanban-v2")')

const ticketKeyField = z
  .string()
  .optional()
  .describe('Optional external Story / ticket key (e.g. "PROJ-123")')

const noCardError =
  'This chat is not linked to a kanban card, so there is no card to move. Use ' +
  'kleron_kanban_move_card with an explicit taskId instead.'

const SQUAD_AUTO_IN_REVIEW_NOTE =
  'Kleron moves this card to In Review and runs checks automatically when your turn finishes. ' +
  'Commit/push your work and finish your reply.'

/** After a card write: start Verify on In Review entry, or release checkout when checks aren't configured. */
function handleReviewTransition(
  card: KanbanCard,
  previousStatus: string | undefined,
  root: string | null,
  conversationId: string
): void {
  if (card.status !== 'in-review') return
  if (verifyFlow.verifies(root)) {
    // While checks are configured, only a passing verify run releases the binding.
    startVerifyOnEntry(card, previousStatus, root, { fallbackConversationId: conversationId })
    return
  }
  releaseCheckoutOnReview(card, root)
  invalidateBoundTaskCache(card.taskId)
}

/** Whether `ctx` is an active Familiar job trying to move its own card to In Review mid-turn (SH10). */
function isActiveSquadJobCard(ctx: KleronToolContext, taskId: string): boolean {
  const job = squadJobOf(ctx)
  return !!job && job.cardId === taskId && OPEN_JOB_STATES.includes(job.state)
}

// ── Kanban tools ─────────────────────────────────────────────────────────────

export const kanbanGetBoard = defineTool({
  name: 'kleron_kanban_get_board',
  description:
    "Read the user's entire Kleron kanban board: its columns and every card (without card bodies — " +
    'use kleron_kanban_get_card for a body). Returns null when no board has been created yet. ' +
    'This can be large — only use it when you need the whole-board ' +
    'picture. To find a specific card or a single workstream, prefer kleron_kanban_list_cards with ' +
    'a "workstream" (or "status") filter, or kleron_kanban_get_card by taskId.',
  inputSchema: {},
  appendNudge: true,
  hubScope: 'read',
  gate: gateKanban,
  async handler(_args, ctx) {
    try {
      const snapshot = await kanbanFor(ctx).getBoard()
      return textResult(
        JSON.stringify(snapshot && { ...snapshot, cards: snapshot.cards.map(kanbanCardListing) })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const kanbanListCards = defineTool({
  name: 'kleron_kanban_list_cards',
  description:
    'List kanban cards, filtered by column (status) and/or workstream. Returns cards sorted ' +
    'by column then position, without their markdown bodies (hasBody marks cards that have one; ' +
    'read it with kleron_kanban_get_card). When you have been given a workstream tag or id (e.g. "WA" or ' +
    '"WA-12"), pass it as "workstream" to fetch just that stream\'s cards — prefer this over ' +
    'kleron_kanban_get_board, which returns the entire board.',
  inputSchema: {
    status: z
      .string()
      .optional()
      .describe('Column id to filter by (e.g. "todo" or "triage"). Omit to list all cards.'),
    workstream: z
      .string()
      .optional()
      .describe(
        'Workstream to scope to. A tag (e.g. "WA") returns every card in that stream; a static ' +
          'id (e.g. "WA-12") returns just that one card. Combine with "status" to narrow further.'
      )
  },
  appendNudge: true,
  hubScope: 'read',
  gate: gateKanban,
  async handler({ status, workstream }, ctx) {
    try {
      const filter = status || workstream ? { status, workstream } : undefined
      const byTask = bindingsByTask(ctx)
      const cards = (await kanbanFor(ctx).listCards(filter)).map((card) => {
        const listing = kanbanCardListing(card)
        const assignment = assignmentFor(card.taskId, byTask, ctx.conversationId)
        return assignment ? { ...listing, assignment } : listing
      })
      return textResult(JSON.stringify(cards))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const kanbanGetCard = defineTool({
  name: 'kleron_kanban_get_card',
  description: 'Read a single kanban card by its taskId. Returns null if not found.',
  inputSchema: {
    taskId: z.string().describe('The ULID taskId of the card')
  },
  appendNudge: true,
  hubScope: 'read',
  gate: gateKanban,
  async handler({ taskId }, ctx) {
    try {
      const card = await kanbanFor(ctx).getCard(taskId)
      if (!card) return textResult(JSON.stringify(card))
      const assignment = assignmentFor(taskId, bindingsByTask(ctx), ctx.conversationId)
      return textResult(JSON.stringify(assignment ? { ...card, assignment } : card))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const kanbanCreateCard = defineTool({
  name: 'kleron_kanban_create_card',
  description: `Create a kanban card. ${KANBAN_TRIAGE_LIFECYCLE_HINT} Requires user approval.`,
  inputSchema: {
    title: z.string().describe('Card title (required)'),
    status: z.string().optional().describe('Column id, or "triage" for an off-board triage card'),
    triageKind: triageKindEnum
      .optional()
      .describe('Required when status is "triage": "bug", "suggestion", or "human-verify"'),
    priority: priorityEnum.optional().describe('Card priority (defaults to "none")'),
    labels: z.array(z.string()).optional().describe('Freeform labels'),
    workstream: z
      .string()
      .optional()
      .describe('Workstream tag to assign (e.g. "WA"); allocates a static id from that stream'),
    workstreamDependsOn: z
      .array(z.string())
      .optional()
      .describe('Workstream tags this card depends on'),
    dependsOn: z
      .array(z.string())
      .optional()
      .describe('taskIds of other cards this card depends on / is blocked by'),
    agent: z
      .string()
      .optional()
      .describe('Preferred kickoff agent id from the catalog (e.g. "claude-opus-4.8")'),
    effort: effortEnum.optional().describe('Preferred reasoning effort for kickoff'),
    blocked: z.boolean().optional().describe('Mark the card blocked in its current column'),
    blockedReason: z.string().optional().describe('Short explanation of what is blocking the card'),
    wave: z
      .string()
      .optional()
      .describe('Optional wave / phase tag within a workstream (e.g. "Wave 1", "Backend")'),
    repo: z
      .string()
      .optional()
      .describe('Workspace folder name/id this card targets in a multi-repo workspace'),
    branch: z.string().optional().describe('Git branch associated with this card'),
    prUrl: z.string().optional().describe('Pull request URL associated with this card'),
    ticketKey: z.string().optional().describe('Optional external sub-task key (e.g. "PROJ-124")'),
    body: z.string().optional().describe('Markdown description / body of the card')
  },
  hubScope: 'write',
  gate: gateKanban,
  async handler(
    {
      title,
      status,
      triageKind,
      priority,
      labels,
      workstream,
      workstreamDependsOn,
      dependsOn,
      agent,
      effort,
      blocked,
      blockedReason,
      wave,
      repo,
      branch,
      prUrl,
      ticketKey,
      body
    },
    ctx
  ) {
    const validationError = validateTriageCardCreate(status, triageKind)
    if (validationError) return textResult(validationError, true)
    const forceError = validateForceAssignment(workstream, ctx)
    if (forceError) return textResult(forceError, true)
    const gate = await gateOr(
      ctx,
      'kleron_kanban_create_card',
      { title, status, triageKind, workstream },
      `Agent wants to create a card: "${title}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('create the card', gate.message)
    try {
      const card = await kanbanFor(ctx).createCard({
        title,
        status,
        triageKind,
        priority,
        labels,
        workstream,
        workstreamDependsOn,
        dependsOn,
        agent,
        effort,
        blocked,
        blockedReason,
        wave,
        repo,
        branch,
        prUrl,
        ticketKey,
        body
      })
      return textResult(JSON.stringify(kanbanCardSummary(card)))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const kanbanUpdateCard = defineTool({
  name: 'kleron_kanban_update_card',
  description:
    `Update fields on a kanban card. ${KANBAN_STATUS_LIFECYCLE_HINT} ` +
    `${KANBAN_DONE_LIFECYCLE_HINT} Requires user approval.`,
  inputSchema: {
    taskId: z.string().describe('The ULID taskId of the card to update'),
    title: z.string().optional(),
    status: z
      .string()
      .optional()
      .describe(
        'Move the card to this column id; use "in-review" after push, and "done" only with humanInstructed:true'
      ),
    priority: priorityEnum.optional(),
    labels: z.array(z.string()).optional(),
    workstream: z
      .string()
      .optional()
      .describe('Reassign the workstream tag (re-sequences the static id); "" clears it'),
    workstreamDependsOn: z
      .array(z.string())
      .optional()
      .describe('Replace the workstream tags this card depends on'),
    dependsOn: z
      .array(z.string())
      .optional()
      .describe('Replace the taskIds of cards this card depends on / is blocked by'),
    agent: z
      .string()
      .optional()
      .describe('Preferred kickoff agent id from the catalog; "" clears it'),
    effort: effortEnum.optional().describe('Preferred reasoning effort for kickoff'),
    blocked: z
      .boolean()
      .optional()
      .describe('Set or clear the blocked flag on this card without moving its column'),
    blockedReason: z
      .string()
      .optional()
      .describe('Short explanation of what is blocking the card; "" clears it'),
    wave: z
      .string()
      .optional()
      .describe('Optional wave / phase tag within a workstream; "" clears it'),
    repo: z
      .string()
      .optional()
      .describe(
        'Workspace folder name/id this card targets in a multi-repo workspace; "" clears it'
      ),
    branch: z.string().optional().describe('Git branch associated with this card; "" clears it'),
    prUrl: z
      .string()
      .optional()
      .describe('Pull request URL associated with this card; "" clears it'),
    ticketKey: z
      .string()
      .optional()
      .describe('Optional external sub-task key (e.g. "PROJ-124"); "" clears it'),
    body: z.string().optional().describe('Replace the markdown body'),
    order: z.number().optional().describe('Position within the column'),
    humanInstructed: z
      .boolean()
      .optional()
      .describe('Required for status:"done" only when the user asked in-conversation')
  },
  hubScope: 'write',
  gate: gateKanban,
  async handler(
    {
      taskId,
      title,
      status,
      priority,
      labels,
      workstream,
      workstreamDependsOn,
      dependsOn,
      agent,
      effort,
      blocked,
      blockedReason,
      wave,
      repo,
      branch,
      prUrl,
      ticketKey,
      body,
      order,
      humanInstructed
    },
    ctx
  ) {
    const validationError = validateDoneStatusChange(status, humanInstructed)
    if (validationError) return textResult(validationError, true)
    const deferReview = status === 'in-review' && isActiveSquadJobCard(ctx, taskId)
    const hasOtherFields =
      title !== undefined ||
      priority !== undefined ||
      labels !== undefined ||
      workstream !== undefined ||
      workstreamDependsOn !== undefined ||
      dependsOn !== undefined ||
      agent !== undefined ||
      effort !== undefined ||
      blocked !== undefined ||
      blockedReason !== undefined ||
      wave !== undefined ||
      repo !== undefined ||
      branch !== undefined ||
      prUrl !== undefined ||
      ticketKey !== undefined ||
      body !== undefined ||
      order !== undefined
    if (deferReview && !hasOtherFields) {
      return textResult(JSON.stringify({ taskId, moved: false, note: SQUAD_AUTO_IN_REVIEW_NOTE }))
    }
    const effectiveStatus = deferReview ? undefined : status
    const gate = await gateOr(
      ctx,
      'kleron_kanban_update_card',
      { taskId, status: effectiveStatus, workstream, humanInstructed },
      'Agent wants to update a kanban card'
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('update the card', gate.message)
    try {
      const kanban = kanbanFor(ctx)
      const previousStatus = (await kanban.getCard(taskId))?.status
      const card = await kanban.updateCard(taskId, {
        title,
        status: effectiveStatus,
        priority,
        labels,
        ...(workstream !== undefined ? { workstream } : {}),
        ...(workstreamDependsOn !== undefined ? { workstreamDependsOn } : {}),
        ...(dependsOn !== undefined ? { dependsOn } : {}),
        ...(agent !== undefined ? { agent } : {}),
        ...(effort !== undefined ? { effort } : {}),
        ...(blocked !== undefined ? { blocked } : {}),
        ...(blockedReason !== undefined ? { blockedReason } : {}),
        ...(wave !== undefined ? { wave } : {}),
        ...(repo !== undefined ? { repo } : {}),
        ...(branch !== undefined ? { branch } : {}),
        ...(prUrl !== undefined ? { prUrl } : {}),
        ...(ticketKey !== undefined ? { ticketKey } : {}),
        body,
        order
      })
      handleReviewTransition(card, previousStatus, toolRoot(ctx), ctx.conversationId)
      return textResult(
        JSON.stringify(
          deferReview
            ? { ...kanbanCardSummary(card), note: SQUAD_AUTO_IN_REVIEW_NOTE }
            : kanbanCardSummary(card)
        )
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const kanbanMoveCard = defineTool({
  name: 'kleron_kanban_move_card',
  description:
    `Move a kanban card to a different column. ${KANBAN_STATUS_LIFECYCLE_HINT} ` +
    `${KANBAN_DONE_LIFECYCLE_HINT} Requires user approval.`,
  inputSchema: {
    taskId: z.string().describe('The ULID taskId of the card to move'),
    status: z
      .string()
      .describe(
        'Destination column id; use "in-review" after push, and "done" only with humanInstructed:true'
      ),
    order: z.number().optional().describe('Position within the destination column'),
    humanInstructed: z
      .boolean()
      .optional()
      .describe('Required for status:"done" only when the user asked in-conversation')
  },
  hubScope: 'write',
  gate: gateKanban,
  async handler({ taskId, status, order, humanInstructed }, ctx) {
    const validationError = validateDoneStatusChange(status, humanInstructed)
    if (validationError) return textResult(validationError, true)
    if (status === 'in-review' && isActiveSquadJobCard(ctx, taskId)) {
      return textResult(JSON.stringify({ taskId, moved: false, note: SQUAD_AUTO_IN_REVIEW_NOTE }))
    }
    const gate = await gateOr(
      ctx,
      'kleron_kanban_move_card',
      { taskId, status, humanInstructed },
      `Agent wants to move a card to "${status}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('move the card', gate.message)
    try {
      // Captured before the move so the chat can render From → To from history.
      const kanban = kanbanFor(ctx)
      const previousStatus = (await kanban.getCard(taskId))?.status
      const card = await kanban.moveCard(taskId, status, order)
      handleReviewTransition(card, previousStatus, toolRoot(ctx), ctx.conversationId)
      return textResult(JSON.stringify({ ...kanbanCardSummary(card), previousStatus }))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const kanbanDeleteCard = defineTool({
  name: 'kleron_kanban_delete_card',
  description:
    'Delete a kanban card by its taskId. Requires user approval. Returns whether a card was removed.',
  inputSchema: {
    taskId: z.string().describe('The ULID taskId of the card to delete')
  },
  hubScope: 'refuse',
  gate: gateKanban,
  async handler({ taskId }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_kanban_delete_card',
      { taskId },
      'Agent wants to delete a kanban card'
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('delete the card', gate.message)
    try {
      const archive = settingsService.get('archive.kanban')
      const deleted = await kanbanFor(ctx).deleteCard(taskId, { archive })
      return textResult(JSON.stringify({ deleted }))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const openCard = defineTool({
  name: 'kleron_open_card',
  description:
    'Focus the Kanban panel and highlight a card in the UI. Until richer navigation lands, ' +
    'this primarily brings the board forward. Requires user approval.',
  inputSchema: {
    taskId: z.string().describe('The ULID taskId of the card to surface in the UI')
  },
  hubScope: 'refuse',
  gate: gateKanban,
  async handler({ taskId }, ctx) {
    let card: KanbanCard | null
    try {
      card = await kanbanFor(ctx).getCard(taskId)
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
    if (!card) return textResult(`No card found with taskId "${taskId}".`, true)

    const gate = await gateOr(
      ctx,
      'kleron_open_card',
      { taskId },
      `Agent wants to open the kanban card "${card.title}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('open the card', gate.message)

    broadcast(KLERON_OPEN_CARD_CHANNEL, { taskId })
    slog('open-card-broadcast', { conversationId: ctx.conversationId, taskId })
    return textResult(
      JSON.stringify({
        taskId,
        title: card.title,
        channel: KLERON_OPEN_CARD_CHANNEL,
        highlightRequested: true
      })
    )
  }
})

// ── Card-bound lifecycle tools (D1 card-awareness) ───────────────────────────

/** Total time kleron_task_in_review waits (including approval) before handing off to follow-up (C3). */
export const IN_REVIEW_WAIT_BUDGET_MS = 45_000
/** Minimum remaining budget worth waiting for after approval; below this, hand off immediately (C3). */
export const IN_REVIEW_MIN_WAIT_MS = 5_000

export interface ToolCheckRunSummary {
  runId: string
  status: CheckRun['status']
  startedAt: number
  finishedAt?: number
  checks: {
    name: string
    status: CheckResult['status']
    durationMs?: number
    failureCount: number
  }[]
  digest?: string
}

function formatCheckRun(run: CheckRun): ToolCheckRunSummary {
  return {
    runId: run.id,
    status: run.status,
    startedAt: run.startedAt,
    ...(run.finishedAt !== undefined ? { finishedAt: run.finishedAt } : {}),
    checks: run.results.map((r) => ({
      name: r.name,
      status: r.status,
      ...(r.durationMs !== undefined ? { durationMs: r.durationMs } : {}),
      failureCount: r.failureCount
    })),
    ...(run.status === 'failed' && run.digest ? { digest: run.digest } : {})
  }
}

function safeLatestCardRun(root: string | null, cardId: string): CheckRun | null {
  if (!root) return null
  try {
    return checkRunner.latestForCard(root, cardId)
  } catch (err) {
    console.warn('[kanban:task-status] could not read latest check run', { cardId }, err)
    return null
  }
}

function liveRunStatus(root: string, runId: string): 'running' | 'queued' {
  try {
    return checkRunner.getRun(root, runId)?.status === 'queued' ? 'queued' : 'running'
  } catch {
    // Best-effort status lookup; default to running when the store is unavailable.
    return 'running'
  }
}

type VerifyWaitOutcome =
  { kind: 'settled'; settlement: VerifySettlement } | { kind: 'timeout' } | { kind: 'aborted' }

async function waitForVerify(
  promise: Promise<VerifySettlement>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<VerifyWaitOutcome> {
  if (signal?.aborted) return { kind: 'aborted' }
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  try {
    const racers: Promise<VerifyWaitOutcome>[] = [
      promise.then((settlement): VerifyWaitOutcome => ({ kind: 'settled', settlement })),
      new Promise<VerifyWaitOutcome>((resolve) => {
        timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs)
      })
    ]
    if (signal) {
      racers.push(
        new Promise<VerifyWaitOutcome>((resolve) => {
          onAbort = () => resolve({ kind: 'aborted' })
          signal.addEventListener('abort', onAbort, { once: true })
        })
      )
    }
    return await Promise.race(racers)
  } finally {
    clearTimeout(timer)
    if (signal && onAbort) signal.removeEventListener('abort', onAbort)
  }
}

function handoffInReview(
  card: KanbanCard,
  runId: string,
  runStatus: 'running' | 'queued'
): ToolResult {
  const verb =
    runStatus === 'queued'
      ? 'Checks are queued behind another run in this folder'
      : 'Checks are still running'
  return textResult(
    JSON.stringify({
      ...kanbanCardSummary(card),
      runId,
      checkRun: { runId, status: runStatus },
      verify:
        `${verb}. A pass keeps the card in In Review; a fail moves it back to In Progress ` +
        'and sends you the digest as a follow-up turn. Stop here and end your turn — do not poll.'
    })
  )
}

function settledInReview(
  card: KanbanCard,
  runId: string,
  settlement: VerifySettlement
): ToolResult {
  const { run, outcome } = settlement
  if (outcome === 'passed' && run) {
    return textResult(
      JSON.stringify({
        ...kanbanCardSummary(card),
        runId: run.id,
        checkRun: formatCheckRun(run),
        verify: 'All checks passed. The card stays in In Review.'
      })
    )
  }
  if (outcome === 'failed' && run) {
    return textResult(
      JSON.stringify({
        ...kanbanCardSummary({ ...card, status: 'in-progress' }),
        runId: run.id,
        checkRun: formatCheckRun(run),
        ...(run.digest ? { digest: run.digest } : {}),
        verify:
          'Checks failed and the card moved back to In Progress. Fix the failures in the digest, ' +
          'then call kleron_task_in_review again.'
      })
    )
  }
  if (outcome === 'stuck' && run) {
    return textResult(
      JSON.stringify({
        ...kanbanCardSummary({ ...card, status: 'in-progress' }),
        runId: run.id,
        checkRun: formatCheckRun(run),
        ...(run.digest ? { digest: run.digest } : {}),
        stuck: true,
        failures: settlement.failures,
        verify:
          'Checks failed repeatedly and the card moved back to In Progress. The user has been ' +
          'shown recovery options in chat — stop here and wait for their guidance.'
      })
    )
  }
  if (outcome === 'cancelled' && run) {
    return textResult(
      JSON.stringify({
        ...kanbanCardSummary(card),
        runId: run.id,
        checkRun: formatCheckRun(run),
        verify: 'Verification was cancelled. The card stays in In Review unless kicked back.'
      })
    )
  }
  if (outcome === 'start-failed') {
    const reason = settlement.error ?? 'Unknown error'
    return textResult(
      JSON.stringify({
        ...kanbanCardSummary(card),
        runId,
        checkRun: { runId, status: 'error', error: reason },
        verify: `Could not run checks: ${reason}. Fix checks.json, then run checks again.`
      })
    )
  }
  return textResult(
    JSON.stringify({
      ...kanbanCardSummary(card),
      runId: run?.id ?? runId,
      ...(run ? { checkRun: formatCheckRun(run) } : {}),
      verify: 'The card left In Review while checks were running.'
    })
  )
}

export const taskStatus = defineTool({
  name: 'kleron_task_status',
  description:
    'Read the status of the kanban card THIS chat is working — resolved from the worktree ' +
    'binding, so no taskId is needed. Includes latestCheckRun when checks have run on the card. ' +
    'Returns { bound: false } when this chat is not linked to a card.',
  inputSchema: {},
  hubScope: 'refuse',
  gate: gateKanban,
  async handler(_args, ctx) {
    const card = await boundCard(ctx)
    if (!card) {
      return textResult(
        JSON.stringify({
          bound: false,
          message:
            'This chat is not linked to a kanban card. Use kleron_kanban_get_card with an explicit taskId instead.'
        })
      )
    }
    const latestRun = safeLatestCardRun(toolRoot(ctx), card.taskId)
    return textResult(
      JSON.stringify({
        bound: true,
        ...kanbanCardSummary(card),
        ...(latestRun ? { latestCheckRun: formatCheckRun(latestRun) } : {})
      })
    )
  }
})

export const taskInReview = defineTool({
  name: 'kleron_task_in_review',
  description:
    'Move the card THIS chat is working to In Review — call it right after you push your ' +
    'branch. When the project has checks (.kleron/checks.json) they run automatically in-place: ' +
    'fast runs (<45s) return structured pass/fail results and any failure digest right here; ' +
    'slower runs return the runId and deliver the result as a follow-up turn after you end your ' +
    'turn (do not poll). On a pass the card stays in In Review; on a fail it bounces back to ' +
    'In Progress — fix it and call this again. No taskId needed (resolved from the worktree ' +
    'binding). Never marks a card Done. Requires user approval.',
  inputSchema: {},
  hubScope: 'refuse',
  gate: gateKanban,
  async handler(_args, ctx) {
    const startedAt = Date.now()
    const squadJob = squadJobOf(ctx)
    if (squadJob && squadJob.cardId && OPEN_JOB_STATES.includes(squadJob.state)) {
      return textResult(
        JSON.stringify({
          taskId: squadJob.cardId,
          moved: false,
          note: SQUAD_AUTO_IN_REVIEW_NOTE
        })
      )
    }
    const taskId = resolveBoundTaskId(ctx)
    if (!taskId) return textResult(noCardError, true)
    const root = toolRoot(ctx)
    const verify = root !== null && verifyFlow.verifies(root)
    const status = 'in-review'
    const gate = await gateOr(
      ctx,
      'kleron_kanban_move_card',
      { taskId, status },
      'Agent wants to move its card to In Review'
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('move the card to In Review', gate.message)
    try {
      const card = await kanbanFor(ctx).moveCard(taskId, status)
      if (verify && root) {
        // The checkout is kept until checks pass: a fail comes back here.
        const handle = verifyFlow.start(root, taskId, {
          fallbackConversationId: ctx.conversationId
        })
        if (handle.kind === 'deferred') {
          return textResult(
            JSON.stringify({
              ...kanbanCardSummary(card),
              deferred: true,
              jobId: handle.jobId,
              verify:
                'Verification is deferred until the running squad job finishes its turn. ' +
                'Stop here and end your turn.'
            })
          )
        }
        const remainingMs = IN_REVIEW_WAIT_BUDGET_MS - (Date.now() - startedAt)
        if (
          remainingMs < IN_REVIEW_MIN_WAIT_MS ||
          ctx.signal?.aborted ||
          !verifyFlow.claimDelivery(handle.runId)
        ) {
          return handoffInReview(card, handle.runId, liveRunStatus(root, handle.runId))
        }
        let delivered = false
        try {
          const waited = await waitForVerify(handle.promise, remainingMs, ctx.signal)
          if (waited.kind === 'settled' && !ctx.signal?.aborted) {
            delivered = true
            verifyFlow.confirmDelivery(handle.runId)
            return settledInReview(card, handle.runId, waited.settlement)
          }
          verifyFlow.releaseDelivery(handle.runId)
          return handoffInReview(card, handle.runId, liveRunStatus(root, handle.runId))
        } finally {
          if (!delivered) verifyFlow.releaseDelivery(handle.runId)
        }
      }
      // Handing the card back to the user — release this chat's checkout (WS1-15).
      releaseCheckoutOnReview(card, toolRoot(ctx))
      invalidateBoundTaskCache(card.taskId, ctx.conversationId)
      return textResult(JSON.stringify(kanbanCardSummary(card)))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const taskBlocked = defineTool({
  name: 'kleron_task_blocked',
  description:
    'Flag the card THIS chat is working as blocked (without moving its column) when you hit a ' +
    'blocker you cannot resolve, and surface the reason to the user in chat. No taskId needed ' +
    '(resolved from the worktree binding). Requires user approval.',
  inputSchema: {
    reason: z.string().describe('Short explanation of what is blocking the work')
  },
  hubScope: 'refuse',
  gate: gateKanban,
  async handler({ reason }, ctx) {
    const taskId = resolveBoundTaskId(ctx)
    if (!taskId) return textResult(noCardError, true)
    const gate = await gateOr(
      ctx,
      'kleron_kanban_update_card',
      { taskId, blocked: true, blockedReason: reason },
      `Agent is blocked: ${reason}`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('mark the card blocked', gate.message)
    try {
      const card = await kanbanFor(ctx).updateCard(taskId, {
        blocked: true,
        blockedReason: reason
      })
      // Surface *why* in the chat transcript so the user can unblock it.
      ctx.emit({
        type: 'agent:reasoning',
        message: `Blocked: ${reason}`,
        content: `Blocked: ${reason}`
      })
      return textResult(JSON.stringify(kanbanCardSummary(card)))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const kanbanAssignToMe = defineTool({
  name: 'kleron_kanban_assign_to_me',
  description:
    'Check out a kanban card to THIS chat session (WS1-15): links the card to your conversation ' +
    'so the board shows it in-progress and other agents can see you are working it — a soft lock ' +
    'that stops disparate agents from crossing streams. Pass the card taskId. If the card is ' +
    'already checked out by a different session, this is refused unless you pass reassign:true. ' +
    'The checkout is released automatically when the card reaches In Review. Requires user approval.',
  inputSchema: {
    taskId: z.string().describe('The ULID taskId of the card to check out to this chat'),
    reassign: z
      .boolean()
      .optional()
      .describe('Take over a card currently checked out by a different chat session')
  },
  hubScope: 'refuse',
  gate: gateKanban,
  async handler({ taskId, reassign }, ctx) {
    const projectPath = toolRoot(ctx)
    if (!projectPath) return textResult('No project is open — cannot check out a card.', true)
    let card: KanbanCard | null
    try {
      card = await kanbanFor(ctx).getCard(taskId)
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
    if (!card) return textResult(`No card found with taskId "${taskId}".`, true)
    const gate = await gateOr(
      ctx,
      'kleron_kanban_assign_to_me',
      { taskId, reassign },
      `Agent wants to check out the card "${card.title}" to this chat`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('check out the card', gate.message)
    try {
      const result = assignTaskToConversation(projectPath, {
        taskId,
        conversationId: ctx.conversationId,
        reassign
      })
      if (!result.ok) {
        return textResult(
          `Card "${card.title}" is already checked out by another chat session ` +
            `(conversation ${result.heldBy}). Coordinate before crossing streams, or pass ` +
            `reassign:true to take it over.`,
          true
        )
      }
      // Point this conversation's cached binding at the card so the card-bound
      // tools (task_status / task_in_review / task_blocked) resolve it.
      boundTaskIdCache.set(ctx.conversationId, taskId)
      if (result.reassignedFrom) boundTaskIdCache.delete(result.reassignedFrom)
      return textResult(
        JSON.stringify({
          assigned: true,
          reassignedFrom: result.reassignedFrom,
          ...kanbanCardSummary(card)
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const kanbanUnassign = defineTool({
  name: 'kleron_kanban_unassign',
  description:
    "Release THIS chat's checkout of its kanban card (WS1-15) — the inverse of " +
    'kleron_kanban_assign_to_me. No taskId needed (resolved from your conversation). Only releases ' +
    'a chat checkout, never a worktree binding. Prefer kleron_task_in_review when handing work ' +
    'back to the user — it releases the checkout for you.',
  inputSchema: {},
  hubScope: 'refuse',
  gate: gateKanban,
  async handler(_args, ctx) {
    const projectPath = toolRoot(ctx)
    if (!projectPath) return textResult('No project is open.', true)
    const taskId = resolveBoundTaskId(ctx)
    if (!taskId) return textResult('This chat is not checked out to any card.', true)
    try {
      const released = releaseChatAssignment(projectPath, taskId, ctx.conversationId)
      boundTaskIdCache.delete(ctx.conversationId)
      return textResult(JSON.stringify({ released, taskId }))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

// ── Workstream tools ─────────────────────────────────────────────────────────

export const workstreamList = defineTool({
  name: 'kleron_workstream_list',
  description:
    'List the workstreams (higher-order card groupings, including bound external ticket ' +
    'summaries when linked) plus the effective config (type name, tag prefix, numbering ' +
    'model, forceAssignment). Returns the registry snapshot.',
  inputSchema: {},
  hubScope: 'read',
  gate: gateWorkstreams,
  async handler(_args, ctx) {
    try {
      return textResult(JSON.stringify(workstreamsFor(ctx).getSnapshot()))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const workstreamCreate = defineTool({
  name: 'kleron_workstream_create',
  description:
    'Create a workstream. The tag is auto-generated from the numbering model unless one is ' +
    'supplied. Set humanInstructed:true only when the user explicitly asked for this stream ' +
    'in-conversation. Requires user approval.',
  inputSchema: {
    name: z.string().describe('Workstream name (required)'),
    tag: z
      .string()
      .optional()
      .describe('Explicit tag (e.g. a decimal minor "W2.4"); auto-generated when omitted'),
    description: z.string().optional(),
    color: z.string().optional().describe('Nuxt UI color token (e.g. "blue")'),
    dependsOn: z
      .array(z.string())
      .optional()
      .describe('Workstream tags this workstream depends on'),
    integrationBranch: z
      .string()
      .optional()
      .describe(
        'The local branch this workstream\'s cards land on (e.g. "ws37/integration"): squad jobs branch from it and fast-forward it when done. Empty clears it'
      ),
    spec: specField,
    ticketKey: ticketKeyField,
    humanInstructed: z
      .boolean()
      .optional()
      .describe(
        'True only when the user explicitly asked to create this workstream in-conversation'
      )
  },
  hubScope: 'write',
  gate: gateWorkstreams,
  async handler(
    {
      name,
      tag,
      description,
      color,
      dependsOn,
      integrationBranch,
      spec,
      ticketKey,
      humanInstructed
    },
    ctx
  ) {
    const gate = await gateOr(
      ctx,
      'kleron_workstream_create',
      { name, tag, humanInstructed: !!humanInstructed },
      humanInstructed
        ? `Agent wants to create the workstream the user asked for: "${name}"`
        : `Agent wants to create a new workstream: "${name}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('create the workstream', gate.message)
    try {
      const ws = workstreamsFor(ctx).createWorkstream({
        name,
        tag,
        description,
        color,
        dependsOn,
        integrationBranch,
        spec,
        ticketKey
      })
      return textResult(JSON.stringify(ws))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const workstreamUpdate = defineTool({
  name: 'kleron_workstream_update',
  description: 'Update fields on a workstream (the tag is immutable). Requires user approval.',
  inputSchema: {
    tag: z.string().describe('The tag of the workstream to update (immutable identifier)'),
    name: z.string().optional(),
    description: z.string().optional(),
    color: z.string().optional().describe('Nuxt UI color token'),
    order: z.number().optional().describe('Display order'),
    dependsOn: z
      .array(z.string())
      .optional()
      .describe('Replace the workstream tags this workstream depends on'),
    integrationBranch: z
      .string()
      .optional()
      .describe(
        'The local branch this workstream\'s cards land on (e.g. "ws37/integration"): squad jobs branch from it and fast-forward it when done. Empty clears it'
      ),
    spec: specField.describe('Wiki doc name of this workstream\'s spec; "" clears it'),
    ticketKey: ticketKeyField.describe(
      'Optional external Story / ticket key (e.g. "PROJ-123"); "" clears it'
    )
  },
  hubScope: 'write',
  gate: gateWorkstreams,
  async handler(
    { tag, name, description, color, order, dependsOn, integrationBranch, spec, ticketKey },
    ctx
  ) {
    const gate = await gateOr(
      ctx,
      'kleron_workstream_update',
      { tag },
      `Agent wants to update the workstream "${tag}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('update the workstream', gate.message)
    try {
      const ws = workstreamsFor(ctx).updateWorkstream(tag, {
        ...(name !== undefined ? { name } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(color !== undefined ? { color } : {}),
        ...(order !== undefined ? { order } : {}),
        ...(dependsOn !== undefined ? { dependsOn } : {}),
        ...(integrationBranch !== undefined ? { integrationBranch } : {}),
        ...(spec !== undefined ? { spec } : {}),
        ...(ticketKey !== undefined ? { ticketKey } : {})
      })
      return textResult(JSON.stringify(ws))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})
