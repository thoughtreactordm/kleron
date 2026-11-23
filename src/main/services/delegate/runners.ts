// runners.ts — the bounded, one-shot delegate execution primitives (WS7-1).
//
// A delegate takes a prompt (plus optional preloaded context) and returns a
// single structured result: `{ text, tokens, cost? }`. Runners:
//   • KRA bounded runner — for every HTTP-agentic brand (Ollama, OpenRouter,
//     Vercel AI Gateway). Drives the shared `runLoop` (the http-agentic tool
//     loop) with a FRESH message array, a text-collecting emitter, a caller-built
//     tool subset, its own AbortController + run budget (`startDeadline`), and
//     a low iteration cap. This is the awaitable run API that `HttpAgenticSession`
//     (persistent/broadcast-only) never exposed.
//   • Claude one-shot runner — a `claude -p --output-format stream-json`
//     subprocess whose result event yields `.result`, `.usage`, and
//     `.total_cost_usd`.
//   • Codex / Cursor one-shot runners (WS23-6) — `codex exec --json` and
//     `agent -p --output-format stream-json`, on the same one-shot spawn helper.
//
// This module is deliberately electron-import-free so it is unit-testable (vitest
// has no electron stub — see [[vitest-no-electron-stub]]). The electron-bound
// wiring (provider resolution, the tool catalog + wiki tools, reading files/wiki
// docs for preload) lives in `./index`, which injects `provider`, `tools`, and
// `runTool` into the KRA runner. See [[delegator-design]] (Q1, Q2).

import { spawn } from 'child_process'
import { promises as fs } from 'fs'
import { join } from 'path'
import { AntigravityServerManager } from '../../adapters/antigravity/AntigravityServerManager'
import { AntigravityCascadeClient } from '../../adapters/antigravity/AntigravityCascadeClient'
import {
  AntigravityCascadeProtocol,
  type CascadeInteractionHandler,
  type CascadeInteractionRequest
} from '../../adapters/antigravity/AntigravityCascadeProtocol'
import { applyAntigravityServerConfig } from '../../adapters/antigravity/serverConfig'
import {
  runLoop,
  type LoopOutcome,
  type RunLoopArgs,
  type TurnEmitter
} from '../../adapters/http-agentic/loop'
import { isToolRejection, providerErrorPayload } from '../../adapters/http-agentic/providerErrors'
import { flattenToolHistory } from '../../adapters/http-agentic/request'
import { coreMarkerGrammarLines } from '../../adapters/http-agentic/tools/markerVerbTools'
import { resolveLoginShellPATH } from '../shells'
import { resolveSpawnTarget } from '../../platform/executable'
import {
  DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  DELEGATE_SHELL_ENV,
  governedShellSummary
} from './commandPolicy'
import { gateShellCommand } from './shellGate'
import {
  cascadeWriteTarget,
  findOutsideRootWrite,
  findReadOnlyWrite,
  revertEscapedWrite
} from './writeGuard'
import {
  BASH_TOOL,
  DELEGATE_WRITE_TOOLS,
  claudeDelegatePermissionArgs,
  codexDelegateArgs,
  cursorDelegateArgs,
  cursorDelegateConfig,
  delegateMarkerTool
} from './toolCatalog'
import type { HttpProvider } from '../../adapters/http-agentic/providers/types'
import type { ChatMessage, ToolCall, ToolDefinition } from '../../adapters/http-agentic/request'
import type { ToolResult } from '../../adapters/http-agentic/tools/dispatcher'
import type { SubagentStep } from '../../../shared/streamEvents'
import type { MarkerDirective } from '../../../shared/adapters/markerGrammar'

// ── Shared shapes / defaults ─────────────────────────────────────────────────

/** The single structured result every runner returns to the caller. */
export interface DelegateRunResult {
  success: boolean
  /** The delegate's final answer (empty string on hard failure). */
  text: string
  /** The model that ran, echoed back for surfacing (brand prefix stripped). */
  model: string
  inputTokens?: number
  outputTokens?: number
  /** Prompt tokens the provider served from its cache (Ollama's KV cache). Absent when none. */
  cachedInputTokens?: number
  /**
   * Real USD cost as reported by the provider: Claude one-shots, OpenRouter
   * (`usage.cost`), Vercel AI Gateway when it returns one. Never synthesized
   * from tokens — Ollama and cost-less responses leave it undefined.
   */
  costUsd?: number
  /**
   * The run cost real money but the CLI reports no USD figure (Codex, Cursor
   * subscriptions). Budgets (WS23-9) treat it as unknown spend rather than $0.
   */
  costUnknown?: boolean
  durationMs: number
  /** Present when success is false: a surfaced, human-readable reason. */
  error?: string
  /** Files the run's write tools changed, in first-write order. Absent when none. */
  writtenFiles?: string[]
  /** Present when docs were preloaded: what fitted and what did not. */
  preload?: PreloadReport
}

/** A named blob preloaded into the delegate's context before the prompt. */
export interface PreloadDoc {
  label: string
  content: string
  /** Why the doc could not be loaded; `content` is then a placeholder. */
  error?: string
}

/** What became of a run's preloaded docs, for the caller. */
export interface PreloadReport {
  /** Bytes the preload was allowed, after the prompt and the context window. */
  budgetBytes: number
  /** Bytes of preload actually sent. */
  includedBytes: number
  /** Docs cut short to fit. */
  truncated: string[]
  /** Docs left out entirely. */
  omitted: string[]
}

interface PreloadLayout {
  text: string
  truncated: string[]
  omitted: string[]
}

export const DELEGATE_DEFAULTS = {
  /**
   * Job wall-clock when nothing sets one, and the most anything may set. The
   * idle timeout is what catches a hung run, so the wall-clock only has to stop
   * one that keeps working forever. `agents.delegator.timeoutMinutes` sets
   * the per-job value.
   */
  timeoutMs: 1_800_000,
  maxTimeoutMs: 14_400_000,
  /**
   * Abort a run that shows no activity (streamed chunks, tool calls, CLI
   * events) for this long. The KRA runner pauses it while a tool runs; the
   * CLI runners can't see inside the child, so only its output counts.
   */
  idleTimeoutMs: 300_000,
  /** Delegate tool loop guard (design: low, bounded). */
  maxIterations: 10,
  /**
   * Cascade's `maxGeneratorInvocations` for Antigravity delegates. Not the
   * KRA loop guard above: each invocation is one model call that may issue
   * several tools, and when the budget runs out Cascade stops producing steps
   * without saying why, which surfaced as the "stopped producing steps for 90s"
   * stall after about 20 tool calls. Matches the interactive session default.
   */
  cascadeMaxInvocations: 40,
  /** Total bytes of preloaded context injected before the prompt (size-capped). */
  maxPreloadBytes: 200_000
} as const

/**
 * Tokens of a fixed context window held back from the preload for the system
 * prompt, tool catalog, a few tool turns and the answer itself. 4096 leaves
 * roughly 1,600 for the system prompt and tool catalog and the rest for tool
 * turns and the answer; those figures are estimates, not measurements.
 */
const PRELOAD_RESERVE_TOKENS = 4096
/** Conservative bytes-per-token for code/markdown (real ratio ≈ 3.5–4), so we undershoot. */
const PRELOAD_BYTES_PER_TOKEN = 3

/**
 * Total byte cap for an Antigravity delegate's user message (preload + prompt).
 * The server truncates a single user message near 188,800 bytes (measured
 * 2026-11-08), so 150,000 leaves headroom for the protocol envelope and ensures
 * the task prompt at the end is never cut off.
 */
export const ANTIGRAVITY_MAX_MESSAGE_BYTES = 150_000

/**
 * Fixed headroom held back from a message's byte cap when sizing the preload,
 * covering `formatPreload`'s wrapper lines, truncation marker, and omitted-doc
 * notice so preload + prompt stays within `maxBytes`.
 */
const PRELOAD_WRAPPER_MARGIN_BYTES = 1024

/**
 * The preload byte budget for a run. With a fixed context window (Ollama
 * `num_ctx`) an over-budget prompt isn't rejected — Ollama silently drops its
 * FRONT, which is exactly where the system prompt and preload sit. So the budget
 * shrinks to what fits; `formatPreload` then truncates and names what it dropped.
 */
export function preloadBudgetBytes(numCtx?: number): number {
  if (typeof numCtx !== 'number' || numCtx <= 0) return DELEGATE_DEFAULTS.maxPreloadBytes
  const fits = (numCtx - PRELOAD_RESERVE_TOKENS) * PRELOAD_BYTES_PER_TOKEN
  return Math.max(0, Math.min(DELEGATE_DEFAULTS.maxPreloadBytes, fits))
}

/**
 * Map a probed Ollama model's thinking capabilities and optional delegate
 * `taskClass` to the top-level `think` parameter on `/api/chat`.
 */
export function resolveOllamaDelegateThink(
  probe: { thinking?: boolean; thinkLevels?: boolean },
  taskClass?: string
): boolean | 'low' | 'medium' | 'high' | undefined {
  if (!probe.thinking) return undefined
  if (!probe.thinkLevels) return true
  // codegen sits with the light classes: an edit is mechanical work for a small
  // local model, and at 'high' it reasons at length and never makes the tool call.
  switch (taskClass) {
    case 'search':
    case 'read-digest':
    case 'codegen':
      return 'low'
    case 'review':
    case 'reasoning':
      return 'high'
    default:
      return 'medium'
  }
}

/**
 * The delegate's system prompt. File writes ride `writable` (off unless the call
 * passed `needs: ['write']`); shell access rides `allowBash` (off by default).
 * The prompt says so explicitly rather than letting the model burn iterations on
 * a refused tool. Tool-less models (`useMarkers`) are also taught the core marker
 * grammar — the only way they can act — with the write verbs omitted when read-only.
 */
export function delegateSystemPrompt(
  allowBash: boolean,
  useMarkers = false,
  allowlist: readonly string[] = DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  writable = false
): string {
  const files = writable
    ? 'You may read, create and edit files, but only inside the project directory — paths ' +
      'outside it are rejected. '
    : 'You are read-only. You may read files inside the project directory, but you cannot ' +
      "create or edit them — file writes are refused unless the caller passed needs: ['write']. "
  const closing = writable
    ? ' When the task asks for a file to be written, write it and then report what you did ' +
      'rather than pasting the whole file back.'
    : ' Report the answer in your reply. Do not try to write files.'
  const base =
    'You are a delegate sub-agent handling one bounded task for another agent. Use the ' +
    'tools to gather exactly what you need, then reply with a single concise, self-contained ' +
    'answer to the request. Do not ask clarifying questions — work with what is available. ' +
    files +
    (allowBash
      ? governedShellSummary(allowlist)
      : 'You cannot run shell commands — do not attempt it.') +
    closing
  if (!useMarkers) return base
  return [base, '', ...coreMarkerGrammarLines({ bash: allowBash, writable })].join('\n')
}

/**
 * What leads a CLI delegate's message. The CLI brings its own system prompt, so
 * the shell rules ride the message: without them a job spends its first turns
 * on commands the gate refuses. Empty when the shell is off, because the CLI
 * then has no shell tool to try.
 */
function cliShellNote(params: OneShotDelegateParams): string {
  if (params.allowBash !== true || params.toolless === true) return ''
  return `${governedShellSummary(params.commandAllowlist)}\n\n`
}

/** A CLI delegate's stdin: the shell rules, then the preload and the prompt. */
function composeCliMessage(params: OneShotDelegateParams): string {
  return cliShellNote(params) + composeDelegateMessage(params.preload, params.prompt)
}

/**
 * The system prompt for a `toolless` job: a plain completion over the text it
 * was handed (the Familiar brief's summary line).
 */
export const TOOLLESS_SYSTEM_PROMPT =
  'You are a delegate handling one bounded writing task for another agent. You have no ' +
  'tools: answer from the text in the request alone, as a single concise reply.'

/**
 * Format preloaded docs into one leading context block, capped at
 * `maxPreloadBytes` total (later docs are dropped / truncated once the budget is
 * spent). Dropped docs are named so the delegate can read them with its tools
 * instead of silently working without them. Returns '' when there is nothing to
 * preload. Pure — shared by both runners.
 */
export function formatPreload(
  docs: PreloadDoc[] | undefined,
  maxBytes: number = DELEGATE_DEFAULTS.maxPreloadBytes
): string {
  return layoutPreload(docs, maxBytes).text
}

/** `formatPreload`'s text, plus which docs were cut short or left out. */
function layoutPreload(docs: PreloadDoc[] | undefined, maxBytes: number): PreloadLayout {
  if (!docs || docs.length === 0) return { text: '', truncated: [], omitted: [] }
  const parts: string[] = []
  const dropped: string[] = []
  const truncated: string[] = []
  let budget = maxBytes
  for (const doc of docs) {
    const head = `--- ${doc.label} ---\n`
    const room = budget - head.length
    if (room <= 0) {
      dropped.push(doc.label)
      continue
    }
    if (doc.content.length > room) truncated.push(doc.label)
    const body =
      doc.content.length > room ? doc.content.slice(0, room) + '\n…(truncated)' : doc.content
    parts.push(head + body)
    budget -= head.length + body.length
  }
  const omitted =
    dropped.length > 0
      ? `(Not preloaded — over the context budget; read them with your tools if needed: ${dropped.join(', ')})\n\n`
      : ''
  return {
    truncated,
    omitted: dropped,
    text:
      parts.length === 0
        ? omitted
        : 'Reference material for the task below:\n\n' + parts.join('\n\n') + '\n\n' + omitted
  }
}

/**
 * Compose a delegate's user message from optional preloaded docs and the task
 * prompt under a single total byte cap. The prompt is reserved first (plus a
 * small fixed margin for `formatPreload`'s headers and truncation notice) so a
 * large preload never pushes the task itself past the transport's limit.
 */
export function composeDelegateMessage(
  docs: PreloadDoc[] | undefined,
  prompt: string,
  maxBytes: number = DELEGATE_DEFAULTS.maxPreloadBytes
): string {
  return composeDelegate(docs, prompt, maxBytes).message
}

/** `composeDelegateMessage`, plus a report of what the preload budget did to each doc. */
export function composeDelegate(
  docs: PreloadDoc[] | undefined,
  prompt: string,
  maxBytes: number = DELEGATE_DEFAULTS.maxPreloadBytes
): { message: string; preload?: PreloadReport } {
  if (!docs || docs.length === 0) return { message: prompt }
  const none: PreloadLayout = { text: '', truncated: [], omitted: docs.map((d) => d.label) }
  const promptBytes = Buffer.byteLength(prompt, 'utf8')
  const preloadBudget = Math.max(0, maxBytes - promptBytes - PRELOAD_WRAPPER_MARGIN_BYTES)
  let laid = layoutPreload(docs, preloadBudget)
  const overflow = Buffer.byteLength(laid.text, 'utf8') + promptBytes - maxBytes
  if (overflow > 0) {
    laid = preloadBudget > overflow ? layoutPreload(docs, preloadBudget - overflow) : none
    if (Buffer.byteLength(laid.text, 'utf8') + promptBytes > maxBytes) laid = none
  }
  return {
    message: laid.text + prompt,
    preload: {
      budgetBytes: preloadBudget,
      includedBytes: Buffer.byteLength(laid.text, 'utf8'),
      truncated: laid.truncated,
      omitted: laid.omitted
    }
  }
}

/** Clamp a caller-requested timeout to the [0, cap] range, falling back to the default. */
export function resolveTimeoutMs(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested) || requested <= 0) {
    return DELEGATE_DEFAULTS.timeoutMs
  }
  return Math.min(requested, DELEGATE_DEFAULTS.maxTimeoutMs)
}

/** The idle timeout in force: the default when unset, off at 0, never past the wall-clock cap. */
export function resolveIdleTimeoutMs(requested?: number): number {
  if (typeof requested !== 'number' || !Number.isFinite(requested) || requested < 0) {
    return DELEGATE_DEFAULTS.idleTimeoutMs
  }
  return Math.min(requested, DELEGATE_DEFAULTS.maxTimeoutMs)
}

// ── KRA bounded runner (every HTTP-agentic brand with a wired provider) ──────

export interface KraDelegateParams {
  provider: HttpProvider
  model: string
  /** The job's id (`DelegateJobService`), written on every diagnostics line. */
  jobId?: string
  prompt: string
  /** Tool catalog advertised to the delegate (assembled by the caller). */
  tools: ToolDefinition[]
  /** No tools and no marker grammar: a plain completion (`RunDelegateOptions.toolless`). */
  toolless?: boolean
  /**
   * The model can't take native `tools[]` (probed by the caller): drive the loop
   * through the marker grammar instead, as chat does. A native run whose
   * upstream rejects tools mid-flight also drops to this path.
   */
  useMarkers?: boolean
  /** Executes one tool call — dispatches core read/write tools + wiki tools (caller-owned). */
  runTool(call: ToolCall): Promise<ToolResult>
  preload?: PreloadDoc[]
  /** Shell access granted (`agents.delegator.allowBash`) — reflected in the system prompt. */
  allowBash?: boolean
  /** File writes granted (`needs: ['write']`). Off → the catalog withholds write/edit. */
  writable?: boolean
  /** Effective command allowlist (`agents.delegator.commandAllowlist`); default when omitted. */
  commandAllowlist?: readonly string[]
  temperature?: number
  numCtx?: number
  think?: boolean | 'low' | 'medium' | 'high'
  keepAlive?: string | number
  timeoutMs?: number
  /** No-activity budget (`resolveIdleTimeoutMs`); 0 turns it off. */
  idleTimeoutMs?: number
  maxIterations?: number
  /** Optional external abort, composed with the wall-clock timeout. */
  signal?: AbortSignal
  /**
   * Forwards the delegate's own activity as it happens, as the same
   * `SubagentStep` shape Claude-native and Antigravity children already emit —
   * so a delegate's card fills its Activity section from the same store and
   * renders through the same components, with no parallel pipeline.
   */
  onStep?: (step: SubagentStep) => void
}

/** Matches the cap Antigravity's session applies to a tool result before emitting. */
const MAX_STEP_RESULT_CHARS = 2000

/**
 * Copy of a parsed tool input with every string value cut to `max` characters.
 * A `write_file` step otherwise ships the whole file body over IPC, and the
 * renderer keeps it for as long as the conversation stays in memory.
 */
export function capToolInput(input: unknown, max = MAX_STEP_RESULT_CHARS): unknown {
  if (typeof input === 'string') return input.length > max ? input.slice(0, max) : input
  if (Array.isArray(input)) return input.map((v) => capToolInput(v, max))
  if (input && typeof input === 'object') {
    return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, capToolInput(v, max)]))
  }
  return input
}

const CANCELLED = 'Delegate was cancelled.'

/** A run's budget: a wall-clock ceiling plus an idle timer that activity resets. */
interface Deadline {
  /** Aborts when either budget runs out or `external` aborts. */
  signal: AbortSignal
  /** Whether a budget ran out, as opposed to an external cancel. */
  timedOut(): boolean
  /** Why it ran out; meaningful only once `timedOut()`. */
  timeoutMessage(): string
  /** Record activity: restarts the idle timer. */
  touch(): void
  /** Pause the idle timer while `work` runs (a tool that is busy but silent). */
  hold<T>(work: Promise<T>): Promise<T>
  dispose(): void
}

/**
 * The budget every runner shares. The wall-clock bounds the whole run; the
 * idle timer (off at 0) aborts only a run that has gone quiet, so a delegate
 * that keeps streaming or calling tools is never cut off for being slow.
 * Both messages start "Delegate timed out" so `routeLog` files them as timeouts.
 */
function startDeadline(timeoutMs: number, idleMs: number, external?: AbortSignal): Deadline {
  const controller = new AbortController()
  let expired: string | null = null
  const expire = (message: string): void => {
    if (controller.signal.aborted) return
    expired = message
    controller.abort()
  }
  const wallTimer = setTimeout(
    () => expire(`Delegate timed out after ${Math.round(timeoutMs / 1000)}s.`),
    timeoutMs
  )
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let holds = 0
  let disposed = false
  const touch = (): void => {
    if (idleMs <= 0 || holds > 0 || disposed || controller.signal.aborted) return
    clearTimeout(idleTimer)
    idleTimer = setTimeout(
      () => expire(`Delegate timed out: no activity for ${Math.round(idleMs / 1000)}s.`),
      idleMs
    )
  }
  const onExternalAbort = (): void => controller.abort()
  if (external?.aborted) {
    controller.abort()
  } else {
    external?.addEventListener('abort', onExternalAbort, { once: true })
  }
  touch()
  return {
    signal: controller.signal,
    timedOut: () => expired !== null,
    timeoutMessage: () => expired ?? '',
    touch,
    hold: async (work) => {
      holds++
      clearTimeout(idleTimer)
      try {
        return await work
      } finally {
        holds--
        touch()
      }
    },
    dispose: () => {
      disposed = true
      clearTimeout(wallTimer)
      clearTimeout(idleTimer)
      external?.removeEventListener('abort', onExternalAbort)
    }
  }
}

/** Appended to a failure that left files behind, so the caller checks before retrying. */
function writtenFilesNote(files: readonly string[]): string {
  return files.length
    ? ` Files were written before it stopped (${files.join(', ')}); check the diff before discarding this job.`
    : ''
}

function failedResult(
  model: string,
  startedAt: number,
  error: string,
  extra?: Partial<DelegateRunResult>
): DelegateRunResult {
  return {
    success: false,
    text: '',
    model,
    durationMs: Date.now() - startedAt,
    error,
    ...extra
  }
}

/** Longest error text a diagnostics line carries: an upstream error can quote model output. */
const MAX_LOGGED_ERROR_CHARS = 500

/**
 * A runner's diagnostics: one `[delegate-runner]` JSON line per event, which
 * main's console tee writes to diagnostics.jsonl. `jobId` is the id on the
 * job's card, so a line can be tied to what the user saw. `ids` adds what a
 * runner only learns once it is under way (a cascade id). Pass counts, names
 * and paths only: never prompt, file or reply text.
 */
export function runnerLogger(
  brand: string,
  model: string,
  jobId: string | undefined,
  startedAt: number,
  ids: () => Record<string, unknown> = () => ({})
): (event: string, data?: Record<string, unknown>) => void {
  return (event, data = {}) => {
    const error = typeof data.error === 'string' ? data.error : undefined
    console.log(
      `[delegate-runner] ${JSON.stringify({
        event,
        brand,
        model,
        ...(jobId !== undefined && { jobId }),
        ...ids(),
        ms: Date.now() - startedAt,
        ...data,
        ...(error !== undefined && { error: error.slice(0, MAX_LOGGED_ERROR_CHARS) })
      })}`
    )
  }
}

/**
 * Run one bounded delegate turn over the http-agentic loop and return its
 * result. Never throws — an abort, timeout, or provider error becomes a
 * `{ success: false, error }`. Token totals (and any reported cost) are summed
 * across the loop's calls.
 */
export async function runKraDelegate(params: KraDelegateParams): Promise<DelegateRunResult> {
  const timeoutMs = resolveTimeoutMs(params.timeoutMs)
  if (params.signal?.aborted) {
    return failedResult(params.model, Date.now(), CANCELLED)
  }
  const idleTimeoutMs = resolveIdleTimeoutMs(params.idleTimeoutMs)
  const deadline = startDeadline(timeoutMs, idleTimeoutMs, params.signal)
  const startedAt = Date.now()
  const dlog = runnerLogger(params.provider.id, params.model, params.jobId, startedAt)

  const allowBash = params.allowBash === true
  const writable = params.writable === true
  const commandAllowlist = params.commandAllowlist ?? DEFAULT_DELEGATE_COMMAND_ALLOWLIST
  const toolless = params.toolless === true
  let useMarkers = !toolless && params.useMarkers === true
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: toolless
        ? TOOLLESS_SYSTEM_PROMPT
        : delegateSystemPrompt(allowBash, useMarkers, commandAllowlist, writable)
    }
  ]
  const composed = composeDelegate(params.preload, params.prompt, preloadBudgetBytes(params.numCtx))
  const userMessage = composed.message
  const preload = composed.preload
  messages.push({ role: 'user', content: userMessage })
  const maxIterations = params.maxIterations ?? DELEGATE_DEFAULTS.maxIterations
  dlog('start', {
    timeoutMs,
    idleTimeoutMs,
    maxIterations,
    numCtx: params.numCtx,
    think: params.think,
    keepAlive: params.keepAlive,
    toolless,
    useMarkers,
    allowBash,
    writable,
    tools: params.tools.length,
    preloadDocs: params.preload?.length ?? 0,
    // What the caller supplied against what fitted the budget and was sent.
    preloadBytes: (params.preload ?? []).reduce((n, d) => n + Buffer.byteLength(d.content), 0),
    messageBytes: Buffer.byteLength(userMessage),
    promptChars: params.prompt.length,
    ...(preload && { preload })
  })

  let inputTokens = 0
  let outputTokens = 0
  let cachedInputTokens = 0
  let costUsd: number | undefined
  let toolCalls = 0
  let toolErrors = 0

  // `TurnEmitter.text` fires per streamed token, but the established rail is one
  // step per LOGICAL unit (Claude's stream-json blocks, Antigravity's planner
  // responses), so deltas are coalesced and flushed only when a tool call ends
  // the run of prose.
  //
  // The turn's FINAL prose is deliberately never flushed: it is what
  // `lastAssistantText` returns as the run's `text`, which the card already
  // renders under "Result". Flushing it here too would print the delegate's
  // answer twice, once as its last activity and once as its result.
  const onStep = params.onStep
  let pendingText = ''
  let pendingThinking = ''
  const flushText = (): void => {
    if (!onStep) {
      pendingText = ''
      pendingThinking = ''
      return
    }
    const text = pendingText.trim() || pendingThinking.trim()
    pendingText = ''
    pendingThinking = ''
    if (text.length === 0) return
    onStep({ kind: 'text', timestamp: Date.now(), text })
  }

  const emit: TurnEmitter = {
    text: (delta) => {
      if (onStep) pendingText += delta
    },
    thinking: (delta) => {
      if (onStep) pendingThinking += delta
    },
    usage: (u) => {
      inputTokens += u.inputTokens ?? 0
      outputTokens += u.outputTokens ?? 0
      cachedInputTokens += u.cachedInputTokens ?? 0
      if (u.costUsd !== undefined) costUsd = (costUsd ?? 0) + u.costUsd
    },
    activity: deadline.touch
  }

  // Wraps the caller's dispatcher: the idle timer pauses while the tool runs,
  // written paths are kept for a failure note, and (with `onStep`) the
  // announce/result pair is emitted around the real call, sharing the
  // provider's own `call.id` so the renderer joins them into one tool card
  // exactly like any other subagent's.
  const writtenFiles: string[] = []
  let ranCommand = false
  const runTool = async (call: ToolCall): Promise<ToolResult> => {
    flushText()
    let args: unknown
    try {
      args = call.function.arguments ? JSON.parse(call.function.arguments) : {}
    } catch {
      // Unparseable arguments still deserve a visible card; the name alone
      // is more use than dropping the step.
      args = undefined
    }
    const path = (args as { path?: unknown } | undefined)?.path
    toolCalls++
    dlog('tool', { name: call.function.name, ...(typeof path === 'string' && { target: path }) })
    const toolInput = args === undefined ? undefined : capToolInput(args)
    onStep?.({
      kind: 'tool-use',
      timestamp: Date.now(),
      toolName: call.function.name,
      callId: call.id,
      ...(toolInput !== undefined && { toolInput })
    })
    const result = await deadline.hold(params.runTool(call))
    if (result.isError) toolErrors++
    // A command can change files too, and its targets are not tracked.
    if (!result.isError && call.function.name === BASH_TOOL) ranCommand = true
    // Counted only once the write went through: a refused or failed write
    // changed nothing.
    if (
      !result.isError &&
      DELEGATE_WRITE_TOOLS.has(call.function.name) &&
      typeof path === 'string' &&
      !writtenFiles.includes(path)
    ) {
      writtenFiles.push(path)
    }
    onStep?.({
      kind: 'tool-result',
      timestamp: Date.now(),
      callId: call.id,
      text: result.content.slice(0, MAX_STEP_RESULT_CHARS),
      isError: result.isError
    })
    return result
  }

  // Tool-less path: a directive becomes a synthetic ToolCall through the same
  // `runTool` (guard, step cards, dispatch) as a native call.
  let markerSeq = 0
  const runMarkerDirective = async (directive: MarkerDirective): Promise<ToolResult> => {
    const name = delegateMarkerTool(directive.verb)
    if (!name) {
      return {
        content: `The ${directive.verb} directive is not available to delegates.`,
        isError: true
      }
    }
    return runTool({
      id: `marker-${++markerSeq}`,
      type: 'function',
      function: { name, arguments: JSON.stringify(directive.payload ?? {}) }
    })
  }

  const loopArgs = (markers: boolean): RunLoopArgs => ({
    provider: params.provider,
    model: params.model,
    messages,
    tools: markers || toolless ? [] : params.tools,
    temperature: params.temperature,
    numCtx: params.numCtx,
    think: params.think,
    keepAlive: params.keepAlive,
    signal: deadline.signal,
    emit,
    runTool,
    maxIterations,
    wrapUpAtLimit: true,
    ...(markers ? { runMarkerDirective } : {})
  })

  const finish = (result: DelegateRunResult, how: Record<string, unknown>): DelegateRunResult => {
    dlog('end', {
      ok: result.success,
      // The reason only. A rejected reply is quoted in the error for the caller,
      // after a colon and a quote mark; reply text stays out of the log.
      ...(result.error !== undefined && { error: result.error.split(': "')[0] }),
      ...how,
      toolCalls,
      toolErrors,
      inputTokens,
      outputTokens,
      cachedInputTokens,
      writtenFiles
    })
    return result
  }
  try {
    // A fixed context window does not reject an over-long prompt: the server
    // drops its front, which is the system prompt and the preload. Stop here.
    const promptTokens = Math.ceil(
      (Buffer.byteLength(messages[0].content) + Buffer.byteLength(userMessage)) / 4
    )
    if (params.numCtx && promptTokens > params.numCtx) {
      throw new Error(
        `Delegate prompt is about ${promptTokens} tokens, over the model's ${params.numCtx}-token context window. Shorten the prompt or preload fewer files.`
      )
    }
    let outcome: LoopOutcome
    try {
      outcome = await runLoop(loopArgs(useMarkers))
    } catch (err) {
      // The catalog advertised tools but the upstream refused them (and the
      // provider couldn't reroute): continue on the marker grammar, as chat does.
      if (useMarkers || deadline.signal.aborted || !isToolRejection(err)) throw err
      useMarkers = true
      dlog('markers-fallback')
      flattenToolHistory(messages)
      messages[0] = {
        role: 'system',
        content: delegateSystemPrompt(allowBash, true, commandAllowlist, writable)
      }
      outcome = await runLoop(loopArgs(true))
    }
    const text = lastAssistantText(messages)
    // A loop that ends without a usable answer is a FAILED run, so a routed job
    // escalates instead of handing the caller an empty or placeholder "result".
    // A capped run that wrapped up still answers; the caller is told it was cut short.
    const limitNote =
      outcome.stop === 'iteration-limit'
        ? ` [Stopped at the ${outcome.maxIterations}-round tool limit: this answer is a wrap-up of the work done up to then.]`
        : ''
    const unanswered = unansweredReason(outcome, text)
    // A write job may rightly find nothing to change, so it is not failed (a
    // failure would only escalate the same no-op). The caller is told instead.
    const noWriteNote =
      writable && !ranCommand && writtenFiles.length === 0 ? ' [No files were changed.]' : ''
    return finish(
      {
        success: unanswered === undefined,
        text: unanswered === undefined ? text + limitNote + noWriteNote : '',
        model: params.model,
        inputTokens,
        outputTokens,
        ...(cachedInputTokens > 0 && { cachedInputTokens }),
        ...(costUsd !== undefined && { costUsd }),
        durationMs: Date.now() - startedAt,
        ...(writtenFiles.length > 0 && { writtenFiles }),
        ...(preload && { preload }),
        ...(unanswered !== undefined && { error: unanswered + writtenFilesNote(writtenFiles) })
      },
      {
        stop: outcome.stop,
        iterations: outcome.stop === 'answered' ? outcome.iterations : outcome.maxIterations,
        textChars: text.length
      }
    )
  } catch (err) {
    const error = deadline.timedOut()
      ? deadline.timeoutMessage()
      : params.signal?.aborted
        ? CANCELLED
        : providerErrorPayload(params.provider.id, err).message
    return finish(
      failedResult(params.model, startedAt, error + writtenFilesNote(writtenFiles), {
        inputTokens,
        outputTokens,
        ...(cachedInputTokens > 0 && { cachedInputTokens }),
        ...(costUsd !== undefined && { costUsd }),
        ...(writtenFiles.length > 0 && { writtenFiles }),
        ...(preload && { preload })
      }),
      { stop: deadline.timedOut() ? 'timeout' : params.signal?.aborted ? 'cancelled' : 'error' }
    )
  } finally {
    deadline.dispose()
  }
}

/** The final assistant answer from a completed loop history (last assistant turn). */
function lastAssistantText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') return messages[i].content.trim()
  }
  return ''
}

/** Longest reply the non-answer rules look at: a longer one did some work. */
const MAX_NON_ANSWER_CHARS = 300
const MAX_QUOTED_REPLY_CHARS = 300

const REFUSAL =
  /^(?:i'm |i am )?(?:sorry|afraid)\b[^.!?]*\bi(?: can't| cannot|'m unable| am unable| don't have| do not have)\b|\bi (?:can't|cannot) (?:access|read|open|view|browse|retrieve)\b|\bi(?:'m| am) unable to (?:access|read|open|view|browse|retrieve)\b|\bi (?:don't|do not) have (?:access|the ability)\b/i
const QUESTION_BACK =
  /\blet me know (?:what|which|how|where|when)\b|\bwhat would you like\b|\bhow can i (?:help|assist)\b|\b(?:could|can|would) you (?:please )?(?:provide|clarify|share|specify|tell me)\b|\bplease (?:provide|specify|share|clarify)\b/i
const UNTAKEN_STEP =
  /^(?:now,? )?(?:let's|let us|let me|i'll|i will|i need to)\s+(?:first )?(?:grep|search|read|open|check|look|inspect|examine|find|list|run|start|begin|proceed|call|use|try|edit|write|update|fix|apply|create|make|view|scan)\b(?![^.!?]*\b(?:if|once|when)\b)(?:[^.!?]|\.(?=\S)){0,80}[.!:]*$/i

/** A reply quoted into an error, so the caller can judge a rejection for itself. */
function quoteReply(text: string): string {
  const cut = text.length > MAX_QUOTED_REPLY_CHARS ? '...' : ''
  return `"${text.slice(0, MAX_QUOTED_REPLY_CHARS)}${cut}"`
}

/**
 * Which kind of non-answer a short reply is, if any: the model declined, asked
 * the caller something back, or said what it would do next and stopped. A
 * heuristic over the reply's wording, kept narrow on purpose.
 */
export function nonAnswerKind(text: string): string | undefined {
  if (text.length > MAX_NON_ANSWER_CHARS) return undefined
  const plain = text.replace(/[‘’]/g, "'").trim()
  // A reply that quotes text (a drafted message, a UI string) is about that text.
  if (/["`“”]/.test(plain)) return undefined
  if (REFUSAL.test(plain)) return 'a refusal'
  if (QUESTION_BACK.test(plain)) return 'a question back to the caller'
  const lastSentence = plain.split(/(?<=[.!?:])\s+/).pop() ?? ''
  if (UNTAKEN_STEP.test(lastSentence)) return 'an announced step it never took'
  return undefined
}

function nonAnswerReason(text: string): string | undefined {
  const kind = nonAnswerKind(text)
  return kind && `Delegate returned ${kind} instead of an answer: ${quoteReply(text)}`
}

/**
 * Why a completed loop produced no usable answer, or undefined when it did. The
 * thinking case is the common local-model one: Ollama thinking models stream
 * their reasoning into a separate field and can end the turn with no reply.
 */
function unansweredReason(outcome: LoopOutcome, text: string): string | undefined {
  if (outcome.stop === 'iteration-limit' && !outcome.wrappedUp) {
    return `Delegate hit the ${outcome.maxIterations}-iteration tool limit without a final answer.`
  }
  // A wrap-up is asked to say what it could not finish, so its wording is not judged.
  if (text.length > 0) return outcome.stop === 'answered' ? nonAnswerReason(text) : undefined
  if (outcome.stop === 'answered' && outcome.finalThinkingChars > 0) {
    return `Delegate returned no answer: the model spent its output on reasoning (${outcome.finalThinkingChars} chars of thinking, empty reply).`
  }
  return 'Delegate returned an empty answer.'
}

/**
 * The no-answer rule for the one-shot CLI runners: a "successful" run with
 * nothing to show fails, so it escalates like any other failed delegate. Only
 * emptiness is checked here. The wording rules (`nonAnswerKind`) are for the
 * HTTP runner's small local models; these runners drive full agents whose short
 * replies are usually real answers.
 */
export function requireAnswer(result: DelegateRunResult): DelegateRunResult {
  if (!result.success || result.text.trim().length > 0) return result
  return { ...result, success: false, error: 'Delegate returned an empty answer.' }
}

// ── One-shot CLI runners (Claude, Codex, Cursor) ─────────────────────────────

/** What a one-shot's output parser returns: a result, or the failure reason. */
export type OneShotOutcome =
  | ({ ok: true; text: string } & Pick<
      DelegateRunResult,
      'inputTokens' | 'outputTokens' | 'costUsd' | 'costUnknown'
    >)
  | { ok: false; error: string }

/** A tool call a streaming CLI announced on one line of its stdout. */
export interface CliToolCall {
  name: string
  /** The CLI's own id for the call, when it prints one. */
  callId?: string
  input?: unknown
}

/** The outcome of a tool call a streaming CLI printed on one line of its stdout. */
export interface CliToolResult {
  callId: string
  text: string
  isError: boolean
}

/** The file a tool call names, for a diagnostics line: a path, never a command or a body. */
function toolTargetPath(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const fields = input as Record<string, unknown>
  for (const key of ['file_path', 'path', 'notebook_path']) {
    const value = fields[key]
    if (typeof value === 'string') return value
  }
  return undefined
}

interface OneShotSpec {
  /** Brand on the diagnostics lines. */
  brand: string
  jobId?: string
  /** The grants in force, for the `start` diagnostics line. */
  grants: { allowBash: boolean; writable: boolean; toolless: boolean }
  /**
   * The tool calls one complete stdout line announces. Runs on every line, so
   * it must reject the per-token lines before it parses anything.
   */
  toolCalls?(line: string): CliToolCall[]
  /** The tool results one complete stdout line carries. Same rule as `toolCalls`: reject cheap lines first. */
  toolResults?(line: string): CliToolResult[]
  /** Executable name, also used in error messages. */
  command: string
  args: string[]
  model: string
  stdin: string
  cwd?: string
  env?: Record<string, string>
  timeoutMs?: number
  /**
   * No-output budget (`resolveIdleTimeoutMs`); 0 turns it off. Only meaningful
   * for a CLI that streams events while it works: one that prints a single
   * blob at exit would look idle the whole run.
   */
  idleTimeoutMs?: number
  /**
   * Which stdout lines `parse` needs. Streaming CLIs print every token delta
   * as its own line; dropping those keeps a long run's buffer small. Unset
   * keeps everything.
   */
  retainLine?(line: string): boolean
  signal?: AbortSignal
  /** Interprets a completed run; only called when not timed out/cancelled. */
  parse(stdout: string, stderr: string, code: number | null): OneShotOutcome
  /** Forwards each tool call and its result to the job's card. */
  onStep?: (step: SubagentStep) => void
}

/**
 * Spawn a one-shot CLI with the prompt on stdin, bounded by the delegate
 * timeout and the caller's signal (both SIGKILL the child), and hand its output
 * to `spec.parse`. Any output counts as activity for the idle timer. Never
 * throws: spawn, timeout, cancel and parse failures all become
 * `{ success:false }`.
 */
function runOneShotCli(spec: OneShotSpec): Promise<DelegateRunResult> {
  const timeoutMs = resolveTimeoutMs(spec.timeoutMs)
  const loginPath = resolveLoginShellPATH()
  // `DELEGATE_SHELL_ENV` rides into the CLI so its own shell children inherit it.
  const env = {
    ...process.env,
    ...(loginPath ? { PATH: loginPath } : {}),
    ...DELEGATE_SHELL_ENV,
    ...spec.env
  }
  const startedAt = Date.now()
  const dlog = runnerLogger(spec.brand, spec.model, spec.jobId, startedAt)

  const fail = (error: string): DelegateRunResult => failedResult(spec.model, startedAt, error)

  if (spec.signal?.aborted) return Promise.resolve(fail(CANCELLED))

  const idleTimeoutMs = resolveIdleTimeoutMs(spec.idleTimeoutMs)
  const deadline = startDeadline(timeoutMs, idleTimeoutMs, spec.signal)

  let toolCalls = 0
  const logEnd = (result: DelegateRunResult): DelegateRunResult => {
    dlog('end', {
      ok: result.success,
      // A parse failure quotes the CLI's output, which can be reply text.
      ...(result.error !== undefined && {
        error: result.error.replace(/(produced unparseable output):[\s\S]*/, '$1')
      }),
      toolCalls,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens
    })
    return result
  }
  dlog('start', {
    timeoutMs,
    idleTimeoutMs,
    ...spec.grants,
    messageBytes: Buffer.byteLength(spec.stdin)
  })

  return new Promise<DelegateRunResult>((resolve) => {
    let proc: ReturnType<typeof spawn>
    try {
      const target = resolveSpawnTarget(spec.command, spec.args)
      proc = spawn(target.command, target.args, { env, cwd: spec.cwd })
    } catch (err) {
      deadline.dispose()
      resolve(
        logEnd(
          fail(
            `Failed to launch ${spec.command}: ${err instanceof Error ? err.message : String(err)}`
          )
        )
      )
      return
    }

    let stdout = ''
    let stderr = ''
    // With `retainLine`, `toolCalls` or `toolResults`, stdout is framed into lines: each is
    // scanned for tool calls and only the kept ones are stored. `pending` holds
    // the unterminated tail until its newline arrives.
    const framed = !!(spec.retainLine || spec.toolCalls || spec.toolResults)
    let pending = ''
    // A CLI can print one call on more than one line (a partial, then the whole message).
    const seenCalls = new Set<string>()
    const seenResults = new Set<string>()
    const keep = (line: string): void => {
      for (const call of spec.toolCalls?.(line) ?? []) {
        if (call.callId) {
          if (seenCalls.has(call.callId)) continue
          seenCalls.add(call.callId)
        }
        toolCalls++
        const target = toolTargetPath(call.input)
        dlog('tool', { name: call.name, ...(target !== undefined && { target }) })
        spec.onStep?.({
          kind: 'tool-use',
          timestamp: Date.now(),
          toolName: call.name,
          ...(call.callId && { callId: call.callId }),
          ...(call.input !== undefined && { toolInput: capToolInput(call.input) })
        })
      }
      if (spec.onStep) {
        for (const result of spec.toolResults?.(line) ?? []) {
          // Only for a call this run announced, and only once.
          if (!seenCalls.has(result.callId) || seenResults.has(result.callId)) continue
          seenResults.add(result.callId)
          spec.onStep({
            kind: 'tool-result',
            timestamp: Date.now(),
            callId: result.callId,
            text: result.text.slice(0, MAX_STEP_RESULT_CHARS),
            isError: result.isError
          })
        }
      }
      if (!spec.retainLine || spec.retainLine(line)) stdout += line + '\n'
    }
    let settled = false
    const onAbort = (): void => {
      proc.kill('SIGKILL')
    }
    const done = (result: DelegateRunResult): void => {
      if (settled) return
      settled = true
      deadline.dispose()
      deadline.signal.removeEventListener('abort', onAbort)
      resolve(logEnd(result))
    }

    if (deadline.signal.aborted) {
      onAbort()
    } else {
      deadline.signal.addEventListener('abort', onAbort, { once: true })
    }

    proc.stdout?.on('data', (chunk) => {
      deadline.touch()
      if (!framed) {
        stdout += chunk.toString()
        return
      }
      const lines = (pending + chunk.toString()).split('\n')
      pending = lines.pop() ?? ''
      lines.forEach(keep)
    })
    proc.stderr?.on('data', (chunk) => {
      deadline.touch()
      stderr += chunk.toString()
    })
    proc.on('error', (err) => {
      done(fail(`${spec.command} failed: ${err.message}`))
    })
    proc.on('close', (code) => {
      if (framed && pending) keep(pending)
      if (deadline.timedOut()) {
        done(fail(deadline.timeoutMessage()))
        return
      }
      if (spec.signal?.aborted) {
        done(fail(CANCELLED))
        return
      }
      const outcome = spec.parse(stdout, stderr, code)
      if (!outcome.ok) {
        done(fail(outcome.error))
        return
      }
      done({
        success: true,
        text: outcome.text,
        model: spec.model,
        inputTokens: outcome.inputTokens,
        outputTokens: outcome.outputTokens,
        ...(outcome.costUsd !== undefined && { costUsd: outcome.costUsd }),
        ...(outcome.costUnknown && { costUnknown: true }),
        durationMs: Date.now() - startedAt
      })
    })

    // A CLI that exits before draining stdin raises EPIPE here; `close` still
    // reports the real outcome.
    proc.stdin?.on('error', () => {})
    proc.stdin?.end(spec.stdin)
  })
}

/** Shared params for every one-shot CLI runner. */
export interface OneShotDelegateParams {
  model: string
  /** The job's id (`DelegateJobService`), written on every diagnostics line. */
  jobId?: string
  prompt: string
  preload?: PreloadDoc[]
  /** Shell access granted (`agents.delegator.allowBash`). */
  allowBash?: boolean
  /** Effective command allowlist (`agents.delegator.commandAllowlist`); default when omitted. */
  commandAllowlist?: readonly string[]
  /** File writes granted (`needs: ['write']`). Off → Claude denies Write/Edit, Codex is read-only, Cursor denies writes. */
  writable?: boolean
  /** Project root the one-shot runs in; writes are confined to it. */
  cwd?: string
  timeoutMs?: number
  /** No-output budget; 0 turns it off. */
  idleTimeoutMs?: number
  signal?: AbortSignal
  /**
   * The brand's pre-shell hook for this spawn (`adapter.shellGate`), opened by
   * `./index` when `allowBash` is on. Without it the CLI's shell is ungated.
   */
  shellHook?: ShellHookSpawn
  /**
   * Take the CLI's tools away where it has a flag for it: Claude gets
   * `--tools ""` and no MCP servers, Codex a read-only sandbox. Cursor has no such flag; the
   * caller withholds the shell and points the run at a scratch directory.
   */
  toolless?: boolean
  /** Forwards each tool call and its result to the job's card. */
  onStep?: (step: SubagentStep) => void
}

/** Argv + env that attach Kleron's shell-gate hook to one CLI spawn. */
export interface ShellHookSpawn {
  args: string[]
  env: Record<string, string>
}

/** `code N: <first 300 chars of stderr, else stdout>`, for exits with no parsed error. */
function exitError(command: string, code: number | null, stderr: string, stdout: string): string {
  const detail = (stderr.trim() || stdout.trim()).slice(0, 300)
  return `${command} exited with code ${code}${detail ? `: ${detail}` : ''}`
}

/**
 * The `{"type":"result"}` event a `stream-json` run ends on (Claude and Cursor
 * print the same fields there as `json` mode's single object), as raw JSON.
 * Falls back to all of stdout, which is what `json` mode prints.
 */
function resultEventJson(stdout: string): string {
  const lines = stdout.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim()
    if (!line.includes('"type":"result"')) continue
    try {
      if ((JSON.parse(line) as { type?: unknown }).type === 'result') return line
    } catch {
      // A partial or non-event line that merely mentions the string.
    }
  }
  return stdout
}

/**
 * `retainLine` for the stream-json CLIs: keep the result event and any plain
 * text (a startup error prints no JSON), and drop the per-token events.
 */
function retainResultLine(line: string): boolean {
  return !line.trimStart().startsWith('{') || line.includes('"type":"result"')
}

// Claude

/** Params for the Claude runner. `allowBash` adds `Bash` to the allowlist. */
export type ClaudeDelegateParams = OneShotDelegateParams

/** The subset of `claude -p --output-format json` output we consume. */
interface ClaudeJsonResult {
  result?: string
  is_error?: boolean
  total_cost_usd?: number
  usage?: {
    input_tokens?: number
    output_tokens?: number
    cache_creation_input_tokens?: number
    cache_read_input_tokens?: number
  }
}

export function parseClaudeOutput(
  stdout: string,
  stderr: string,
  code: number | null
): OneShotOutcome {
  if (code !== 0)
    return { ok: false, error: `claude exited with code ${code}: ${stderr.trim().slice(0, 300)}` }
  let parsed: ClaudeJsonResult
  try {
    parsed = JSON.parse(resultEventJson(stdout)) as ClaudeJsonResult
  } catch {
    return {
      ok: false,
      error: `claude produced unparseable output: ${stdout.trim().slice(0, 200)}`
    }
  }
  const text = (parsed.result ?? '').trim()
  if (parsed.is_error || !text) return { ok: false, error: text || 'claude produced no result.' }
  const usage = parsed.usage
  return {
    ok: true,
    text,
    // `input_tokens` excludes cached prompt tokens — the preloaded context
    // lands in the cache fields, so sum all three for the real input size.
    inputTokens: usage
      ? (usage.input_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0)
      : undefined,
    outputTokens: usage?.output_tokens,
    costUsd: parsed.total_cost_usd
  }
}

/**
 * The tool calls on one line of `claude -p --output-format stream-json`: the
 * `tool_use` blocks of a whole assistant message. The per-token `stream_event`
 * lines are turned away by their prefix, unparsed.
 */
export function claudeToolCalls(line: string): CliToolCall[] {
  if (!line.startsWith('{"type":"assistant"') || !line.includes('"tool_use"')) return []
  try {
    const content = (JSON.parse(line) as { message?: { content?: unknown } }).message?.content
    if (!Array.isArray(content)) return []
    return content.flatMap(
      (block: { type?: unknown; id?: unknown; name?: unknown; input?: unknown }) =>
        block?.type === 'tool_use' && typeof block.name === 'string'
          ? [
              {
                name: block.name,
                ...(typeof block.id === 'string' && { callId: block.id }),
                input: block.input
              }
            ]
          : []
    )
  } catch {
    return []
  }
}

/**
 * The tool results on one line of `claude -p --output-format stream-json`: the
 * `tool_result` blocks of a user turn echoing tool outcomes.
 */
export function claudeToolResults(line: string): CliToolResult[] {
  if (!line.startsWith('{"type":"user"') || !line.includes('"tool_result"')) return []
  try {
    const content = (JSON.parse(line) as { message?: { content?: unknown } }).message?.content
    if (!Array.isArray(content)) return []
    return content.flatMap(
      (block: { type?: unknown; tool_use_id?: unknown; content?: unknown; is_error?: unknown }) => {
        if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') return []
        let text = ''
        if (typeof block.content === 'string') {
          text = block.content
        } else if (Array.isArray(block.content)) {
          text = block.content
            .flatMap((item: { type?: unknown; text?: unknown }) =>
              item?.type === 'text' && typeof item.text === 'string' ? [item.text] : []
            )
            .join('\n')
        }
        return [
          {
            callId: block.tool_use_id,
            text,
            isError: block.is_error === true
          }
        ]
      }
    )
  } catch {
    return []
  }
}

/** The ids, grants, and step forwarder every one-shot spec repeats. */
function oneShotDiagnostics(
  brand: string,
  params: OneShotDelegateParams
): Pick<OneShotSpec, 'brand' | 'jobId' | 'grants' | 'onStep'> {
  return {
    brand,
    jobId: params.jobId,
    grants: {
      allowBash: params.allowBash === true,
      writable: params.writable === true,
      toolless: params.toolless === true
    },
    onStep: params.onStep
  }
}

/**
 * Run a Claude CLI one-shot (`claude -p --output-format stream-json --model <m>`)
 * and return its result + real token/cost usage. It streams so the idle timer
 * sees every token (`--include-partial-messages`; a long tool input would
 * otherwise arrive as one silent message), and `parse` reads only the closing
 * result event. The permission flags
 * (`claudeDelegatePermissionArgs`) mirror the KRA catalog: reads + write/edit
 * pre-approved, `Bash` denied outright unless `allowBash` — the CLI's default
 * headless permissions decline every write, so without them a "writeable
 * delegate" could not write (WS14-10; this is the permission answer
 * [[delegator-design]] left open). Never throws.
 */
export function runClaudeDelegate(params: ClaudeDelegateParams): Promise<DelegateRunResult> {
  return runOneShotCli({
    ...oneShotDiagnostics('claude', params),
    toolCalls: claudeToolCalls,
    toolResults: claudeToolResults,
    command: 'claude',
    args: [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--model',
      params.model,
      ...(params.toolless
        ? ['--strict-mcp-config', '--tools', '']
        : [
            ...claudeDelegatePermissionArgs(params.allowBash === true, params.writable === true),
            ...(params.shellHook?.args ?? [])
          ])
    ],
    model: params.model,
    stdin: composeCliMessage(params),
    cwd: params.cwd,
    env: params.shellHook?.env,
    timeoutMs: params.timeoutMs,
    idleTimeoutMs: params.idleTimeoutMs,
    retainLine: retainResultLine,
    signal: params.signal,
    parse: parseClaudeOutput
  })
}

// Codex

const CODEX_COMMAND = process.platform === 'win32' ? 'codex.cmd' : 'codex'

/**
 * Parse `codex exec --json` JSONL. The answer is the LAST `agent_message` item
 * (earlier ones narrate progress). Usage comes from `turn.completed`, where
 * `input_tokens` already includes `cached_input_tokens` and `output_tokens`
 * includes reasoning. A `turn.failed` or top-level `error` event is fatal. An
 * `item.completed` of type `error` is only a warning (e.g. missing model
 * metadata). Codex reports no USD cost, so successes carry `costUnknown`.
 */
export function parseCodexOutput(
  stdout: string,
  stderr: string,
  code: number | null
): OneShotOutcome {
  let text = ''
  let failure: string | undefined
  let inputTokens: number | undefined
  let outputTokens: number | undefined
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let ev: {
      type?: string
      item?: { type?: string; text?: string }
      usage?: { input_tokens?: number; output_tokens?: number }
      error?: { message?: string }
      message?: string
    }
    try {
      ev = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && ev.item.text) {
      text = ev.item.text
    } else if (ev.type === 'turn.completed' && ev.usage) {
      inputTokens = (inputTokens ?? 0) + (ev.usage.input_tokens ?? 0)
      outputTokens = (outputTokens ?? 0) + (ev.usage.output_tokens ?? 0)
    } else if (ev.type === 'turn.failed') {
      failure = codexErrorMessage(ev.error?.message) ?? failure
    } else if (ev.type === 'error') {
      failure ??= codexErrorMessage(ev.message)
    }
  }
  if (failure) return { ok: false, error: `codex: ${failure}` }
  if (code !== 0) return { ok: false, error: exitError('codex', code, stderr, stdout) }
  text = text.trim()
  if (!text) return { ok: false, error: 'codex produced no result.' }
  return { ok: true, text, inputTokens, outputTokens, costUnknown: true }
}

/** Codex wraps API errors as a JSON string; surface the inner message when it does. */
function codexErrorMessage(message: string | undefined): string | undefined {
  if (!message) return undefined
  try {
    const inner = JSON.parse(message) as { error?: { message?: string } }
    return inner.error?.message ?? message
  } catch {
    return message
  }
}

/**
 * The tool call on one line of `codex exec --json`: an `item.started` that is
 * not prose. A file change names its first path; a command is counted by kind
 * only, since its text stays out of the log.
 */
export function codexToolCalls(line: string): CliToolCall[] {
  if (!line.includes('"item.started"')) return []
  try {
    const ev = JSON.parse(line) as {
      type?: string
      item?: { id?: unknown; type?: unknown; changes?: Array<{ path?: unknown }> }
    }
    const item = ev.item
    if (ev.type !== 'item.started' || !item || typeof item.type !== 'string') return []
    if (item.type === 'agent_message' || item.type === 'reasoning') return []
    const path = Array.isArray(item.changes) ? item.changes[0]?.path : undefined
    return [
      {
        name: item.type,
        ...(typeof item.id === 'string' && { callId: item.id }),
        ...(typeof path === 'string' && { input: { path } })
      }
    ]
  } catch {
    return []
  }
}

/**
 * The tool outcome on one line of `codex exec --json`: an `item.completed` event
 * for a previously started tool item.
 */
export function codexToolResults(line: string): CliToolResult[] {
  if (!line.includes('"item.completed"')) return []
  try {
    const ev = JSON.parse(line) as {
      type?: string
      item?: { id?: unknown; type?: unknown; status?: unknown }
    }
    const item = ev.item
    if (
      ev.type !== 'item.completed' ||
      !item ||
      typeof item.id !== 'string' ||
      typeof item.type !== 'string'
    ) {
      return []
    }
    if (item.type === 'agent_message' || item.type === 'reasoning') return []
    return [{ callId: item.id, text: '', isError: item.status === 'failed' }]
  } catch {
    return []
  }
}

/** Runs a Codex one-shot. Flags and sandboxing are in `codexDelegateArgs`. Never throws. */
export function runCodexDelegate(params: OneShotDelegateParams): Promise<DelegateRunResult> {
  return runOneShotCli({
    ...oneShotDiagnostics('codex', params),
    toolCalls: codexToolCalls,
    toolResults: codexToolResults,
    command: CODEX_COMMAND,
    args: codexDelegateArgs(
      params.model,
      params.allowBash === true,
      params.cwd,
      params.shellHook?.args,
      params.toolless === true,
      params.writable === true
    ),
    model: params.model,
    stdin: composeCliMessage(params),
    cwd: params.cwd,
    env: params.shellHook?.env,
    timeoutMs: params.timeoutMs,
    idleTimeoutMs: params.idleTimeoutMs,
    signal: params.signal,
    parse: parseCodexOutput
  })
}

// Cursor

export interface CursorDelegateParams extends OneShotDelegateParams {
  /**
   * Kleron-owned directory the runner points `CURSOR_CONFIG_DIR` at. Its
   * A `bash-*-write-*` subdir gets a fresh `cli-config.json`
   * (`cursorDelegateConfig`) before every run. Separate dirs per policy so
   * concurrent jobs never rewrite each other's gate.
   */
  configDir: string
}

/** The subset of `agent -p --output-format json` output we consume. */
interface CursorJsonResult {
  type?: string
  subtype?: string
  is_error?: boolean
  result?: string
  usage?: {
    inputTokens?: number
    outputTokens?: number
    cacheReadTokens?: number
    cacheWriteTokens?: number
  }
}

/**
 * Parse `agent -p --output-format stream-json`: its closing `{type:'result'}`
 * event (or `json` mode's lone object). Input
 * tokens exclude the cache fields, so all three are summed, as for Claude.
 * Startup failures (e.g. an unknown model) print plain text and exit 1. No USD
 * cost is reported, so successes carry `costUnknown`.
 */
export function parseCursorOutput(
  stdout: string,
  stderr: string,
  code: number | null
): OneShotOutcome {
  let parsed: CursorJsonResult | undefined
  try {
    parsed = JSON.parse(resultEventJson(stdout)) as CursorJsonResult
  } catch {
    parsed = undefined
  }
  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      error:
        code !== 0
          ? exitError('cursor agent', code, stderr, stdout)
          : `cursor agent produced unparseable output: ${stdout.trim().slice(0, 200)}`
    }
  }
  const text = (parsed.result ?? '').trim()
  if (parsed.is_error || parsed.subtype !== 'success' || !text) {
    return { ok: false, error: text || exitError('cursor agent', code, stderr, '') }
  }
  const usage = parsed.usage
  return {
    ok: true,
    text,
    inputTokens: usage
      ? (usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
      : undefined,
    outputTokens: usage?.outputTokens,
    costUnknown: true
  }
}

/**
 * The tool call on one line of `agent -p --output-format stream-json`: a
 * `tool_call` event with subtype `started`. Its `tool_call` object has one key
 * naming the tool (`readToolCall`, `writeToolCall`, ...) over `{ args }`, or
 * `function` over `{ name, arguments }`.
 */
export function cursorToolCalls(line: string): CliToolCall[] {
  if (!line.includes('"tool_call"') || !line.includes('"started"')) return []
  try {
    const ev = JSON.parse(line) as {
      type?: string
      subtype?: string
      call_id?: unknown
      tool_call?: Record<
        string,
        { args?: unknown; name?: unknown; arguments?: unknown } | undefined
      >
    }
    if (ev.type !== 'tool_call' || ev.subtype !== 'started' || !ev.tool_call) return []
    const key = Object.keys(ev.tool_call)[0]
    const body = key ? ev.tool_call[key] : undefined
    if (!key || !body) return []
    const fn = key === 'function'
    return [
      {
        name: fn && typeof body.name === 'string' ? body.name : key.replace(/ToolCall$/, ''),
        ...(typeof ev.call_id === 'string' && { callId: ev.call_id }),
        input: fn ? body.arguments : body.args
      }
    ]
  } catch {
    return []
  }
}

/**
 * The tool outcome on one line of `agent -p --output-format stream-json`: a
 * completed `tool_call` event.
 */
export function cursorToolResults(line: string): CliToolResult[] {
  if (!line.includes('"tool_call"') || !line.includes('"completed"')) return []
  try {
    const ev = JSON.parse(line) as {
      type?: string
      subtype?: string
      call_id?: unknown
    }
    if (ev.type !== 'tool_call' || ev.subtype !== 'completed' || typeof ev.call_id !== 'string') {
      return []
    }
    return [{ callId: ev.call_id, text: '', isError: false }]
  } catch {
    return []
  }
}

/**
 * Run a Cursor CLI one-shot. Flags are in `cursorDelegateArgs`. The shell gate
 * is the `cli-config.json` written here, because Cursor has no flag for it. If
 * that config can't be written, the run is refused rather than run on the
 * user's own (unrestricted) config. Never throws.
 */
export async function runCursorDelegate(params: CursorDelegateParams): Promise<DelegateRunResult> {
  const allowBash = params.allowBash === true
  const writable = params.writable === true
  // Separate dirs per policy: concurrent jobs never rewrite each other's gate.
  const configDir = join(
    params.configDir,
    `bash-${allowBash ? 'on' : 'off'}-write-${writable ? 'on' : 'off'}`
  )
  try {
    await fs.mkdir(configDir, { recursive: true })
    await fs.writeFile(
      join(configDir, 'cli-config.json'),
      JSON.stringify(cursorDelegateConfig(allowBash, writable), null, 2)
    )
  } catch (err) {
    const error = `Refusing to run the Cursor delegate: could not write its permissions config (${
      err instanceof Error ? err.message : String(err)
    }).`
    runnerLogger('cursor', params.model, params.jobId, Date.now())('end', { ok: false, error })
    return { success: false, text: '', model: params.model, durationMs: 0, error }
  }
  return runOneShotCli({
    ...oneShotDiagnostics('cursor', params),
    toolCalls: cursorToolCalls,
    toolResults: cursorToolResults,
    command: 'agent',
    args: [...cursorDelegateArgs(params.model, params.cwd), ...(params.shellHook?.args ?? [])],
    model: params.model,
    stdin: composeCliMessage(params),
    cwd: params.cwd,
    env: { ...params.shellHook?.env, CURSOR_CONFIG_DIR: configDir },
    timeoutMs: params.timeoutMs,
    idleTimeoutMs: params.idleTimeoutMs,
    retainLine: retainResultLine,
    signal: params.signal,
    parse: parseCursorOutput
  })
}

// -- Antigravity runner --

export interface AntigravityDelegateParams {
  model: string
  /** The job's id (`DelegateJobService`), written on every diagnostics line. */
  jobId?: string
  prompt: string
  preload?: PreloadDoc[]
  /**
   * Shell access granted (`agents.delegator.allowBash`). When on, native
   * `run_command` calls are governed by the shared gate (`gateShellCommand`);
   * when off, every command is denied outright.
   */
  allowBash?: boolean
  /**
   * File writes granted (`needs: ['write']`). Off → any Cascade file write is
   * an escape: stop the cascade and revert, the same path as an out-of-root write.
   */
  writable?: boolean
  /** Effective command allowlist (`agents.delegator.commandAllowlist`); default when omitted. */
  commandAllowlist?: readonly string[]
  cwd?: string
  timeoutMs?: number
  /** No-event budget; 0 turns it off. */
  idleTimeoutMs?: number
  signal?: AbortSignal
  /** Forwards each tool call and its result to the job's card. */
  onStep?: (step: SubagentStep) => void
}

/** Walk `path` through nested objects, returning the value only if every hop
 *  is a non-null object and the final value is a non-empty string. Used to
 *  narrow the `unknown`/loosely-typed interaction fields by hand instead of
 *  casting. */
function readStringPath(root: unknown, path: readonly string[]): string | null {
  let cur: unknown = root
  for (const key of path) {
    if (typeof cur !== 'object' || cur === null) return null
    cur = (cur as Record<string, unknown>)[key]
  }
  return typeof cur === 'string' && cur.length > 0 ? cur : null
}

/**
 * Read the shell command line off a `permission`-kind interaction request.
 * Prefers `requestedInteraction.permission.resource.target` (the
 * confirmed-live shape for `run_command`'s WAITING step — see
 * `CascadeInteractionRequest`'s header); falls back to
 * `step.generic.args.CommandLine` (the step's own stringified args) when
 * that path is missing or not a string. Returns null rather than throwing on
 * any unexpected shape, so the caller can fail closed.
 */
function readCommandLine(req: CascadeInteractionRequest): string | null {
  return (
    readStringPath(req.requestedInteraction, ['permission', 'resource', 'target']) ??
    readStringPath(req.step.generic?.args, ['CommandLine'])
  )
}

/**
 * Interaction handler for every Antigravity delegate turn. The turn always runs
 * in `'ask'` mode so each native `run_command` parks in WAITING and comes here.
 * `write_to_file` does not gate (PROTOCOL.md). A writable job still confines
 * those writes after the fact (`findOutsideRootWrite`). A read-only job treats
 * every write as an escape (`findReadOnlyWrite`) and reverts it.
 *
 * `allowBash: false` denies every command, as before. `allowBash: true` answers
 * each command with the shared gate (`gateShellCommand`) — this is
 * Antigravity's `in-process` shell gate, the same decision `makeRunTool` and
 * the CLI hooks reach. The refusal text goes back as `userDenyInstruction` so the model
 * reads why and can pick an allowed command. Fails closed: no recoverable
 * command string, or a `Cwd` outside the project root, is a deny. Any
 * non-permission interaction kind is declined (`null`), unchanged.
 */
function policyShellInteractionHandler(opts: {
  allowBash: boolean
  cwd: string
  allowlist: readonly string[]
}): CascadeInteractionHandler {
  return async (req) => {
    if (req.kind !== 'permission') return null

    if (!opts.allowBash) {
      return {
        permission: {
          allow: false,
          userDenyInstruction: 'Shell commands are disabled for this delegate (allowBash is off).'
        }
      }
    }

    const command = readCommandLine(req)
    if (!command) {
      return {
        permission: {
          allow: false,
          userDenyInstruction: 'Refused: the command could not be read from the permission request.'
        }
      }
    }

    const decision = gateShellCommand(
      { command, cwd: readStringPath(req.step.generic?.args, ['Cwd']) ?? undefined },
      { brand: 'antigravity', root: opts.cwd, allowlist: opts.allowlist }
    )
    if (!decision.allow) {
      return { permission: { allow: false, userDenyInstruction: decision.reason } }
    }
    return { permission: { allow: true } }
  }
}

/**
 * Run one bounded Cascade turn and return its result. Never throws — an
 * abort, timeout, provider error, or `error` event all become
 * `{ success: false, error }`. Mirrors `runKraDelegate`'s budget: a
 * `startDeadline` composed with the caller's `signal`, fed to every cascade
 * call so a slow/wedged turn is actually bounded rather than just the per-poll
 * RPCs, with every protocol event counting as activity. `protocol.run`'s own
 * `timeoutMs` is a per-step pending budget, not a turn-total one (see its
 * header), so it keeps the protocol default. Any exit that did
 * not consume the protocol's `complete` event — abort, timeout, thrown error,
 * a bare `error` event — cancels the cascade server-side in `finally`
 * (fire-and-forget) so it is never left running orphaned.
 */
export async function runAntigravityDelegate(
  params: AntigravityDelegateParams
): Promise<DelegateRunResult> {
  const timeoutMs = resolveTimeoutMs(params.timeoutMs)
  const startedAt = Date.now()

  const fail = (error: string): DelegateRunResult => failedResult(params.model, startedAt, error)

  if (params.signal?.aborted) {
    return fail(CANCELLED)
  }

  const server = AntigravityServerManager.shared()
  applyAntigravityServerConfig(server)
  // Strict: the delegate was asked for THIS model. A key the live catalog does
  // not list fails the start (naming the available keys) rather than running
  // on the default behind the caller's back — the job's `model` is honest.
  const client = new AntigravityCascadeClient(server, { strictModel: true })

  const idleTimeoutMs = resolveIdleTimeoutMs(params.idleTimeoutMs)
  const deadline = startDeadline(timeoutMs, idleTimeoutMs, params.signal)

  const allowBash = params.allowBash === true
  const writable = params.writable === true
  const commandAllowlist = params.commandAllowlist ?? DEFAULT_DELEGATE_COMMAND_ALLOWLIST
  const cwd = params.cwd ?? process.cwd()
  let cascadeId: string | undefined
  let completed = false

  const dlog = runnerLogger('antigravity', params.model, params.jobId, startedAt, () => ({
    cascadeId
  }))
  // A cascade that never started has no `start` line; its failure is still logged.
  const failStart = (error: string): DelegateRunResult => {
    dlog('end', { ok: false, error, toolCalls: 0, writtenFiles: [] })
    return fail(error)
  }

  try {
    let started: { cascadeId: string }
    try {
      started = await client.startCascade(cwd, params.model, 30000, deadline.signal)
    } catch (err) {
      if (deadline.timedOut()) return failStart(deadline.timeoutMessage())
      if (deadline.signal.aborted) return failStart(CANCELLED)
      return failStart(`Failed to start cascade: ${err}`)
    }
    cascadeId = started.cascadeId
    dlog('start', { timeoutMs, idleTimeoutMs, allowBash })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client,
      interactionHandler: policyShellInteractionHandler({
        allowBash,
        cwd,
        allowlist: commandAllowlist
      })
    })

    const userMessage = composeDelegateMessage(
      params.preload,
      params.prompt,
      ANTIGRAVITY_MAX_MESSAGE_BYTES
    )
    const systemPrompt = delegateSystemPrompt(allowBash, false, commandAllowlist, writable)

    let text = ''
    let sawError: string | null = null
    let caughtErr: unknown = null
    let escapedWrite: { path: string; kind: 'outside' | 'readonly' } | null = null
    let escapedWriteCallId: string | null = null
    let toolCalls = 0
    const writtenFiles: string[] = []

    const finish = (ok: boolean, error?: string): DelegateRunResult => {
      const stalled = !!error && /stopped producing steps/i.test(error)
      dlog('end', { ok, error, stalled, toolCalls, writtenFiles })
      if (ok)
        return {
          success: true,
          text: text.trim(),
          model: params.model,
          durationMs: Date.now() - startedAt,
          ...(writtenFiles.length > 0 && { writtenFiles })
        }
      return fail(`${error}${writtenFilesNote(writtenFiles)}`)
    }

    try {
      for await (const ev of protocol.run({
        cascadeId,
        modelKeyOrEnum: params.model,
        userMessage,
        systemPrompt,
        maxGeneratorInvocations: DELEGATE_DEFAULTS.cascadeMaxInvocations,
        interactionMode: 'ask',
        abortSignal: deadline.signal
      })) {
        if (deadline.signal.aborted) break
        deadline.touch()
        if (ev.type === 'text') {
          text += ev.content
        } else if (ev.type === 'tool_call') {
          toolCalls++
          const target = cascadeWriteTarget(ev.name, ev.args)
          if (target && !writtenFiles.includes(target)) {
            writtenFiles.push(target)
          }
          dlog('tool', { name: ev.name, target })
          params.onStep?.({
            kind: 'tool-use',
            timestamp: Date.now(),
            toolName: ev.name,
            ...(typeof ev.id === 'string' && { callId: ev.id }),
            ...(ev.args !== undefined && { toolInput: capToolInput(ev.args) })
          })
          // Cascade's native file tools are not confined to the workspace and
          // do not park under 'ask' (see writeGuard.ts). The write has already
          // landed by the time it is announced, so the guard stops the cascade
          // here and reverts that write below. A read-only job treats every
          // write as that escape, not only one outside the project root.
          const readOnlyWrite = writable ? null : findReadOnlyWrite(ev.name, ev.args)
          if (readOnlyWrite) {
            escapedWrite = { path: readOnlyWrite, kind: 'readonly' }
            escapedWriteCallId = ev.id
            break
          }
          const outsideWrite = findOutsideRootWrite(cwd, ev.name, ev.args)
          if (outsideWrite) {
            escapedWrite = { path: outsideWrite, kind: 'outside' }
            escapedWriteCallId = ev.id
            break
          }
        } else if (ev.type === 'error') {
          dlog('error-event', { error: ev.error })
          sawError = ev.error
        } else if (ev.type === 'complete') {
          completed = true
        }
      }
    } catch (err) {
      caughtErr = err
    }

    if (escapedWrite) {
      // Stop further steps, and any subagents, before touching the file; then undo the write.
      await client.stopCascade(cascadeId)
      const outcome = escapedWriteCallId
        ? await revertEscapedWrite(client, cascadeId, escapedWriteCallId)
        : 'Not reverted: the write could not be identified.'
      const why =
        escapedWrite.kind === 'readonly'
          ? 'file write by a read-only delegate'
          : 'file write outside the project root'
      console.warn(
        `[delegate-policy] refuse-write brand=antigravity ${JSON.stringify(escapedWrite.path)} — ` +
          `${why}; the delegate was stopped. ${outcome}`
      )
      const detail =
        escapedWrite.kind === 'readonly'
          ? `this delegate is read-only, so the write to ${escapedWrite.path} was stopped. ` +
            "The caller must pass needs: ['write'] to author files."
          : `the delegate wrote outside the project root (${escapedWrite.path}), so it was stopped.`
      return finish(false, `Refused: ${detail} ${outcome}`)
    }

    // Precedence matches the Claude/KRA runners: a timeout or an external
    // cancel explains the outcome even if a generic error also surfaced.
    if (deadline.timedOut()) {
      return finish(false, deadline.timeoutMessage())
    }
    if (deadline.signal.aborted) {
      return finish(false, CANCELLED)
    }
    if (caughtErr) {
      return finish(false, `Cascade run failed: ${caughtErr}`)
    }
    if (sawError) {
      return finish(false, sawError)
    }
    if (!completed) {
      return finish(false, 'Cascade run ended without completing.')
    }

    return finish(true)
  } finally {
    deadline.dispose()
    if (cascadeId && !completed) {
      void client.stopCascade(cascadeId)
    }
  }
}
