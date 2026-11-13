/**
 * AntigravityCascadeClient.
 *
 * Phase 2A of `gemini-power-parity.md` section 6. Step 1 (transport only):
 * attach-or-spawn via the existing `AntigravityServerManager`, track a
 * workspace, and start or resume a Cascade trajectory -- `ensureCascade` and
 * everything above it. Step 2/3 (this file's other half): drive one turn --
 * `sendUserCascadeMessage` + `getCascadeTrajectorySteps` -- with the
 * generation/iteration bounds the plan's step 3 calls for. Step-to-
 * `StreamChunk` mapping lives in `AntigravityCascadeProtocol.ts`, not here;
 * this file only knows RPC shapes.
 *
 * Request/response shapes below are copied verbatim from the live probe in
 * `cascade-spike/step3-results.md` (2026-09-13) -- not re-derived from the
 * proto schema, per that plan's own evidence rule. `LoadTrajectory` is the
 * one exception: it was never exercised against a live server, only
 * confirmed to exist in the compiled descriptors as a `{cascadeId} -> {}`
 * call. Treat a `LoadTrajectory` rejection as "the cascade is gone" (server
 * respawned, trajectory deleted, or the descriptor's implied resume
 * semantics don't hold) rather than as a transport fault -- `ensureCascade`
 * below falls back to starting fresh rather than propagating the error.
 *
 * Cascade state (tracked workspaces, live trajectories) is in-memory on the
 * language server, not persisted by Kleron. A respawn or a hub swap
 * forgets it, which is why tracked-workspace bookkeeping here is keyed on
 * `AntigravityServerManager.endpointEpoch()` rather than cached forever.
 *
 * Bounds on `SendUserCascadeMessage`, confirmed live (step3-results.md):
 * `plannerConfig.completionConfigOverride.maxTokens` is honoured (a too-small
 * value flips `stopReason` to `STOP_REASON_MAX_TOKENS` and the server retries
 * with its own "cut off" message); `plannerConfig.maxOutputTokens` (the OTHER,
 * non-override field) is parsed and echoed back but silently ignored --
 * `maxOutputTokens: 1` still produced a 2,373-token response. Do not send that
 * field. `executorConfig.maxGeneratorInvocations` is honoured exactly (2/2
 * live tests). `executorConfig.researchOnly` did NOT block a write in one
 * test, confounded with `autoAllowAllInteractions: true` in the same request
 * -- treat it as unproven, not disproven, and this client does not set it.
 * `autoAllowAllInteractions` + `autoInteractionBehavior:
 * AUTO_INTERACTION_BEHAVIOR_ALLOW_ALL` are both set by default (the
 * `'auto-allow'` interaction mode) -- every probe before 2026-09-16 ran that
 * way, and without them a cascade needing permission parks in
 * `CORTEX_STEP_STATUS_WAITING` until `userInteractionTimeoutSeconds` expires.
 *
 * Permission gating (plan step 4) is [LIVE] as of 2026-09-16 -- see
 * PROTOCOL.md's interaction-modes section for the exact request/response.
 * The schema's `AutoInteractionBehavior` enum is exactly {UNSPECIFIED=0,
 * ALLOW_ALL=1, DENY_ALL=2} -- there is no ASK value. "Ask" is the absence of
 * an auto-behaviour: the `'ask'` mode omits both fields (`autoAllowAllInteractions`,
 * field 46, is marked deprecated in the descriptor; `autoInteractionBehavior`,
 * field 53, is its replacement) and the caller answers the resulting WAITING
 * step through `handleUserInteraction` below. Confirmed live: omitting both
 * fields parks `run_command` in WAITING with a `permission`-kind
 * `requestedInteraction` (NOT the `runCommand` arm the field name suggests --
 * see `CascadeUserInteractionDecision` below); `write_to_file` does NOT park
 * in WAITING under the same mode, so this gates shell commands only, not file
 * writes, at least for writes inside the tracked workspace (writes outside it
 * were not tested). `'deny-all'` remains [DESCRIPTOR-ONLY] -- never probed.
 */

import { existsSync } from 'fs'
import { errorMessage } from '../../../shared/errorStrategy'
import { fileURLToPath } from 'url'
import { AntigravityServerManager, DEFAULT_ANTIGRAVITY_MODEL_KEY } from './AntigravityServerManager'
import {
  contractErrorMessage,
  runCascadeContractCheck,
  trackedWorkspaceLimitFrom,
  type CascadeContractReport
} from './cascadeContract'
import { buildMcpServersConfig, type McpEndpointInput } from './cascadeMcpConfig'
import { buildAppendPromptSectionsConfig } from './cascadeSystemPrompt'

// Confirmed live (step3-results.md, probe a2/a3): StartCascade 400s with
// "CortexTrajectorySource is unspecified" when `source` is omitted. Both
// fields were always sent together in the probes that followed, so the pair
// is confirmed jointly sufficient; `trajectoryType`'s necessity alone is
// inferred, not independently proven.
const CASCADE_TRAJECTORY_SOURCE_CLIENT = 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT'
const CASCADE_TRAJECTORY_TYPE = 'CORTEX_TRAJECTORY_TYPE_CASCADE'

const ADD_TRACKED_WORKSPACE_TIMEOUT_MS = 30_000
const START_CASCADE_TIMEOUT_MS = 30_000
// Short: it sits in front of every send, and the turn works without it.
const SET_PERMISSION_PRESET_TIMEOUT_MS = 5_000
const LOAD_TRAJECTORY_TIMEOUT_MS = 30_000
// A blocking SendUserCascadeMessage returns at turn end (confirmed live:
// 6.71s/10.28s/27.58s calls tracked turn complexity, not a fixed "accepted"
// latency), so this needs the same long ceiling as the text loop's buffered
// GetModelResponse, not a short RPC timeout.
const SEND_USER_CASCADE_MESSAGE_TIMEOUT_MS = 600_000
const GET_CASCADE_TRAJECTORY_STEPS_TIMEOUT_MS = 30_000
// [LIVE] step3-results.md probe cancel1: 0.01s to accept.
const CANCEL_CASCADE_INVOCATION_TIMEOUT_MS = 30_000
// [DESCRIPTOR-ONLY] Never fired live. Same class of call as cancel (a unary
// ack with an empty response body), so it gets the same ceiling.
const HANDLE_CASCADE_USER_INTERACTION_TIMEOUT_MS = 30_000

// Mirrors AntigravityToolLoopProtocol's `maxIterations ?? 40` default -- same
// role (iteration cap), different mechanism (server-enforced, not client loop).
export const DEFAULT_MAX_GENERATOR_INVOCATIONS = 40
// The turn's output budget. Thinking and the visible response share it, so a
// model that reasons at length has less room left to answer, and overrunning
// is not graceful: observed live 2026-09-14, a turn blew this twice, each time
// being cut off mid-sentence with the server injecting "your previous response
// was cut off because it exceeded the output token limit". The fragment it had
// already emitted reached the user as the answer. 8192 was a placeholder from
// a probe that only established the units (cascade-spike/waste-reduction doc
// 04 §1c); it is too small for a coding agent that writes whole files.
// Unverified: whether the server clamps or rejects a larger value -- if turns
// start failing outright, suspect this first.
export const DEFAULT_COMPLETION_MAX_TOKENS = 32_768
// Placeholder, same probe convention used throughout step3-results.md.
export const DEFAULT_USER_INTERACTION_TIMEOUT_SECONDS = 30
// Matches GeminiAntigravityProvider's RUN_COMMAND_MAX_OUTPUT convention and
// the value every successful step3-results.md probe used.
export const DEFAULT_TOOL_OUTPUT_MAX_BYTES = 48_000

export interface StartCascadeResult {
  cascadeId: string
}

/**
 * Minimal typed view of `gemini_coder.Step` -- only the fields
 * `AntigravityCascadeProtocol`'s mapping needs. Deliberately loose
 * (`[key: string]: unknown`) rather than modeling all 158 `Step` fields: only
 * `listDirectory`/`viewFile`/`find`/`codeAction`/`generic`/`runCommand` (the
 * step types actually observed or documented) are typed further.
 */
export interface CascadeToolCallRef {
  id?: string
  name?: string
  argumentsJson?: string
  /** Set when the server itself could not parse the tool call's own JSON. */
  invalidJsonErr?: string
}

/**
 * `CortexStepMetadata.sourceTrajectoryStepInfo`, field 20. [LIVE] Populated on
 * every USER_INPUT step in step3-results.md / step3-mcp-results.md (probes b,
 * f1, mcp6, mcp7 -- 4 of 4), carrying the same `trajectoryId` that
 * `GetAllCascadeTrajectories` reports for the cascade (probe e1). NOT observed
 * on PLANNER_RESPONSE or ERROR_MESSAGE steps in the same probes (0 of 3), so
 * a turn must harvest it from its own USER_INPUT echo rather than expect it
 * on the step that needs answering. `stepIndex` was present on the second
 * turn's echo (`2`) and absent on the first (proto3 drops a zero), consistent
 * with an absolute index into the step list -- inference, not confirmed.
 */
export interface CascadeSourceTrajectoryStepInfo {
  trajectoryId?: string
  stepIndex?: number
  metadataIndex?: number
  cascadeId?: string
}

/**
 * `CortexStepMetadata.modelUsage`. [LIVE] On every DONE PLANNER_RESPONSE step
 * in the recorded fixtures (WS9-23), one per model call. The counts are proto
 * int64, so they arrive as decimal strings, and proto3 drops a zero, so any of
 * them can be absent. `outputTokens` is already `thinkingOutputTokens +
 * responseOutputTokens` (35 = 34 + 1, 663 = 570 + 93, 553 = 407 + 146), and
 * `inputTokens` excludes `cacheReadTokens` (a cached call reported 4,718 fresh
 * + 12,195 cached against 16,532 uncached the call before). See PROTOCOL.md,
 * "Token usage".
 */
export interface CascadeModelUsage {
  /** The served model's enum, e.g. `MODEL_PLACEHOLDER_M318`. */
  model?: string
  inputTokens?: string
  outputTokens?: string
  thinkingOutputTokens?: string
  responseOutputTokens?: string
  cacheReadTokens?: string
  apiProvider?: string
  /** `bot-<uuid>`, unique per model call. */
  messageId?: string
  responseHeader?: { sessionID?: string }
}

export interface CascadeStepMetadata {
  toolCall?: CascadeToolCallRef
  toolSummary?: string
  toolAction?: string
  modelUsage?: CascadeModelUsage
  sourceTrajectoryStepInfo?: CascadeSourceTrajectoryStepInfo
}

export interface CascadePlannerResponse {
  response?: string
  thinking?: string
  toolCalls?: CascadeToolCallRef[]
  stopReason?: string
}

export interface CascadeErrorDetails {
  userErrorMessage?: string
  shortError?: string
  fullError?: string
}

export interface CascadeStep {
  type?: string
  status?: string
  metadata?: CascadeStepMetadata
  /** `Step.error`, field 31 -- sits OUTSIDE the `step` oneof. */
  error?: CascadeErrorDetails
  plannerResponse?: CascadePlannerResponse
  errorMessage?: {
    error?: CascadeErrorDetails
    shouldShowUser?: boolean
    shouldShowModel?: boolean
  }
  /** `Step.requestedInteraction`, field 56 -- also outside the oneof. */
  requestedInteraction?: unknown
  generic?: { args?: Record<string, unknown>; result?: { result?: string } }
  listDirectory?: unknown
  viewFile?: unknown
  find?: unknown
  codeAction?: unknown
  runCommand?: unknown
  finish?: unknown
  /**
   * Set on a `run_command`/`schedule` step once the server hands it to a
   * background task. Seen live on Antigravity 2.19.1 (WS21-38): absent while a
   * command is still inside its `WaitMsBeforeAsync` window, present from the
   * first RUNNING read after it goes async, and kept once it is DONE. `id` is
   * `<cascadeId>/task-<stepIndex>`, the same string the later
   * `task_notification` system message names as its sender.
   */
  taskDetails?: {
    id?: string
    title?: string
    /** The command line, for a `run_command`. */
    description?: string
    logUri?: string
    isDaemon?: boolean
  }
  /**
   * `Step.systemMessage`, field 114 -- `CortexStepSystemMessage {message,
   * eventType, agentMessage: AgentMessage {id, recipient, sender, priority,
   * content, hideFromUser, ...}}`. [DESCRIPTOR-ONLY] as an RPC shape: never
   * read off the wire, only from `descriptors.json`. The TEXT this carries,
   * however, is real -- pulled verbatim from an on-disk trajectory transcript
   * log (not the RPC response itself) where a server-posted SYSTEM_MESSAGE
   * step reported a background task/child cascade finishing mid-turn, e.g.
   * `"<SYSTEM_MESSAGE>\n[Message] timestamp=... sender=<id> priority=...
   * content=...\n</SYSTEM_MESSAGE>"` in `message`. `AntigravityCascadeProtocol`
   * reads `agentMessage.{sender,content}` first and falls back to regexing
   * `message` for exactly that transcript shape -- see its `system_message`
   * event and PROTOCOL.md's "Background work and self-resuming turns" section.
   */
  systemMessage?: {
    message?: string
    eventType?: string
    agentMessage?: { sender?: string; content?: string; priority?: string }
  }
  /**
   * `Step.invokeSubagent`, field 143 -- step type
   * `CORTEX_STEP_TYPE_INVOKE_SUBAGENT` -- `CortexStepInvokeSubagent {
   * subagents: SubagentSpec[] {typeName, role, initialPrompt, model, ...},
   * results: SubagentResult[] {conversationId, logAbsoluteUri,
   * workspaceUris[]}, taskMode}`. [DESCRIPTOR-ONLY]: never observed typed on
   * the wire -- the one real trajectory transcript that exercised
   * `invoke_subagent` carried its result as GENERIC step text ("Created the
   * following subagents:\n{...}\n{...}", one JSON blob per child, each with a
   * `conversationId` key) rather than this typed shape. Both are handled: see
   * `extractResultPayload`'s `CORTEX_STEP_TYPE_INVOKE_SUBAGENT` case and the
   * `subagents_spawned` event's generic-text regex fallback.
   */
  invokeSubagent?: {
    subagents?: Array<{ typeName?: string; role?: string; initialPrompt?: string; model?: string }>
    results?: Array<{ conversationId?: string; logAbsoluteUri?: string }>
  }
  /**
   * `Step.mcpTool` -- step type `CORTEX_STEP_TYPE_MCP_TOOL`, the result of a
   * `call_mcp_tool` gateway call. `CortexStepMcpTool {serverName, toolCall,
   * oneof result {resultString, resultUri}, ...}` per the 2.31.0 descriptors;
   * `serverName`, `toolCall` (the inner tool's own name and arguments) and
   * `resultString` seen live 2026-11-13. `resultUri` is descriptor-only.
   */
  mcpTool?: {
    serverName?: string
    toolCall?: CascadeToolCallRef
    resultString?: string
    resultUri?: string
  }
  [key: string]: unknown
}

export interface GetCascadeTrajectoryStepsResult {
  steps?: CascadeStep[]
}

/**
 * How the server should treat a tool that wants the user's say-so mid-turn.
 * Maps onto `CascadeToolConfig` fields 46/53 -- see the file header for the
 * enum and the evidence status of each value.
 *
 * - `'auto-allow'` (default): today's exact wire shape, [LIVE] in every probe.
 * - `'ask'`: omit both auto fields so the server has no standing instruction.
 *   [LIVE] as of 2026-09-16: parks `run_command` in WAITING with
 *   `Step.requestedInteraction` set to a `permission` arm (not `runCommand`
 *   -- see `CascadeUserInteractionDecision` below). `write_to_file` does NOT
 *   park in WAITING under this mode (confirmed live, same probe) -- so this
 *   protects shell commands, not file edits, at least for edits inside the
 *   tracked workspace. Callers MUST pair this with an
 *   `AntigravityCascadeProtocol` interaction handler and a much larger
 *   `userInteractionTimeoutSeconds` than the 30s probe placeholder -- a
 *   human answering a permission prompt takes minutes, not seconds.
 * - `'deny-all'`: `AUTO_INTERACTION_BEHAVIOR_DENY_ALL`. [DESCRIPTOR-ONLY]; a
 *   candidate for a read-only / planning mode, untested against a write.
 */
export type CascadeInteractionMode = 'auto-allow' | 'ask' | 'deny-all'

/**
 * The `interaction` oneof of `exa.cortex_pb.CascadeUserInteraction`. Field
 * numbers differ from the matching `RequestedInteraction` arms but the JSON
 * keys are identical, so a handler can answer under the same key the WAITING
 * step asked with. `permission` is [LIVE] as of 2026-09-16: `{allow: true}`
 * and `{allow: false, userDenyInstruction}` were both confirmed against a
 * real `run_command` WAITING step -- `HandleCascadeUserInteraction` returned
 * 200 either way, and the turn resumed to a `tool_result` (allow) or a
 * `tool_error` carrying the deny instruction verbatim, then completed
 * normally (deny does not cancel the turn). The other six typed arms below
 * remain [DESCRIPTOR-ONLY] -- in particular `runCommand` was NOT what
 * `run_command` asked with, despite the matching name; its actual purpose is
 * unconfirmed. The other twelve (deploy, browser*, runExtensionCode,
 * sendCommandInput, readUrlContent, ...) go through the string-keyed escape
 * hatch.
 */
export type CascadeUserInteractionDecision =
  | {
      runCommand: {
        confirm: boolean
        proposedCommandLine?: string
        submittedCommandLine?: string
        sandboxOverride?: boolean
      }
    }
  | {
      permission: {
        allow: boolean
        scope?: string
        editedTarget?: string
        persistGrants?: { allow?: string[]; deny?: string[]; ask?: string[] }
        userDenyInstruction?: string
      }
    }
  | { filePermission: { allow: boolean; scope?: string; absolutePathUri?: string } }
  | {
      askQuestion: {
        responses?: Array<{
          question?: string
          selectedOptionIds?: string[]
          writeInResponse?: string
          skipped?: boolean
        }>
        cancelled?: boolean
      }
    }
  | { mcp: { confirm: boolean } }
  | { approvalInteraction: { confirm: boolean } }
  | { elicitation: { action: string; contentJson?: string } }
  | Record<string, Record<string, unknown>>

/**
 * `exa.cortex_pb.CascadeUserInteraction` minus the fields this client never
 * sends (`remoteControlDetails`). `trajectoryId` and `stepIndex` sit
 * OUTSIDE the oneof and identify the WAITING step being answered.
 */
export type CascadeUserInteraction = {
  trajectoryId: string
  stepIndex: number
  /** Field 24: the client reporting that its own prompt timed out unanswered. */
  timedOut?: boolean
} & CascadeUserInteractionDecision

export interface SendCascadeMessageParams {
  cascadeId: string
  text: string
  /** A stable model KEY, or an already-resolved server enum (`MODEL_...`). */
  modelKeyOrEnum: string
  blocking: boolean
  maxGeneratorInvocations: number
  /** Defaults to `'auto-allow'`, the only mode ever run live. */
  interactionMode?: CascadeInteractionMode
  /** `plannerConfig.completionConfigOverride.maxTokens` -- omit to leave uncapped. */
  completionMaxTokens?: number
  userInteractionTimeoutSeconds: number
  toolOutputMaxBytes: number
  /** [LIVE] Kleron MCP endpoints to expose to this turn (step 6). Omit/empty for none. */
  mcpEndpoints?: McpEndpointInput[]
  /** Kleron system prompt / behavioral contract to append to the cascade turn (step 7). Omit/empty for none. */
  systemPrompt?: string
}

export interface EnsureCascadeParams {
  workspacePath: string
  /** A stable model KEY, or an already-resolved server enum (`MODEL_...`). */
  modelKeyOrEnum: string
  /** A previously-captured cascade id for this session, if any. */
  persistedCascadeId?: string
  timeoutMs?: number
  abortSignal?: AbortSignal
}

export interface EnsureCascadeResult {
  cascadeId: string
  /** True when an existing trajectory was reattached rather than started fresh. */
  resumed: boolean
}

/**
 * `C:\foo\bar` -> `C:/foo/bar`. `AddTrackedWorkspace` wants a plain
 * filesystem path with forward slashes and no `file://` scheme -- a
 * different format from `StartCascade`'s `workspaceUris` (see below).
 */
export function toTrackedWorkspacePath(workspacePath: string): string {
  return workspacePath.replace(/\\/g, '/')
}

/** `C:\foo\bar` -> `file:///C:/foo/bar`, the form `StartCascade.workspaceUris` wants. */
export function toWorkspaceUri(workspacePath: string): string {
  return `file:///${toTrackedWorkspacePath(workspacePath).replace(/^\/+/, '')}`
}

export function buildAddTrackedWorkspaceRequest(workspacePath: string): { workspace: string } {
  return { workspace: toTrackedWorkspacePath(workspacePath) }
}

/**
 * [LIVE 2026-09-25] Same shape as `AddTrackedWorkspace`; removal verified by
 * re-listing `GetWorkspaceInfos`.
 */
export function buildRemoveTrackedWorkspaceRequest(workspacePath: string): { workspace: string } {
  return { workspace: toTrackedWorkspacePath(workspacePath) }
}

/**
 * [LIVE 2026-09-25] The language server tracks at most this many workspaces
 * per server process. The next `AddTrackedWorkspace` fails with HTTP 429
 * `resource_exhausted: too many tracked workspaces` and does not recover on its
 * own; only an untrack or a server restart frees a slot. Every Kleron worktree
 * a Cascade session runs in takes one.
 */
export const TRACKED_WORKSPACE_LIMIT = 10

export function isTooManyTrackedWorkspacesError(err: unknown): boolean {
  return /too many tracked workspaces/i.test(String(err))
}

/** `file:///C:/a%20b` -> `C:\a b` (or a POSIX path); null for anything that is not a file URI. */
export function trackedWorkspaceUriToPath(uri: string): string | null {
  try {
    return fileURLToPath(uri)
  } catch {
    return null
  }
}

/**
 * Endpoint epochs already swept for stale workspaces. Module-level rather than
 * per-instance: every delegate run builds its own client, and one sweep per
 * server incarnation is enough.
 */
const sweptEpochs = new Map<string, Promise<void>>()

/**
 * One contract check per server incarnation, shared across clients for the
 * same reason as `sweptEpochs`. The settled report is kept separately so the
 * tracked-workspace error can read the server's cap without awaiting.
 */
const contractChecks = new Map<string, Promise<CascadeContractReport>>()
const contractReports = new Map<string, CascadeContractReport>()

function logContractReport(report: CascadeContractReport): void {
  // Plain console: this module stays Electron-free for the live harness, and
  // the diagnostics console tee records it in diagnostics.jsonl.
  const line = `[antigravity:contract] ${JSON.stringify(report)}`
  if (report.problems.length > 0) console.warn(line)
  else console.info(line)
}

export function buildStartCascadeRequest(
  workspacePath: string,
  modelEnum: string
): Record<string, unknown> {
  return {
    workspaceUris: [toWorkspaceUri(workspacePath)],
    // Bare enum string at this level -- a different shape from the
    // `{model: <enum>}` object `SendUserCascadeMessage.cascadeConfig
    // .plannerConfig.requestedModel` wants (that's a later step).
    requestedModel: modelEnum,
    source: CASCADE_TRAJECTORY_SOURCE_CLIENT,
    trajectoryType: CASCADE_TRAJECTORY_TYPE
  }
}

export function buildLoadTrajectoryRequest(cascadeId: string): { cascadeId: string } {
  return { cascadeId }
}

/**
 * `CascadeToolConfig` fields 46/53 for one interaction mode. Kept as a
 * separate function so the default arm is visibly byte-identical to the
 * live-probed body: both fields, both set. The `'ask'` arm sends neither
 * rather than an explicit `AUTO_INTERACTION_BEHAVIOR_UNSPECIFIED` -- proto3
 * JSON treats the two identically, and omitting is what a request that
 * relies on the server default looks like.
 */
function interactionToolConfigFields(mode: CascadeInteractionMode): Record<string, unknown> {
  switch (mode) {
    case 'ask':
      return {}
    case 'deny-all':
      return { autoInteractionBehavior: 'AUTO_INTERACTION_BEHAVIOR_DENY_ALL' }
    case 'auto-allow':
    default:
      return {
        autoAllowAllInteractions: true,
        autoInteractionBehavior: 'AUTO_INTERACTION_BEHAVIOR_ALLOW_ALL'
      }
  }
}

/**
 * `SendUserCascadeMessage` body. Field names and nesting copied verbatim from
 * the live probes that returned 200 (step3-results.md probes b1b/d1/d5/d6) --
 * see the file header for which bounds are honoured vs. silently ignored.
 * `modelEnum` must already be resolved (this is a pure function; the class
 * method below does the key -> enum resolution).
 */
export function buildSendUserCascadeMessageRequest(params: {
  cascadeId: string
  text: string
  modelEnum: string
  blocking: boolean
  maxGeneratorInvocations: number
  completionMaxTokens?: number
  userInteractionTimeoutSeconds: number
  toolOutputMaxBytes: number
  mcpEndpoints?: McpEndpointInput[]
  systemPrompt?: string
  interactionMode?: CascadeInteractionMode
}): Record<string, unknown> {
  const plannerConfig: Record<string, unknown> = {
    // `ModelOrAlias`, a DIFFERENT shape from StartCascade's bare enum string
    // (see buildStartCascadeRequest above) -- confirmed live: sending the
    // bare-string shape here 500s with "neither PlanModel nor RequestedModel
    // specified".
    requestedModel: { model: params.modelEnum },
    toolConfig: {
      ...interactionToolConfigFields(params.interactionMode ?? 'auto-allow'),
      userInteractionTimeoutSeconds: params.userInteractionTimeoutSeconds,
      toolOutput: { maxOutputBytes: params.toolOutputMaxBytes }
    }
  }
  // NOT `plannerConfig.maxOutputTokens` -- confirmed live to be parsed,
  // echoed back, and silently ignored (see file header). This is the field
  // that actually bounds one generation.
  if (typeof params.completionMaxTokens === 'number') {
    plannerConfig.completionConfigOverride = { maxTokens: params.completionMaxTokens }
  }
  // [LIVE] step3-mcp-results.md (probes mcp7/mcp8): this is the proven-live
  // path that puts Kleron's tools in the model's own next-turn tool
  // listing. `customAgentSpec.launchedMcpServers` (StartCascade) is a
  // documented dead end -- see cascadeMcpConfig.ts's file header.
  if (params.mcpEndpoints && params.mcpEndpoints.length > 0) {
    plannerConfig.customizationDiscoveryConfig = buildMcpServersConfig(params.mcpEndpoints)
  }
  // [LIVE] system-prompt-canary.md: this is the placement that works. The
  // same payload under `request.customAgentSpec` is rejected with HTTP 500
  // ("CustomAgentSpec is only allowed to specify builtin_agent ...") and the
  // turn never runs -- so a non-empty system prompt used to break the turn
  // outright rather than being quietly ignored. Here on plannerConfig
  // (field 41) it is accepted and read: a canary token injected this way was
  // echoed back by the model. Same level as customizationDiscoveryConfig
  // above, which is the other proven-live per-turn config channel.
  if (params.systemPrompt && params.systemPrompt.trim().length > 0) {
    plannerConfig.promptSectionCustomizationConfig = buildAppendPromptSectionsConfig(
      params.systemPrompt
    )
  }
  return {
    cascadeId: params.cascadeId,
    items: [{ text: params.text }],
    blocking: params.blocking,
    cascadeConfig: {
      plannerConfig,
      executorConfig: { maxGeneratorInvocations: params.maxGeneratorInvocations }
    }
  }
}

/** `stepOffset` is INCLUSIVE -- confirmed live (returns steps `>= stepOffset`). */
export function buildGetCascadeTrajectoryStepsRequest(
  cascadeId: string,
  stepOffset: number
): { cascadeId: string; stepOffset: number } {
  return { cascadeId, stepOffset }
}

/**
 * [LIVE] step3-results.md probe cancel1: `{cascadeId, killBackgroundTasks:
 * true}` returned 200, and the in-flight step transitioned to `DONE` (not
 * `CANCELED`) with `stopReason: STOP_REASON_CLIENT_STREAM_ERROR` -- the tell
 * a poll loop must check, per `AntigravityCascadeProtocol`'s
 * `STOP_REASON_CLIENT_STREAM_ERROR` export.
 */
export function buildCancelCascadeInvocationRequest(
  cascadeId: string,
  killBackgroundTasks = true
): { cascadeId: string; killBackgroundTasks: boolean } {
  return { cascadeId, killBackgroundTasks }
}

/**
 * `ForceStopCascadeTreeRequest {conversation_id (1)}`. [LIVE 2026-10-02,
 * WS21-24 E4] Returns `{stoppedConversationIds}` and moves a RUNNING step to
 * CANCELED within ~5s, like CancelCascadeInvocation. Neither ends the OS
 * process the step started. The conversation still takes the next turn.
 */
export function buildForceStopCascadeTreeRequest(conversationId: string): {
  conversationId: string
} {
  return { conversationId }
}

/**
 * `HandleCascadeUserInteractionRequest {cascadeId (1), interaction:
 * CascadeUserInteraction (2)}`. [LIVE] as of 2026-09-16 for the `permission`
 * arm without `remoteControlDetails`: confirmed 200 with an empty response
 * body (`{}`) for both an allow and a deny decision, in each case followed
 * by the step transitioning out of WAITING on the next poll. As with cancel,
 * the caller learns the outcome by polling the step's status, never from
 * this response. Other oneof arms untested.
 */
export function buildHandleCascadeUserInteractionRequest(
  cascadeId: string,
  interaction: CascadeUserInteraction
): { cascadeId: string; interaction: CascadeUserInteraction } {
  return { cascadeId, interaction }
}

export interface AntigravityCascadeClientOptions {
  /**
   * Resolve model keys strictly: a key missing from the live catalog fails
   * the start instead of running on `DEFAULT_ANTIGRAVITY_MODEL_KEY`. Delegates
   * set this — they are asked for a specific model and must run it or fail —
   * while chat sessions keep the fallback for persisted keys that aged out.
   */
  strictModel?: boolean
}

/**
 * The conversation permission preset that matches an interaction mode.
 * [LIVE 2026-11-11, 2.31.0] The per-turn `toolConfig` fields alone leave the
 * server on its sandbox-first default: a command is tried sandboxed with no
 * prompt, and only the model's `BypassSandbox` retry reaches the handler.
 * Where the sandbox cannot start (every attempt on the probe machine), each
 * command costs two failed attempts first, in every mode. A preset on the
 * conversation removes the sandbox leg:
 *
 * - `REQUEST_REVIEW`: every command parks in WAITING, once, before it runs.
 *   That is what `'ask'` promises, and what `'deny-all'` needs so its
 *   auto-deny sees every command.
 * - `TURBO`: commands run once, unprompted. `'auto-allow'` already answers
 *   the bypass prompt itself, so the sandbox was never a boundary there.
 */
export function permissionPresetFor(mode: CascadeInteractionMode): string {
  return mode === 'auto-allow' ? 'AGENT_PERMISSION_PRESET_TURBO' : PRESET_REQUEST_REVIEW
}

const PRESET_REQUEST_REVIEW = 'AGENT_PERMISSION_PRESET_REQUEST_REVIEW'

/**
 * `UpdateConversationAnnotationsRequest {cascadeId (1), annotations (2),
 * mergeAnnotations (3)}`. [LIVE 2026-11-11] `mergeAnnotations: true` leaves
 * the conversation's title and other annotations alone; the response is `{}`
 * and the preset reads back on `trajectorySummaries[id].annotations`.
 */
export function buildSetPermissionPresetRequest(
  cascadeId: string,
  permissionPreset: string
): Record<string, unknown> {
  return { cascadeId, annotations: { permissionPreset }, mergeAnnotations: true }
}

/**
 * [LIVE 2026-11-11] 2.29.0 answers HTTP 400 `failed_precondition:
 * permission_preset: conversation-scoped permissions are not enabled`. That
 * is the whole server saying no, so it is not asked again until it restarts.
 */
export function isConversationPresetUnsupportedError(err: unknown): boolean {
  return /conversation-scoped permissions are not enabled|HTTP 404: 404 page not found|"code":"unimplemented"/.test(
    String(err)
  )
}

/**
 * What is known about presets on the current server incarnation: the preset
 * last applied per cascade, and whether the server refuses them. Reset when
 * the endpoint epoch changes, so nothing outlives the server it describes.
 * Module-level for the same reason as `sweptEpochs`: every delegate run
 * builds its own client.
 */
const presets = { epoch: '', unsupported: false, applied: new Map<string, string>() }

export class AntigravityCascadeClient {
  private readonly server: AntigravityServerManager
  private readonly strictModel: boolean
  /** Workspace paths already tracked on the CURRENT endpoint, keyed by endpoint epoch. */
  private readonly trackedByEpoch = new Map<string, Set<string>>()

  constructor(server: AntigravityServerManager, opts: AntigravityCascadeClientOptions = {}) {
    this.server = server
    this.strictModel = opts.strictModel === true
  }

  /**
   * `AddTrackedWorkspace` once per workspace per server incarnation.
   * Idempotent to call repeatedly: a no-op once the workspace is tracked for
   * the current epoch.
   */
  async ensureWorkspaceTracked(
    workspacePath: string,
    timeoutMs = ADD_TRACKED_WORKSPACE_TIMEOUT_MS,
    abortSignal?: AbortSignal
  ): Promise<void> {
    await this.ensureContract()
    const epoch = this.server.endpointEpoch() ?? ''
    let tracked = this.trackedByEpoch.get(epoch)
    if (!tracked) {
      tracked = new Set()
      this.trackedByEpoch.set(epoch, tracked)
    }
    if (tracked.has(workspacePath)) return
    // Deleted worktrees and scratch dirs stay tracked forever otherwise, and
    // the server caps tracked workspaces (TRACKED_WORKSPACE_LIMIT). One sweep
    // per server incarnation keeps the table from filling with dead paths.
    // The promise is shared, not just a flag: a second session starting while
    // the first is still sweeping has to wait for the slots it frees, or its
    // own add hits the cap and then finds nothing left to sweep.
    let sweep = sweptEpochs.get(epoch)
    if (!sweep) {
      // A sweep that failed or was cancelled with its caller has freed
      // nothing: forget it, so the next session runs its own.
      const started: Promise<void> = this.sweepStaleWorkspaces(timeoutMs, abortSignal).then(
        () => undefined,
        () => {
          if (sweptEpochs.get(epoch) === started) sweptEpochs.delete(epoch)
        }
      )
      sweep = started
      sweptEpochs.set(epoch, sweep)
    }
    await sweep
    const add = (): Promise<unknown> =>
      this.server.callRpc(
        'AddTrackedWorkspace',
        buildAddTrackedWorkspaceRequest(workspacePath),
        timeoutMs,
        abortSignal
      )
    try {
      await add()
    } catch (err) {
      if (!isTooManyTrackedWorkspacesError(err)) throw err
      const freed = await this.sweepStaleWorkspaces(timeoutMs, abortSignal).catch(() => [])
      if (freed.length === 0) {
        const limit = trackedWorkspaceLimitFrom(contractReports.get(epoch), TRACKED_WORKSPACE_LIMIT)
        throw new Error(
          `Antigravity's language server tracks at most ${limit} workspaces ` +
            'and every tracked folder still exists, so this one cannot be added. Restart the ' +
            'Antigravity language server (restart Kleron, or the Antigravity IDE if it owns the ' +
            'server) to clear the list.'
        )
      }
      await add()
    }
    tracked.add(workspacePath)
  }

  /**
   * Check, once per server incarnation, that the server still offers what
   * Kleron depends on, and log one `[antigravity:contract]` report. A server
   * missing a required RPC fails here with an actionable message, before any
   * cascade starts, rather than mid-turn with a raw HTTP error.
   */
  async ensureContract(): Promise<CascadeContractReport> {
    const ep = await this.server.ensureRunning()
    const epoch = this.server.endpointEpoch() ?? ''
    let check = contractChecks.get(epoch)
    if (!check) {
      check = runCascadeContractCheck({
        callRpc: (method, body, timeoutMs) => this.server.callRpc(method, body, timeoutMs),
        getAvailableModels: () => this.server.getAvailableModels(ep),
        ideVersion: () => this.server.installedIdeVersion(),
        defaultModelKey: DEFAULT_ANTIGRAVITY_MODEL_KEY,
        owned: ep.owned
      }).then((report) => {
        contractReports.set(epoch, report)
        logContractReport(report)
        return report
      })
      contractChecks.set(epoch, check)
    }
    const report = await check
    if (report.fatal) {
      // Not cached: a misread must not lock Gemini chats out until the server
      // restarts. The next attempt checks again.
      contractChecks.delete(epoch)
      throw new Error(contractErrorMessage(report))
    }
    return report
  }

  /** Stop tracking a workspace, freeing one of the server's tracked-workspace slots. */
  async untrackWorkspace(
    workspacePath: string,
    timeoutMs = ADD_TRACKED_WORKSPACE_TIMEOUT_MS,
    abortSignal?: AbortSignal
  ): Promise<void> {
    await this.server.callRpc(
      'RemoveTrackedWorkspace',
      buildRemoveTrackedWorkspaceRequest(workspacePath),
      timeoutMs,
      abortSignal
    )
    this.trackedByEpoch.get(this.server.endpointEpoch() ?? '')?.delete(workspacePath)
  }

  /**
   * Untrack every workspace whose folder no longer exists on disk (removed
   * worktrees, cleaned-up scratch dirs). Never touches a folder that still
   * exists, since a live session may be using it. A path that is only
   * temporarily unreachable (a network share, an unmounted drive) reads as
   * gone and is untracked too; the next session on it simply re-adds it.
   * Returns the paths removed.
   */
  async sweepStaleWorkspaces(
    timeoutMs = ADD_TRACKED_WORKSPACE_TIMEOUT_MS,
    abortSignal?: AbortSignal
  ): Promise<string[]> {
    const infos = await this.server.callRpc<{
      workspaceInfos?: Array<{ workspaceUri?: string }>
    }>('GetWorkspaceInfos', {}, timeoutMs, abortSignal)
    const removed: string[] = []
    for (const info of infos.workspaceInfos ?? []) {
      const localPath = info.workspaceUri ? trackedWorkspaceUriToPath(info.workspaceUri) : null
      if (!localPath || existsSync(localPath)) continue
      try {
        await this.untrackWorkspace(localPath, timeoutMs, abortSignal)
        removed.push(localPath)
      } catch {
        // Best effort: one failed untrack must not stop the rest of the sweep.
      }
    }
    if (removed.length > 0) {
      console.info(`[AntigravityCascadeClient] untracked ${removed.length} stale workspace(s)`)
    }
    return removed
  }

  /**
   * A caller may hand us either a stable model KEY or an already-resolved
   * server enum. Short-circuiting the latter keeps a resolved enum from
   * costing a GetAvailableModels round trip.
   */
  private async toModelEnum(modelKeyOrEnum: string): Promise<string> {
    return modelKeyOrEnum.startsWith('MODEL_')
      ? modelKeyOrEnum
      : this.server.resolveModelEnum(modelKeyOrEnum, undefined, { fallback: !this.strictModel })
  }

  /** Start a brand-new Cascade trajectory for the workspace. */
  async startCascade(
    workspacePath: string,
    modelKeyOrEnum: string,
    timeoutMs = START_CASCADE_TIMEOUT_MS,
    abortSignal?: AbortSignal
  ): Promise<StartCascadeResult> {
    // Resolve the model first: a strict miss must not spend one of the
    // server's tracked-workspace slots on a cascade that never starts.
    const modelEnum = await this.toModelEnum(modelKeyOrEnum)
    await this.ensureWorkspaceTracked(workspacePath, timeoutMs, abortSignal)
    const res = await this.server.callRpc<{ cascadeId?: string }>(
      'StartCascade',
      buildStartCascadeRequest(workspacePath, modelEnum),
      timeoutMs,
      abortSignal
    )
    if (!res.cascadeId) {
      throw new Error('Antigravity StartCascade returned no cascadeId.')
    }
    return { cascadeId: res.cascadeId }
  }

  /**
   * Reattach to a previously-started trajectory. UNVERIFIED against a live
   * server (see file header) -- callers must treat a rejection as "the
   * cascade is gone", not as a transport fault.
   */
  async loadTrajectory(
    cascadeId: string,
    timeoutMs = LOAD_TRAJECTORY_TIMEOUT_MS,
    abortSignal?: AbortSignal
  ): Promise<void> {
    await this.server.ensureRunning()
    await this.server.callRpc(
      'LoadTrajectory',
      buildLoadTrajectoryRequest(cascadeId),
      timeoutMs,
      abortSignal
    )
  }

  /**
   * Resolve the cascade for a session: reattach to a persisted id if one was
   * given and is still live, otherwise start a fresh trajectory. The
   * workspace is (re-)tracked either way, since tracking does not survive a
   * server respawn.
   */
  async ensureCascade(params: EnsureCascadeParams): Promise<EnsureCascadeResult> {
    const { workspacePath, modelKeyOrEnum, persistedCascadeId, timeoutMs, abortSignal } = params
    await this.ensureWorkspaceTracked(workspacePath, timeoutMs, abortSignal)
    if (persistedCascadeId) {
      try {
        await this.loadTrajectory(persistedCascadeId, timeoutMs, abortSignal)
        return { cascadeId: persistedCascadeId, resumed: true }
      } catch (err) {
        // A cancelled reattach is not a stale id: starting a fresh cascade
        // here would run on after the user stopped.
        if (abortSignal?.aborted) throw err
        // Stale or unresolvable id -- fall through and start over.
      }
    }
    const started = await this.startCascade(workspacePath, modelKeyOrEnum, timeoutMs, abortSignal)
    return { cascadeId: started.cascadeId, resumed: false }
  }

  /**
   * Send one user turn to a running cascade. `SendUserCascadeMessageResponse`
   * has zero fields (confirmed live) -- the caller must poll
   * `getCascadeTrajectorySteps` for anything, including a non-blocking call's
   * acceptance. Resolves once the RPC call itself returns, which -- per
   * `blocking` -- is either near-instant (confirmed live: 0.06s) or turn-end
   * (confirmed live: 6.71s-27.58s, tracking turn complexity).
   */
  async sendUserCascadeMessage(
    params: SendCascadeMessageParams,
    timeoutMs = SEND_USER_CASCADE_MESSAGE_TIMEOUT_MS,
    abortSignal?: AbortSignal
  ): Promise<void> {
    const modelEnum = await this.toModelEnum(params.modelKeyOrEnum)
    await this.ensurePermissionPreset(
      params.cascadeId,
      params.interactionMode ?? 'auto-allow',
      abortSignal
    )
    await this.server.callRpc(
      'SendUserCascadeMessage',
      buildSendUserCascadeMessageRequest({ ...params, modelEnum }),
      timeoutMs,
      abortSignal
    )
  }

  /**
   * Put the conversation on the permission preset for `mode` (see
   * `permissionPresetFor`). One RPC when the mode changes, nothing otherwise.
   *
   * A server without presets is fine: the turn runs on its slower
   * sandbox-first default. A `TURBO` that fails to apply is fine too, for the
   * same reason. A `REQUEST_REVIEW` that fails is not: the conversation may
   * still carry `TURBO` from an earlier auto-allow turn (the annotation
   * outlives this process), and the server would run commands unprompted
   * whatever this turn asks for. That rejects, and the send does not happen.
   */
  async ensurePermissionPreset(
    cascadeId: string,
    mode: CascadeInteractionMode,
    abortSignal?: AbortSignal
  ): Promise<void> {
    const epoch = this.server.endpointEpoch() ?? ''
    if (presets.epoch !== epoch) {
      presets.epoch = epoch
      presets.unsupported = false
      presets.applied.clear()
    }
    if (presets.unsupported) return
    const preset = permissionPresetFor(mode)
    if (presets.applied.get(cascadeId) === preset) return
    try {
      await this.server.callRpc(
        'UpdateConversationAnnotations',
        buildSetPermissionPresetRequest(cascadeId, preset),
        SET_PERMISSION_PRESET_TIMEOUT_MS,
        abortSignal
      )
      if (presets.epoch === epoch) presets.applied.set(cascadeId, preset)
    } catch (err) {
      // Stop during the call: let it end the send, it is not a preset failure.
      if (abortSignal?.aborted) throw err
      if (isConversationPresetUnsupportedError(err)) {
        if (presets.epoch === epoch) presets.unsupported = true
        console.info(
          '[AntigravityCascadeClient] this server has no conversation permission presets'
        )
        return
      }
      if (preset === PRESET_REQUEST_REVIEW) {
        throw new Error(
          'Could not put this conversation back on asking before commands run, so the ' +
            `message was not sent. Send it again. (${errorMessage(err)})`
        )
      }
      console.warn(`[AntigravityCascadeClient] permission preset not applied: ${String(err)}`)
    }
  }

  /**
   * Fetch trajectory steps from `stepOffset` (inclusive) onward. Every probe
   * in step3-results.md returned in 0.01-0.12s, which is why the plan
   * defaults the turn transport to polling this instead of `blocking: true`.
   */
  async getCascadeTrajectorySteps(
    cascadeId: string,
    stepOffset: number,
    timeoutMs = GET_CASCADE_TRAJECTORY_STEPS_TIMEOUT_MS,
    abortSignal?: AbortSignal
  ): Promise<GetCascadeTrajectoryStepsResult> {
    return this.server.callRpc(
      'GetCascadeTrajectorySteps',
      buildGetCascadeTrajectoryStepsRequest(cascadeId, stepOffset),
      timeoutMs,
      abortSignal
    )
  }

  /**
   * Phase 2A step 9: stop an in-flight generation server-side. [LIVE]
   * step3-results.md probe cancel1 -- see buildCancelCascadeInvocationRequest.
   * `SendUserCascadeMessageResponse`-style empty-body response; the caller
   * must poll for the step's resulting `stopReason`, this call only accepts
   * the cancellation.
   */
  async cancelInvocation(
    cascadeId: string,
    killBackgroundTasks = true,
    timeoutMs = CANCEL_CASCADE_INVOCATION_TIMEOUT_MS,
    abortSignal?: AbortSignal
  ): Promise<void> {
    await this.server.callRpc(
      'CancelCascadeInvocation',
      buildCancelCascadeInvocationRequest(cascadeId, killBackgroundTasks),
      timeoutMs,
      abortSignal
    )
  }

  /**
   * The one way to stop a cascade server-side: end its generation and its
   * background tasks (CancelCascadeInvocation) and every subagent cascade
   * under it (ForceStopCascadeTree). Both go out together, so a caller that
   * waits on this is never racing the second one, and neither failing stops
   * the other. Resolves once both settle; never rejects.
   */
  async stopCascade(cascadeId: string, abortSignal?: AbortSignal): Promise<{ stopped: string[] }> {
    const [, tree] = await Promise.allSettled([
      this.cancelInvocation(cascadeId, true, undefined, abortSignal),
      this.forceStopCascadeTree(cascadeId)
    ])
    return { stopped: tree.status === 'fulfilled' ? tree.value : [] }
  }

  /**
   * Stop a conversation and every descendant cascade (subagents). See
   * buildForceStopCascadeTreeRequest. Returns the ids the server stopped.
   */
  async forceStopCascadeTree(
    conversationId: string,
    timeoutMs = CANCEL_CASCADE_INVOCATION_TIMEOUT_MS
  ): Promise<string[]> {
    const res = await this.server.callRpc<{ stoppedConversationIds?: string[] }>(
      'ForceStopCascadeTree',
      buildForceStopCascadeTreeRequest(conversationId),
      timeoutMs
    )
    return res?.stoppedConversationIds ?? []
  }

  /**
   * Plan step 4: answer a step parked in `CORTEX_STEP_STATUS_WAITING`.
   * [LIVE] -- see buildHandleCascadeUserInteractionRequest. Only
   * `AntigravityCascadeProtocol` calls this, and only when a host opted in
   * with an interaction handler; the default turn path never reaches it.
   * Empty response body: poll `getCascadeTrajectorySteps` for the step's
   * transition out of WAITING.
   */
  async handleUserInteraction(
    cascadeId: string,
    interaction: CascadeUserInteraction,
    timeoutMs = HANDLE_CASCADE_USER_INTERACTION_TIMEOUT_MS,
    abortSignal?: AbortSignal
  ): Promise<void> {
    await this.server.callRpc(
      'HandleCascadeUserInteraction',
      buildHandleCascadeUserInteractionRequest(cascadeId, interaction),
      timeoutMs,
      abortSignal
    )
  }

  /**
   * Subscribe to the server's push updates for one cascade (WS21-30,
   * `StreamAgentStateUpdates`; frame shape `[LIVE 2026-10-02]` in
   * PROTOCOL.md, E9). `onUpdate` receives each frame's `update`. Resolves
   * when the server ends the stream or the caller aborts; rejects on an HTTP
   * or transport error, which the caller treats as "fall back to polling".
   * The first frame is the cascade's current state, `fullyIdle: true` when
   * nothing is running; later frames omit `fullyIdle` while it is false.
   */
  async streamAgentState(
    cascadeId: string,
    onUpdate: (update: CascadeAgentStateUpdate) => void,
    abortSignal?: AbortSignal
  ): Promise<void> {
    const subscriberId = `kleron-${Math.random().toString(36).slice(2, 10)}`
    await this.server.streamRpc(
      'StreamAgentStateUpdates',
      { conversationId: cascadeId, subscriberId },
      (frame) => {
        const update = (frame as { update?: CascadeAgentStateUpdate } | null)?.update
        if (update && typeof update === 'object') onUpdate(update)
      },
      abortSignal
    )
  }
}

/**
 * One `StreamAgentStateUpdates` frame's `update` (`AgentStateUpdate` in the
 * published schema). Confirmed live 2026-10-02 (PROTOCOL.md, E9): the three
 * status fields are `CASCADE_RUN_STATUS_IDLE` | `RUNNING`; `fullyIdle` is
 * present only when true; `stepsUpdate` carries FULL step objects at the
 * given absolute indices, re-sent as a step changes (a `PLANNER_RESPONSE`
 * arrives many times while `GENERATING`, its `plannerResponse.response`
 * growing). Fields not listed here (`activeHook`, `stepHooks`,
 * `executorMetadata`, `backgroundTasksUpdate`, `costSummary`) are ignored
 * for now.
 */
export interface CascadeAgentStateUpdate {
  conversationId?: string
  trajectoryId?: string
  status?: string
  executableStatus?: string
  executorLoopStatus?: string
  fullyIdle?: boolean
  /** [LIVE 2026-11-11] How full the window is; see `readCascadeContextWindow`. */
  contextWindowUsage?: { estimatedTokensUsed?: number; maxContextTokens?: number }
  mainTrajectoryUpdate?: {
    trajectoryType?: string
    stepsUpdate?: {
      indices?: number[]
      steps?: CascadeStep[]
      totalLength?: number
    }
  }
  [k: string]: unknown
}
