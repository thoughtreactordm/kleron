// request.ts — NormalizedRequest → OpenAI-compatible `/chat/completions` wire
// body. Provider-agnostic request shaping owned by the core; per-provider wire
// quirks (e.g. OpenRouter referer headers) layer on top via
// `HttpProvider.buildBody()`. See [[kra-runtime-design]] Q1/Q4.

import type { ToolResultImage } from '../../kleron-tools/toolResult'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import type { OllamaThinkSetting, ResolvedOllamaRuntime } from '../../../shared/ollamaRuntime'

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
  thinking?: string
  tool_name?: string
  /** Present on assistant turns that requested tools (tool loop — card 3). */
  tool_calls?: ToolCall[]
  /** Present on `tool` role replies — correlates to a ToolCall.id (card 3). */
  tool_call_id?: string
  /**
   * The gateway's `reasoning_details` from an assistant turn that requested
   * tools, echoed back as-is: a thinking model's tool continuation needs its
   * signed reasoning blocks, or the upstream rejects the next request.
   */
  reasoning_details?: unknown[]
  /**
   * Images for a vision model, on the user turn the loop appends after tool
   * results (tool-role messages are text-only on most upstreams). Providers map
   * these to their wire shape; they never go out as-is.
   */
  images?: ToolResultImage[]
}

/**
 * Opens the user turn the loop feeds tool-result images back in, so a later
 * capture (or compaction) can find and supersede it.
 */
export const TOOL_IMAGES_PREFIX = '[Image output from'

/** OpenAI `tools[]` function descriptor — populated by the catalog (cards 3/5). */
export interface ToolDefinition {
  type: 'function'
  function: { name: string; description?: string; parameters?: Record<string, unknown> }
}

export type { OllamaThinkSetting }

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
  think?: OllamaThinkSetting
  keepAlive?: string | number
  /**
   * Gateway reasoning effort (OpenRouter / Vercel AI Gateway `reasoning.effort`).
   * Set only for a level the model's catalog lists; omitted leaves the model default.
   */
  reasoningEffort?: ReasoningEffort
  /**
   * Resolved per-model Ollama runtime. When present the Ollama provider takes `temperature`,
   * `numCtx`, `think` and `keepAlive` from it instead of the loose fields above; other
   * providers ignore it.
   */
  ollamaRuntime?: ResolvedOllamaRuntime
}

/**
 * Rewrite native tool exchanges as plain text, in place, for a session that
 * just dropped to the marker grammar: without `tools[]` on the request, many
 * upstreams reject `tool_calls` / `tool`-role messages. Assistant tool requests
 * become a bracketed note on the assistant turn; tool results become a user turn
 * (the same channel the marker loop feeds results through).
 */
export function flattenToolHistory(messages: ChatMessage[]): void {
  const names = new Map<string, string>()
  const out: ChatMessage[] = []
  for (const m of messages) {
    if (m.role === 'assistant' && m.tool_calls?.length) {
      const calls = m.tool_calls.map((tc) => {
        names.set(tc.id, tc.function.name)
        return `[called ${tc.function.name} ${tc.function.arguments}]`
      })
      out.push({ role: 'assistant', content: [m.content, ...calls].filter(Boolean).join('\n') })
    } else if (m.role === 'tool') {
      const name = (m.tool_call_id && names.get(m.tool_call_id)) || 'tool'
      out.push({ role: 'user', content: `[${name} result]\n${m.content}` })
    } else {
      out.push(m)
    }
  }
  messages.splice(0, messages.length, ...out)
}

/**
 * Answer, in place, the tool calls an interrupted turn left without a reply:
 * the turn was aborted mid-tool, and most upstreams reject a history whose
 * `tool_calls` have no matching `tool` message. Only the last assistant turn
 * can be open, since the loop replies to every call before it asks again.
 */
export function closeOpenToolCalls(messages: ChatMessage[]): void {
  for (const m of messages) {
    if (m.thinking !== undefined) delete m.thinking
  }
  const at = messages.findLastIndex((m) => m.role === 'assistant')
  const calls = at >= 0 ? (messages[at].tool_calls ?? []) : []
  const answered = new Set(messages.slice(at + 1).map((m) => m.tool_call_id))
  for (const call of calls) {
    if (answered.has(call.id)) continue
    messages.push({
      role: 'tool',
      tool_call_id: call.id,
      tool_name: call.function.name,
      content: 'Interrupted before it finished.'
    })
  }
}

/**
 * Build an OpenAI-compatible streaming `/chat/completions` request body.
 * Streaming is always on; `stream_options.include_usage` asks OpenAI-compat
 * servers (including Ollama's `/v1` shim) to emit a terminal usage chunk.
 */
export function buildChatBody(req: NormalizedRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: req.model,
    messages: req.messages.map(toOpenAiMessage),
    stream: true,
    stream_options: { include_usage: true }
  }
  if (req.tools && req.tools.length > 0) body.tools = req.tools
  // Only send temperature when the caller set one, so an unset/NaN value never
  // overrides a model's own default (all three providers honor it on /v1).
  if (typeof req.temperature === 'number' && Number.isFinite(req.temperature)) {
    body.temperature = req.temperature
  }
  if (req.reasoningEffort) body.reasoning = { effort: req.reasoningEffort }
  return body
}

/** A loop message in OpenAI wire shape: `images` become `image_url` content parts. */
function toOpenAiMessage(m: ChatMessage): Record<string, unknown> {
  // `thinking` and `tool_name` are Ollama-native fields; the OpenAI shape rejects them.
  const { images, ...rest } = m
  delete rest.thinking
  delete rest.tool_name
  if (!images?.length) return rest
  return {
    ...rest,
    content: [
      { type: 'text', text: m.content },
      ...images.map((img) => ({
        type: 'image_url',
        image_url: { url: `data:${img.mimeType};base64,${img.base64}` }
      }))
    ]
  }
}
