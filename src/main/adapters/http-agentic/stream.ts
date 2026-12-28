// Provider-agnostic chunk parsers. OpenAI-compatible SSE is the primary path (Ollama's /v1 shim,
// OpenRouter, Kimi); Ollama-native NDJSON is the fallback for tool models whose /v1 tool support
// lags. Both buffer partial lines across chunks in a StreamState.

import type { ToolCall } from './request'

/** Per-call timing from Ollama's terminal chunk, in milliseconds. */
export interface TurnTiming {
  loadMs?: number
  promptEvalMs?: number
  evalMs?: number
  totalMs?: number
}

/** One provider call's usage. `costUsd` only when the provider reports a real charge. */
export interface TurnUsage {
  inputTokens?: number
  outputTokens?: number
  cachedInputTokens?: number
  costUsd?: number
  /** Ollama only: how long the model took to load, read the prompt and generate. */
  timing?: TurnTiming
  /** Ollama `done_reason`: `stop`, `length` (hit the output cap or the context window), `load`. */
  doneReason?: string
}

export interface NormalizedDelta {
  /** Assistant text appended this chunk. */
  textDelta?: string
  /**
   * Reasoning appended this chunk (Ollama-native `message.thinking`, a gateway's
   * `delta.reasoning`). Thinking models stream it separately from the answer.
   */
  thinkingDelta?: string
  /** Fully-assembled tool calls — emitted on the chunk that ends the turn. */
  toolCalls?: ToolCall[]
  /** Usage totals, present on the terminal chunk. */
  usage?: TurnUsage
  /** True once the provider signalled end-of-stream (`[DONE]` / `done:true`). */
  done?: boolean
  /** The provider failed after its 200 headers and said so in the stream. */
  error?: string
}

/** Cross-chunk parser state. One per turn (see `createStreamState`). */
export interface StreamState {
  /** Bytes received but not yet terminated by a newline. */
  buffer: string
  /**
   * Partial tool_call accumulator keyed by index; drained into whole calls once the provider
   * signals tool calls.
   */
  toolCallParts: Map<number, { id?: string; name?: string; args: string }>
  /**
   * The turn's `reasoning_details` (OpenRouter / Vercel AI Gateway), merged from
   * their streamed fragments. The loop echoes them back on the assistant turn.
   */
  reasoningDetails: Record<string, unknown>[]
}

export function createStreamState(): StreamState {
  return { buffer: '', toolCallParts: new Map(), reasoningDetails: [] }
}

/** Fields a streamed reasoning detail spreads across chunks; the rest arrive whole. */
const DETAIL_TEXT_FIELDS = ['text', 'summary', 'data'] as const

/**
 * Folds one streamed `reasoning_details` fragment into the turn's list. Fragments sharing an
 * `index` concatenate their text fields; later values (the closing `signature`) win for the rest.
 * A fragment with no index is a whole block.
 */
function mergeReasoningDetail(state: StreamState, fragment: unknown): void {
  if (!fragment || typeof fragment !== 'object') return
  const part = fragment as Record<string, unknown>
  const at =
    typeof part.index === 'number'
      ? state.reasoningDetails.findIndex((d) => d.index === part.index)
      : -1
  if (at < 0) {
    state.reasoningDetails.push({ ...part })
    return
  }
  const into = state.reasoningDetails[at]
  for (const [key, value] of Object.entries(part)) {
    const joins = (DETAIL_TEXT_FIELDS as readonly string[]).includes(key)
    into[key] =
      joins && typeof value === 'string' && typeof into[key] === 'string'
        ? into[key] + value
        : value
  }
}

/** A streamed OpenAI tool_call fragment — `arguments` arrives across chunks. */
interface OpenAiToolCallDelta {
  index: number
  id?: string
  type?: string
  function?: { name?: string; arguments?: string }
}

interface OpenAiSseChunk {
  choices?: Array<{
    delta?: {
      content?: string
      tool_calls?: OpenAiToolCallDelta[]
      /** Gateway reasoning text (OpenRouter, Vercel AI Gateway). */
      reasoning?: string
      reasoning_details?: unknown[]
    }
    finish_reason?: string | null
  }>
  /** `cost` is OpenRouter's (with `usage: { include: true }`), in USD credits. */
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number }
  /** Vercel AI Gateway attaches its charge here as a (string) USD amount. */
  providerMetadata?: { gateway?: { cost?: unknown } }
  error?: unknown
}

interface OllamaNativeToolCall {
  function?: { name?: string; arguments?: unknown }
  id?: string
}

interface OllamaNdjsonChunk {
  message?: { content?: string; thinking?: string; tool_calls?: OllamaNativeToolCall[] }
  done?: boolean
  prompt_eval_count?: number
  eval_count?: number
  prompt_eval_cached_count?: number
  done_reason?: string
  // nanoseconds
  total_duration?: number
  load_duration?: number
  prompt_eval_duration?: number
  eval_duration?: number
  error?: unknown
}

const nsToMs = (ns: unknown): number | undefined =>
  typeof ns === 'number' && Number.isFinite(ns) ? ns / 1e6 : undefined

function append(merged: NormalizedDelta, part: NormalizedDelta): void {
  if (part.textDelta) merged.textDelta = (merged.textDelta ?? '') + part.textDelta
  if (part.thinkingDelta) {
    merged.thinkingDelta = (merged.thinkingDelta ?? '') + part.thinkingDelta
  }
  if (part.usage) merged.usage = { ...merged.usage, ...part.usage }
  if (part.toolCalls) merged.toolCalls = [...(merged.toolCalls ?? []), ...part.toolCalls]
  if (part.done) merged.done = true
}

/** The text of an in-stream `error` field, which is a string or `{ message }`. */
function streamErrorText(error: unknown): string {
  if (typeof error === 'string') return error
  const message = (error as { message?: unknown }).message
  return typeof message === 'string' && message ? message : JSON.stringify(error)
}

/**
 * Drain the cross-chunk tool_call accumulator into fully-assembled ToolCalls,
 * ordered by streamed index, and reset it. Called once the provider signals the
 * assistant turn requested tools (`finish_reason: 'tool_calls'` / `done`).
 */
function drainToolCalls(state: StreamState): ToolCall[] {
  const calls: ToolCall[] = []
  for (const [index, part] of [...state.toolCallParts.entries()].sort((a, b) => a[0] - b[0])) {
    calls.push({
      id: part.id || `call_${index}`,
      type: 'function',
      function: { name: part.name ?? '', arguments: part.args }
    })
  }
  state.toolCallParts.clear()
  return calls
}

/**
 * Split the buffered stream into complete lines, retaining any trailing
 * partial line in `state.buffer` for the next chunk.
 */
function takeLines(raw: string, state: StreamState): string[] {
  state.buffer += raw
  const lines = state.buffer.split('\n')
  state.buffer = lines.pop() ?? ''
  return lines
}

export function parseOpenAiCompatChunk(raw: string, state: StreamState): NormalizedDelta {
  const merged: NormalizedDelta = {}
  for (const rawLine of takeLines(raw, state)) {
    const line = rawLine.trim()
    if (!line || !line.startsWith('data:')) continue // skip blank lines / SSE comments
    const payload = line.slice(5).trim()
    if (payload === '[DONE]') {
      // A `[DONE]` after tool_call fragments with no `finish_reason` chunk
      // (some shims) — assemble whatever accumulated so it isn't dropped.
      if (state.toolCallParts.size > 0) append(merged, { toolCalls: drainToolCalls(state) })
      merged.done = true
      continue
    }
    let obj: OpenAiSseChunk
    try {
      obj = JSON.parse(payload) as OpenAiSseChunk
    } catch {
      // shim noise on a `data:` line; per-chunk parsing, so logging would flood
      continue // a `data:` line should be whole once newline-terminated; skip noise
    }
    const choice = obj.choices?.[0]
    if (obj.error) merged.error = streamErrorText(obj.error)
    else if (choice?.finish_reason === 'error') merged.error ??= 'the response ended with an error'
    const content = choice?.delta?.content
    if (typeof content === 'string' && content) append(merged, { textDelta: content })
    const reasoning = choice?.delta?.reasoning
    if (typeof reasoning === 'string' && reasoning) append(merged, { thinkingDelta: reasoning })
    const details = choice?.delta?.reasoning_details
    if (Array.isArray(details)) for (const d of details) mergeReasoningDetail(state, d)
    for (const tc of choice?.delta?.tool_calls ?? []) {
      const part = state.toolCallParts.get(tc.index) ?? { args: '' }
      if (tc.id) part.id = tc.id
      if (tc.function?.name) part.name = tc.function.name
      if (tc.function?.arguments) part.args += tc.function.arguments
      state.toolCallParts.set(tc.index, part)
    }
    if (choice?.finish_reason === 'tool_calls' && state.toolCallParts.size > 0) {
      append(merged, { toolCalls: drainToolCalls(state) })
    }
    if (obj.usage) {
      append(merged, {
        usage: {
          inputTokens: obj.usage.prompt_tokens,
          outputTokens: obj.usage.completion_tokens
        }
      })
    }
    const costUsd = chunkCostUsd(obj)
    if (costUsd !== undefined) append(merged, { usage: { costUsd } })
  }
  return merged
}

/**
 * The real USD charge a chunk reports, if any: OpenRouter's `usage.cost`, else
 * Vercel AI Gateway's `providerMetadata.gateway.cost`. Undefined when neither is
 * present — callers never synthesize a price from tokens.
 */
function chunkCostUsd(obj: OpenAiSseChunk): number | undefined {
  const raw = obj.usage?.cost ?? obj.providerMetadata?.gateway?.cost
  const n = typeof raw === 'string' ? Number(raw) : raw
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

export function parseOllamaNdjsonChunk(raw: string, state: StreamState): NormalizedDelta {
  const merged: NormalizedDelta = {}
  for (const rawLine of takeLines(raw, state)) {
    const line = rawLine.trim()
    if (!line) continue
    let obj: OllamaNdjsonChunk
    try {
      obj = JSON.parse(line) as OllamaNdjsonChunk
    } catch {
      // a partial or noisy NDJSON line; per-chunk parsing, so logging would flood
      continue
    }
    if (obj.error) merged.error = streamErrorText(obj.error)
    const content = obj.message?.content
    if (typeof content === 'string' && content) append(merged, { textDelta: content })
    const thinking = obj.message?.thinking
    if (typeof thinking === 'string' && thinking) append(merged, { thinkingDelta: thinking })
    // Ollama-native returns complete tool_calls in one message (no fragments)
    // with object-valued arguments and no id — normalize to the OpenAI shape.
    const nativeCalls = obj.message?.tool_calls
    if (nativeCalls && nativeCalls.length > 0) {
      append(merged, {
        toolCalls: nativeCalls.map((tc, i) => {
          const rawId = typeof tc.id === 'string' ? tc.id.trim() : ''
          return {
            id: rawId.length > 0 ? rawId : `call_${i}`,
            type: 'function' as const,
            function: {
              name: tc.function?.name ?? '',
              arguments:
                typeof tc.function?.arguments === 'string'
                  ? tc.function.arguments
                  : JSON.stringify(tc.function?.arguments ?? {})
            }
          }
        })
      })
    }
    if (obj.done) {
      const timing = {
        loadMs: nsToMs(obj.load_duration),
        promptEvalMs: nsToMs(obj.prompt_eval_duration),
        evalMs: nsToMs(obj.eval_duration),
        totalMs: nsToMs(obj.total_duration)
      }
      append(merged, {
        done: true,
        usage: {
          inputTokens: obj.prompt_eval_count,
          outputTokens: obj.eval_count,
          ...(typeof obj.prompt_eval_cached_count === 'number' && {
            cachedInputTokens: obj.prompt_eval_cached_count
          }),
          ...(typeof obj.done_reason === 'string' && { doneReason: obj.done_reason }),
          ...(Object.values(timing).some((v) => v !== undefined) && { timing })
        }
      })
    }
  }
  return merged
}
