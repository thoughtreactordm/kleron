// runnerCore.ts — what every delegate runner shares: the result shape and
// defaults, the run budget (`startDeadline`), failure results, the diagnostics
// logger, and the non-answer rules. Electron-free (see `runners.ts`).

import type { OllamaRuntimeOverride } from '../../../shared/ollamaRuntime'
import type { SteeringGate, SteeringPlan } from '../../../shared/delegate/steering'

/** Local-model throughput for a run, from Ollama's own timing. */
export interface DelegatePerf {
  /** Generated tokens per second, over the calls that reported timing. */
  genTps?: number
  /** Prompt tokens per second, over the calls that reported timing. */
  promptTps?: number
  /** Milliseconds spent loading the model, summed over the run's calls. */
  loadMs?: number
  /** Provider calls the run made. */
  calls: number
  /** The last call's stop reason: `stop`, or `length` at the output cap or context limit. */
  doneReason?: string
}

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
  /** Present when the provider reports timing or a stop reason (Ollama). */
  perf?: DelegatePerf
  /** The per-job Ollama override the run applied (`kleron_delegate`'s `runtime`). */
  runtime?: OllamaRuntimeOverride
  /** The steering plan the job ran under (rides from `DelegateJobParams`). */
  steering?: SteeringPlan
  /** Post-write gate outcomes (A5); absent when no gates ran. */
  gates?: SteeringGate[]
  /**
   * A5 first-pass, computed from perf + gates (never `success` alone).
   * Present only on steered jobs.
   */
  firstPass?: boolean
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
  /** Total bytes of preloaded context injected before the prompt (size-capped). */
  maxPreloadBytes: 200_000
} as const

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

/** Matches the cap Antigravity's session applies to a tool result before emitting. */
export const MAX_STEP_RESULT_CHARS = 2000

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

export const CANCELLED = 'Delegate was cancelled.'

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
export function startDeadline(timeoutMs: number, idleMs: number, external?: AbortSignal): Deadline {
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
export function writtenFilesNote(files: readonly string[]): string {
  return files.length
    ? ` Files were written before it stopped (${files.join(', ')}); check the diff before discarding this job.`
    : ''
}

export function failedResult(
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
 * runner only learns once it is under way (a session id). Pass counts, names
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

export function nonAnswerReason(text: string): string | undefined {
  const kind = nonAnswerKind(text)
  return kind && `Delegate returned ${kind} instead of an answer: ${quoteReply(text)}`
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
