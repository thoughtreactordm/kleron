// kraRunner.ts — the KRA bounded runner for every HTTP-agentic brand (Ollama,
// OpenRouter, Vercel AI Gateway): one fresh `runLoop` with a text-collecting
// emitter, a caller-built tool subset and its own run budget. Electron-free.
import {
  type LoopOutcome,
  runLoop,
  type RunLoopArgs,
  type TurnEmitter
} from '../../adapters/http-agentic/loop'
import { isToolRejection, providerErrorPayload } from '../../adapters/http-agentic/providerErrors'
import {
  type ChatMessage,
  flattenToolHistory,
  type ToolCall,
  type ToolDefinition
} from '../../adapters/http-agentic/request'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from './commandPolicy'
import { BASH_TOOL, DELEGATE_WRITE_TOOLS, delegateMarkerTool } from './toolCatalog'
import type { HttpProvider } from '../../adapters/http-agentic/providers/types'
import type { ToolResult } from '../../adapters/http-agentic/tools/dispatcher'
import type { SubagentStep } from '../../../shared/streamEvents'
import type { MarkerDirective } from '../../../shared/adapters/markerGrammar'
import type { ResolvedOllamaRuntime } from '../../../shared/ollamaRuntime'
import {
  CANCELLED,
  capToolInput,
  DELEGATE_DEFAULTS,
  type DelegatePerf,
  type DelegateRunResult,
  failedResult,
  MAX_STEP_RESULT_CHARS,
  nonAnswerReason,
  type PreloadDoc,
  resolveIdleTimeoutMs,
  resolveTimeoutMs,
  runnerLogger,
  startDeadline,
  writtenFilesNote
} from './runnerCore'
import {
  composeDelegate,
  delegateSystemPrompt,
  withSteeringClauses,
  preloadBudgetBytes,
  TOOLLESS_SYSTEM_PROMPT
} from './promptBuilder'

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
  /** Steering clauses appended to the system prompt (the steering engine). */
  steeringClauses?: readonly string[]
  temperature?: number
  numCtx?: number
  think?: boolean | 'low' | 'medium' | 'high'
  keepAlive?: string | number
  /** Resolved per-model Ollama runtime; replaces the four loose knobs above on Ollama. */
  ollamaRuntime?: ResolvedOllamaRuntime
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
        ? withSteeringClauses(TOOLLESS_SYSTEM_PROMPT, params.steeringClauses)
        : delegateSystemPrompt(
            allowBash,
            useMarkers,
            commandAllowlist,
            writable,
            params.steeringClauses
          )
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
    think: params.ollamaRuntime?.think ?? params.think,
    keepAlive: params.ollamaRuntime?.keepAlive ?? params.keepAlive,
    numGpu: params.ollamaRuntime?.numGpu,
    numPredict: params.ollamaRuntime?.numPredict,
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

  // Ollama timing, summed over the calls that reported it (see `perf`).
  let calls = 0
  let evalMs = 0
  let promptEvalMs = 0
  let loadMs = 0
  let timedOutputTokens = 0
  let timedInputTokens = 0
  let doneReason: string | undefined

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
      calls++
      doneReason = u.doneReason
      if (u.timing?.evalMs) {
        evalMs += u.timing.evalMs
        timedOutputTokens += u.outputTokens ?? 0
      }
      if (u.timing?.promptEvalMs) {
        promptEvalMs += u.timing.promptEvalMs
        timedInputTokens += u.inputTokens ?? 0
      }
      loadMs += u.timing?.loadMs ?? 0
    },
    activity: deadline.touch
  }

  /** Throughput so far, or undefined for a provider that reports neither timing nor a stop reason. */
  const perf = (): DelegatePerf | undefined => {
    if (evalMs <= 0 && doneReason === undefined) return undefined
    const round = (n: number): number => Math.round(n * 10) / 10
    return {
      ...(evalMs > 0 && { genTps: round(timedOutputTokens / (evalMs / 1000)) }),
      ...(promptEvalMs > 0 && { promptTps: round(timedInputTokens / (promptEvalMs / 1000)) }),
      loadMs: Math.round(loadMs),
      calls,
      ...(doneReason !== undefined && { doneReason })
    }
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
    ollamaRuntime: params.ollamaRuntime,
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
      writtenFiles,
      ...(result.perf && { perf: result.perf })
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
        content: delegateSystemPrompt(
          allowBash,
          true,
          commandAllowlist,
          writable,
          params.steeringClauses
        )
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
    const unanswered = unansweredReason(outcome, text, doneReason)
    // A write job may rightly find nothing to change, so it is not failed (a
    // failure would only escalate the same no-op). The caller is told instead.
    const noWriteNote =
      writable && !ranCommand && writtenFiles.length === 0 ? ' [No files were changed.]' : ''

    // A reply that ran into the cap still counts, but the caller is told it may be incomplete.
    const capNote =
      unanswered === undefined && doneReason === 'length'
        ? ' [Stopped at the output cap or context limit: this answer may be cut short.]'
        : ''
    const runPerf = perf()
    return finish(
      {
        success: unanswered === undefined,
        text: unanswered === undefined ? text + limitNote + capNote + noWriteNote : '',
        model: params.model,
        inputTokens,
        outputTokens,
        ...(cachedInputTokens > 0 && { cachedInputTokens }),
        ...(costUsd !== undefined && { costUsd }),
        durationMs: Date.now() - startedAt,
        ...(writtenFiles.length > 0 && { writtenFiles }),
        ...(preload && { preload }),
        ...(runPerf && { perf: runPerf }),
        ...(unanswered !== undefined && { error: unanswered + writtenFilesNote(writtenFiles) })
      },
      {
        stop: outcome.stop,
        iterations: outcome.stop === 'answered' ? outcome.iterations : outcome.maxIterations,
        textChars: text.length
      }
    )
  } catch (err) {
    // surfaced: becomes the failed run result's error
    const error = deadline.timedOut()
      ? deadline.timeoutMessage()
      : params.signal?.aborted
        ? CANCELLED
        : providerErrorPayload(params.provider.id, err).message
    const runPerf = perf()
    return finish(
      failedResult(params.model, startedAt, error + writtenFilesNote(writtenFiles), {
        inputTokens,
        outputTokens,
        ...(cachedInputTokens > 0 && { cachedInputTokens }),
        ...(costUsd !== undefined && { costUsd }),
        ...(writtenFiles.length > 0 && { writtenFiles }),
        ...(preload && { preload }),
        ...(runPerf && { perf: runPerf })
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

/**
 * Why a completed loop produced no usable answer, or undefined when it did. The
 * thinking case is the common local-model one: Ollama thinking models stream
 * their reasoning into a separate field and can end the turn with no reply.
 */
function unansweredReason(
  outcome: LoopOutcome,
  text: string,
  doneReason: string | undefined
): string | undefined {
  if (outcome.stop === 'iteration-limit' && !outcome.wrappedUp) {
    return `Delegate hit the ${outcome.maxIterations}-iteration tool limit without a final answer.`
  }
  // A wrap-up is asked to say what it could not finish, so its wording is not judged.
  if (text.length > 0) return outcome.stop === 'answered' ? nonAnswerReason(text) : undefined
  if (doneReason === 'length') {
    const reasoning =
      outcome.stop === 'answered' && outcome.finalThinkingChars > 0
        ? ` while still reasoning (${outcome.finalThinkingChars} chars of thinking)`
        : ''
    return (
      `Delegate returned no answer: the model reached its output cap or context limit${reasoning}. ` +
      `Lower its reasoning setting or raise its output cap in the model's runtime profile ` +
      `(ollama.modelProfiles).`
    )
  }
  if (outcome.stop === 'answered' && outcome.finalThinkingChars > 0) {
    return `Delegate returned no answer: the model spent its output on reasoning (${outcome.finalThinkingChars} chars of thinking, empty reply).`
  }
  return 'Delegate returned an empty answer.'
}
