// loop.ts — the provider-agnostic agentic turn loop (Q4).
//
// One `runLoop` call services one user message and runs until the model stops
// requesting tools (or a max-iterations guard trips). Each iteration:
//   1. POST the chat request; stream the response, surfacing text deltas live
//      and accumulating `tool_calls` + `usage`.
//   2. no tool calls → append the assistant turn to history and return.
//   3. tool calls → append the assistant turn (with `tool_calls`), run each via
//      `runTool` (the session handles events + permission gating + dispatch),
//      append each tool result, and loop.
//
// History is mutated in place on `messages` (prompt-replay): the assistant and
// `tool`-role messages the model needs to see next turn accumulate there. The
// session owns turn:start/turn:end (emitted once around the whole loop) and all
// StreamEvent emission; the loop owns control flow only. Per-turn abort is the
// caller's AbortSignal — an aborted fetch throws out of here and the session
// maps it to a clean turn end.

import { createStreamState, type TurnUsage } from './stream'
import { isMalformedToolCall, isToolRejection, ProviderHttpError } from './providerErrors'
import {
  flushMarkerScan,
  initialMarkerScanState,
  scanMarkers,
  scanNativeJsonToolCalls
} from '../markerFallbackParser'
import { formatMarkerResult, type MarkerDirective } from '../../../shared/adapters/markerGrammar'
import type { HttpProvider } from './providers/types'
import {
  TOOL_IMAGES_PREFIX,
  type ChatMessage,
  type ToolCall,
  type ToolDefinition,
  type OllamaThinkSetting
} from './request'
import type { ToolResult, ToolResultImage } from './tools/coreTools'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import type { ResolvedOllamaRuntime } from '../../../shared/ollamaRuntime'

/** Callbacks the session passes in to receive turn output as it streams. */
export interface TurnEmitter {
  /** A streamed assistant text delta. */
  text(delta: string): void
  /** Usage totals from a provider call's terminal chunk. */
  usage(u: TurnUsage): void
  /**
   * Any chunk arrived, including ones `text` never sees (reasoning, streamed
   * tool-call arguments). Delegates use it to tell a working run from a hung one.
   */
  activity?(): void
  /**
   * Reasoning deltas emitted from the provider. The consumer may use this to
   * provide live feedback on thinking content.
   */
  thinking?(delta: string): void
}

export interface RunLoopArgs {
  provider: HttpProvider
  model: string
  /** The session's history — mutated in place as the loop appends turns. */
  messages: ChatMessage[]
  /** Native tool catalog sent on every call. */
  tools: ToolDefinition[]
  /** Sampling temperature applied to every call (undefined = provider default). */
  temperature?: number
  /** Context-window size for the native Ollama provider (ignored by others). */
  numCtx?: number
  signal: AbortSignal
  emit: TurnEmitter
  /** Execute one model-requested tool call (events + permission + dispatch). */
  runTool(call: ToolCall): Promise<ToolResult>
  /**
   * Tool-less models: when set, the loop runs the marker-fallback path instead
   * of native tool calls — streamed text is scanned for `⟦KLERON:…⟧` directives,
   * each is executed here, and the results are injected as the next user turn.
   */
  runMarkerDirective?(directive: MarkerDirective): Promise<ToolResult>
  /**
   * The model accepts images: tool-result `images` (screenshots) are fed back
   * as a user turn after the tool replies. Otherwise they are dropped and the
   * model sees the tool's text alone.
   */
  visionInput?: boolean
  /** Guard against runaway tool loops. */
  maxIterations?: number
  /**
   * At the guard, give the model one more turn with no tools and an instruction
   * to answer from what it has, instead of stopping with nothing (delegates).
   */
  wrapUpAtLimit?: boolean
  /**
   * Owner instructions that came in during the turn (a steered Familiar run),
   * or undefined when there are none. Checked before every provider call and
   * once more when the model answers, so a steer lands between tool calls and
   * an answer that arrives first gets another round instead of ending the turn.
   */
  takeSteer?(): string | undefined
  /** Optional Ollama thinking settings to forward to the provider. */
  think?: OllamaThinkSetting
  /** Ollama `keep_alive` (how long the model stays loaded); forwarded to the provider. */
  keepAlive?: string | number
  /** Gateway reasoning effort; forwarded to the provider (see `NormalizedRequest`). */
  reasoningEffort?: ReasoningEffort
  /** Resolved per-model Ollama runtime; forwarded to the provider (see `NormalizedRequest`). */
  ollamaRuntime?: ResolvedOllamaRuntime
  /**
   * The messages a request goes out with, derived from the history without
   * changing it (chat compaction's tool-output pruning). Unset sends the history.
   */
  replayView?(messages: ChatMessage[]): ChatMessage[]
}

const DEFAULT_MAX_ITERATIONS = 25

/**
 * How a loop run ended. Chat ignores it (the history already says everything);
 * the delegate runner uses it to tell a real answer from a silent non-answer.
 */
export type LoopOutcome =
  | {
      stop: 'answered'
      /** Reasoning chars the model streamed on its final turn (thinking models). */
      finalThinkingChars: number
      /** Model calls the loop made, the answering one included. */
      iterations: number
    }
  | {
      stop: 'iteration-limit'
      maxIterations: number
      /** The model answered in the one tool-less turn `wrapUpAtLimit` gave it. */
      wrappedUp?: boolean
    }

interface OnceResult {
  text: string
  /** Length of the reasoning streamed alongside `text` (never kept in history). */
  thinkingChars: number
  /** The raw reasoning string streamed from the provider. */
  thinking: string
  toolCalls: ToolCall[]
  usage?: TurnUsage
  /** The gateway's merged `reasoning_details`, when it sent any. */
  reasoningDetails?: Record<string, unknown>[]
}

/**
 * Intercepts raw text deltas before they reach the UI. `scan` returns the text
 * to actually display (directives stripped); `flush` returns any held-back tail
 * at stream end. The full RAW text is still returned by `streamOnce` for history.
 */
interface TextScanner {
  scan(delta: string): string
  flush(): string
}

/**
 * One provider call: POST, stream the response, emit text deltas live, and
 * return the full assistant text + assembled tool calls + usage. Throws on a
 * non-OK HTTP response or an aborted fetch. When `scanner` is set, displayed
 * text is routed through it (marker-fallback path); `text` stays raw.
 */
async function streamOnce(
  provider: HttpProvider,
  body: unknown,
  signal: AbortSignal,
  emit: TurnEmitter,
  scanner?: TextScanner
): Promise<OnceResult> {
  const res = await fetch(provider.baseUrl() + provider.chatPath, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...provider.authHeaders()
    },
    body: JSON.stringify(body),
    signal
  })

  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => res.statusText)
    throw new ProviderHttpError(res.status, provider.id, detail)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const state = createStreamState()
  let text = ''
  let thinkingChars = 0
  let thinking = ''
  let usage: OnceResult['usage']
  const toolCalls: ToolCall[] = []

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    emit.activity?.()
    const delta = provider.parseStreamChunk(decoder.decode(value, { stream: true }), state)
    if (delta.thinkingDelta) {
      thinking += delta.thinkingDelta
      thinkingChars += delta.thinkingDelta.length
      emit.thinking?.(delta.thinkingDelta)
    }
    if (delta.textDelta) {
      text += delta.textDelta
      const display = scanner ? scanner.scan(delta.textDelta) : delta.textDelta
      if (display) emit.text(display)
    }
    if (delta.usage) usage = { ...usage, ...delta.usage }
    if (delta.toolCalls) toolCalls.push(...delta.toolCalls)
  }

  if (scanner) {
    const tail = scanner.flush()
    if (tail) emit.text(tail)
  }

  const reasoningDetails = state.reasoningDetails.length ? state.reasoningDetails : undefined
  return { text, thinking, thinkingChars, toolCalls, usage, reasoningDetails }
}

/**
 * Run the agentic loop for one user message. Resolves when the model stops
 * requesting tools (or the iteration guard trips); throws (for the session to
 * map to a clean abort or an error) on fetch failure / interrupt.
 */
export async function runLoop(args: RunLoopArgs): Promise<LoopOutcome> {
  if (args.runMarkerDirective) return runMarkerLoop(args)

  const { messages, emit, runTool } = args
  const maxIterations = args.maxIterations ?? DEFAULT_MAX_ITERATIONS

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    pushSteer(args)
    const { text, thinking, thinkingChars, toolCalls, usage, reasoningDetails } =
      await streamWithReroute(args)
    if (usage) emit.usage(usage)

    if (toolCalls.length === 0) {
      messages.push({ role: 'assistant', content: text })
      if (!pushSteer(args)) {
        return { stop: 'answered', finalThinkingChars: thinkingChars, iterations: iteration + 1 }
      }
      continue
    }

    // The assistant turn that requested tools must carry the `tool_calls` so the
    // provider can correlate the `tool`-role replies we append next.
    uniqueCallIds(messages, toolCalls)
    messages.push({
      role: 'assistant',
      content: text,
      ...(thinking && { thinking }),
      ...(reasoningDetails && { reasoning_details: reasoningDetails }),
      tool_calls: toolCalls
    })
    const imageSources: string[] = []
    const images: ToolResultImage[] = []
    for (const call of toolCalls) {
      const result = await runTool(call)
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        tool_name: call.function.name,
        content: result.content
      })
      if (args.visionInput && result.images?.length) {
        imageSources.push(call.function.name)
        images.push(...result.images)
      }
    }
    if (images.length > 0) pushToolImages(messages, imageSources, images)
  }

  return finishAtLimit(args, maxIterations)
}

/**
 * Give each call an id no earlier call in the history has. A provider that
 * sends none (Ollama) gets `call_<index>` per response, so ids repeat across
 * rounds, and a gated run's tool gate keys its verdicts by id: a repeat would
 * hand a later call an earlier call's verdict.
 */
function uniqueCallIds(messages: ChatMessage[], calls: ToolCall[]): void {
  const used = new Set<string>()
  for (const m of messages) {
    if (m.tool_calls) {
      for (const c of m.tool_calls) used.add(c.id)
    }
  }
  for (const call of calls) {
    let id = call.id
    for (let n = 1; used.has(id); n++) id = `${call.id}_${n}`
    call.id = id
    used.add(id)
  }
}

/**
 * Put a pending owner instruction into the history as a user turn, or onto
 * the user turn already last (a marker result or a tool image), so no two
 * user turns sit side by side. Returns whether there was one.
 */
function pushSteer({ messages, takeSteer }: RunLoopArgs): boolean {
  const steer = takeSteer?.()
  if (!steer) return false
  const last = messages.at(-1)
  if (last?.role === 'user') last.content = `${last.content}\n\n${steer}`
  else messages.push({ role: 'user', content: steer })
  return true
}

/** The messages one provider call sends: the history, or its replay view. */
function requestMessages({ messages, replayView }: RunLoopArgs): ChatMessage[] {
  return replayView ? replayView(messages) : messages
}

/**
 * Feed tool-result images back as one user turn after the tool replies (most
 * upstreams reject images in `tool`-role content). History is replayed every
 * turn, so earlier tool images are replaced by a text note first: the model
 * keeps only the latest capture in view instead of paying for every old one.
 */
function pushToolImages(
  messages: ChatMessage[],
  sources: string[],
  images: ToolResultImage[]
): void {
  for (const [i, m] of messages.entries()) {
    if (m.role === 'user' && m.images?.length && m.content.startsWith(TOOL_IMAGES_PREFIX)) {
      messages[i] = { role: 'user', content: `${m.content} (image omitted; superseded)` }
    }
  }
  const names = [...new Set(sources)].join(', ')
  messages.push({ role: 'user', content: `${TOOL_IMAGES_PREFIX} ${names}]`, images })
}

/** Upstream reroutes attempted per provider call before giving up on native tools. */
const MAX_TOOL_REROUTES = 3

/** Sent with the one retry after the server could not parse the model's tool call. */
const MALFORMED_TOOL_CALL_CORRECTION =
  'Your last tool call could not be parsed: its arguments were not valid JSON. ' +
  'Send the tool call again with complete, valid JSON arguments, every string quoted and escaped.'

/**
 * One native-tools provider call. When an upstream rejects `tools[]` and the
 * provider can steer around it (`recoverToolRejection` — e.g. Vercel AI Gateway
 * pinning the model to other upstreams), re-issue the same request. Safe to
 * retry: a 4xx arrives before any text streams. Otherwise the rejection
 * propagates and the session drops to the marker grammar.
 */
async function streamWithReroute(args: RunLoopArgs): Promise<OnceResult> {
  const { provider, model, tools, temperature, numCtx, signal, emit } = args
  // Set once the server has refused a tool call it could not parse: the retry
  // carries a correction, which is never written into the session history.
  let corrected = false
  for (let attempt = 0; ; attempt++) {
    const messages = requestMessages(args)
    const body = provider.buildBody({
      model,
      messages: corrected
        ? [...messages, { role: 'user', content: MALFORMED_TOOL_CALL_CORRECTION }]
        : messages,
      tools,
      temperature,
      numCtx,
      think: args.think,
      keepAlive: args.keepAlive,
      reasoningEffort: args.reasoningEffort,
      ollamaRuntime: args.ollamaRuntime
    })
    try {
      return await streamOnce(provider, body, signal, emit)
    } catch (err) {
      if (isMalformedToolCall(err)) {
        if (corrected) {
          throw new Error(
            `${model} produced a malformed tool call twice in a row, so the turn was stopped. Send the message again to retry.`
          )
        }
        console.warn(
          `[http-agentic] ${provider.id} could not parse a tool call from ${model}; retrying once with a correction`
        )
        corrected = true
        continue
      }
      const reroute =
        attempt < MAX_TOOL_REROUTES &&
        tools.length > 0 &&
        isToolRejection(err) &&
        provider.recoverToolRejection !== undefined &&
        (await provider.recoverToolRejection(model, err))
      if (!reroute) throw err
    }
  }
}

/** A `scanMarkers`-backed TextScanner that accumulates directives into `sink`. */
function makeMarkerScanner(sink: MarkerDirective[]): TextScanner {
  let state = initialMarkerScanState()
  return {
    scan(delta) {
      const res = scanMarkers(delta, state)
      sink.push(...res.directives)
      state = res.state
      return res.cleanedText
    },
    flush() {
      return flushMarkerScan(state)
    }
  }
}

/**
 * The marker-fallback variant of the loop for tool-less models. Each iteration
 * streams a turn, scanning the text for `⟦KLERON:…⟧` directives (stripped from
 * the displayed deltas). Directives are executed via `runMarkerDirective`, and
 * their results are injected as a synthetic user turn so the model can react —
 * mirroring how the native loop feeds `tool`-role replies back. The RAW
 * assistant text (markers included) is kept in history for replay fidelity.
 */
async function runMarkerLoop(args: RunLoopArgs): Promise<LoopOutcome> {
  const { provider, model, messages, tools, temperature, numCtx, signal, emit } = args
  const runMarkerDirective = args.runMarkerDirective!
  const maxIterations = args.maxIterations ?? DEFAULT_MAX_ITERATIONS

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    pushSteer(args)
    const body = provider.buildBody({
      model,
      messages: requestMessages(args),
      tools,
      temperature,
      numCtx,
      think: args.think,
      keepAlive: args.keepAlive,
      reasoningEffort: args.reasoningEffort,
      ollamaRuntime: args.ollamaRuntime
    })
    const directives: MarkerDirective[] = []
    const { text, thinkingChars, usage } = await streamOnce(
      provider,
      body,
      signal,
      emit,
      makeMarkerScanner(directives)
    )
    if (usage) emit.usage(usage)

    messages.push({ role: 'assistant', content: text })
    if (directives.length === 0) {
      // Fallback: small models often emit OpenAI-style JSON tool calls instead
      // of the bespoke ⟦KLERON:…⟧ grammar — scan for those before giving up.
      const jsonFallback = scanNativeJsonToolCalls(text)
      if (jsonFallback.directives.length === 0) {
        if (!pushSteer(args)) {
          return { stop: 'answered', finalThinkingChars: thinkingChars, iterations: iteration + 1 }
        }
        continue
      }
      directives.push(...jsonFallback.directives)
    }

    // Execute directives in order (a permission/ask_user gate may block on the
    // user), then feed every result back as one synthetic user turn.
    const results: string[] = []
    for (const directive of directives) {
      const result = await runMarkerDirective(directive)
      results.push(
        formatMarkerResult(directive.verb, { result: result.content, isError: result.isError })
      )
    }
    messages.push({ role: 'user', content: results.join('\n') })
  }

  return finishAtLimit(args, maxIterations)
}

/** The instruction for the one tool-less turn a capped loop gets (`wrapUpAtLimit`). */
const WRAP_UP_INSTRUCTION =
  'You have reached the tool-call limit for this job. Do not call any more tools. ' +
  'Answer the original task now from what you have already gathered, and say plainly what you could not finish.'

/**
 * End a loop that hit its guard. With `wrapUpAtLimit` the model gets one
 * tool-less turn to answer from the work done so far; an empty reply falls
 * back to the plain stop.
 */
async function finishAtLimit(args: RunLoopArgs, maxIterations: number): Promise<LoopOutcome> {
  const { provider, model, messages, temperature, numCtx, signal, emit } = args
  if (!args.wrapUpAtLimit) return emitIterationLimit(emit, messages, maxIterations)
  messages.push({ role: 'user', content: WRAP_UP_INSTRUCTION })
  const body = provider.buildBody({
    model,
    messages: requestMessages(args),
    tools: [],
    temperature,
    numCtx,
    think: args.think,
    keepAlive: args.keepAlive,
    reasoningEffort: args.reasoningEffort,
    ollamaRuntime: args.ollamaRuntime
  })
  let text: string
  try {
    const once = await streamOnce(provider, body, signal, emit)
    if (once.usage) emit.usage(once.usage)
    text = once.text
  } catch (err) {
    // Cancelled or timed out: the caller reports that. Any other failure of
    // this extra call leaves the plain stop, which says why the run ended.
    if (signal.aborted) throw err
    return emitIterationLimit(emit, messages, maxIterations)
  }
  // A model without native tools may answer "no more tools" with one more
  // directive. That is not an answer.
  const stillCalling =
    args.runMarkerDirective !== undefined &&
    (scanMarkers(text, initialMarkerScanState()).directives.length > 0 ||
      scanNativeJsonToolCalls(text).directives.length > 0)
  if (text.trim().length === 0 || stillCalling) {
    return emitIterationLimit(emit, messages, maxIterations)
  }
  messages.push({ role: 'assistant', content: text })
  return { stop: 'iteration-limit', maxIterations, wrappedUp: true }
}

/** Shared runaway-loop stop: a user-visible note + a terse history marker. */
function emitIterationLimit(
  emit: TurnEmitter,
  messages: ChatMessage[],
  maxIterations: number
): LoopOutcome {
  emit.text(`\n\n_(Stopped: reached the ${maxIterations}-iteration tool limit.)_`)
  messages.push({
    role: 'assistant',
    content: `(stopped: reached the ${maxIterations}-iteration tool limit)`
  })
  return { stop: 'iteration-limit', maxIterations }
}
