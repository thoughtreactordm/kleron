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

import { createStreamState } from './stream'
import type { HttpProvider } from './providers/types'
import type { ChatMessage, ToolCall, ToolDefinition } from './request'
import type { ToolResult } from './tools/dispatcher'

/** Callbacks the session passes in to receive turn output as it streams. */
export interface TurnEmitter {
  /** A streamed assistant text delta. */
  text(delta: string): void
  /** Usage totals from a provider call's terminal chunk. */
  usage(u: { inputTokens?: number; outputTokens?: number }): void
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
  /** Guard against runaway tool loops. */
  maxIterations?: number
}

const DEFAULT_MAX_ITERATIONS = 25

interface OnceResult {
  text: string
  toolCalls: ToolCall[]
  usage?: { inputTokens?: number; outputTokens?: number }
}

/**
 * One provider call: POST, stream the response, emit text deltas live, and
 * return the full assistant text + assembled tool calls + usage. Throws on a
 * non-OK HTTP response or an aborted fetch.
 */
async function streamOnce(
  provider: HttpProvider,
  body: unknown,
  signal: AbortSignal,
  emit: TurnEmitter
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
    throw new Error(`HTTP ${res.status} from ${provider.id}: ${detail.slice(0, 500)}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const state = createStreamState()
  let text = ''
  let usage: OnceResult['usage']
  const toolCalls: ToolCall[] = []

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    const delta = provider.parseStreamChunk(decoder.decode(value, { stream: true }), state)
    if (delta.textDelta) {
      text += delta.textDelta
      emit.text(delta.textDelta)
    }
    if (delta.usage) usage = { ...usage, ...delta.usage }
    if (delta.toolCalls) toolCalls.push(...delta.toolCalls)
  }

  return { text, toolCalls, usage }
}

/**
 * Run the agentic loop for one user message. Resolves when the model stops
 * requesting tools; throws (for the session to map to a clean abort or an
 * error) on fetch failure / interrupt.
 */
export async function runLoop(args: RunLoopArgs): Promise<void> {
  const { provider, model, messages, tools, temperature, numCtx, signal, emit, runTool } = args
  const maxIterations = args.maxIterations ?? DEFAULT_MAX_ITERATIONS

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const body = provider.buildBody({ model, messages, tools, temperature, numCtx })
    const { text, toolCalls, usage } = await streamOnce(provider, body, signal, emit)
    if (usage) emit.usage(usage)

    if (toolCalls.length === 0) {
      messages.push({ role: 'assistant', content: text })
      return
    }

    // The assistant turn that requested tools must carry the `tool_calls` so the
    // provider can correlate the `tool`-role replies we append next.
    messages.push({ role: 'assistant', content: text, tool_calls: toolCalls })
    for (const call of toolCalls) {
      const result = await runTool(call)
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.content })
    }
  }

  // Guard tripped — stop cleanly with a note rather than spinning forever.
  const notice = `\n\n_(Stopped: reached the ${maxIterations}-iteration tool limit.)_`
  emit.text(notice)
  messages.push({
    role: 'assistant',
    content: `(stopped: reached the ${maxIterations}-iteration tool limit)`
  })
}
