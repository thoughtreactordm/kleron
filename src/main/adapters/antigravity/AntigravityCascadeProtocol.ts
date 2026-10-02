/**
 * AntigravityCascadeProtocol.
 *
 * Phase 2A steps 2-3 of `gemini-power-parity.md` section 6: drive one Cascade
 * turn and map `gemini_coder.Step` to a discriminated event union, the
 * Cascade-transport analogue of `AntigravityToolLoopProtocol.run()`. Not the
 * same shape of machine, deliberately: the text loop re-parses the model's
 * own text output as intent (hence its allowlist/brace-matching/
 * `<tool-output>`-sanitization hardenings against a model that could
 * fabricate a tool result inside the one channel it fully controls). Cascade
 * steps arrive pre-typed from the server -- there is no text to re-parse and
 * no channel the model can forge a result into (waste-reduction doc 04 §4)
 * -- so none of that hardening has an analogue here.
 *
 * Default transport is polling (`GetCascadeTrajectorySteps` every
 * `pollIntervalMs`), per the plan: confirmed live at 0.01-0.12s per call,
 * cheaper than holding an HTTP connection open for the whole turn.
 * `blocking: true` is supported (pass `blocking: true` to the constructor)
 * but only changes how long `SendUserCascadeMessage` itself takes; the same
 * polling loop runs afterward either way -- a blocking send just means the
 * first poll typically already finds the turn done.
 *
 * Step-type and status strings below are copied verbatim from
 * `cascade-spike/step3-results.md` (live-confirmed: USER_INPUT,
 * ERROR_MESSAGE, LIST_DIRECTORY, VIEW_FILE, FIND, CODE_ACTION, and the
 * DONE/ERROR/CANCELED/WAITING statuses) and from
 * `waste-reduction/04-cascade-transport.md` §3.1 (read from `descriptors.json`,
 * not guessed, but never exercised live: PLANNER_RESPONSE, GENERIC,
 * SYSTEM_MESSAGE, EPHEMERAL_MESSAGE, WAIT, FINISH, and the terminal-status
 * set). The live probe CONTRADICTED doc 04's "only `generic` is used"
 * assumption -- this build emits typed variants -- so each typed step is
 * mapped explicitly; `generic`/`runCommand` remain as the documented fallback
 * for step types the probe did not exercise (e.g. `run_command`).
 *
 * Permission gating (plan step 4) is opt-in via `interactionHandler` and is
 * [LIVE] as of 2026-09-16 for `run_command` -- see PROTOCOL.md's
 * interaction-modes section for the exact request/response evidence. Without
 * a handler (the default, and the only configuration Kleron ships today) a
 * step parked in `CORTEX_STEP_STATUS_WAITING` cancels the turn exactly as
 * before. With one, the protocol resolves the two identity fields
 * `HandleCascadeUserInteraction` needs -- `trajectoryId` harvested from the
 * turn's own USER_INPUT echo, confirmed live to also be present on the
 * WAITING step's own `metadata.sourceTrajectoryStepInfo` (the harvest is a
 * fallback for whichever step it is NOT on, not the only source anymore),
 * `stepIndex` as the step's absolute position in the trajectory -- asks the
 * handler for the oneof arm, and forwards the answer. Confirmed live for
 * both an allow and a deny decision: both resolve the WAITING step and let
 * the turn continue (a deny becomes a `tool_error` the model sees and
 * responds to, not a cancelled turn). Every failure along that path (no
 * trajectoryId, handler declines or throws, RPC rejected) falls back to the
 * cancel path, so opting in can never leave a cascade parked server-side.
 *
 * Background work and self-resuming turns (see PROTOCOL.md's own section of
 * the same name for the full evidence trail): a `PLANNER_RESPONSE` with no
 * tool calls is NOT always the end of the model's work on a request -- a
 * `schedule` timer or a backgrounded `run_command` can still be running, and
 * a native `invoke_subagent` spawns child cascades that report back later.
 * When one of those finishes, the server posts a `SYSTEM_MESSAGE` step into
 * the SAME trajectory and re-invokes the model on its own, with no new
 * `SendUserCascadeMessage` from any client. `run()`/`consume()` still end the
 * turn exactly at the terminal `PLANNER_RESPONSE` (that part of
 * `isCascadeTurnTerminal` is unchanged) -- the park-and-resume decision is
 * the session's job (see `AntigravitySession`), not this protocol's, which
 * stays cross-turn-stateless. What this protocol DOES do: (1) recognize a
 * launch-to-background result (`background_task_started`), (2) recognize an
 * `invoke_subagent` result as a set of spawned children (`subagents_spawned`
 * -- see `CORTEX_STEP_TYPE_INVOKE_SUBAGENT` below), (3) emit `SYSTEM_MESSAGE`
 * steps as `system_message` events rather than dropping them like the other
 * early-exit step types above, and (4) report the cursor a later `resume()`
 * should continue from (`complete.cursor`), so the session can pick the
 * trajectory back up once one of those finishes without losing or
 * re-emitting anything in between.
 */

import type {
  AntigravityCascadeClient,
  CascadeInteractionMode,
  CascadeStep,
  CascadeUserInteraction,
  CascadeUserInteractionDecision,
  SendCascadeMessageParams
} from './AntigravityCascadeClient'
import {
  DEFAULT_COMPLETION_MAX_TOKENS,
  DEFAULT_MAX_GENERATOR_INVOCATIONS,
  DEFAULT_TOOL_OUTPUT_MAX_BYTES,
  DEFAULT_USER_INTERACTION_TIMEOUT_SECONDS
} from './AntigravityCascadeClient'
import type { McpEndpointInput } from './cascadeMcpConfig'
import {
  STATUS_WAITING,
  checkWaitingStep,
  isInputNotRegisteredError
} from './cascadeInteractionGuard'
import {
  DEFAULT_IDLE_STALL_MS,
  DEFAULT_MAX_STALL_NUDGES,
  STALL_NUDGE_TEXT,
  initialCascadeStallState,
  pendingStepFingerprint,
  planCascadeStallResponse,
  type CascadeStallPlan,
  type CascadeStallState
} from './cascadeStallWatchdog'

export const DEFAULT_POLL_INTERVAL_MS = 500
// Budget for ONE in-flight step to show no visible change -- not a cap on the
// turn. A turn used to carry a total wall-clock deadline; it was dropped
// because every path already terminates (an alive turn is bounded server-side
// by `executorConfig.maxGeneratorInvocations`, honoured exactly per
// AntigravityCascadeClient's header; a dead loop by the idle budget in
// `cascadeStallWatchdog.ts`) and the only case the total cap ever fired on was
// the dead loop, which it reported ~8 minutes late.
const DEFAULT_PENDING_STEP_STALL_MS = 600_000

// Confirmed live, step3-results.md.
const STEP_TYPE_USER_INPUT = 'CORTEX_STEP_TYPE_USER_INPUT'
const STEP_TYPE_ERROR_MESSAGE = 'CORTEX_STEP_TYPE_ERROR_MESSAGE'
const STEP_TYPE_LIST_DIRECTORY = 'CORTEX_STEP_TYPE_LIST_DIRECTORY'
const STEP_TYPE_VIEW_FILE = 'CORTEX_STEP_TYPE_VIEW_FILE'
const STEP_TYPE_FIND = 'CORTEX_STEP_TYPE_FIND'
export const STEP_TYPE_CODE_ACTION = 'CORTEX_STEP_TYPE_CODE_ACTION'
// Documented (waste-reduction doc 04 §3.1, read from descriptors.json), not
// exercised live by step3-results.md -- kept as the fallback path for step
// types the probe never triggered (e.g. run_command).
const STEP_TYPE_PLANNER_RESPONSE = 'CORTEX_STEP_TYPE_PLANNER_RESPONSE'
const STEP_TYPE_GENERIC = 'CORTEX_STEP_TYPE_GENERIC'
const STEP_TYPE_RUN_COMMAND = 'CORTEX_STEP_TYPE_RUN_COMMAND'
const STEP_TYPE_SYSTEM_MESSAGE = 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE'
const STEP_TYPE_EPHEMERAL_MESSAGE = 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE'
const STEP_TYPE_WAIT = 'CORTEX_STEP_TYPE_WAIT'
const STEP_TYPE_FINISH = 'CORTEX_STEP_TYPE_FINISH'
// [DESCRIPTOR-ONLY] -- see CascadeStep.invokeSubagent's own header for what's
// actually confirmed (the child-spawn TEXT, not this typed step shape).
const STEP_TYPE_INVOKE_SUBAGENT = 'CORTEX_STEP_TYPE_INVOKE_SUBAGENT'

const STATUS_RUNNING = 'CORTEX_STEP_STATUS_RUNNING'
const STATUS_DONE = 'CORTEX_STEP_STATUS_DONE'
const STATUS_ERROR = 'CORTEX_STEP_STATUS_ERROR'
const STATUS_CANCELED = 'CORTEX_STEP_STATUS_CANCELED'
// Confirmed live (step3-results.md cancellation probe): a cancelled
// generation transitions to DONE, not CANCELED -- the tell is `stopReason`.
// STATUS_WAITING lives in cascadeInteractionGuard.ts, which needs it too.
const STATUS_INVALID = 'CORTEX_STEP_STATUS_INVALID'
const STATUS_CLEARED = 'CORTEX_STEP_STATUS_CLEARED'
const STATUS_INTERRUPTED = 'CORTEX_STEP_STATUS_INTERRUPTED'

/** A step in one of these statuses will not mutate further; safe to consume once. */
export const TERMINAL_STATUSES = new Set([
  STATUS_DONE,
  STATUS_ERROR,
  STATUS_CANCELED,
  STATUS_INVALID,
  STATUS_CLEARED,
  STATUS_INTERRUPTED
])

export function isTerminalStepStatus(status: string | undefined): boolean {
  return typeof status === 'string' && TERMINAL_STATUSES.has(status)
}

const BACKGROUND_LAUNCH_TOOLS = new Set(['run_command', 'schedule'])

/**
 * A background launch (`run_command`/`schedule` handed off to a task) stays
 * CORTEX_STEP_STATUS_RUNNING permanently -- confirmed live, see PROTOCOL.md --
 * while the server moves on. Such a step is safe to consume. Every other
 * RUNNING step, including a slow foreground command with no launch banner,
 * must still stop the batch so its real result is not lost.
 */
function isBackgroundLaunchStep(step: CascadeStep): boolean {
  if (step.status !== STATUS_RUNNING) return false
  const name = step.metadata?.toolCall?.name
  if (!name || !BACKGROUND_LAUNCH_TOOLS.has(name)) return false
  return detectBackgroundTaskLaunch(extractResultPayload(step)) !== null
}

/**
 * Confirmed live (step3-results.md cancellation probe): a `CancelCascadeInvocation`
 * call causes the in-flight `PLANNER_RESPONSE` to finish with this stopReason,
 * not a `CANCELED` status. Exported so a later cancel-wiring step can reuse
 * the same terminal-signal detection this protocol already does.
 */
export const STOP_REASON_CLIENT_STREAM_ERROR = 'STOP_REASON_CLIENT_STREAM_ERROR'

/**
 * The response overran `completionConfigOverride.maxTokens` and was cut off
 * mid-token. Confirmed honoured live (step3-results.md, probes d5/d6): the
 * server truncates, then retries on its own with a user-facing "cut off ...
 * exceeded the output token limit" message. So a step carrying this is a
 * discarded draft, not the turn's answer.
 */
export const STOP_REASON_MAX_TOKENS = 'STOP_REASON_MAX_TOKENS'

export interface CascadeTurnParams {
  cascadeId: string
  /** A stable model KEY, or an already-resolved server enum (`MODEL_...`). */
  modelKeyOrEnum: string
  userMessage: string
  maxGeneratorInvocations?: number
  /** `plannerConfig.completionConfigOverride.maxTokens` -- the bound that is actually honoured. */
  completionMaxTokens?: number
  userInteractionTimeoutSeconds?: number
  toolOutputMaxBytes?: number
  /** [LIVE] Kleron MCP endpoints to expose to this turn (step 6). Omit/empty for none. */
  mcpEndpoints?: McpEndpointInput[]
  /** Kleron system prompt / behavioral contract to append to the cascade turn (step 7). Omit/empty for none. */
  systemPrompt?: string
  /**
   * Plan step 4. Defaults to `'auto-allow'` (the client's default too). Only
   * `'ask'` makes the server pause for the handler -- but a handler, if
   * configured, is consulted for ANY WAITING step regardless of mode, since
   * doc 04 §3.1 warns an askQuestion can arrive despite auto-allow.
   */
  interactionMode?: CascadeInteractionMode
  /**
   * How long one in-flight (non-terminal) step may sit with no visible change
   * before the turn is abandoned. Not a total-turn cap -- see
   * `cascadeStallWatchdog.ts` for the idle budget that catches a dead loop.
   */
  timeoutMs?: number
  /**
   * A lower bound on this cascade's trajectory length -- normally the `cursor`
   * a prior turn's `complete` reported. The pre-send cursor capture fetches
   * from here instead of 0, so a long-lived cascade stops re-downloading its
   * whole history every turn just to read `.length`. Must never exceed the
   * real length (the count would come out short); omit it whenever that is not
   * guaranteed, and the fetch behaves exactly as it always did.
   */
  cursorHint?: number
  abortSignal?: AbortSignal
}

/**
 * Params for resuming a trajectory a prior `run()` (or `resume()`) left off
 * at, once the session's own watcher has confirmed new steps landed --
 * everything `run()` takes EXCEPT `userMessage` (no new
 * `SendUserCascadeMessage` goes out; the server already re-invoked the model
 * on its own -- see the file header), plus the `cursor` to continue from
 * (a prior leg's `complete.cursor`).
 */
export type CascadeResumeParams = Omit<CascadeTurnParams, 'userMessage'> & {
  cursor: number
  /**
   * The `trajectoryId` a prior leg's `complete` reported. A resumed leg sends
   * no message, so it has no USER_INPUT echo of its own to harvest one from --
   * without this, an interactive tool running on a resumed leg failed with
   * "no trajectoryId was visible" and cancelled the turn.
   */
  trajectoryId?: string
}

/** One native `invoke_subagent` child, as reported by `subagents_spawned`. */
export interface SubagentChild {
  conversationId: string
  role?: string
  prompt?: string
  model?: string
}

export type CascadeProtocolEvent =
  | { type: 'text'; content: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  // `result` is always a string: the typed step payload (listDirectory/
  // viewFile/find/codeAction/...) JSON-stringified whole, raw and
  // unprocessed, so a later snapshot builder (a separate slice) has the full
  // typed diff to work from rather than a summary this protocol decided was
  // enough. `description` comes from the RESULT step's `metadata.toolSummary`
  // (confirmed live, step3-results.md) -- not available at announce time, so
  // the `tool_call` event above carries none; the host attaches it when this
  // event arrives.
  | { type: 'tool_result'; id: string; name: string; result: string; description?: string }
  | { type: 'tool_error'; id: string; name: string; error: string; description?: string }
  | { type: 'error'; error: string; fatal?: boolean }
  // Internal signal, not a transcript chunk: the turn went silent and is being
  // woken. The provider logs it; the user sees nothing unless the nudge fails.
  | { type: 'stall_nudge'; idleMs: number; attempt: number }
  // Emitted right after the `tool_result` of a DONE result-carrying step whose
  // payload text matches the "running as a background task" launch pattern
  // (see `detectBackgroundTaskLaunch`) -- observed on-disk for both a
  // backgrounded `run_command` and a `schedule` timer. `toolCallId`/`toolName`
  // join back to that same `tool_result`/its announcing `tool_call`.
  | {
      type: 'background_task_started'
      taskId: string
      toolCallId: string
      toolName: string
      description?: string
    }
  // Emitted right after the `tool_result` of an `invoke_subagent` step.
  // `children` is never empty when this fires (see `extractSubagentChildren`).
  // role/prompt/model are filled from the typed step when present; the
  // generic-text fallback path (today's actual wire shape -- see
  // `CascadeStep.invokeSubagent`'s header) leaves them undefined and relies on
  // the session enriching them from the announcing tool call's own arguments.
  | {
      type: 'subagents_spawned'
      toolCallId: string
      children: SubagentChild[]
    }
  // A SYSTEM_MESSAGE is the server reporting a background task/child cascade
  // finishing mid-turn or after the turn's own terminal step (file header,
  // "Background work and self-resuming turns"). `sender`/`content` prefer the
  // typed `agentMessage` fields and fall back to regexing the raw `message`
  // text -- see `extractSystemMessage`.
  | { type: 'system_message'; sender?: string; content: string }
  // `cursor` is the absolute index of the next unconsumed step -- what a
  // later `resume()` call (see below) must be given so a woken cascade picks
  // up exactly where this leg left off. `trajectoryId` is this leg's harvest,
  // reported so the caller can seed the NEXT leg with it (a `resume()` has no
  // USER_INPUT echo to harvest one from) and so a later turn on the same
  // cascade can skip re-reading history from offset 0. Absent when this leg
  // never saw one.
  | { type: 'complete'; cursor: number; trajectoryId?: string }

/**
 * What the host sees when a step parks in WAITING and a handler is
 * configured. `kind` is the oneof arm the step asked with, or null when the
 * step carried no recognisable `requestedInteraction` (a WAITING step with
 * nothing to answer -- return null and the turn is cancelled). `step` is the
 * raw step because `requestedInteraction` alone is not always enough context:
 * for the confirmed-live `permission` arm on a `run_command` WAITING step,
 * `requestedInteraction.permission.resource.target` carries the command
 * line, but the tool's full arguments (cwd, etc.) are only on
 * `step.metadata.toolCall` / `step.generic.args` -- join on
 * `step.metadata.toolCall.id` against the turn's own already-announced
 * `tool_call` event for the clean, already-parsed version of those args.
 */
export interface CascadeInteractionRequest {
  cascadeId: string
  trajectoryId: string
  /** Absolute index in the trajectory's step list -- what `CascadeUserInteraction.stepIndex` is inferred to want. */
  stepIndex: number
  kind: string | null
  requestedInteraction: unknown
  step: CascadeStep
  abortSignal?: AbortSignal
}

/**
 * Return the oneof arm only (`{ runCommand: { confirm: false } }`); the
 * protocol adds `trajectoryId`/`stepIndex` itself so a host cannot get the
 * identity fields wrong. Return null to decline -- the turn is then
 * cancelled, exactly as if no handler were configured. A deny is a decision
 * (`confirm: false` / `allow: false`), not a null.
 */
export type CascadeInteractionHandler = (
  request: CascadeInteractionRequest
) => Promise<CascadeUserInteractionDecision | null>

/** Shown in the chat when an answer reached a step that had already moved on (WS21-25). */
export const STALE_ANSWER_NOTICE =
  "Antigravity moved on before your answer reached it, so that answer wasn't applied. " +
  'If it still needs one, it will ask again.'

type AnswerOutcome =
  /** `stepIndex` is the step actually answered, which can be a newer retry of the one asked about. */
  | { outcome: 'answered'; stepIndex: number }
  | { outcome: 'aborted' }
  /** The step moved on before the answer was sent; nothing was sent, and the next poll sees its new state. */
  | { outcome: 'stale'; reason: string }
  | { outcome: 'failed'; error: string }

/**
 * How long a step may stay `WAITING` AFTER its interaction was answered before
 * the turn is abandoned. The server is supposed to move the step within a poll
 * or two; when it does not, the old code busy-polled it for the full
 * `pendingStepStallMs` (10 minutes) with nothing to show for it.
 */
const POST_ANSWER_WAIT_MS = 45_000

/** How long `giveUp`'s cancel RPC gets, independent of the turn's own signal. */
const CANCEL_INVOCATION_TIMEOUT_MS = 5_000

/** Distinct from any `CascadeUserInteractionDecision`, so narrowing is exact. */
const HANDLER_TIMEOUT = Symbol('cascade-interaction-handler-timeout')

/**
 * Resolve to `HANDLER_TIMEOUT` if `promise` has not settled within `ms`. A
 * rejection arriving after the timeout already won is absorbed by the race's
 * own handler, so it never surfaces as an unhandled rejection.
 */
async function withTimeout<T>(
  promise: Promise<T>,
  ms: number
): Promise<T | typeof HANDLER_TIMEOUT> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<typeof HANDLER_TIMEOUT>((resolve) => {
        timer = setTimeout(() => resolve(HANDLER_TIMEOUT), ms)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

// `permission` is [LIVE] as of 2026-09-16: a `run_command` WAITING step's
// `requestedInteraction` carried exactly `{permission: {resource, ...}}` --
// NOT `runCommand`, despite the name matching the tool. The other 17 arms of
// `exa.cortex_pb.RequestedInteraction` (19 arms, field numbers 2-23; the same
// JSON keys as the `CascadeUserInteraction` oneof a handler answers with,
// read from descriptors.json) remain [DESCRIPTOR-ONLY]. Order is otherwise
// unchanged from the original schema-derived guess (kept for a stable
// priority when more than one key is ever present) -- used for naming only,
// never trusted for behavior beyond `permission`.
const REQUESTED_INTERACTION_VARIANT_KEYS = [
  'runCommand',
  'filePermission',
  'permission',
  'askQuestion',
  'mcp',
  'approvalInteraction',
  'elicitation',
  'sendCommandInput',
  'deploy',
  'openBrowserUrl',
  'runExtensionCode',
  'executeBrowserJavascript',
  'captureBrowserScreenshot',
  'clickBrowserPixel',
  'browserAction',
  'openBrowserSetup',
  'confirmBrowserSetup',
  'readUrlContent'
] as const

function describeRequestedInteraction(interaction: unknown): string | null {
  if (!interaction || typeof interaction !== 'object') return null
  for (const key of REQUESTED_INTERACTION_VARIANT_KEYS) {
    if (key in (interaction as Record<string, unknown>)) return key
  }
  return null
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export const EXECUTOR_BUSY_BACKOFF_MS = [150, 300, 600, 900] as const
const EXECUTOR_NOT_PROCESSED_ERROR = 'executor has not processed the previous input yet'

function isExecutorNotProcessedError(err: unknown): boolean {
  return describeError(err).includes(EXECUTOR_NOT_PROCESSED_ERROR)
}

function slog(event: string, meta?: Record<string, unknown>): void {
  console.log(`[AntigravitySession] ${JSON.stringify({ event, ts: Date.now(), ...meta })}`)
}

/**
 * Typed-payload extraction for a result-carrying step. Each typed variant is
 * JSON-stringified whole (raw wire shape, not summarized) -- confirmed live
 * shapes (step3-results.md): `listDirectory{directoryPathUri, results:[{name,
 * sizeBytes}]}`; `codeAction.actionResult.edit.diff.unifiedDiff.lines[]` with
 * typed UNCHANGED/DELETE/INSERT lines. `viewFile`/`find` were confirmed typed
 * but their field-level shape was not read off the wire in the probe --
 * stringified whole regardless, so no field name had to be guessed.
 * `generic`/`runCommand` are the documented (not live-observed) fallback.
 */
function extractResultPayload(step: CascadeStep): string {
  switch (step.type) {
    case STEP_TYPE_LIST_DIRECTORY:
      return JSON.stringify(step.listDirectory ?? {})
    case STEP_TYPE_VIEW_FILE:
      return JSON.stringify(step.viewFile ?? {})
    case STEP_TYPE_FIND:
      return JSON.stringify(step.find ?? {})
    case STEP_TYPE_CODE_ACTION:
      return JSON.stringify(step.codeAction ?? {})
    case STEP_TYPE_RUN_COMMAND:
      return JSON.stringify(step.runCommand ?? {})
    // Must not fall to the `generic` default below: the real wire shape
    // observed on-disk carries no `generic` field at all on a typed step,
    // which would lose the spawned children's conversationIds entirely.
    case STEP_TYPE_INVOKE_SUBAGENT:
      return JSON.stringify(step.invokeSubagent ?? {})
    case STEP_TYPE_GENERIC:
    default: {
      const generic = step.generic
      if (typeof generic?.result?.result === 'string') return generic.result.result
      return JSON.stringify(step.generic ?? {})
    }
  }
}

// Observed on-disk (trajectory transcript log, not the RPC wire shape): a
// tool result that hands work off to a background task ends with this
// boilerplate, confirmed for both a backgrounded `run_command` and a
// `schedule` timer:
//   "...Tool is running as a background task with task id: <id>\n
//   Task Description: <text>\nTask logs are available at: ...\n
//   YOU MUST TAKE ONE OF ..."
const BACKGROUND_TASK_LAUNCH_RE =
  /running as a background task with task id:\s*["'\\]*([A-Za-z0-9_\-/]+)/i
const BACKGROUND_TASK_DESCRIPTION_RE = /(?:^|\\n|\n)\s*Task Description:\s*([^\r\n"\\]+)/i

function detectBackgroundTaskLaunch(
  resultText: string
): { taskId: string; description?: string } | null {
  const idMatch = resultText.match(BACKGROUND_TASK_LAUNCH_RE)
  if (!idMatch) return null
  const descMatch = resultText.match(BACKGROUND_TASK_DESCRIPTION_RE)
  return { taskId: idMatch[1], description: descMatch?.[1]?.trim() }
}

// The generic-text fallback shape observed on-disk for an `invoke_subagent`
// result -- one `{"conversationId": "...", ...}` JSON blob per spawned child,
// concatenated rather than wrapped in an array. Matched independently of
// `CascadeStep.invokeSubagent` being populated, since today's live wire shape
// carries this as untyped GENERIC step text (see that field's own header).
const SUBAGENT_CONVERSATION_ID_RE = /"conversationId":\s*"([^"]+)"/g

/**
 * Never returns an empty array for a step that is actually an
 * `invoke_subagent` result -- callers only invoke this once they've already
 * confirmed the announcing tool call was named `invoke_subagent`. Prefers the
 * typed `step.invokeSubagent.results[]` (by index against `.subagents[]` for
 * role/prompt/model); falls back to regexing `resultText` for each child's
 * `conversationId`, in which case role/prompt/model are left undefined for
 * the session to fill in from the announcing tool call's own arguments.
 */
function extractSubagentChildren(step: CascadeStep, resultText: string): SubagentChild[] {
  const specs = step.invokeSubagent?.subagents
  const typedResults = step.invokeSubagent?.results

  if (typedResults && typedResults.length > 0) {
    return typedResults
      .map((r, i) => {
        if (!r.conversationId) return null
        const spec = specs?.[i]
        return {
          conversationId: r.conversationId,
          ...(spec?.role ? { role: spec.role } : {}),
          ...(spec?.initialPrompt ? { prompt: spec.initialPrompt } : {}),
          ...(spec?.model ? { model: spec.model } : {})
        }
      })
      .filter((child): child is SubagentChild => child !== null)
  }

  const conversationIds = [...resultText.matchAll(SUBAGENT_CONVERSATION_ID_RE)].map((m) => m[1])
  return conversationIds.map((conversationId, i) => {
    const spec = specs?.[i]
    return {
      conversationId,
      ...(spec?.role ? { role: spec.role } : {}),
      ...(spec?.initialPrompt ? { prompt: spec.initialPrompt } : {}),
      ...(spec?.model ? { model: spec.model } : {})
    }
  })
}

// Observed on-disk (trajectory transcript log): a SYSTEM_MESSAGE step whose
// generic text shape (when `agentMessage` isn't populated) is
// "<SYSTEM_MESSAGE>\n[Message] timestamp=... sender=<id>
// priority=MESSAGE_PRIORITY_HIGH content=<text>\n</SYSTEM_MESSAGE>".
const SYSTEM_MESSAGE_SENDER_RE = /\bsender=(\S+)/
const SYSTEM_MESSAGE_CONTENT_RE = /content=([\s\S]*?)(?:<\/SYSTEM_MESSAGE>|$)/

/**
 * Returns null only when the step carries no `systemMessage` payload at all
 * (the shape observed for every SYSTEM_MESSAGE step before this feature --
 * mapCascadeStepToEvents drops those exactly as before). Prefers the typed
 * `agentMessage.{sender,content}`; falls back to regexing the raw `message`
 * text for the on-disk shape above; `content` finally falls back to the whole
 * message if neither typed field nor the `content=...` pattern is present.
 */
function extractSystemMessage(step: CascadeStep): { sender?: string; content: string } | null {
  const sm = step.systemMessage
  if (!sm) return null
  const sender = sm.agentMessage?.sender ?? sm.message?.match(SYSTEM_MESSAGE_SENDER_RE)?.[1]
  const content =
    sm.agentMessage?.content ??
    sm.message?.match(SYSTEM_MESSAGE_CONTENT_RE)?.[1]?.trim() ??
    sm.message ??
    ''
  return { sender, content }
}

/**
 * Gemini parks on its subagents with a `<WAITING_FOR_MESSAGES>` pseudo-XML
 * block in its reply. Kleron already renders running subagents in the waiting
 * bar, so the block is dropped. The `|$` branch covers a stream truncated
 * before the closing tag; requiring the "Waiting for messages from" body keeps
 * it from eating the rest of a reply that merely mentions the tag. Text with no
 * block is returned untouched, so leading indentation survives.
 */
const WAITING_FOR_MESSAGES_RE =
  /<WAITING_FOR_MESSAGES>\s*Waiting for messages from[\s\S]*?(?:<\/WAITING_FOR_MESSAGES>|$)/gi

export function stripWaitingForMessages(text: string): string {
  const stripped = text.replace(WAITING_FOR_MESSAGES_RE, '')
  return stripped === text ? text : stripped.trim()
}

/**
 * The user-facing message for a quota error step, or null for any other step.
 * Seen live: `API error (attempt 1): RESOURCE_EXHAUSTED (code 429): Individual
 * quota reached. … Resets in 13m27s.` with no shouldShowUser flag.
 */
export function quotaErrorMessage(step: CascadeStep): string | null {
  if (step.type !== STEP_TYPE_ERROR_MESSAGE) return null
  const err = step.errorMessage?.error
  const text = err?.userErrorMessage ?? err?.shortError ?? err?.fullError ?? ''
  if (!/RESOURCE_EXHAUSTED|code 429/i.test(text)) return null
  const detail = text
    .replace(/^API error \(attempt \d+\):\s*/i, '')
    .replace(/^RESOURCE_EXHAUSTED \(code 429\):\s*/i, '')
  return `Antigravity quota reached. ${detail}`
}

/**
 * Map one already-terminal `Step` to zero or more protocol events. Only
 * called on a step whose status is in `TERMINAL_STATUSES` -- a step that is
 * still `GENERATING`/`RUNNING`/`PENDING`/`QUEUED` mutates in place and must
 * not be consumed yet (see the poll loop in `run()`).
 */
export function mapCascadeStepToEvents(step: CascadeStep): CascadeProtocolEvent[] {
  const { type, status } = step

  if (
    type === STEP_TYPE_USER_INPUT ||
    type === STEP_TYPE_EPHEMERAL_MESSAGE ||
    type === STEP_TYPE_WAIT
  ) {
    // Host's own input echoed back, or status-line noise -- emitting it would
    // duplicate the user's message in the transcript (doc 04 §3.1).
    return []
  }

  if (type === STEP_TYPE_SYSTEM_MESSAGE) {
    // See the file header's "Background work and self-resuming turns" section.
    // Emits nothing when the step carries no systemMessage payload at all.
    const sm = extractSystemMessage(step)
    if (!sm) return []
    // A payload carrying neither a sender nor any content is noise: the
    // session's `onSystemMessage` would log it as sender-less and drop it
    // anyway. A sender with empty content still counts -- that is a child
    // reporting back with nothing to say, which still resolves its task.
    if (!sm.sender && sm.content.trim().length === 0) return []
    return [{ type: 'system_message', sender: sm.sender, content: sm.content }]
  }

  if (type === STEP_TYPE_PLANNER_RESPONSE) {
    const pr = step.plannerResponse ?? {}
    if (status !== STATUS_DONE) {
      const msg =
        step.error?.userErrorMessage ??
        step.error?.shortError ??
        step.error?.fullError ??
        'Cascade planner step failed.'
      return [{ type: 'error', error: msg, fatal: true }]
    }
    if (pr.stopReason === STOP_REASON_CLIENT_STREAM_ERROR) {
      return [{ type: 'error', error: 'Cascade generation cancelled.', fatal: true }]
    }
    const events: CascadeProtocolEvent[] = []
    // `thinking` is dropped, not folded into 'text': StreamChunk has no
    // 'thinking' member, and sendMessage persists 'text' content as the
    // saved assistant turn -- reasoning would leak into the transcript.
    // A token-capped response is a fragment the server is about to regenerate.
    // Emitting it would both show the user half a sentence and persist it as
    // the saved assistant turn -- observed live 2026-09-14, where the fragment
    // was the model's own deliberation caught mid-thought.
    const truncated = pr.stopReason === STOP_REASON_MAX_TOKENS
    const visible =
      typeof pr.response === 'string' ? stripWaitingForMessages(pr.response) : undefined
    if (!truncated && visible !== undefined && visible.trim().length > 0) {
      events.push({ type: 'text', content: visible })
    }
    for (const tc of pr.toolCalls ?? []) {
      if (!tc.id || !tc.name) continue
      if (tc.invalidJsonErr) {
        events.push({ type: 'tool_error', id: tc.id, name: tc.name, error: tc.invalidJsonErr })
        continue
      }
      let args: Record<string, unknown> = {}
      if (tc.argumentsJson) {
        try {
          const parsed: unknown = JSON.parse(tc.argumentsJson)
          // The cast this replaces was a lie for every non-object JSON value:
          // `JSON.parse('null')` is null, and a bare array/string/number
          // parses fine too. All of them reached `describeToolCall()` (which
          // reads `args.path`) as a `Record` and threw "Cannot read properties
          // of null", killing the turn. Only a plain object is usable; every
          // other shape degrades to no-args, exactly like the malformed-JSON
          // catch below already did.
          if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
            args = parsed as Record<string, unknown>
          }
        } catch {
          args = {}
        }
      }
      events.push({ type: 'tool_call', id: tc.id, name: tc.name, args })
    }
    return events
  }

  if (type === STEP_TYPE_ERROR_MESSAGE) {
    // Quota errors are handled by the turn loop (quotaErrorMessage): they end the turn.
    const em = step.errorMessage
    // Only surface when shouldShowUser -- shouldShowModel-only means the
    // server is feeding it back to the planner itself, not us (doc 04 §3.1).
    if (em?.shouldShowUser) {
      const msg =
        em.error?.userErrorMessage ??
        em.error?.shortError ??
        em.error?.fullError ??
        'The Cascade agent reported an error.'
      return [{ type: 'error', error: msg, fatal: false }]
    }
    return []
  }

  // Result-carrying step: typed (listDirectory/viewFile/find/codeAction/
  // runCommand) or the generic fallback. `metadata.toolCall.id` is the join
  // key back to the announcing PLANNER_RESPONSE's toolCalls[] entry --
  // confirmed populated on the wire (step3-results.md b′), not merely in the
  // offline SQLite decode doc 04 flagged as unverified.
  const toolCall = step.metadata?.toolCall
  if (toolCall?.id && toolCall?.name) {
    // Confirmed live (step3-results.md): the title comes from the RESULT
    // step's `metadata.toolSummary`, a sibling of `metadata.toolCall`, not
    // from anything inside the tool call's own arguments.
    const description = step.metadata?.toolSummary ?? step.metadata?.toolAction
    if (status === STATUS_DONE || isBackgroundLaunchStep(step)) {
      const result = extractResultPayload(step)
      const events: CascadeProtocolEvent[] = [
        { type: 'tool_result', id: toolCall.id, name: toolCall.name, result, description }
      ]
      // Both checks below are independent of whether the step arrived typed
      // (STEP_TYPE_INVOKE_SUBAGENT) or as untyped GENERIC text -- see each
      // helper's own header for the on-disk evidence.
      if (BACKGROUND_LAUNCH_TOOLS.has(toolCall.name)) {
        const launch = detectBackgroundTaskLaunch(result)
        if (launch) {
          events.push({
            type: 'background_task_started',
            taskId: launch.taskId,
            toolCallId: toolCall.id,
            toolName: toolCall.name,
            description: launch.description
          })
        }
      }
      if (toolCall.name === 'invoke_subagent') {
        const children = extractSubagentChildren(step, result)
        if (children.length > 0) {
          events.push({ type: 'subagents_spawned', toolCallId: toolCall.id, children })
        }
      }
      return events
    }

    // Every non-DONE terminal status (STATUS_ERROR, STATUS_CANCELED, STATUS_INVALID, STATUS_CLEARED, STATUS_INTERRUPTED)
    // must resolve the tool card with a tool_error rather than leaking the pending call.
    const fallbackMsg =
      status === STATUS_CANCELED
        ? 'Cascade tool step was canceled.'
        : status === STATUS_INTERRUPTED
          ? 'Cascade tool step was interrupted.'
          : status === STATUS_CLEARED
            ? 'Cascade tool step was cleared.'
            : status === STATUS_INVALID
              ? 'Cascade tool step was invalid.'
              : 'Cascade tool step failed.'
    const msg =
      step.error?.userErrorMessage ?? step.error?.shortError ?? step.error?.fullError ?? fallbackMsg
    return [{ type: 'tool_error', id: toolCall.id, name: toolCall.name, error: msg, description }]
  }
  return []
}

/**
 * True when this step ends the whole turn: a `PLANNER_RESPONSE` with no
 * pending tool calls (confirmed live terminal signal, step3-results.md b2:
 * "last step a non-empty final response with no toolCalls"), a
 * `PLANNER_RESPONSE` whose generation was cancelled server-side (stopReason,
 * not status -- see STOP_REASON_CLIENT_STREAM_ERROR above), or a
 * `CORTEX_STEP_TYPE_FINISH` step (only produced if a future step sets
 * `executorConfig.requireFinishTool`; recognized here so that wiring needs no
 * rework of this function).
 */
export function isCascadeTurnTerminal(step: CascadeStep): boolean {
  if (step.type === STEP_TYPE_FINISH) return true
  if (step.type !== STEP_TYPE_PLANNER_RESPONSE) return false
  const pr = step.plannerResponse ?? {}
  if (pr.stopReason === STOP_REASON_CLIENT_STREAM_ERROR) return true
  // Truncated drafts carry no tool calls, so without this they read as a
  // finished answer and end the turn while the server is still retrying.
  // If the server ever exhausts its retries silently, the stall watchdog is
  // the backstop rather than a wrong answer being shown.
  if (pr.stopReason === STOP_REASON_MAX_TOKENS) return false
  return !(Array.isArray(pr.toolCalls) && pr.toolCalls.length > 0)
}

/**
 * User-facing copy for a turn the watchdog ended. Each names what was observed
 * and what the user can do, rather than an internal budget expiring.
 */
function nudgeRejectedMessage(idleMs: number, reason: string): string {
  return (
    `The Cascade agent stopped producing steps for ${Math.round(idleMs / 1000)}s and the nudge ` +
    `was rejected (${reason}); the turn was ended.`
  )
}

/** The default path's copy, unchanged from before handlers existed. */
function waitingUnansweredMessage(step: CascadeStep): string {
  const kind = describeRequestedInteraction(step.requestedInteraction)
  return kind
    ? `The Cascade agent is waiting for a "${kind}" interaction Kleron cannot answer yet; cancelled the turn.`
    : 'The Cascade agent is waiting on a user interaction Kleron cannot answer yet; cancelled the turn.'
}

function giveUpMessage(plan: Extract<CascadeStallPlan, { action: 'give-up' }>): string {
  const seconds = Math.round(plan.idleMs / 1000)
  return plan.reason === 'idle-after-nudge'
    ? `The Cascade agent stopped producing steps for ${seconds}s and did not respond to a nudge; ` +
        'the turn was ended. Send your message again to continue.'
    : `Cascade turn timed out: a step stayed in flight with no change for ${seconds}s. ` +
        'The turn was ended -- send your message again to retry.'
}

export class AntigravityCascadeProtocol {
  private readonly cascadeClient: AntigravityCascadeClient
  private readonly pollIntervalMs: number
  private readonly blocking: boolean
  private readonly idleStallMs: number
  private readonly maxStallNudges: number
  private readonly now: () => number
  private readonly interactionHandler: CascadeInteractionHandler | null
  private readonly retryDelays: readonly number[]
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>

  constructor(opts: {
    cascadeClient: AntigravityCascadeClient
    pollIntervalMs?: number
    blocking?: boolean
    idleStallMs?: number
    maxStallNudges?: number
    /** Injectable clock so stall budgets are testable without real waiting. */
    now?: () => number
    /**
     * Opt-in (plan step 4). Absent -- the default -- a WAITING step cancels
     * the turn, the behaviour every live run has had. See the file header.
     */
    interactionHandler?: CascadeInteractionHandler
    retryDelays?: readonly number[]
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  }) {
    this.cascadeClient = opts.cascadeClient
    this.pollIntervalMs = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    this.blocking = opts.blocking ?? false
    this.idleStallMs = opts.idleStallMs ?? DEFAULT_IDLE_STALL_MS
    this.maxStallNudges = opts.maxStallNudges ?? DEFAULT_MAX_STALL_NUDGES
    this.now = opts.now ?? Date.now
    this.interactionHandler = opts.interactionHandler ?? null
    this.retryDelays = opts.retryDelays ?? EXECUTOR_BUSY_BACKOFF_MS
    this.sleep = opts.sleep ?? delay
  }

  /**
   * Resolve identity, consult the handler, forward its answer. Pure outcome
   * reporting -- the caller decides between "keep polling" and the cancel
   * path -- because every failure here must end in `giveUp`, never in a
   * cascade left parked. [LIVE] for the `permission` arm as of 2026-09-16
   * (both allow and deny confirmed to resolve the WAITING step); other arms
   * remain [DESCRIPTOR-ONLY].
   */
  private async answerWaitingStep(
    cascadeId: string,
    step: CascadeStep,
    stepIndex: number,
    harvestedTrajectoryId: string | undefined,
    interactionTimeoutMs: number,
    abortSignal: AbortSignal | undefined
  ): Promise<AnswerOutcome> {
    const handler = this.interactionHandler
    if (!handler) return { outcome: 'failed', error: waitingUnansweredMessage(step) }
    const kind = describeRequestedInteraction(step.requestedInteraction)
    // The WAITING step's own metadata first (never seen populated there
    // live, but it is the authoritative spot if it ever is), else the id
    // harvested from this turn's USER_INPUT echo.
    const trajectoryId =
      step.metadata?.sourceTrajectoryStepInfo?.trajectoryId ?? harvestedTrajectoryId
    if (!trajectoryId) {
      return {
        outcome: 'failed',
        error:
          'The Cascade agent is waiting on a user interaction but no trajectoryId was visible on ' +
          'any step of this turn, so it cannot be answered; cancelled the turn.'
      }
    }
    let decision: CascadeUserInteractionDecision | null
    try {
      // Bounded by the SAME budget the server was told to honour
      // (`userInteractionTimeoutSeconds`): a handler that never settles used
      // to park this turn forever, since nothing downstream had a clock on it.
      const answered = await withTimeout(
        handler({
          cascadeId,
          trajectoryId,
          stepIndex,
          kind,
          requestedInteraction: step.requestedInteraction,
          step,
          abortSignal
        }),
        interactionTimeoutMs
      )
      if (answered === HANDLER_TIMEOUT) {
        return {
          outcome: 'failed',
          error:
            `The interaction handler did not answer within ` +
            `${Math.round(interactionTimeoutMs / 1000)}s; cancelled the turn.`
        }
      }
      decision = answered
    } catch (err) {
      return {
        outcome: 'failed',
        error: `The interaction handler failed (${describeError(err)}); cancelled the turn.`
      }
    }
    // A human may have taken minutes; the turn may be gone by now.
    if (abortSignal?.aborted) return { outcome: 'aborted' }
    if (!decision) {
      return {
        outcome: 'failed',
        error: kind
          ? `Kleron declined to answer the Cascade agent's "${kind}" interaction; cancelled the turn.`
          : 'Kleron declined to answer a Cascade user interaction it could not identify; cancelled the turn.'
      }
    }
    // The user may have taken minutes. Re-read the step before answering: the
    // server can move it out of WAITING, regenerate it, or retry it at a higher
    // index. A retry asking the same thing gets this decision; anything else is
    // stale and is left for the next poll, which asks afresh if it still waits.
    let target = stepIndex
    const before = await this.recheckWaitingStep(cascadeId, step, stepIndex, abortSignal)
    // A Stop during the re-read: the turn is ending, so nothing is sent.
    if (abortSignal?.aborted) return { outcome: 'aborted' }
    if (before.kind === 'stale') return { outcome: 'stale', reason: before.reason }
    if (before.kind === 'moved') target = before.stepIndex
    // `...decision` FIRST: a handler returning its own `trajectoryId`/
    // `stepIndex` (the two fields this protocol exists to get right -- see
    // `CascadeInteractionHandler`'s contract) would otherwise override the
    // resolved ones and answer the wrong step.
    const send = (index: number): Promise<void> =>
      this.cascadeClient.handleUserInteraction(
        cascadeId,
        { ...decision, trajectoryId, stepIndex: index } as CascadeUserInteraction,
        undefined,
        abortSignal
      )
    try {
      await send(target)
    } catch (err) {
      if (abortSignal?.aborted) return { outcome: 'aborted' }
      // "input not registered for step N": the step moved between the re-read
      // and the send. Re-read once more rather than ending the turn.
      if (!isInputNotRegisteredError(err)) {
        return {
          outcome: 'failed',
          error: `HandleCascadeUserInteraction was rejected (${describeError(err)}); cancelled the turn.`
        }
      }
      const after = await this.recheckWaitingStep(cascadeId, step, target, abortSignal)
      if (abortSignal?.aborted) return { outcome: 'aborted' }
      if (after.kind !== 'moved') {
        return {
          outcome: 'stale',
          reason: after.kind === 'stale' ? after.reason : 'step not registered'
        }
      }
      target = after.stepIndex
      try {
        await send(target)
      } catch (retryErr) {
        if (abortSignal?.aborted) return { outcome: 'aborted' }
        if (isInputNotRegisteredError(retryErr))
          return { outcome: 'stale', reason: 'step not registered' }
        return {
          outcome: 'failed',
          error: `HandleCascadeUserInteraction was rejected (${describeError(retryErr)}); cancelled the turn.`
        }
      }
    }
    return { outcome: 'answered', stepIndex: target }
  }

  /**
   * Fresh read of the WAITING step the handler was asked about, from its own
   * index onward. A failed read reports the step as current, so the guard can
   * never block an answer the old code would have sent.
   */
  private async recheckWaitingStep(
    cascadeId: string,
    original: CascadeStep,
    stepIndex: number,
    abortSignal: AbortSignal | undefined
  ): Promise<ReturnType<typeof checkWaitingStep>> {
    try {
      const fresh = await this.cascadeClient.getCascadeTrajectorySteps(
        cascadeId,
        stepIndex,
        undefined,
        abortSignal
      )
      const check = checkWaitingStep({ steps: fresh.steps ?? [], stepIndex, original })
      if (check.kind === 'moved') {
        slog('interaction-recheck', { cascadeId, stepIndex, kind: 'moved', to: check.stepIndex })
      } else if (check.kind === 'stale') {
        slog('interaction-recheck', { cascadeId, stepIndex, kind: 'stale', reason: check.reason })
      }
      return check
    } catch {
      return { kind: 'current' }
    }
  }

  /**
   * Best-effort cleanup then a single error event. A cascade abandoned without
   * this stays parked server-side -- the old timeout branch did exactly that,
   * while the WAITING branch cancelled; the asymmetry was unintended.
   */
  private async *giveUp(cascadeId: string, error: string): AsyncGenerator<CascadeProtocolEvent> {
    try {
      // Deliberately NOT the turn's own signal. `giveUp` runs precisely
      // because the turn is ending, and on any abort-driven path that signal
      // is already aborted -- handing it to the RPC destroyed the request
      // before it left the client, leaving the cascade parked server-side,
      // which is the exact failure this method exists to prevent. Its own
      // short budget instead, so a hung cancel still cannot stall the caller.
      // stopCascade also stops any subagent cascades this turn spawned.
      await this.cascadeClient.stopCascade(
        cascadeId,
        AbortSignal.timeout(CANCEL_INVOCATION_TIMEOUT_MS)
      )
    } catch {
      // The error below is what the caller acts on.
    }
    yield { type: 'error', error, fatal: true }
  }

  /**
   * Shared poll loop for both `run()` (after its own cursor-capture and
   * `SendUserCascadeMessage`) and `resume()` (straight from a caller-supplied
   * cursor, no send). Consumes steps from `cursor` forward until a terminal
   * signal, an abort, or the stall watchdog gives up.
   *
   * Stall state (`harvestedTrajectoryId`, `answeredStepIndexes`, the
   * idle/nudge clock) is local to ONE call: each leg of a self-resuming turn
   * (file header) gets its own fresh budget rather than inheriting one from a
   * leg that may have ended minutes or hours earlier. The one exception is
   * `seedTrajectoryId`: a `resume()` leg has no USER_INPUT echo to harvest a
   * trajectoryId from, so it inherits the prior leg's (reported on that leg's
   * `complete`). `answerWaitingStep` still checks the WAITING step's OWN
   * `metadata.sourceTrajectoryStepInfo` first (PROTOCOL.md: live-confirmed
   * present there for a `run_command` WAITING step) and only falls back to
   * the harvest when that's absent.
   */
  private async *consume(
    cascadeId: string,
    cursorStart: number,
    sendParams: Omit<SendCascadeMessageParams, 'text'>,
    timeoutMs: number,
    abortSignal: AbortSignal | undefined,
    seedTrajectoryId?: string
  ): AsyncGenerator<CascadeProtocolEvent> {
    let cursor = cursorStart
    let stall: CascadeStallState = initialCascadeStallState(this.now())
    // A `resume()` leg has no USER_INPUT echo of its own to harvest from, so
    // without the caller's seed an interactive tool landing on a resumed leg
    // failed with "no trajectoryId was visible" and cancelled the turn.
    let harvestedTrajectoryId: string | undefined = seedTrajectoryId
    /** stepIndex -> `this.now()` when its interaction was answered. */
    const answeredStepIndexes = new Map<number, number>()
    const interactionTimeoutMs =
      (sendParams.userInteractionTimeoutSeconds ?? DEFAULT_USER_INTERACTION_TIMEOUT_SECONDS) * 1000
    let consecutivePollErrors = 0
    const MAX_POLL_RETRIES = 3

    while (true) {
      if (abortSignal?.aborted) return

      let resp
      try {
        resp = await this.cascadeClient.getCascadeTrajectorySteps(
          cascadeId,
          cursor,
          undefined,
          abortSignal
        )
        consecutivePollErrors = 0
      } catch (err) {
        if (abortSignal?.aborted) return
        consecutivePollErrors++
        if (consecutivePollErrors <= MAX_POLL_RETRIES) {
          const backoffMs = Math.min(250 * Math.pow(2, consecutivePollErrors - 1), 2000)
          await delay(backoffMs, abortSignal)
          continue
        }
        // Exhausting the retries ends the turn, so the cascade must be
        // cancelled too -- this path used to just report and walk away,
        // leaving it generating server-side (the same asymmetry `giveUp`
        // was introduced to fix on the timeout path).
        yield* this.giveUp(cascadeId, describeError(err))
        return
      }
      const steps = Array.isArray(resp?.steps) ? resp.steps : []

      let advanced = 0
      let turnDone = false
      let pending: { status: string; fingerprint: string } | null = null
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i]
        const status = step.status
        const stepIndex = cursor + i
        harvestedTrajectoryId =
          step.metadata?.sourceTrajectoryStepInfo?.trajectoryId ?? harvestedTrajectoryId
        if (status === STATUS_WAITING) {
          // Hang risk (doc 04 §3.1): a cascade parked in WAITING produces no
          // further steps and no error on its own. Without a handler (the
          // default) cancel rather than leave it parked server-side, naming
          // what it waited on when identifiable. With one, answer it once and
          // then treat it as in flight: the step stays at the cursor until the
          // server moves it, and the pending budget -- not a nudge, which
          // would inject a user message into a cascade mid-prompt -- is the
          // backstop if it never does.
          const answeredAt = answeredStepIndexes.get(stepIndex)
          if (answeredAt !== undefined) {
            // Already answered. The server normally moves the step within a
            // poll or two; when it does not, this used to ride the 10-minute
            // pending budget, busy-polling ~1,200 times for nothing.
            const waitedMs = this.now() - answeredAt
            if (waitedMs >= POST_ANSWER_WAIT_MS) {
              yield* this.giveUp(
                cascadeId,
                `The Cascade agent stayed parked on an interaction for ${Math.round(
                  waitedMs / 1000
                )}s after it was answered; the turn was ended. Send your message again to retry.`
              )
              return
            }
            pending = { status, fingerprint: pendingStepFingerprint(step) }
            break
          }
          const answer = await this.answerWaitingStep(
            cascadeId,
            step,
            stepIndex,
            harvestedTrajectoryId,
            interactionTimeoutMs,
            abortSignal
          )
          if (answer.outcome === 'aborted') return
          if (answer.outcome === 'failed') {
            yield* this.giveUp(cascadeId, answer.error)
            return
          }
          if (answer.outcome === 'answered') {
            // A retried step answered in place of this one is marked too, so
            // the poll that reaches it treats it as in flight, not as new.
            answeredStepIndexes.set(stepIndex, this.now())
            answeredStepIndexes.set(answer.stepIndex, this.now())
          }
          // 'stale': nothing was sent. Re-read from this index next poll; a
          // step still waiting there asks the handler afresh. Say so, since the
          // user's card already shows the decision they made.
          if (answer.outcome === 'stale') {
            yield { type: 'error', error: STALE_ANSWER_NOTICE, fatal: false }
          }
          pending = { status, fingerprint: pendingStepFingerprint(step) }
          break
        }
        if (!status || (!TERMINAL_STATUSES.has(status) && !isBackgroundLaunchStep(step))) {
          // Still mutating (GENERATING/RUNNING/PENDING/QUEUED) -- stop this
          // batch here so the next poll re-fetches from this exact index
          // rather than losing the step's eventual result (doc 04 §3.2). Its
          // mere presence is the server asserting liveness, which is what
          // keeps the watchdog from nudging a slow step.
          pending = { status: status ?? '', fingerprint: pendingStepFingerprint(step) }
          break
        }
        // A quota error (429 RESOURCE_EXHAUSTED) is retried by the server on its
        // own until the quota resets, which can be hours, and its steps carry no
        // shouldShowUser flag, so the turn would spin with no message. Stop the
        // server's retries and end the turn with the server's reset time.
        const quota = quotaErrorMessage(step)
        if (quota) {
          yield* this.giveUp(cascadeId, quota)
          return
        }
        let stepEvents: CascadeProtocolEvent[] = []
        try {
          stepEvents = mapCascadeStepToEvents(step)
        } catch (err) {
          yield { type: 'error', error: `Failed to map step: ${describeError(err)}`, fatal: false }
        }
        for (const ev of stepEvents) yield ev
        advanced++
        if (isCascadeTurnTerminal(step)) {
          turnDone = true
          break
        }
      }
      cursor += advanced

      if (turnDone) {
        // Only present when this leg actually saw one, so a turn that never
        // exposed a trajectoryId reports the same `complete` shape as before.
        yield {
          type: 'complete',
          cursor,
          ...(harvestedTrajectoryId ? { trajectoryId: harvestedTrajectoryId } : {})
        }
        return
      }
      if (abortSignal?.aborted) return

      const plan = planCascadeStallResponse(
        {
          now: this.now(),
          consumed: advanced,
          remaining: steps.length - advanced,
          pendingStep: pending
        },
        stall,
        {
          idleStallMs: this.idleStallMs,
          pendingStepStallMs: timeoutMs,
          maxNudges: this.maxStallNudges
        }
      )
      stall = plan.state

      if (plan.action === 'nudge') {
        yield { type: 'stall_nudge', idleMs: plan.idleMs, attempt: stall.nudgesSent }
        try {
          await this.cascadeClient.sendUserCascadeMessage(
            { ...sendParams, text: STALL_NUDGE_TEXT },
            timeoutMs,
            abortSignal
          )
        } catch (err) {
          yield* this.giveUp(cascadeId, nudgeRejectedMessage(plan.idleMs, describeError(err)))
          return
        }
        // Poll straight away: the echo lands at the cursor, and consuming it is
        // what proves the cascade woke up.
        continue
      }

      if (plan.action === 'give-up') {
        yield* this.giveUp(cascadeId, giveUpMessage(plan))
        return
      }

      await delay(this.pollIntervalMs, abortSignal)
    }
  }

  /**
   * Send the user message, retrying if the server rejects with "executor has not
   * processed the previous input yet". session.ts warmMcp cancels its warm-up
   * message, and its settle check can report settled before the language server's
   * executor has actually processed the cancelled input.
   */
  private async sendWithExecutorRetry(
    sendParams: SendCascadeMessageParams,
    timeoutMs: number,
    abortSignal: AbortSignal | undefined
  ): Promise<void> {
    const delays = this.retryDelays
    let lastErr: unknown
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      if (abortSignal?.aborted) {
        if (lastErr) throw lastErr
        return
      }
      try {
        await this.cascadeClient.sendUserCascadeMessage(sendParams, timeoutMs, abortSignal)
        return
      } catch (err) {
        lastErr = err
        if (!isExecutorNotProcessedError(err) || attempt >= delays.length) {
          throw err
        }
        const delayMs = delays[attempt]
        slog('send-retry', {
          cascadeId: sendParams.cascadeId,
          attempt: attempt + 1,
          delayMs
        })
        await this.sleep(delayMs, abortSignal)
        if (abortSignal?.aborted) {
          throw err
        }
      }
    }
    if (lastErr) throw lastErr
  }

  /**
   * Run one Cascade turn: capture the pre-turn step count as a cursor, send
   * the message, then consume steps from that cursor forward until a
   * terminal signal or the wall-clock deadline. All cascade history lives
   * server-side (that is the whole point of the transport), so this method
   * carries no state across calls -- one instance can be reused for every
   * turn of every session.
   */
  async *run(params: CascadeTurnParams): AsyncGenerator<CascadeProtocolEvent> {
    const {
      cascadeId,
      modelKeyOrEnum,
      userMessage,
      maxGeneratorInvocations = DEFAULT_MAX_GENERATOR_INVOCATIONS,
      completionMaxTokens = DEFAULT_COMPLETION_MAX_TOKENS,
      userInteractionTimeoutSeconds = DEFAULT_USER_INTERACTION_TIMEOUT_SECONDS,
      toolOutputMaxBytes = DEFAULT_TOOL_OUTPUT_MAX_BYTES,
      mcpEndpoints,
      systemPrompt,
      interactionMode,
      timeoutMs = DEFAULT_PENDING_STEP_STALL_MS,
      cursorHint = 0,
      abortSignal
    } = params

    // Capture the cursor BEFORE sending: a cascade's step list holds every
    // turn ever sent to it, not just this one (doc 04 §3.2) -- without this,
    // there is no way to tell this turn's steps from a prior turn's. Counting
    // forward from `cursorHint` (a prior turn's cursor, 0 when unknown) yields
    // the same total without re-downloading the steps before it.
    let cursor: number
    try {
      const before = await this.cascadeClient.getCascadeTrajectorySteps(
        cascadeId,
        cursorHint,
        undefined,
        abortSignal
      )
      cursor = cursorHint + (before.steps?.length ?? 0)
    } catch (err) {
      yield { type: 'error', error: describeError(err), fatal: true }
      return
    }

    if (abortSignal?.aborted) return

    // Hoisted so a stall nudge re-sends with identical params. Dropping
    // `mcpEndpoints` there would silently strip Kleron's tools for the rest
    // of the turn.
    const sendParams = {
      cascadeId,
      text: userMessage,
      modelKeyOrEnum,
      blocking: this.blocking,
      maxGeneratorInvocations,
      completionMaxTokens,
      userInteractionTimeoutSeconds,
      toolOutputMaxBytes,
      mcpEndpoints,
      systemPrompt,
      // Only present when a caller chose one, so the default request is the
      // same object it always was.
      ...(interactionMode ? { interactionMode } : {})
    }

    try {
      await this.sendWithExecutorRetry(sendParams, timeoutMs, abortSignal)
    } catch (err) {
      yield { type: 'error', error: describeError(err), fatal: true }
      return
    }

    yield* this.consume(cascadeId, cursor, sendParams, timeoutMs, abortSignal)
  }

  /**
   * Resume a trajectory from the cursor a prior leg's `complete` event
   * reported. NO `SendUserCascadeMessage` goes out -- the server already
   * re-invoked the model on its own once the background work it was waiting
   * on reported back (file header); sending here would be a second,
   * unprompted user turn. The caller (`AntigravitySession`) is expected to
   * have already confirmed new steps exist at `cursor` (its own plain poll,
   * deliberately NOT this protocol's stall watchdog -- a nudge would inject a
   * user message into a cascade that is legitimately idle, waiting on a timer
   * or a subagent). `sendParams` is still required (built without a `text`,
   * since there is no initial message here) because the stall watchdog's own
   * nudge can still fire mid-resume and needs the turn's real params
   * (`mcpEndpoints` etc.) to re-send with.
   */
  async *resume(params: CascadeResumeParams): AsyncGenerator<CascadeProtocolEvent> {
    const {
      cascadeId,
      modelKeyOrEnum,
      cursor,
      trajectoryId,
      maxGeneratorInvocations = DEFAULT_MAX_GENERATOR_INVOCATIONS,
      completionMaxTokens = DEFAULT_COMPLETION_MAX_TOKENS,
      userInteractionTimeoutSeconds = DEFAULT_USER_INTERACTION_TIMEOUT_SECONDS,
      toolOutputMaxBytes = DEFAULT_TOOL_OUTPUT_MAX_BYTES,
      mcpEndpoints,
      systemPrompt,
      interactionMode,
      timeoutMs = DEFAULT_PENDING_STEP_STALL_MS,
      abortSignal
    } = params

    if (abortSignal?.aborted) return

    const sendParams = {
      cascadeId,
      modelKeyOrEnum,
      blocking: this.blocking,
      maxGeneratorInvocations,
      completionMaxTokens,
      userInteractionTimeoutSeconds,
      toolOutputMaxBytes,
      mcpEndpoints,
      systemPrompt,
      ...(interactionMode ? { interactionMode } : {})
    }

    yield* this.consume(cascadeId, cursor, sendParams, timeoutMs, abortSignal, trajectoryId)
  }
}
