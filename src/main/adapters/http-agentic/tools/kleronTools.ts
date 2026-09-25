// kleronTools.ts — the shared KleronToolRegistry (KRA WS2-9).
//
// Single source of truth for the Kleron MCP tool family (kanban / wiki /
// preview / workstream + the parity verbs ask_user / propose_plan / task_* /
// report_progress). Consumed by BOTH:
//   • KleronMcpService.buildServerFor — registers each gated tool on the MCP
//     server CLI brands (Claude/Codex) attach to per spawn; and
//   • the in-process http-agentic dispatcher/catalog — exposes the same tools to
//     the Ollama/OpenRouter/Kimi tool loop, with no CLI in the path.
//
// Each tool's handler is brand-agnostic: it touches only the services
// (kanban/wiki/workstream/preview) plus a small `KleronToolContext` the consumer
// supplies (emit a StreamEvent, request a blocking decision via the interaction
// broker, identify the conversation). Tool invocations therefore emit the EXACT
// same StreamEvent shapes regardless of consumer, so every rich-UI card (plan /
// question / task / diff / permission) lights up unchanged. See
// [[kra-runtime-design]] Q5/Q6.

import { z } from 'zod'
import { app } from 'electron'
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync } from 'fs'
import { basename, join, resolve } from 'path'
import { broadcast } from '../../../services/windowBroadcast'
import { settingsService } from '../../../services/SettingsService'
import {
  getCurrentProjectPath,
  getWorkspace,
  getPmRoot,
  getActiveRepoPath
} from '../../../services/projectState'
import { getPreviewSessionManager } from '../../../preview/PreviewSessionManager'
import { resolvePreviewNavigation } from '../../../preview/previewOrigin'
import { capturePreviewScreenshot } from '../../../preview/previewScreenshot'
import { capturePreviewSnapshot } from '../../../preview/previewSnapshot'
import { getPreviewReadback } from '../../../preview/previewReadback'
import { evaluate as cdpEvaluate, type CdpSession } from '../../../preview/cdp-wrappers'
import { clickPreview, typePreview } from '../../../preview/previewInput'
import {
  hasPreviewGrant,
  recordPreviewGrant,
  touchPreviewGrant,
  hasAnyPreviewGrant,
  grantedTiers,
  revokePreviewGrant,
  clearPreviewGrants,
  type PreviewTier
} from './previewGrants'
import { createGit } from '../../../git/gitService'
import { listWorktrees } from '../../../git/WorktreeService'
import { kanbanService, KanbanService } from '../../../services/KanbanService'
import { wikiService } from '../../../services/WikiService'
import { searchMessages } from '../../../services/ChatDatabase'
import { workstreamService } from '../../../services/WorkstreamService'
import {
  delegateJobService,
  resolveDelegateModel,
  previewDelegateRoute,
  type DelegateResolution
} from '../../../services/delegate'
import { TASK_CLASSES, TIERS } from '../../../../shared/delegate/route'
import { exposesKleronTaskTools } from './taskToolPolicy'
import { exposesRoutePreviewTool } from './delegatorToolPolicy'
import { DelegateIdError } from '../../../services/delegate/delegateId'
import {
  getBindingForConversation,
  assignTaskToConversation,
  releaseChatAssignment,
  releaseChatAssignmentOnReview,
  listTaskBindings
} from '../../../services/TaskWorktreeService'
import { artifactStoreService } from '../../../services/artifacts/ArtifactStoreService'
import {
  captureArtifactScreenshot,
  type ArtifactScreenshotResult
} from '../../../services/artifacts/artifactScreenshot'
import {
  artifactConsoleLog,
  summarizeConsole
} from '../../../services/artifacts/artifactConsoleLog'
import {
  CREATE_ARTIFACT_DESCRIPTION,
  createArtifactShape,
  SCREENSHOT_ARTIFACT_DESCRIPTION,
  screenshotArtifactShape
} from './artifactToolSchemas'
import { ARTIFACT_OPEN_CHANNEL } from '../../../../shared/artifacts'
import {
  TRIAGE_STATUS,
  type KanbanCard,
  type KanbanTriageKind,
  type TaskWorktreeBinding
} from '../../../../shared/kanban'
import type { SettingsSchema } from '../../../../shared/settings'
import type { PreviewSession } from '../../../../shared/preview/preview'
import type { StreamEvent } from '../../../../shared/streamEvents'
import { INTERACTION_DETACHED_MESSAGE } from '../../../../shared/streamEvents'
import type { AdapterCapabilities, AgentBrand } from '../../../../shared/adapters/types'
import type { PermissionDecision } from '../../../services/ClaudeStreamSession'
import type { ToolResult } from './coreTools'
import { OURO_TOOLS } from './ouroTools'

// ── Shared lifecycle hints (verbatim from the former KleronMcpService) ─────────

const KANBAN_STATUS_LIFECYCLE_HINT =
  'Use "blocked" when stuck and "in-review" after work is pushed.'
const KANBAN_TRIAGE_LIFECYCLE_HINT =
  'Use status:"triage" with triageKind "bug", "suggestion", or "human-verify".'
const KANBAN_DONE_LIFECYCLE_HINT =
  '"done" stays human-gated; agents need humanInstructed:true only when the user explicitly asked in-conversation.'

const KLERON_OPEN_CARD_CHANNEL = 'kleron:open-card'
const KLERON_OPEN_DOC_CHANNEL = 'kleron:open-doc'
const KLERON_OPEN_PROJECT_CHANNEL = 'kleron:open-project'
export const KLERON_OPEN_ARTIFACT_CHANNEL = ARTIFACT_OPEN_CHANNEL

function slog(event: string, meta?: Record<string, unknown>): void {
  console.log(`[KleronTools] ${JSON.stringify({ event, ts: Date.now(), ...meta })}`)
}

// ── Per-consumer context ───────────────────────────────────────────────────

/**
 * Everything a tool handler needs that differs between the MCP server (CLI
 * brands) and the in-process http loop. The services themselves are imported
 * directly — only emission, the blocking-decision dance, and the conversation
 * identity vary per consumer.
 */
export interface KleronToolContext {
  conversationId: string
  brand: AgentBrand
  /** Emit a synthetic StreamEvent (buffered for one-shot MCP, broadcast for http). */
  emit(partial: Omit<StreamEvent, 'agentId' | 'timestamp'>): void
  /**
   * Surface a blocking permission/interaction card and resolve to the user's
   * decision. Throws InteractionBusyError when another interaction is already
   * pending (no card is shown). Throws on timeout/cancellation after
   * broadcasting the cancel so the renderer drops the now-dead card. Both
   * consumers wire this to `kleronMcpInteractionBroker`; they differ only in
   * how the card is emitted and which sessionToken scopes cancellation.
   */
  requestDecision(req: {
    toolName: string
    toolInput: Record<string, unknown>
    message: string
  }): Promise<PermissionDecision>
}

// ── Result + error helpers (mirror the former module helpers) ────────────────

function textResult(text: string, isError = false): ToolResult {
  return { content: text, isError }
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Standard "user declined a gated tool" result, optionally carrying feedback. */
function declined(action: string, message?: string): ToolResult {
  return textResult(
    `The user declined to ${action}.${message ? ` Feedback: ${message}` : ''}`,
    true
  )
}

/** Trim a card to the fields worth echoing back to the agent after a write. */
function kanbanCardSummary(card: KanbanCard): Record<string, unknown> {
  return {
    taskId: card.taskId,
    title: card.title,
    status: card.status,
    priority: card.priority,
    labels: card.labels,
    order: card.order
  }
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

/** Map of every current card binding, keyed by taskId, for the open project. */
function bindingsByTask(): Map<string, TaskWorktreeBinding> {
  const projectPath = getCurrentProjectPath()
  if (!projectPath) return new Map()
  try {
    return new Map(listTaskBindings(projectPath).map((b) => [b.taskId, b]))
  } catch {
    return new Map()
  }
}

/**
 * Release a card's chat-only checkout once it has landed in In Review (WS1-15) —
 * the agent is handing it back to the user. Mirrors the IPC path so MCP-driven
 * moves release the checkout too. Best-effort.
 */
function maybeReleaseOnReview(card: KanbanCard): void {
  if (card.status !== 'in-review') return
  const projectPath = getCurrentProjectPath()
  if (projectPath) releaseChatAssignmentOnReview(projectPath, card.taskId)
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
function validateForceAssignment(workstream: string | undefined): string | null {
  if (workstream?.trim()) return null
  let forceAssignment = false
  let streams: { tag: string; name: string }[] = []
  try {
    if (!settingsService.get('workstreams.enabled')) return null
    const snapshot = workstreamService.getSnapshot()
    forceAssignment = snapshot.config.forceAssignment
    streams = snapshot.workstreams.map((w) => ({ tag: w.tag, name: w.name }))
  } catch {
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

/**
 * Wrap `ctx.requestDecision` so tool handlers stay flat: returns the decision, or
 * an `{ error }` result when the broker times out / is cancelled.
 */
async function gateOr(
  ctx: KleronToolContext,
  toolName: string,
  toolInput: Record<string, unknown>,
  message: string
): Promise<{ allowed: boolean; message?: string } | { error: ToolResult }> {
  try {
    const decision = await ctx.requestDecision({ toolName, toolInput, message })
    return { allowed: decision.behavior === 'allow', message: decision.message }
  } catch (err) {
    // A detach is not a failure — the approval card is still on screen. Hand
    // back the wait-and-stop instruction as a normal result so the model
    // reports back instead of retrying into an INTERACTION_BUSY refusal.
    if (isDetached(err)) return { error: textResult(INTERACTION_DETACHED_MESSAGE) }
    return { error: textResult(errMessage(err), true) }
  }
}

/** True for the broker's "tool call released, card still live" rejection. */
function isDetached(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'INTERACTION_DETACHED'
}

/**
 * Session-scoped approval for preview control (WS18-2). The first action of a
 * tier prompts via gateOr; once granted, subsequent actions of that tier reuse
 * the grant silently within its sliding idle window (see previewGrants). Tiers
 * are not hierarchical — an observe grant never authorizes input or evaluate.
 */
async function gatePreview(
  ctx: KleronToolContext,
  tier: PreviewTier,
  toolName: string,
  toolInput: Record<string, unknown>,
  message: string
): Promise<{ allowed: boolean; message?: string } | { error: ToolResult }> {
  if (hasPreviewGrant(ctx.conversationId, tier)) {
    touchPreviewGrant(ctx.conversationId)
    return { allowed: true }
  }
  const gate = await gateOr(ctx, toolName, toolInput, message)
  if ('error' in gate) return gate
  if (gate.allowed) {
    recordPreviewGrant(ctx.conversationId, tier)
    broadcastPreviewControl(ctx.conversationId)
  }
  return gate
}

/** Notify the renderer that a conversation's preview-control grant changed (drives the "agent is driving" indicator). */
function broadcastPreviewControl(conversationId: string): void {
  broadcast('preview:agent-control', {
    conversationId,
    active: hasAnyPreviewGrant(conversationId),
    tiers: grantedTiers(conversationId)
  })
}

/** User-initiated revoke from the preview indicator — drops all tiers and re-shows the honest state. */
export function revokeAgentPreviewControl(conversationId: string): void {
  revokePreviewGrant(conversationId)
  broadcast('preview:agent-control', { conversationId, active: false, tiers: [] })
}

// ── Card-binding + nudge + task counters (conversation-scoped module state) ──

/** taskId of the card a conversation is working, once resolved (stable for the session). */
const boundTaskIdCache = new Map<string, string>()
/** Sequential task ids per conversation — mirrors "the Nth TaskCreate is id N". */
const taskCounters = new Map<string, number>()

/** Drop a conversation's cached binding + task counter (on revoke / session end). */
export function clearKleronToolConversation(conversationId: string): void {
  boundTaskIdCache.delete(conversationId)
  taskCounters.delete(conversationId)
  delegateJobService.clearConversation(conversationId)
  clearPreviewGrants(conversationId)
}

function nextTaskId(conversationId: string): number {
  const count = (taskCounters.get(conversationId) ?? 0) + 1
  taskCounters.set(conversationId, count)
  return count
}

/**
 * Resolve the kanban card a chat is working, via the D1 card↔worktree binding
 * (keyed by conversationId). Cached once found — the taskId mapping is stable for
 * the session (the card's *status* is not, so callers re-read the card). Returns
 * null for non-task chats; retries until a binding exists.
 */
function resolveBoundTaskId(conversationId: string): string | null {
  const cached = boundTaskIdCache.get(conversationId)
  if (cached) return cached
  try {
    const projectPath = getCurrentProjectPath()
    if (!projectPath) return null
    const bound = getBindingForConversation(projectPath, conversationId)
    if (bound) boundTaskIdCache.set(conversationId, bound.taskId)
    return bound?.taskId ?? null
  } catch {
    return null
  }
}

/** The bound card, freshly read, or null when this chat isn't working a card. */
function boundCard(conversationId: string): KanbanCard | null {
  const taskId = resolveBoundTaskId(conversationId)
  if (!taskId) return null
  try {
    return kanbanService.getCard(taskId)
  } catch {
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
export function lifecycleNudge(conversationId: string): string | null {
  const card = boundCard(conversationId)
  if (!card) return null
  const ref = card.workstreamId || card.taskId
  switch (card.status) {
    case 'in-progress':
      return (
        `You're working card ${ref} ("${card.title}"). When your branch is pushed, call ` +
        `kleron_task_in_review to move it to In Review — never set it Done yourself. ` +
        `If you get stuck, call kleron_task_blocked with a reason.`
      )
    case 'in-review':
      return `Card ${ref} is In Review awaiting human sign-off — no further board action needed.`
    case 'blocked':
      return `Card ${ref} is Blocked. Once unblocked, move it back to In Progress with kleron_kanban_move_card.`
    case 'done':
      return null
    default:
      return (
        `Heads up: you're working card ${ref} ("${card.title}") but it's still in ` +
        `"${card.status}". Move it to In Progress with kleron_kanban_move_card while you work it.`
      )
  }
}

/**
 * Build the formatted nudge blocks a successful tool result should carry, in a
 * stable order. Shared by both dispatch paths (the http loop and the MCP server)
 * so the prefixes and ordering live in exactly one place.
 */
export function nudgeBlocks(tool: KleronTool, conversationId: string): string[] {
  const blocks: string[] = []
  if (tool.appendNudge) {
    const n = lifecycleNudge(conversationId)
    if (n) blocks.push(`[Kleron lifecycle] ${n}`)
    const p = previewNudge()
    if (p) blocks.push(`[Kleron preview] ${p}`)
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

/** Live preview sessions scoped to the open project (or all if none open). */
function previewSessionsForProject(): PreviewSession[] {
  const projectRoot = getCurrentProjectPath()
  const sessions = getPreviewSessionManager().list()
  return projectRoot ? sessions.filter((s) => s.projectRoot === projectRoot) : sessions
}

// ── Gating ───────────────────────────────────────────────────────────────────

/** The capability/settings inputs each tool's `gate` predicate consults. */
export interface KleronToolGateInput {
  /** Brand ships native AskUserQuestion/Task* tools (skip the parity verbs). */
  nativeInteractionTools: boolean
  /**
   * 'stream-session' = persistent transport (Claude stream / the http loop);
   * 'one-shot' = single PTY spawn. Blocking interaction tools only flow on
   * stream sessions. The http-agentic loop is always 'stream-session'.
   */
  transport: 'one-shot' | 'stream-session'
  planFlow: AdapterCapabilities['planFlow']
  /** Where the brand's in-chat task list comes from; own-stream sources hide kleron_task_*. */
  taskSource: AdapterCapabilities['taskSource']
  planFlowEnabled: boolean
  kanbanEnabled: boolean
  workstreamsEnabled: boolean
  wikiEnabled: boolean
  delegatorEnabled: boolean
  /** Smart routing on (agents.delegator.router.enabled). */
  routerEnabled: boolean
  /** Expose the diagnostic kleron_delegate_route tool. */
  routePreviewToolEnabled: boolean
  artifactsEnabled: boolean
  /** Let agents observe/drive the live preview (navigate/screenshot/console). */
  previewControlEnabled: boolean
  /** Let agents run arbitrary JS in the preview (kleron_preview_evaluate). */
  previewAllowEvaluate: boolean
  /** Let agents click/type/scroll in the preview (kleron_preview_click/type/scroll). */
  previewAllowInput: boolean
}

function safeBool(key: Parameters<typeof settingsService.get>[0], fallback: boolean): boolean {
  try {
    return settingsService.get(key) as boolean
  } catch {
    return fallback
  }
}

/**
 * Build the gate input from the brand-specific bits the caller knows, reading the
 * feature toggles from settings (with the same defaults the former
 * KleronMcpService used). Shared so the MCP server and the http catalog gate
 * identically.
 */
export function kleronToolGateInput(opts: {
  nativeInteractionTools: boolean
  transport: 'one-shot' | 'stream-session'
  planFlow: AdapterCapabilities['planFlow']
  taskSource: AdapterCapabilities['taskSource']
}): KleronToolGateInput {
  return {
    ...opts,
    planFlowEnabled: safeBool('agents.planFlow.enabled', true),
    kanbanEnabled: safeBool('kanban.enabled', true),
    workstreamsEnabled: safeBool('workstreams.enabled', false),
    wikiEnabled: safeBool('wiki.enabled', true),
    delegatorEnabled: safeBool('agents.delegator.enabled', false),
    routerEnabled: safeBool('agents.delegator.router.enabled', false),
    routePreviewToolEnabled: safeBool('agents.delegator.router.exposePreviewTool', false),
    artifactsEnabled: safeBool('artifacts.enabled', true),
    previewControlEnabled: safeBool('agents.preview.control', true),
    previewAllowEvaluate: safeBool('agents.preview.allowEvaluate', false),
    previewAllowInput: safeBool('agents.preview.allowInput', false)
  }
}

// ── Tool definition ──────────────────────────────────────────────────────────

export interface KleronTool {
  name: string
  description: string
  /** zod raw shape — the MCP `inputSchema` AND the source the catalog renders to JSON Schema. */
  inputSchema: z.ZodRawShape
  /** Append the bound-card lifecycle nudge to a successful result (reads/progress). */
  appendNudge?: boolean
  /** Whether to expose this tool given the effective capabilities + settings. */
  gate(g: KleronToolGateInput): boolean
  handler(args: Record<string, unknown>, ctx: KleronToolContext): Promise<ToolResult>
}

/** Typed authoring helper — preserves per-tool arg typing while erasing to KleronTool. */
function defineTool<S extends z.ZodRawShape>(spec: {
  name: string
  description: string
  inputSchema: S
  appendNudge?: boolean
  gate(g: KleronToolGateInput): boolean
  handler(args: z.infer<z.ZodObject<S>>, ctx: KleronToolContext): Promise<ToolResult>
}): KleronTool {
  return spec as unknown as KleronTool
}

// Shared enums.
const priorityEnum = z.enum(['none', 'low', 'medium', 'high', 'urgent'])
const triageKindEnum = z.enum(['bug', 'suggestion', 'human-verify'])
const effortEnum = z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'])

// Gate predicates (named for readability at the registration sites).
const gateKanban = (g: KleronToolGateInput): boolean => g.kanbanEnabled
const gateWorkstreams = (g: KleronToolGateInput): boolean => g.kanbanEnabled && g.workstreamsEnabled
const gateWiki = (g: KleronToolGateInput): boolean => g.wikiEnabled
const gateAlways = (): boolean => true
const gateAskUser = (g: KleronToolGateInput): boolean =>
  !(g.nativeInteractionTools && g.transport === 'stream-session')
const gateTaskTools = (g: KleronToolGateInput): boolean => exposesKleronTaskTools(g)
const gateProposePlan = (g: KleronToolGateInput): boolean =>
  g.planFlow === 'emulated' && g.planFlowEnabled && g.transport === 'stream-session'
const gateDelegator = (g: KleronToolGateInput): boolean => g.delegatorEnabled
const gateRoutePreview = (g: KleronToolGateInput): boolean => exposesRoutePreviewTool(g)
const gatePreviewControl = (g: KleronToolGateInput): boolean => g.previewControlEnabled
const gatePreviewEvaluate = (g: KleronToolGateInput): boolean =>
  g.previewControlEnabled && g.previewAllowEvaluate
const gatePreviewInput = (g: KleronToolGateInput): boolean =>
  g.previewControlEnabled && g.previewAllowInput
const gateArtifacts = (g: KleronToolGateInput): boolean => g.artifactsEnabled

const noCardError =
  'This chat is not linked to a kanban card, so there is no card to move. Use ' +
  'kleron_kanban_move_card with an explicit taskId instead.'

// ── Preview tools ──────────────────────────────────────────────────────────

/**
 * Short settle before an agent screenshot (WS18-5 / spec §3.4): give an
 * in-flight load or a just-applied HMR patch a beat to paint so the capture is
 * the current frame, not the pre-edit one. `settle` resolves early if a load
 * completes and caps at this quiet window otherwise — a plain HMR patch fires no
 * load event, so this is just the beat.
 */
const SCREENSHOT_SETTLE_MS = 600

const previewStatus = defineTool({
  name: 'kleron_preview_status',
  description:
    "Check whether a live preview (dev server) is running for the user's project. " +
    'Returns the running state and the localhost URL when available.',
  inputSchema: {},
  gate: gateAlways,
  async handler() {
    const sessions = previewSessionsForProject()
    const live = sessions.find((s) => s.status === 'ready' || s.status === 'starting')
    return textResult(
      JSON.stringify({
        running: !!live,
        status: live?.status ?? sessions[0]?.status ?? 'idle',
        url: live?.url ?? null,
        sessionCount: sessions.length
      })
    )
  }
})

const previewStart = defineTool({
  name: 'kleron_preview_start',
  description:
    "Start (or resume) the live preview dev server for the user's project and return its " +
    'localhost URL. Requires user approval. Use after making changes the user should see running.',
  inputSchema: {},
  gate: gateAlways,
  async handler(_args, ctx) {
    const projectRoot = getCurrentProjectPath()
    if (!projectRoot) return textResult('No project is open in Kleron.', true)

    const gate = await gateOr(
      ctx,
      'kleron_preview_start',
      { projectRoot },
      'Agent wants to start the live preview'
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('start the preview', gate.message)

    const manager = getPreviewSessionManager()
    try {
      let session = previewSessionsForProject().find((s) => s.status !== 'crashed')
      if (!session) {
        const support = await manager.detectSupport(projectRoot)
        if (!support.devCommand) {
          return textResult(
            'No dev command could be detected for this project — start the preview from the Kleron UI first.',
            true
          )
        }
        session = manager.create({
          worktreeId: `kleron-mcp-${ctx.conversationId}`,
          projectRoot,
          devCommand: support.devCommand,
          projectSupport: support
        })
      }
      const started = await manager.start(session.id)
      return textResult(
        JSON.stringify({ url: started.url, status: started.status, sessionId: started.id })
      )
    } catch (err) {
      return textResult(`Failed to start preview: ${errMessage(err)}`, true)
    }
  }
})

const previewStop = defineTool({
  name: 'kleron_preview_stop',
  description:
    "Stop the running live preview dev server(s) for the user's project. Requires user approval.",
  inputSchema: {},
  gate: gateAlways,
  async handler(_args, ctx) {
    const sessions = previewSessionsForProject()
    if (sessions.length === 0) return textResult(JSON.stringify({ stopped: 0 }))

    const gate = await gateOr(
      ctx,
      'kleron_preview_stop',
      { sessions: sessions.length },
      'Agent wants to stop the live preview'
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('stop the preview', gate.message)

    const manager = getPreviewSessionManager()
    let stopped = 0
    for (const s of sessions) {
      try {
        await manager.stop(s.id)
        stopped++
      } catch {
        // best-effort — report what we managed to stop
      }
    }
    return textResult(JSON.stringify({ stopped }))
  }
})

// ── Preview navigation (WS18-2, observe tier) ────────────────────────────────

/** The single live, ready preview session for the current project, or null. */
function readyPreviewSession(): PreviewSession | null {
  return previewSessionsForProject().find((s) => s.status === 'ready') ?? null
}

const PREVIEW_CONTROL_PROMPT =
  'Agent wants to control the live preview — navigate it (within your dev-server origin), reload it, and read what it renders'

const previewNavigate = defineTool({
  name: 'kleron_preview_navigate',
  description:
    'Navigate the live preview to a path within the running app (e.g. "/" or "/settings"). ' +
    'The path resolves against the dev-server origin; external URLs are refused. Returns the ' +
    'resolved URL and whether the page finished loading. The first preview action of a session ' +
    'asks the user to allow preview control.',
  inputSchema: {
    path: z.string().describe('Path or same-origin URL within the running app, e.g. "/settings"')
  },
  gate: gatePreviewControl,
  async handler({ path }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    // Origin enforcement happens here, in main, before any approval: an
    // off-origin target is refused outright rather than prompting for it.
    const resolved = resolvePreviewNavigation(session.url, path)
    if (!resolved.ok) return textResult(resolved.error, true)

    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_navigate',
      { path },
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    try {
      const result = await getPreviewSessionManager().navigate(session.id, resolved.url)
      return textResult(JSON.stringify(result))
    } catch (err) {
      return textResult(`Failed to navigate the preview: ${errMessage(err)}`, true)
    }
  }
})

const previewCurrent = defineTool({
  name: 'kleron_preview_current',
  description:
    "Report the live preview's current URL, page title, load status, and whether it errored — " +
    'so an agent knows where the preview is before acting on it. Read-only; no approval prompt.',
  inputSchema: {},
  gate: gatePreviewControl,
  async handler() {
    const session = readyPreviewSession()
    if (!session) return textResult(JSON.stringify({ running: false }))
    try {
      const info = getPreviewSessionManager().current(session.id)
      return textResult(JSON.stringify({ running: true, ...info }))
    } catch (err) {
      return textResult(`Failed to read the preview: ${errMessage(err)}`, true)
    }
  }
})

const previewReload = defineTool({
  name: 'kleron_preview_reload',
  description:
    'Reload the live preview page (e.g. after an edit HMR did not pick up). Returns whether the ' +
    'page finished loading.',
  inputSchema: {},
  gate: gatePreviewControl,
  async handler(_args, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_reload',
      {},
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    try {
      const result = await getPreviewSessionManager().reload(session.id)
      return textResult(JSON.stringify(result))
    } catch (err) {
      return textResult(`Failed to reload the preview: ${errMessage(err)}`, true)
    }
  }
})

// ── Preview readback (WS18-3) ────────────────────────────────────────────────

/** Build a CdpSession the typed cdp-wrappers accept from a live PreviewSession. */
function toCdpSession(session: PreviewSession): CdpSession {
  const manager = getPreviewSessionManager()
  return {
    ...session,
    sendCommand: <T = unknown>(method: string, params?: object): Promise<T> =>
      manager.sendCommand<T>(session.id, method, params)
  }
}

const previewScreenshot = defineTool({
  name: 'kleron_preview_screenshot',
  description:
    'Screenshot the live preview and hand it back as an image, plus a temp-file path fallback for ' +
    'models that cannot see images. Pass a CSS `selector` to clip to one element, or `fullPage:true` ' +
    'to capture the whole scrollable document (default: the current viewport). The image is downscaled ' +
    'to fit a model turn. Observe tier — the first preview action of a session asks for approval.',
  inputSchema: {
    selector: z
      .string()
      .optional()
      .describe('CSS selector to clip the shot to one element; omit for the whole viewport'),
    fullPage: z
      .boolean()
      .optional()
      .describe('Capture the entire scrollable page instead of just the visible viewport')
  },
  gate: gatePreviewControl,
  async handler({ selector, fullPage }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_screenshot',
      { selector, fullPage },
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    try {
      // Fold the shared wait-for-ready into the shot so an edit → screenshot
      // sequence can't verify a stale frame (WS18-5 / spec §3.4). Best-effort:
      // settle throws only if the live view vanished, which capture handles.
      await getPreviewSessionManager()
        .settle(session.id, SCREENSHOT_SETTLE_MS)
        .catch(() => undefined)
      const shot = await capturePreviewScreenshot(session.id, { selector, fullPage })

      // Land the shot inline in the transcript as visible proof the agent
      // actually captured the running app — independent of whether the brand's
      // model can consume the image block below (WS18-3).
      const caption = [
        session.url,
        shot.scope === 'selector' ? `selector ${shot.selector}` : shot.scope,
        shot.fallback ? '(retained frame)' : null
      ]
        .filter(Boolean)
        .join(' · ')
      ctx.emit({
        type: 'agent:screenshot',
        message: `Preview screenshot (${shot.scope})`,
        screenshot: { dataUri: shot.dataUri, mediaType: shot.mimeType, caption }
      })

      return {
        content: JSON.stringify({
          url: session.url,
          scope: shot.scope,
          ...(shot.selector ? { selector: shot.selector } : {}),
          width: shot.width,
          height: shot.height,
          // Fallback for vision-less models and the handle a user needs to open it.
          screenshotPath: shot.path,
          downscaled: shot.downscaled,
          // True when the live capture stalled and a recent retained frame was used.
          usedRetainedFrame: shot.fallback,
          // The shot was also posted to the chat as a visible image.
          postedToChat: true
        }),
        isError: false,
        images: [{ base64: shot.base64, mimeType: shot.mimeType }]
      }
    } catch (err) {
      return textResult(`Failed to screenshot the preview: ${errMessage(err)}`, true)
    }
  }
})

const previewSnapshot = defineTool({
  name: 'kleron_preview_snapshot',
  description:
    'Read the live preview as a pruned accessibility tree — roles, names, values and states as an ' +
    'indented text outline. The text-legible alternative to a screenshot for models without vision. ' +
    'Pass a CSS `selector` to scope to one element subtree; omit for the whole page. Observe tier.',
  inputSchema: {
    selector: z
      .string()
      .optional()
      .describe(
        'CSS selector to scope the snapshot to one element subtree; omit for the whole page'
      )
  },
  gate: gatePreviewControl,
  async handler({ selector }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_snapshot',
      { selector },
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    try {
      const snap = await capturePreviewSnapshot(session.id, { selector })
      return textResult(JSON.stringify({ url: session.url, ...snap }))
    } catch (err) {
      return textResult(`Failed to snapshot the preview: ${errMessage(err)}`, true)
    }
  }
})

const previewConsole = defineTool({
  name: 'kleron_preview_console',
  description:
    "Read the live preview's buffered console output — console.* calls and uncaught exceptions " +
    'captured since the page went live. Most useful right after a change, to see what broke. Filter ' +
    'by minimum `level` (error → errors only; warn → warnings and errors; …) and by `since` (pass the ' +
    'largest `at` you saw to poll only new lines). Observe tier.',
  inputSchema: {
    since: z
      .number()
      .optional()
      .describe(
        'Only return entries with `at` greater than this ms-epoch value (from a prior read)'
      ),
    level: z
      .enum(['debug', 'info', 'log', 'warn', 'error'])
      .optional()
      .describe('Minimum level to include')
  },
  gate: gatePreviewControl,
  async handler({ since, level }, ctx) {
    const session = readyPreviewSession()
    if (!session)
      return textResult(
        JSON.stringify({
          running: false,
          note: 'No live preview is running — the console cannot be read. Start it with kleron_preview_start; do not treat an empty result as "no errors".'
        })
      )
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_console',
      {},
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    return textResult(
      JSON.stringify(getPreviewReadback().readConsole(session.id, { since, level }))
    )
  }
})

const previewNetwork = defineTool({
  name: 'kleron_preview_network',
  description:
    "Read the live preview's buffered network requests — failed requests only by default (4xx/5xx " +
    'and connection failures), with method, URL, status and failure text. Set `failedOnly:false` for ' +
    'the full request log (noisier). Authorization-class headers and token-ish query params are ' +
    'redacted. Observe tier.',
  inputSchema: {
    failedOnly: z
      .boolean()
      .optional()
      .describe('Default true — only failed requests. false → every request in the buffer')
  },
  gate: gatePreviewControl,
  async handler({ failedOnly }, ctx) {
    const session = readyPreviewSession()
    if (!session)
      return textResult(
        JSON.stringify({
          running: false,
          note: 'No live preview is running — network activity cannot be read. Start it with kleron_preview_start; do not treat an empty result as "no failed requests".'
        })
      )
    const grant = await gatePreview(
      ctx,
      'observe',
      'kleron_preview_network',
      {},
      PREVIEW_CONTROL_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('control the preview', grant.message)

    return textResult(JSON.stringify(getPreviewReadback().readNetwork(session.id, { failedOnly })))
  }
})

const PREVIEW_EVALUATE_PROMPT =
  'Agent wants to run JavaScript inside the live preview page — this executes arbitrary code in your ' +
  'running app (same origin only) and can read or change its state'

/** Cap the serialized evaluate result so a huge return can't blow the tool result. */
const MAX_EVALUATE_RESULT_CHARS = 20_000

const previewEvaluate = defineTool({
  name: 'kleron_preview_evaluate',
  description:
    'Run a JavaScript expression in the live preview page and return its value (promises are awaited). ' +
    'Runs in the page origin, so it can read and mutate app state — the most powerful preview tool. ' +
    'Disabled unless turned on in settings; the first evaluate of a session asks a separate approval.',
  inputSchema: {
    expression: z.string().describe('JavaScript expression to evaluate in the page context')
  },
  gate: gatePreviewEvaluate,
  async handler({ expression }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'evaluate',
      'kleron_preview_evaluate',
      { expression },
      PREVIEW_EVALUATE_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('evaluate in the preview', grant.message)

    try {
      const { result } = await cdpEvaluate(toCdpSession(session), { expression })
      let serialized: string
      try {
        serialized = JSON.stringify(result ?? null) ?? 'null'
      } catch {
        serialized = String(result)
      }
      const truncated = serialized.length > MAX_EVALUATE_RESULT_CHARS
      return textResult(
        JSON.stringify({
          url: session.url,
          truncated,
          result: truncated
            ? `${serialized.slice(0, MAX_EVALUATE_RESULT_CHARS)}…`
            : (result ?? null)
        })
      )
    } catch (err) {
      return textResult(`Failed to evaluate in the preview: ${errMessage(err)}`, true)
    }
  }
})

const PREVIEW_INPUT_PROMPT =
  'Agent wants to click and type in the live preview — this drives your running app (same origin ' +
  'only) and can hit real APIs and change real data, just as a user interacting with it would'

const previewClick = defineTool({
  name: 'kleron_preview_click',
  description:
    'Click an element in the live preview by CSS selector, dispatching a real mouse event (pointer + focus ' +
    'behaviour included, not a synthetic DOM click). The element is scrolled into view first. Fails without ' +
    'clicking if the selector matches nothing, matches many, or stays off-screen. Verify the result with a ' +
    'screenshot. Input tier — the first input action of a session asks its own approval, separate from observe.',
  inputSchema: {
    selector: z
      .string()
      .describe(
        'CSS selector of the single element to click, e.g. "#save" or "button[type=submit]"'
      )
  },
  gate: gatePreviewInput,
  async handler({ selector }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'input',
      'kleron_preview_click',
      { selector },
      PREVIEW_INPUT_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('drive input in the preview', grant.message)

    try {
      const result = await clickPreview(session.id, { selector })
      return textResult(JSON.stringify({ url: session.url, ...result }))
    } catch (err) {
      return textResult(`Failed to click in the preview: ${errMessage(err)}`, true)
    }
  }
})

const previewType = defineTool({
  name: 'kleron_preview_type',
  description:
    'Type text into an element in the live preview by CSS selector. The element is focused with a real click, ' +
    'then each character is dispatched as a real key event, so a framework controlled input (React/Vue) updates ' +
    'its component state — not just the DOM. Pass submit:true to dispatch a trailing Enter (form-then-submit). ' +
    'Verify with a screenshot. Input tier — the first input action of a session asks its own approval.',
  inputSchema: {
    selector: z.string().describe('CSS selector of the single field to type into'),
    text: z.string().describe('Text to type, one key event per character'),
    submit: z
      .boolean()
      .optional()
      .describe('Dispatch Enter after typing to submit the form (default false)')
  },
  gate: gatePreviewInput,
  async handler({ selector, text, submit }, ctx) {
    const session = readyPreviewSession()
    if (!session) {
      return textResult(
        'No live preview is running — start it with kleron_preview_start first.',
        true
      )
    }
    const grant = await gatePreview(
      ctx,
      'input',
      'kleron_preview_type',
      { selector, text, submit },
      PREVIEW_INPUT_PROMPT
    )
    if ('error' in grant) return grant.error
    if (!grant.allowed) return declined('drive input in the preview', grant.message)

    try {
      const result = await typePreview(session.id, { selector, text, submit })
      return textResult(JSON.stringify({ url: session.url, ...result }))
    } catch (err) {
      return textResult(`Failed to type in the preview: ${errMessage(err)}`, true)
    }
  }
})

// ── Kanban tools ─────────────────────────────────────────────────────────────

const kanbanGetBoard = defineTool({
  name: 'kleron_kanban_get_board',
  description:
    "Read the user's entire Kleron kanban board: its columns and every card. Returns null when " +
    'no board has been created yet. This can be large — only use it when you need the whole-board ' +
    'picture. To find a specific card or a single workstream, prefer kleron_kanban_list_cards with ' +
    'a "workstream" (or "status") filter, or kleron_kanban_get_card by taskId.',
  inputSchema: {},
  appendNudge: true,
  gate: gateKanban,
  async handler() {
    try {
      return textResult(JSON.stringify(kanbanService.getBoard()))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const kanbanListCards = defineTool({
  name: 'kleron_kanban_list_cards',
  description:
    'List kanban cards, filtered by column (status) and/or workstream. Returns cards sorted ' +
    'by column then position. When you have been given a workstream tag or id (e.g. "WA" or ' +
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
  gate: gateKanban,
  async handler({ status, workstream }, ctx) {
    try {
      const filter = status || workstream ? { status, workstream } : undefined
      const byTask = bindingsByTask()
      const cards = kanbanService.listCards(filter).map((card) => {
        const assignment = assignmentFor(card.taskId, byTask, ctx.conversationId)
        return assignment ? { ...card, assignment } : card
      })
      return textResult(JSON.stringify(cards))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const kanbanGetCard = defineTool({
  name: 'kleron_kanban_get_card',
  description: 'Read a single kanban card by its taskId. Returns null if not found.',
  inputSchema: {
    taskId: z.string().describe('The ULID taskId of the card')
  },
  appendNudge: true,
  gate: gateKanban,
  async handler({ taskId }, ctx) {
    try {
      const card = kanbanService.getCard(taskId)
      if (!card) return textResult(JSON.stringify(card))
      const assignment = assignmentFor(taskId, bindingsByTask(), ctx.conversationId)
      return textResult(JSON.stringify(assignment ? { ...card, assignment } : card))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const kanbanCreateCard = defineTool({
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
    body: z.string().optional().describe('Markdown description / body of the card')
  },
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
      body
    },
    ctx
  ) {
    const validationError = validateTriageCardCreate(status, triageKind)
    if (validationError) return textResult(validationError, true)
    const forceError = validateForceAssignment(workstream)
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
      const card = kanbanService.createCard({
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
        body
      })
      return textResult(JSON.stringify(kanbanCardSummary(card)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const kanbanUpdateCard = defineTool({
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
        'Move the card to this column id; use "blocked" when stuck, "in-review" after push, and "done" only with humanInstructed:true'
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
    body: z.string().optional().describe('Replace the markdown body'),
    order: z.number().optional().describe('Position within the column'),
    humanInstructed: z
      .boolean()
      .optional()
      .describe('Required for status:"done" only when the user asked in-conversation')
  },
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
      body,
      order,
      humanInstructed
    },
    ctx
  ) {
    const validationError = validateDoneStatusChange(status, humanInstructed)
    if (validationError) return textResult(validationError, true)
    const gate = await gateOr(
      ctx,
      'kleron_kanban_update_card',
      { taskId, status, workstream, humanInstructed },
      'Agent wants to update a kanban card'
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('update the card', gate.message)
    try {
      const card = kanbanService.updateCard(taskId, {
        title,
        status,
        priority,
        labels,
        ...(workstream !== undefined ? { workstream } : {}),
        ...(workstreamDependsOn !== undefined ? { workstreamDependsOn } : {}),
        ...(dependsOn !== undefined ? { dependsOn } : {}),
        ...(agent !== undefined ? { agent } : {}),
        ...(effort !== undefined ? { effort } : {}),
        body,
        order
      })
      maybeReleaseOnReview(card)
      return textResult(JSON.stringify(kanbanCardSummary(card)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const kanbanMoveCard = defineTool({
  name: 'kleron_kanban_move_card',
  description:
    `Move a kanban card to a different column. ${KANBAN_STATUS_LIFECYCLE_HINT} ` +
    `${KANBAN_DONE_LIFECYCLE_HINT} Requires user approval.`,
  inputSchema: {
    taskId: z.string().describe('The ULID taskId of the card to move'),
    status: z
      .string()
      .describe(
        'Destination column id; use "blocked" when stuck, "in-review" after push, and "done" only with humanInstructed:true'
      ),
    order: z.number().optional().describe('Position within the destination column'),
    humanInstructed: z
      .boolean()
      .optional()
      .describe('Required for status:"done" only when the user asked in-conversation')
  },
  gate: gateKanban,
  async handler({ taskId, status, order, humanInstructed }, ctx) {
    const validationError = validateDoneStatusChange(status, humanInstructed)
    if (validationError) return textResult(validationError, true)
    const gate = await gateOr(
      ctx,
      'kleron_kanban_move_card',
      { taskId, status, humanInstructed },
      `Agent wants to move a card to "${status}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('move the card', gate.message)
    try {
      const card = kanbanService.moveCard(taskId, status, order)
      maybeReleaseOnReview(card)
      return textResult(JSON.stringify(kanbanCardSummary(card)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const kanbanDeleteCard = defineTool({
  name: 'kleron_kanban_delete_card',
  description:
    'Delete a kanban card by its taskId. Requires user approval. Returns whether a card was removed.',
  inputSchema: {
    taskId: z.string().describe('The ULID taskId of the card to delete')
  },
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
      return textResult(JSON.stringify({ deleted: kanbanService.deleteCard(taskId, { archive }) }))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const openCard = defineTool({
  name: 'kleron_open_card',
  description:
    'Focus the Kanban panel and highlight a card in the UI. Until richer navigation lands, ' +
    'this primarily brings the board forward. Requires user approval.',
  inputSchema: {
    taskId: z.string().describe('The ULID taskId of the card to surface in the UI')
  },
  gate: gateKanban,
  async handler({ taskId }, ctx) {
    let card: KanbanCard | null
    try {
      card = kanbanService.getCard(taskId)
    } catch (err) {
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

const taskStatus = defineTool({
  name: 'kleron_task_status',
  description:
    'Read the status of the kanban card THIS chat is working — resolved from the worktree ' +
    'binding, so no taskId is needed. Returns { bound: false } when this chat is not linked ' +
    'to a card.',
  inputSchema: {},
  gate: gateKanban,
  async handler(_args, ctx) {
    const card = boundCard(ctx.conversationId)
    if (!card) {
      return textResult(
        JSON.stringify({
          bound: false,
          message:
            'This chat is not linked to a kanban card. Use kleron_kanban_get_card with an explicit taskId instead.'
        })
      )
    }
    return textResult(JSON.stringify({ bound: true, ...kanbanCardSummary(card) }))
  }
})

const taskInReview = defineTool({
  name: 'kleron_task_in_review',
  description:
    'Move the card THIS chat is working to In Review — call it right after you push your ' +
    'branch. No taskId needed (resolved from the worktree binding). Never marks a card Done. ' +
    'Requires user approval.',
  inputSchema: {},
  gate: gateKanban,
  async handler(_args, ctx) {
    const taskId = resolveBoundTaskId(ctx.conversationId)
    if (!taskId) return textResult(noCardError, true)
    const gate = await gateOr(
      ctx,
      'kleron_kanban_move_card',
      { taskId, status: 'in-review' },
      'Agent wants to move its card to In Review'
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('move the card to In Review', gate.message)
    try {
      const card = kanbanService.moveCard(taskId, 'in-review')
      // Handing the card back to the user — release this chat's checkout (WS1-15).
      maybeReleaseOnReview(card)
      boundTaskIdCache.delete(ctx.conversationId)
      return textResult(JSON.stringify(kanbanCardSummary(card)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const taskBlocked = defineTool({
  name: 'kleron_task_blocked',
  description:
    'Move the card THIS chat is working to Blocked when you hit a blocker you cannot resolve, ' +
    'and surface the reason to the user in chat. No taskId needed (resolved from the worktree ' +
    'binding). Requires user approval.',
  inputSchema: {
    reason: z.string().describe('Short explanation of what is blocking the work')
  },
  gate: gateKanban,
  async handler({ reason }, ctx) {
    const taskId = resolveBoundTaskId(ctx.conversationId)
    if (!taskId) return textResult(noCardError, true)
    const gate = await gateOr(
      ctx,
      'kleron_kanban_move_card',
      { taskId, status: 'blocked', reason },
      `Agent is blocked: ${reason}`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('move the card to Blocked', gate.message)
    try {
      const card = kanbanService.moveCard(taskId, 'blocked')
      // Surface *why* in the chat transcript so the user can unblock it.
      ctx.emit({
        type: 'agent:reasoning',
        message: `Blocked: ${reason}`,
        content: `Blocked: ${reason}`
      })
      return textResult(JSON.stringify(kanbanCardSummary(card)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const kanbanAssignToMe = defineTool({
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
  gate: gateKanban,
  async handler({ taskId, reassign }, ctx) {
    const projectPath = getCurrentProjectPath()
    if (!projectPath) return textResult('No project is open — cannot check out a card.', true)
    let card: KanbanCard | null
    try {
      card = kanbanService.getCard(taskId)
    } catch (err) {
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
      return textResult(errMessage(err), true)
    }
  }
})

const kanbanUnassign = defineTool({
  name: 'kleron_kanban_unassign',
  description:
    "Release THIS chat's checkout of its kanban card (WS1-15) — the inverse of " +
    'kleron_kanban_assign_to_me. No taskId needed (resolved from your conversation). Only releases ' +
    'a chat checkout, never a worktree binding. Prefer kleron_task_in_review when handing work ' +
    'back to the user — it releases the checkout for you.',
  inputSchema: {},
  gate: gateKanban,
  async handler(_args, ctx) {
    const projectPath = getCurrentProjectPath()
    if (!projectPath) return textResult('No project is open.', true)
    const taskId = resolveBoundTaskId(ctx.conversationId)
    if (!taskId) return textResult('This chat is not checked out to any card.', true)
    try {
      const released = releaseChatAssignment(projectPath, taskId, ctx.conversationId)
      boundTaskIdCache.delete(ctx.conversationId)
      return textResult(JSON.stringify({ released, taskId }))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

// ── Wiki tools ─────────────────────────────────────────────────────────────

const wikiList = defineTool({
  name: 'kleron_wiki_list',
  description:
    'List all wiki documents in the `.kleron/wiki/` vault. Returns an empty array when no vault exists yet.',
  inputSchema: {},
  gate: gateWiki,
  async handler() {
    try {
      return textResult(JSON.stringify(wikiService.list()))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const wikiRead = defineTool({
  name: 'kleron_wiki_read',
  description:
    'Read a single wiki document by its vault-relative name (without the `.md` extension). Returns null when not found.',
  inputSchema: {
    name: z.string().describe('Vault-relative document name, e.g. "architecture" or "notes/setup"')
  },
  gate: gateWiki,
  async handler({ name }) {
    try {
      return textResult(JSON.stringify(wikiService.read(name)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const wikiSearch = defineTool({
  name: 'kleron_wiki_search',
  description:
    'Search wiki documents and board cards by title and content. Returns scored results.',
  inputSchema: {
    query: z.string().describe('Search query')
  },
  gate: gateWiki,
  async handler({ query }) {
    try {
      return textResult(JSON.stringify(wikiService.search(query)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const wikiCreate = defineTool({
  name: 'kleron_wiki_create',
  description:
    'Create a new wiki document in the vault. The vault is created lazily on first write. Requires user approval.',
  inputSchema: {
    title: z.string().describe('Document title (required)'),
    name: z
      .string()
      .optional()
      .describe('Explicit vault-relative name/slug. Derived from title when omitted.'),
    body: z.string().optional().describe('Initial markdown body')
  },
  gate: gateWiki,
  async handler({ title, name, body }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_wiki_create',
      { title, name },
      `Agent wants to create wiki doc: "${title}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('create the wiki doc', gate.message)
    try {
      const doc = wikiService.create({ title, name, body })
      return textResult(JSON.stringify(doc))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const wikiUpdate = defineTool({
  name: 'kleron_wiki_update',
  description:
    'Update the title or body of an existing wiki document. The filename is immutable so wikilinks stay valid. Requires user approval.',
  inputSchema: {
    name: z.string().describe('Vault-relative document name (immutable identifier)'),
    title: z.string().optional().describe('New document title'),
    body: z.string().optional().describe('Replacement markdown body')
  },
  gate: gateWiki,
  async handler({ name, title, body }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_wiki_update',
      { name },
      `Agent wants to update wiki doc: "${name}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('update the wiki doc', gate.message)
    try {
      const doc = wikiService.update(name, { title, body })
      return textResult(JSON.stringify(doc))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const openDoc = defineTool({
  name: 'kleron_open_doc',
  description:
    'Focus the Wiki panel and open a document in the UI. Falls back to a plain file-open until the Wiki panel ships. Requires user approval.',
  inputSchema: {
    path: z.string().describe('Vault-relative document name to open in the UI')
  },
  gate: gateWiki,
  async handler({ path: docPath }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_open_doc',
      { path: docPath },
      `Agent wants to open wiki doc: "${docPath}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('open the wiki doc', gate.message)

    broadcast(KLERON_OPEN_DOC_CHANNEL, { path: docPath })
    slog('open-doc-broadcast', { conversationId: ctx.conversationId, path: docPath })
    return textResult(
      JSON.stringify({ path: docPath, channel: KLERON_OPEN_DOC_CHANNEL, openRequested: true })
    )
  }
})

// ── Artifact tools ───────────────────────────────────────────────────────────

const createArtifact = defineTool({
  name: 'kleron_create_artifact',
  description: CREATE_ARTIFACT_DESCRIPTION,
  inputSchema: createArtifactShape,
  gate: gateArtifacts,
  async handler({ id, type, title, path: sourcePath, network }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_create_artifact',
      { id, type, title, path: sourcePath, network },
      id
        ? `Agent wants to publish a new version of artifact "${title}"`
        : `Agent wants to create a ${type} artifact: "${title}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('create the artifact', gate.message)

    let result: ReturnType<typeof artifactStoreService.ingest>
    try {
      result = artifactStoreService.ingest({ id, type, title, path: sourcePath, network })
    } catch (err) {
      return textResult(errMessage(err), true)
    }

    const openPayload = {
      id: result.id,
      type: result.meta.type,
      title: result.meta.title,
      version: result.version
    }
    broadcast(KLERON_OPEN_ARTIFACT_CHANNEL, openPayload)
    // Inline transcript reference (WS14-7). Separate from the open broadcast:
    // that one routes a panel, this one lands a persisted card in the chat the
    // tool call came from, so the artifact stays reachable after a restart.
    ctx.emit({
      type: 'agent:artifact',
      message: `Artifact published: ${result.meta.title}`,
      artifact: openPayload
    })
    slog('open-artifact-broadcast', {
      conversationId: ctx.conversationId,
      id: result.id,
      version: result.version,
      changed: result.changed
    })

    return textResult(
      JSON.stringify({
        id: result.id,
        version: result.version,
        type: result.meta.type,
        title: result.meta.title,
        // False when the source was byte-identical to the latest version, so no
        // new version was written — tell the model rather than implying a bump.
        changed: result.changed,
        channel: KLERON_OPEN_ARTIFACT_CHANNEL,
        openRequested: true
      })
    )
  }
})

/**
 * The self-review half of the artifact loop (WS14-9) — and the reason artifacts
 * mount in a `WebContentsView` rather than a sandboxed iframe.
 *
 * Deliberately *not* behind `gateOr`: the whole point is that an agent can spot
 * its own visual defect and ship a fixed version unattended, and a permission
 * prompt on a read-only look at a page the agent itself just published would put
 * a human back in the middle of exactly the loop this closes.
 */
const screenshotArtifact = defineTool({
  name: 'kleron_screenshot_artifact',
  description: SCREENSHOT_ARTIFACT_DESCRIPTION,
  inputSchema: screenshotArtifactShape,
  gate: gateArtifacts,
  async handler({ id, version }, ctx) {
    const meta = artifactStoreService.get(id)

    let shot: ArtifactScreenshotResult
    try {
      shot = await captureArtifactScreenshot(id, version ?? 'latest')
    } catch (err) {
      // Even a failed capture reports the console: a page that threw during load
      // often can't be painted, and the exception is the answer the agent needs.
      const failedConsole = summarizeConsole(artifactConsoleLog.read(id))
      return textResult(
        JSON.stringify({ id, error: errMessage(err), console: failedConsole }),
        true
      )
    }

    const consoleSummary = summarizeConsole(artifactConsoleLog.read(id))
    slog('artifact-screenshot', {
      conversationId: ctx.conversationId,
      id,
      version: shot.version,
      bytes: shot.bytes,
      errorCount: consoleSummary.errorCount
    })

    return {
      content: JSON.stringify({
        id,
        title: meta?.title,
        version: shot.version,
        width: shot.width,
        height: shot.height,
        // Both a fallback for models that can't see the image block and the
        // handle a user needs to open the capture themselves.
        screenshotPath: shot.path,
        downscaled: shot.downscaled,
        console: consoleSummary
      }),
      isError: false,
      images: [{ base64: shot.base64, mimeType: shot.mimeType }]
    }
  }
})

// ── Workstream tools ─────────────────────────────────────────────────────────

const workstreamList = defineTool({
  name: 'kleron_workstream_list',
  description:
    'List the workstreams (higher-order card groupings) plus the effective config ' +
    '(type name, tag prefix, numbering model, forceAssignment). Returns the registry snapshot.',
  inputSchema: {},
  gate: gateWorkstreams,
  async handler() {
    try {
      return textResult(JSON.stringify(workstreamService.getSnapshot()))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const workstreamCreate = defineTool({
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
    humanInstructed: z
      .boolean()
      .optional()
      .describe(
        'True only when the user explicitly asked to create this workstream in-conversation'
      )
  },
  gate: gateWorkstreams,
  async handler({ name, tag, description, color, dependsOn, humanInstructed }, ctx) {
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
      const ws = workstreamService.createWorkstream({ name, tag, description, color, dependsOn })
      return textResult(JSON.stringify(ws))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const workstreamUpdate = defineTool({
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
      .describe('Replace the workstream tags this workstream depends on')
  },
  gate: gateWorkstreams,
  async handler({ tag, name, description, color, order, dependsOn }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_workstream_update',
      { tag },
      `Agent wants to update the workstream "${tag}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('update the workstream', gate.message)
    try {
      const ws = workstreamService.updateWorkstream(tag, {
        ...(name !== undefined ? { name } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(color !== undefined ? { color } : {}),
        ...(order !== undefined ? { order } : {}),
        ...(dependsOn !== undefined ? { dependsOn } : {})
      })
      return textResult(JSON.stringify(ws))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

// ── Parity verbs: propose_plan / ask_user / task_* / report_progress ─────────

const proposePlan = defineTool({
  name: 'kleron_propose_plan',
  description:
    'Present your implementation plan to the user for approval and wait for their decision. ' +
    'Call this when you are in plan mode and the plan is ready. ' +
    'Only one blocking interaction may be outstanding — do not call this while a question or another plan is awaiting the user. ' +
    'If the user requests changes, the result tells you their feedback — revise and call again. ' +
    'Do not begin implementation until a later turn.',
  inputSchema: {
    plan: z.string().describe('The complete implementation plan as markdown for the user to review')
  },
  gate: gateProposePlan,
  async handler({ plan }, ctx) {
    try {
      // Shaped exactly like Claude's native ExitPlanMode can_use_tool request so
      // the existing plan-review card renders it with zero UI changes.
      const decision = await ctx.requestDecision({
        toolName: 'ExitPlanMode',
        toolInput: { plan },
        message: 'Plan ready for review'
      })
      if (decision.behavior === 'allow') {
        return textResult(
          JSON.stringify({
            approved: true,
            message:
              'The user approved the plan. Stop here — implementation begins on the next user turn.'
          })
        )
      }
      return textResult(
        JSON.stringify({
          approved: false,
          feedback:
            decision.message ??
            'The user requested changes. Revise the plan and call kleron_propose_plan again.'
        })
      )
    } catch (err) {
      // Plan review runs long by nature — detach means "still under review",
      // not "rejected". Re-proposing would only hit the busy refusal.
      if (isDetached(err)) return textResult(INTERACTION_DETACHED_MESSAGE)
      return textResult(errMessage(err), true)
    }
  }
})

const askUser = defineTool({
  name: 'kleron_ask_user',
  description:
    'Ask the user one or more multiple-choice questions through the Kleron UI and wait for their answers. ' +
    'Use this whenever you need a decision, clarification, or preference from the user mid-task. ' +
    "Issue only one outstanding blocking interaction at a time — if a question or approval is already waiting, wait for the user's answer before calling this again. " +
    "Pack related choices into this call's questions array (max 4) instead of firing parallel calls. " +
    'Returns a JSON object mapping each question to the chosen option label(s), plus optional free-text notes.',
  inputSchema: {
    questions: z
      .array(
        z.object({
          question: z.string().describe('The complete question to ask the user'),
          header: z.string().optional().describe('Very short label/chip (max ~12 chars)'),
          multiSelect: z.boolean().optional().describe('Allow selecting multiple options'),
          options: z
            .array(
              z.object({
                label: z.string().describe('Concise display text for this choice'),
                description: z.string().optional().describe('What this option means or implies')
              })
            )
            .min(2)
            .describe('2-4 distinct choices; the user can always answer free-form')
        })
      )
      .min(1)
      .max(4)
  },
  gate: gateAskUser,
  async handler({ questions }, ctx) {
    try {
      const decision = await ctx.requestDecision({
        toolName: 'AskUserQuestion',
        toolInput: { questions },
        message: 'Question from agent'
      })
      if (decision.behavior === 'allow') {
        const input = decision.updatedInput ?? {}
        return textResult(
          JSON.stringify({
            answers: input.answers ?? {},
            ...(input.annotations ? { annotations: input.annotations } : {})
          })
        )
      }
      return textResult(
        `The user declined to answer.${decision.message ? ` Feedback: ${decision.message}` : ''}`
      )
    } catch (err) {
      // The user is slower than the MCP client's 60s request timeout — the
      // normal case for a multi-question planning card. Not an error: the card
      // is live and their answers arrive as the next user turn.
      if (isDetached(err)) return textResult(INTERACTION_DETACHED_MESSAGE)
      return textResult(errMessage(err), true)
    }
  }
})

const taskCreate = defineTool({
  name: 'kleron_task_create',
  description:
    'Add a task to the live checklist Kleron shows the user above the chat composer. ' +
    'Create tasks when starting multi-step work so the user can follow progress. ' +
    'Returns the taskId to use with kleron_task_update.',
  inputSchema: {
    subject: z.string().describe('Brief task title in imperative form'),
    activeForm: z
      .string()
      .optional()
      .describe('Present-continuous form shown while in progress (e.g. "Running tests")')
  },
  gate: gateTaskTools,
  async handler({ subject, activeForm }, ctx) {
    const count = nextTaskId(ctx.conversationId)
    ctx.emit({
      type: 'agent:tool-use',
      toolName: 'TaskCreate',
      toolInput: { subject, activeForm },
      message: `Task created: ${subject}`
    })
    return textResult(JSON.stringify({ taskId: String(count) }))
  }
})

const taskUpdate = defineTool({
  name: 'kleron_task_update',
  description:
    "Update a task on the user's live checklist — set status to in_progress when starting " +
    'and completed when done. Only mark completed when fully accomplished.',
  inputSchema: {
    taskId: z.string().describe('Id returned by kleron_task_create'),
    status: z.enum(['pending', 'in_progress', 'completed']).optional(),
    subject: z.string().optional().describe('New task title'),
    activeForm: z.string().optional().describe('New present-continuous form')
  },
  gate: gateTaskTools,
  async handler({ taskId, status, subject, activeForm }, ctx) {
    ctx.emit({
      type: 'agent:tool-use',
      toolName: 'TaskUpdate',
      toolInput: { taskId, status, subject, activeForm },
      message: `Task ${taskId} updated`
    })
    return textResult(JSON.stringify({ ok: true }))
  }
})

const reportProgress = defineTool({
  name: 'kleron_report_progress',
  description:
    'Surface a short progress note to the user in the Kleron chat transcript. ' +
    'Use sparingly for meaningful milestones during long-running work.',
  inputSchema: {
    message: z.string().describe('One-line progress note')
  },
  appendNudge: true,
  gate: gateAlways,
  async handler({ message }, ctx) {
    ctx.emit({ type: 'agent:reasoning', message, content: message })
    return textResult(JSON.stringify({ ok: true }))
  }
})

// ── General tools: open / create project, change settings ───────────────────
// Always exposed (gateAlways) — not behind a domain feature toggle — so an agent
// can help a user open or scaffold a project and tweak safe preferences from
// chat, which is especially useful in the welcome / onboarding flow.

/** The curated, safe subset of settings keys an agent may change via chat. */
const SAFE_SETTINGS_KEYS = [
  'chat.defaultModel',
  'appearance.colorMode',
  'appearance.primaryColor',
  'appearance.secondaryColor',
  'editor.fontSize',
  'editor.fontFamily',
  'editor.tabSize',
  'editor.formatOnSave'
] as const

const safeSettingsShape = {
  'chat.defaultModel': z
    .string()
    .optional()
    .describe('Default chat model id (e.g. "claude-sonnet")'),
  'appearance.colorMode': z
    .enum(['system', 'light', 'dark'])
    .optional()
    .describe('Light, dark, or follow the operating system'),
  'appearance.primaryColor': z
    .string()
    .optional()
    .describe('Primary theme color — a Tailwind color token (e.g. "amber", "blue")'),
  'appearance.secondaryColor': z
    .string()
    .optional()
    .describe('Secondary theme color — a Tailwind color token (e.g. "sky", "emerald")'),
  'editor.fontSize': z.number().optional().describe('Editor font size in px'),
  'editor.fontFamily': z.string().optional().describe('Editor font family stack'),
  'editor.tabSize': z.number().optional().describe('Editor tab width in spaces'),
  'editor.formatOnSave': z.boolean().optional().describe('Format files on save')
}

/** Apply one curated setting; SettingsService.set validates type/range/enum and throws. */
function applySafeSetting(key: keyof SettingsSchema, value: unknown): void {
  ;(settingsService.set as (k: keyof SettingsSchema, v: never) => void)(key, value as never)
}

const openProject = defineTool({
  name: 'kleron_open_project',
  description:
    'Open an existing project folder in Kleron by its absolute path. The path must exist and ' +
    'be a directory. Non-destructive — no approval required. Returns { path, name, opened }.',
  inputSchema: {
    projectPath: z.string().describe('Absolute path to the project folder to open')
  },
  gate: gateAlways,
  async handler({ projectPath }, ctx) {
    let resolved: string
    try {
      resolved = realpathSync(resolve(projectPath))
      if (!statSync(resolved).isDirectory()) {
        return textResult(`"${projectPath}" is not a directory.`, true)
      }
    } catch {
      return textResult(`No directory exists at "${projectPath}".`, true)
    }
    const name = basename(resolved)
    broadcast(KLERON_OPEN_PROJECT_CHANNEL, { path: resolved, name })
    slog('open-project-broadcast', { conversationId: ctx.conversationId, path: resolved })
    return textResult(JSON.stringify({ path: resolved, name, opened: true }))
  }
})

const createProject = defineTool({
  name: 'kleron_create_project',
  description:
    'Create a new project: makes the folder, runs `git init`, scaffolds the Kleron kanban board, ' +
    'and opens it in Kleron. `path` is the optional parent directory (defaults to the home folder). ' +
    'Non-destructive — fails rather than overwriting an existing non-empty folder. ' +
    'Returns { path, name, created }.',
  inputSchema: {
    name: z.string().describe('Project name — also used as the new folder name'),
    path: z
      .string()
      .optional()
      .describe('Absolute parent directory to create the project in (defaults to the home folder)')
  },
  gate: gateAlways,
  async handler({ name, path: parentPath }, ctx) {
    const folder = name.trim()
    if (!folder) return textResult('A project name is required.', true)
    if (/[/\\]/.test(folder) || folder === '.' || folder === '..') {
      return textResult('Project name must be a plain folder name (no path separators).', true)
    }

    let parent: string
    try {
      parent = realpathSync(resolve(parentPath ?? app.getPath('home')))
      if (!statSync(parent).isDirectory()) {
        return textResult(`Parent path "${parentPath}" is not a directory.`, true)
      }
    } catch {
      return textResult(`Parent directory does not exist: "${parentPath}".`, true)
    }

    const target = join(parent, folder)
    if (existsSync(target) && readdirSync(target).length > 0) {
      return textResult(`A non-empty folder already exists at "${target}".`, true)
    }

    try {
      mkdirSync(target, { recursive: true })
      await createGit(target).init()
      // Scaffold the board into the NEW project (not the currently-open one) by
      // pointing a one-off KanbanService at the target root.
      new KanbanService(() => target).init()
    } catch (err) {
      return textResult(`Failed to create project: ${errMessage(err)}`, true)
    }

    broadcast(KLERON_OPEN_PROJECT_CHANNEL, { path: target, name: folder })
    slog('create-project-broadcast', { conversationId: ctx.conversationId, path: target })
    return textResult(JSON.stringify({ path: target, name: folder, created: true }))
  }
})

const changeSettings = defineTool({
  name: 'kleron_change_settings',
  description:
    'Change a curated, safe subset of Kleron settings. Only these keys are accepted — sensitive, ' +
    'credential, and destructive settings cannot be changed through this tool. Pass only the keys ' +
    `you want to change. Requires user approval. Returns { applied }. Safe keys: ${SAFE_SETTINGS_KEYS.join(', ')}.`,
  inputSchema: safeSettingsShape,
  gate: gateAlways,
  async handler(args, ctx) {
    const changes = Object.entries(args).filter(([, v]) => v !== undefined) as [
      keyof SettingsSchema,
      unknown
    ][]
    if (changes.length === 0) {
      return textResult('No settings were provided to change.', true)
    }

    const summary = changes.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')
    const gate = await gateOr(
      ctx,
      'kleron_change_settings',
      { changes: Object.fromEntries(changes) },
      `Agent wants to change settings: ${summary}`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('change the settings', gate.message)

    const applied: Record<string, unknown> = {}
    try {
      for (const [key, value] of changes) {
        applySafeSetting(key, value)
        applied[key] = value
      }
    } catch (err) {
      // Surface a partial apply honestly: report what landed plus the failure.
      return textResult(JSON.stringify({ applied, error: errMessage(err) }), true)
    }
    return textResult(JSON.stringify({ applied }))
  }
})

// ── Workspace awareness (WS19-15) ────────────────────────────────────────────

/** Git branch + dirty state for one folder; null when it is not a git repo. */
async function folderGitInfo(
  folderPath: string
): Promise<{ branch: string; dirty: boolean } | null> {
  try {
    const status = await createGit(folderPath).status()
    return { branch: status.current ?? 'HEAD', dirty: !status.isClean() }
  } catch {
    // Not a git repo, or git unavailable — reported as no git info, not an error.
    return null
  }
}

/** Agent worktrees (`wt/*`) under a folder; empty for non-repos or on failure. */
async function folderWorktrees(folderPath: string): Promise<{ path: string; branch: string }[]> {
  try {
    return (await listWorktrees(folderPath)).map((w) => ({ path: w.path, branch: w.branch }))
  } catch {
    return []
  }
}

const workspaceInfo = defineTool({
  name: 'kleron_workspace_info',
  description:
    'List the folders (roots) that make up the current Kleron workspace. A Kleron workspace can ' +
    'span MULTIPLE folders — do not assume there is only one root. Returns, per folder: the ' +
    'absolute path, display name, whether it is the PM root (owns .kleron/ kanban + wiki), whether ' +
    'it is the active git repo, its current git branch and whether the working tree is dirty, and ' +
    'any agent worktrees under it. Call this to resolve the absolute path of a folder before ' +
    'reading or editing files that may live outside the active repo.',
  inputSchema: {},
  gate: gateAlways,
  async handler() {
    const workspace = getWorkspace()
    if (!workspace) return textResult('No workspace is open in Kleron.', true)

    const { activeRepo } = workspace
    const folders = await Promise.all(
      workspace.folders.map(async (f) => ({
        path: f.path,
        name: f.name,
        available: f.available,
        isPmRoot: f.id === workspace.pmRootId,
        isActiveRepo: activeRepo.kind === 'folder' && f.id === activeRepo.folderId,
        git: f.available ? await folderGitInfo(f.path) : null,
        worktrees: f.available ? await folderWorktrees(f.path) : []
      }))
    )

    return textResult(
      JSON.stringify({
        workspace: workspace.name,
        pmRoot: getPmRoot(),
        activeRepo:
          activeRepo.kind === 'worktree'
            ? { kind: 'worktree', path: activeRepo.path, branch: activeRepo.branch }
            : { kind: 'folder', path: getActiveRepoPath() },
        folders
      })
    )
  }
})

// ── Delegator tools (gated by agents.delegator.enabled) ──────────────────────

const delegate = defineTool({
  name: 'kleron_delegate',
  description:
    'Run a bounded job on a separate CHEAPER model (a small local model or a cheap tier) and get ' +
    'a jobId back immediately; collect the result with kleron_delegate_await. Prefer this over ' +
    'spawning your own subagent for read-and-digest work: point it at large files or wiki docs ' +
    'and ask for a summary or extraction — the cheaper model does the reading, so the raw content ' +
    'never enters your context and it costs a fraction of reading it yourself or launching a ' +
    'full-price subagent. It can also AUTHOR files for you: its tools are read file, grep, list ' +
    'dir, wiki read/search, write file and edit file, all confined to the project directory ' +
    '(paths outside it are rejected). Shell commands are refused unless the user enabled ' +
    'Settings → Delegator → Allow Shell Commands, so do not rely on builds or tests running. ' +
    'Give it a precise, self-contained brief — a cheap model will not infer intent — and say ' +
    'which file to write when you want output on disk. Start several jobs and await each to run ' +
    'them in parallel. Preload files/wikiDocs to seed its context. When smart routing is on, ' +
    'omit `model` and Kleron picks a model sized to the task (retrying once on a stronger one ' +
    'if it fails); steer it with taskClass, minTier/maxTier and needs instead.',
  inputSchema: {
    prompt: z
      .string()
      .describe(
        'The task for the cheaper model — be specific about the summary/extraction you want back'
      ),
    model: z
      .string()
      .optional()
      .describe(
        'Brand-qualified delegate id (e.g. "ollama:qwen3:8b", "openrouter:anthropic/claude-haiku-4.5" or "claude:haiku"); overrides smart routing and the configured default. Omit it to let Kleron choose'
      ),
    taskClass: z
      .enum(TASK_CLASSES)
      .optional()
      .describe('Routing hint: the kind of work. Ignored when model is set'),
    minTier: z
      .enum(TIERS)
      .optional()
      .describe('Routing hint: the cheapest tier allowed (local < cheap < standard < strong)'),
    maxTier: z
      .enum(TIERS)
      .optional()
      .describe(
        'Routing hint: the strongest tier allowed; may go above the usual one-tier-below-you cap'
      ),
    needs: z
      .array(z.enum(['write', 'vision', 'long-context']))
      .optional()
      .describe('Routing hint: hard capability requirements. Ignored when model is set'),
    files: z
      .array(z.string())
      .optional()
      .describe('Project-relative files to preload into the delegate context'),
    wikiDocs: z
      .array(z.string())
      .optional()
      .describe('Vault-relative wiki doc names to preload into the delegate context'),
    timeoutSeconds: z.number().optional().describe('Job wall-clock timeout (default 120, cap 600)')
  },
  gate: gateDelegator,
  async handler(args, ctx) {
    let resolved: DelegateResolution | null
    try {
      resolved = await resolveDelegateModel({
        explicit: args.model,
        prompt: args.prompt,
        files: args.files,
        wikiDocs: args.wikiDocs,
        hints: {
          ...(args.taskClass && { taskClass: args.taskClass }),
          ...(args.minTier && { minTier: args.minTier }),
          ...(args.maxTier && { maxTier: args.maxTier }),
          ...(args.needs && { needs: args.needs })
        },
        conversationId: ctx.conversationId
      })
    } catch (err) {
      if (err instanceof DelegateIdError) return textResult(err.message, true)
      return textResult(errMessage(err), true)
    }
    if (!resolved) {
      return textResult(
        'No delegate model is configured. Pass model (e.g. "ollama:qwen3:8b" or "claude:haiku"), ' +
          'set a default in Settings → agents.delegator.defaultDelegate, or fill the router ladder.',
        true
      )
    }
    const model = resolved.id
    const jobId = delegateJobService.start({
      conversationId: ctx.conversationId,
      emit: ctx.emit,
      model,
      prompt: args.prompt,
      files: args.files,
      wikiDocs: args.wikiDocs,
      timeoutSeconds: args.timeoutSeconds,
      source: resolved.source,
      ...(resolved.route && { route: resolved.route }),
      ...(resolved.escalation && { escalation: resolved.escalation })
    })
    return textResult(JSON.stringify({ jobId, model, status: 'started' }))
  }
})

const delegateAwait = defineTool({
  name: 'kleron_delegate_await',
  description:
    "Block until a delegate job (from kleron_delegate) finishes, then return the cheaper model's " +
    'result: { success, result, model, inputTokens, outputTokens, costUsd?, durationMs } or ' +
    '{ success:false, error }. Call once per jobId after starting the job(s), then fold the ' +
    'result into your work — you never had to read the source yourself.',
  inputSchema: {
    jobId: z.string().describe('The jobId returned by kleron_delegate'),
    timeoutSeconds: z
      .number()
      .optional()
      .describe(
        'Max seconds to block waiting (default 120); a timeout here does not cancel the job'
      )
  },
  gate: gateDelegator,
  async handler(args, ctx) {
    const result = await delegateJobService.await(
      ctx.conversationId,
      args.jobId,
      args.timeoutSeconds
    )
    if (!result) {
      return textResult(
        JSON.stringify({
          success: false,
          error: `No delegate job "${args.jobId}" for this conversation.`
        })
      )
    }
    // Rename `text` → `result` for the tool surface (design Q3); drop internals.
    const { text, ...rest } = result
    return textResult(JSON.stringify({ ...rest, result: text }))
  }
})

const delegateStatus = defineTool({
  name: 'kleron_delegate_status',
  description:
    'Peek at delegate jobs without blocking: pass a jobId for one job, or omit it to list all ' +
    "of this conversation's jobs (queued/running/done/failed).",
  inputSchema: {
    jobId: z.string().optional().describe('A specific jobId, or omit to list all jobs')
  },
  gate: gateDelegator,
  async handler(args, ctx) {
    return textResult(JSON.stringify(delegateJobService.status(ctx.conversationId, args.jobId)))
  }
})

// Diagnostic only — gated off by default (agents.delegator.router.exposePreviewTool).
const delegateRoute = defineTool({
  name: 'kleron_delegate_route',
  description:
    'DIAGNOSTIC: show which model smart routing WOULD pick for a kleron_delegate call without ' +
    'running anything — the task profile, tier, model, confidence, source, reasons and ' +
    'escalation path. Use it to debug the tier ladder or to confirm a pick before delegating. ' +
    'You normally do not need it: just call kleron_delegate without `model`. Takes the same ' +
    'prompt/files/wikiDocs and routing hints as kleron_delegate. Starts no job and costs no ' +
    'delegate budget (it may make one small profiling call).',
  inputSchema: {
    prompt: z.string().describe('The task you would pass to kleron_delegate'),
    taskClass: z.enum(TASK_CLASSES).optional().describe('Routing hint: the kind of work'),
    minTier: z.enum(TIERS).optional().describe('Routing hint: the cheapest tier allowed'),
    maxTier: z.enum(TIERS).optional().describe('Routing hint: the strongest tier allowed'),
    needs: z
      .array(z.enum(['write', 'vision', 'long-context']))
      .optional()
      .describe('Routing hint: hard capability requirements'),
    files: z
      .array(z.string())
      .optional()
      .describe('Project-relative files you would preload (sized, never read)'),
    wikiDocs: z
      .array(z.string())
      .optional()
      .describe('Vault-relative wiki doc names you would preload (sized, never read)')
  },
  gate: gateRoutePreview,
  async handler(args, ctx) {
    try {
      const preview = await previewDelegateRoute({
        prompt: args.prompt,
        files: args.files,
        wikiDocs: args.wikiDocs,
        hints: {
          ...(args.taskClass && { taskClass: args.taskClass }),
          ...(args.minTier && { minTier: args.minTier }),
          ...(args.maxTier && { maxTier: args.maxTier }),
          ...(args.needs && { needs: args.needs })
        },
        conversationId: ctx.conversationId
      })
      return textResult(JSON.stringify(preview))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

// ── Chat history ───────────────────────────────────────────────────────────

const chatSearch = defineTool({
  name: 'kleron_chat_search',
  description:
    "Full-text search this project's chat history and return the matching messages. Use it to " +
    'locate a past conversation from a detail you already know — a commit hash, a file path, an ' +
    'error string, a distinctive phrase. When the user shows you a screenshot of a past chat, ' +
    'read the distinctive text out of the image yourself and pass it as `query`; this tool ' +
    'searches text only. Returns conversationId + messageId, so a hit can be opened or read back.',
  inputSchema: {
    query: z
      .string()
      .describe(
        'Text to match. Tokens are ANDed, and each is matched literally — file paths, hashes ' +
          'and punctuation are safe to pass verbatim.'
      ),
    conversationId: z.string().optional().describe('Restrict the search to one conversation'),
    role: z
      .enum(['user', 'agent', 'system'])
      .optional()
      .describe('Only match messages from this speaker'),
    limit: z.number().int().min(1).max(25).optional().describe('Max results (default 5, max 25)'),
    includeContent: z
      .boolean()
      .optional()
      .describe(
        'Return each full message body instead of just a snippet. Off by default — whole ' +
          'messages are long, so narrow the search first and re-run with this on.'
      )
  },
  gate: gateAlways,
  async handler({ query, conversationId, role, limit, includeContent }) {
    const projectPath = getCurrentProjectPath()
    if (!projectPath)
      return textResult('No project is open — there is no chat history to search.', true)

    try {
      const results = searchMessages(projectPath, query, {
        conversationId,
        role,
        limit: limit ?? 5,
        includeContent
      })
      if (results.length === 0) return textResult(`No chat messages match "${query}".`)
      return textResult(JSON.stringify(results))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

/**
 * The registry. Order mirrors the former `buildServerFor` registration order so
 * the catalog presents tools to the model in a familiar sequence. Each tool's
 * `gate` is consulted by both consumers to decide exposure.
 */
export const KLERON_TOOLS: KleronTool[] = [
  // Parity verbs first (gated by capabilities/transport).
  askUser,
  taskCreate,
  taskUpdate,
  proposePlan,
  reportProgress,
  // General tools (always available — open/create project, change safe settings).
  openProject,
  createProject,
  changeSettings,
  workspaceInfo,
  // Domain tools.
  previewStatus,
  previewStart,
  previewStop,
  previewNavigate,
  previewCurrent,
  previewReload,
  previewScreenshot,
  previewSnapshot,
  previewConsole,
  previewNetwork,
  previewEvaluate,
  previewClick,
  previewType,
  kanbanGetBoard,
  kanbanListCards,
  kanbanGetCard,
  kanbanCreateCard,
  kanbanUpdateCard,
  kanbanMoveCard,
  kanbanDeleteCard,
  kanbanAssignToMe,
  kanbanUnassign,
  openCard,
  taskStatus,
  taskInReview,
  taskBlocked,
  workstreamList,
  workstreamCreate,
  workstreamUpdate,
  wikiList,
  wikiRead,
  wikiSearch,
  wikiCreate,
  wikiUpdate,
  openDoc,
  chatSearch,
  createArtifact,
  screenshotArtifact,
  // Delegator (gated by agents.delegator.enabled).
  delegate,
  delegateAwait,
  delegateStatus,
  delegateRoute,
  // Ouro loops (LM-23) — graph CRUD + run lifecycle; same surface on MCP + http.
  ...OURO_TOOLS
]

export function gatedKleronToolNames(gateInput: KleronToolGateInput): string[] {
  return KLERON_TOOLS.filter((tool) => tool.gate(gateInput)).map((tool) => tool.name)
}

const KLERON_TOOL_BY_NAME = new Map<string, KleronTool>(KLERON_TOOLS.map((t) => [t.name, t]))

/** Look up a Kleron tool by name. */
export function getKleronTool(name: string): KleronTool | undefined {
  return KLERON_TOOL_BY_NAME.get(name)
}

/** True when the name belongs to the shared Kleron MCP tool registry. */
export function isKleronTool(name: string): boolean {
  return KLERON_TOOL_BY_NAME.has(name)
}

/**
 * Execute a Kleron tool call in the http loop: validate the args against the
 * tool's zod schema, run the (self-gating, self-emitting) handler, and append the
 * bound-card lifecycle nudge to a successful read/progress result — exactly as
 * the MCP server does. Never throws: a failure becomes an error result.
 */
export async function dispatchKleronTool(
  name: string,
  input: Record<string, unknown>,
  ctx: KleronToolContext
): Promise<ToolResult> {
  const tool = getKleronTool(name)
  if (!tool) return textResult(`Unknown tool '${name}'.`, true)

  let parsed: Record<string, unknown>
  try {
    parsed = z.object(tool.inputSchema).parse(input) as Record<string, unknown>
  } catch (err) {
    return textResult(`Invalid arguments for '${name}': ${errMessage(err)}`, true)
  }

  let result: ToolResult
  try {
    result = await tool.handler(parsed, ctx)
  } catch (err) {
    return textResult(errMessage(err), true)
  }

  if (!result.isError) {
    const blocks = nudgeBlocks(tool, ctx.conversationId)
    if (blocks.length) return { ...result, content: [result.content, ...blocks].join('\n\n') }
  }
  return result
}
