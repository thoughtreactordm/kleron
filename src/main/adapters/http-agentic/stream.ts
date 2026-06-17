// stream.ts — provider-agnostic streaming chunk parsers. The core reads the
// HTTP response body as a byte stream and hands raw text chunks to the
// provider's `parseStreamChunk()`, which delegates to one of these:
//
//   - OpenAI-compatible Server-Sent Events (`data: {json}\n`, `data: [DONE]`)
//     — the primary path for all three providers (Ollama via its `/v1` shim,
//     OpenRouter/Kimi natively).
//   - Ollama-native NDJSON (`{...}\n` per line) — documented fallback for
//     tool-capable Ollama models whose `/v1` tool support lags (Q1).
//
// Both buffer partial lines across network chunks in a StreamState and return a
// single merged NormalizedDelta per raw chunk.

import type { ToolCall } from './request'

export interface NormalizedDelta {
  /** Assistant text appended this chunk. */
  textDelta?: string
  /** Fully-assembled tool calls — populated by the tool loop (card 3). */
  toolCalls?: ToolCall[]
  /** Usage totals, present on the terminal chunk. */
  usage?: { inputTokens?: number; outputTokens?: number }
  /** True once the provider signalled end-of-stream (`[DONE]` / `done:true`). */
  done?: boolean
}

/** Cross-chunk parser state. One per turn (see `createStreamState`). */
export interface StreamState {
  /** Bytes received but not yet terminated by a newline. */
  buffer: string
  /** Partial tool_call accumulator keyed by index — assembled by card 3. */
  toolCallParts: Map<number, { id?: string; name?: string; args: string }>
}

export function createStreamState(): StreamState {
  return { buffer: '', toolCallParts: new Map() }
}

interface OpenAiSseChunk {
  choices?: Array<{ delta?: { content?: string } }>
  usage?: { prompt_tokens?: number; completion_tokens?: number }
}

interface OllamaNdjsonChunk {
  message?: { content?: string }
  done?: boolean
  prompt_eval_count?: number
  eval_count?: number
}

function append(merged: NormalizedDelta, part: NormalizedDelta): void {
  if (part.textDelta) merged.textDelta = (merged.textDelta ?? '') + part.textDelta
  if (part.usage) merged.usage = { ...merged.usage, ...part.usage }
  if (part.done) merged.done = true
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

/** Parse one raw network chunk of an OpenAI-compatible SSE stream. */
export function parseOpenAiCompatChunk(raw: string, state: StreamState): NormalizedDelta {
  const merged: NormalizedDelta = {}
  for (const rawLine of takeLines(raw, state)) {
    const line = rawLine.trim()
    if (!line || !line.startsWith('data:')) continue // skip blank lines / SSE comments
    const payload = line.slice(5).trim()
    if (payload === '[DONE]') {
      merged.done = true
      continue
    }
    let obj: OpenAiSseChunk
    try {
      obj = JSON.parse(payload) as OpenAiSseChunk
    } catch {
      continue // a `data:` line should be whole once newline-terminated; skip noise
    }
    const content = obj.choices?.[0]?.delta?.content
    if (typeof content === 'string' && content) append(merged, { textDelta: content })
    if (obj.usage) {
      append(merged, {
        usage: {
          inputTokens: obj.usage.prompt_tokens,
          outputTokens: obj.usage.completion_tokens
        }
      })
    }
  }
  return merged
}

/** Parse one raw network chunk of an Ollama-native NDJSON stream (fallback). */
export function parseOllamaNdjsonChunk(raw: string, state: StreamState): NormalizedDelta {
  const merged: NormalizedDelta = {}
  for (const rawLine of takeLines(raw, state)) {
    const line = rawLine.trim()
    if (!line) continue
    let obj: OllamaNdjsonChunk
    try {
      obj = JSON.parse(line) as OllamaNdjsonChunk
    } catch {
      continue
    }
    const content = obj.message?.content
    if (typeof content === 'string' && content) append(merged, { textDelta: content })
    if (obj.done) {
      append(merged, {
        done: true,
        usage: { inputTokens: obj.prompt_eval_count, outputTokens: obj.eval_count }
      })
    }
  }
  return merged
}
