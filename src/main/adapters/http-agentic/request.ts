// request.ts — NormalizedRequest → OpenAI-compatible `/chat/completions` wire
// body. Provider-agnostic request shaping owned by the core; per-provider wire
// quirks (e.g. OpenRouter referer headers) layer on top via
// `HttpProvider.buildBody()`. See [[kra-runtime-design]] Q1/Q4.

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool'

/** OpenAI-compatible tool-call shape — assistant emits, the core echoes back. */
export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface ChatMessage {
  role: ChatRole
  content: string
  /** Present on assistant turns that requested tools (tool loop — card 3). */
  tool_calls?: ToolCall[]
  /** Present on `tool` role replies — correlates to a ToolCall.id (card 3). */
  tool_call_id?: string
}

/** OpenAI `tools[]` function descriptor — populated by the catalog (cards 3/5). */
export interface ToolDefinition {
  type: 'function'
  function: { name: string; description?: string; parameters?: Record<string, unknown> }
}

/** Provider-agnostic chat request the core assembles each turn. */
export interface NormalizedRequest {
  model: string
  messages: ChatMessage[]
  /** Native tool catalog — empty in the skeleton (no-tool single turn). */
  tools?: ToolDefinition[]
  /** Sampling temperature; omitted leaves the provider/model default in place. */
  temperature?: number
  /**
   * Context-window size (Ollama `options.num_ctx`). Honored only by the native
   * Ollama provider — the OpenAI-compat `/v1` shim ignores it, which is why a
   * small default window silently truncated multi-turn history + the tool catalog.
   */
  numCtx?: number
}

/**
 * Build an OpenAI-compatible streaming `/chat/completions` request body.
 * Streaming is always on; `stream_options.include_usage` asks OpenAI-compat
 * servers (including Ollama's `/v1` shim) to emit a terminal usage chunk.
 */
export function buildChatBody(req: NormalizedRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: req.model,
    messages: req.messages,
    stream: true,
    stream_options: { include_usage: true }
  }
  if (req.tools && req.tools.length > 0) body.tools = req.tools
  // Only send temperature when the caller set one, so an unset/NaN value never
  // overrides a model's own default (all three providers honor it on /v1).
  if (typeof req.temperature === 'number' && Number.isFinite(req.temperature)) {
    body.temperature = req.temperature
  }
  return body
}
