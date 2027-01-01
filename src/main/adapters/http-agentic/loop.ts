// The provider-agnostic agentic turn loop: one call runs until the model stops requesting tools
// or the iteration cap trips.
import { createStreamState, type TurnUsage } from './stream'
import {
  isToolRejection,
  malformedToolCallError,
  ProviderHttpError,
  ProviderStreamError
} from './providerErrors'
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
import { recordDiagnostic } from '../../diagnostics/record'

export interface TurnEmitter {
  text(delta: string): void

  usage(u: TurnUsage): void

  activity?(): void

  thinking?(delta: string): void

  /** A new request to the model goes out; what follows belongs to it. */
  requestStarted?(): void

  /** The current request failed and is sent again: take back the text and thinking it streamed. */
  discardRequest?(): void
}

export interface RunLoopArgs {
  provider: HttpProvider
  model: string

  messages: ChatMessage[]

  tools: ToolDefinition[]

  temperature?: number

  numCtx?: number
  signal: AbortSignal
  emit: TurnEmitter

  runTool(call: ToolCall): Promise<ToolResult>

  runMarkerDirective?(directive: MarkerDirective): Promise<ToolResult>

  /**
   * The model accepts images: tool-result `images` (screenshots) are fed back as a user turn after
   * the tool replies. Otherwise they are dropped and the model sees the tool's text alone.
   */
  visionInput?: boolean

  maxIterations?: number

  wrapUpAtLimit?: boolean

  /**
   * Checked before every provider call and once more when the model answers, so a steer lands
   * between tool calls, and an answer that arrives first gets another round instead of ending the
   * turn.
   */
  takeSteer?(): string | undefined

  think?: OllamaThinkSetting

  keepAlive?: string | number

  reasoningEffort?: ReasoningEffort

  ollamaRuntime?: ResolvedOllamaRuntime
  /**
   * The messages a request goes out with, derived from the history without
   * changing it (chat compaction's tool-output pruning). Unset sends the history.
   */
  replayView?(messages: ChatMessage[]): ChatMessage[]
}

const DEFAULT_MAX_ITERATIONS = 25

export type LoopOutcome =
  | {
      stop: 'answered'

      finalThinkingChars: number

      iterations: number
    }
  | {
      stop: 'iteration-limit'
      maxIterations: number

      wrappedUp?: boolean
    }

interface OnceResult {
  text: string

  thinkingChars: number

  thinking: string
  toolCalls: ToolCall[]
  usage?: TurnUsage

  reasoningDetails?: Record<string, unknown>[]
}

interface TextScanner {
  scan(delta: string): string
  flush(): string
}

async function streamOnce(
  provider: HttpProvider,
  body: unknown,
  signal: AbortSignal,
  emit: TurnEmitter,
  scanner?: TextScanner
): Promise<OnceResult> {
  emit.requestStarted?.()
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
    if (delta.error) throw new ProviderStreamError(provider.id, delta.error)
  }

  if (scanner) {
    const tail = scanner.flush()
    if (tail) emit.text(tail)
  }

  const reasoningDetails = state.reasoningDetails.length ? state.reasoningDetails : undefined
  return { text, thinking, thinkingChars, toolCalls, usage, reasoningDetails }
}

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

    // The assistant turn that requested tools must carry the `tool_calls` so the provider can
    // correlate the `tool`-role replies we append next.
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
 * Ollama sends no ids and gets `call_<index>` per response, so ids repeat across rounds. The
 * tool gate keys its verdicts by id: a repeat would hand a later call an earlier call's verdict.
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

function pushSteer({ messages, takeSteer }: RunLoopArgs): boolean {
  const steer = takeSteer?.()
  if (!steer) return false
  const last = messages.at(-1)
  if (last?.role === 'user') last.content = `${last.content}\n\n${steer}`
  else messages.push({ role: 'user', content: steer })
  return true
}

function requestMessages({ messages, replayView }: RunLoopArgs): ChatMessage[] {
  return replayView ? replayView(messages) : messages
}

/**
 * Images go back as a user turn because most upstreams reject them in `tool`-role content.
 * History is replayed every turn, so older tool images are replaced by a text note first.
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

const MAX_TOOL_REROUTES = 3

// The server's own words, because the format a model writes its calls in differs by family.
const malformedCorrection = (error: string): string =>
  `Your last tool call was not run because it could not be parsed: ${error}\n` +
  'Send the same tool call again, complete and correctly formed.'

const CUT_OFF_CORRECTION =
  'Your last tool call was cut off before it was complete, so it was not run. ' +
  'Send a smaller one: change fewer lines at a time, and split the work into several calls.'

/**
 * True when the reply ran into its length limit inside a tool call. Ollama's Qwen parser then
 * hands the unfinished call back as plain text, which would pass for the final answer.
 */
function endsInsideToolCall({ text, toolCalls, usage }: OnceResult): boolean {
  const opened = text.lastIndexOf('<tool_call>')
  return (
    usage?.doneReason === 'length' &&
    toolCalls.length === 0 &&
    opened !== -1 &&
    !text.includes('</tool_call>', opened)
  )
}

/**
 * Safe to re-issue after a `tools[]` rejection: a 4xx arrives before any text streams. If the
 * provider can't steer around it, the rejection propagates and the session drops to the marker
 * grammar. A tool call that arrived unreadable or cut off is asked for again once, taking back
 * what streamed.
 */
async function streamWithReroute(args: RunLoopArgs): Promise<OnceResult> {
  const { provider, model, tools, temperature, numCtx, signal, emit } = args
  // Set once a tool call has arrived unreadable or cut off: the retry carries a correction, which
  // is never written into the session history.
  let correction: string | undefined
  const askAgain = (next: string, midReply: boolean): void => {
    const cutOff = next === CUT_OFF_CORRECTION
    if (correction) {
      throw new Error(
        cutOff
          ? `${model} reached its output cap or context limit in the middle of a tool call twice in a row, so the turn was stopped. Ask for a smaller change, or raise its output cap in the model's runtime profile.`
          : `${model} produced a malformed tool call twice in a row, so the turn was stopped. Send the message again to retry.`
      )
    }
    recordDiagnostic({
      level: 'warn',
      tag: 'http-agentic:tool-call-parse',
      msg: 'could not read a tool call; retrying once with a correction',
      data: { provider: provider.id, model, midReply, cutOff }
    })
    emit.discardRequest?.()
    correction = next
  }
  for (let attempt = 0; ; attempt++) {
    const messages = requestMessages(args)
    const body = provider.buildBody({
      model,
      messages: correction ? [...messages, { role: 'user', content: correction }] : messages,
      tools,
      temperature,
      numCtx,
      think: args.think,
      keepAlive: args.keepAlive,
      reasoningEffort: args.reasoningEffort,
      ollamaRuntime: args.ollamaRuntime
    })
    let once: OnceResult
    try {
      once = await streamOnce(provider, body, signal, emit)
    } catch (err) {
      const malformed = malformedToolCallError(err)
      if (malformed !== undefined) {
        // JSON that stops short was cut off; an XML error says nothing about length.
        const cutOff = malformed.includes('unexpected end of JSON input')
        askAgain(
          cutOff ? CUT_OFF_CORRECTION : malformedCorrection(malformed),
          err instanceof ProviderStreamError
        )
        continue
      }
      const reroute =
        attempt < MAX_TOOL_REROUTES &&
        tools.length > 0 &&
        isToolRejection(err) &&
        provider.recoverToolRejection !== undefined &&
        (await provider.recoverToolRejection(model, err))
      if (!reroute) throw err
      continue
    }
    if (tools.length === 0 || !endsInsideToolCall(once)) return once
    // The failed attempt's tokens were still spent.
    if (once.usage) emit.usage(once.usage)
    askAgain(CUT_OFF_CORRECTION, true)
  }
}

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
      // Fallback: small models often emit OpenAI-style JSON tool calls instead of the bespoke
      // ⟦KLERON:…⟧ grammar — scan for those before giving up.
      const jsonFallback = scanNativeJsonToolCalls(text)
      if (jsonFallback.directives.length === 0) {
        if (!pushSteer(args)) {
          return { stop: 'answered', finalThinkingChars: thinkingChars, iterations: iteration + 1 }
        }
        continue
      }
      directives.push(...jsonFallback.directives)
    }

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

const WRAP_UP_INSTRUCTION =
  'You have reached the tool-call limit for this job. Do not call any more tools. ' +
  'Answer the original task now from what you have already gathered, and say plainly what you could not finish.'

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
    if (signal.aborted) throw err
    return emitIterationLimit(emit, messages, maxIterations)
  }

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

function emitIterationLimit(
  emit: TurnEmitter,
  messages: ChatMessage[],
  maxIterations: number
): LoopOutcome {
  // Its own segment: in the last request's, it would show above the tool cards that followed.
  emit.requestStarted?.()
  emit.text(`\n\n_(Stopped: reached the ${maxIterations}-iteration tool limit.)_`)
  messages.push({
    role: 'assistant',
    content: `(stopped: reached the ${maxIterations}-iteration tool limit)`
  })
  return { stop: 'iteration-limit', maxIterations }
}
