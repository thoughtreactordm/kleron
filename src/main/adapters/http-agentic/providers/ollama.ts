// providers/ollama.ts — Ollama-native `/api/chat` provider.
//
// Why not the `/v1` OpenAI-compat shim: that endpoint ignores `options.num_ctx`,
// so Ollama runs at the model's small DEFAULT context window (often 4096). With
// the Kleron tool catalog + a system prompt + accumulating multi-turn history,
// that window overflows on small models and Ollama silently truncates the OLDEST
// tokens (system prompt + early turns) — the model "forgets" the conversation
// mid-thread. The native endpoint honors `num_ctx`, so we use it for Ollama and
// keep the OpenAI-compat provider for OpenRouter/Kimi (fixed cloud windows).
//
// Tool definitions are the SAME OpenAI-style `tools[]` (native `/api/chat`
// accepts them); only the assistant's REPLAYED tool_calls need remapping to the
// native shape (object-valued `arguments`, no `id`/`type`) on the way out.
// Inbound parsing is the shared `parseOllamaNdjsonChunk` (already normalizes
// native tool_calls back to the OpenAI shape the loop expects).

import { parseOllamaNdjsonChunk, type NormalizedDelta, type StreamState } from '../stream'
import type { HttpProvider, ModelInfo } from './types'
import type { ChatMessage, NormalizedRequest } from '../request'
import type { ModelCapabilities } from '../capabilities'
import { toOllamaWire } from '../../../../shared/ollamaRuntime'

export class OllamaProvider implements HttpProvider {
  readonly id = 'ollama' as const
  readonly chatPath = '/api/chat'
  private readonly _baseUrl: string

  constructor(baseUrl: string) {
    this._baseUrl = baseUrl.replace(/\/+$/, '')
  }

  baseUrl(): string {
    return this._baseUrl
  }

  authHeaders(): Record<string, string> {
    return {} // Ollama is keyless.
  }

  buildBody(req: NormalizedRequest): unknown {
    const lastUserIdx = req.messages.findLastIndex((m) => m.role === 'user')

    const body: Record<string, unknown> = {
      model: req.model,
      messages: req.messages.map((m, i) => toNativeMessage(m, i > lastUserIdx)),
      stream: true
    }
    if (req.tools && req.tools.length > 0) body.tools = req.tools

    if (req.ollamaRuntime) {
      // A resolved runtime already folded the loose fields in as fallbacks, so it replaces them.
      const wire = toOllamaWire(req.ollamaRuntime)
      if (wire.think !== undefined) body.think = wire.think
      if (wire.keep_alive !== undefined) body.keep_alive = wire.keep_alive
      if (Object.keys(wire.options).length > 0) body.options = wire.options
      return body
    }

    // Native generation knobs ride inside `options` (not top-level).
    const options: Record<string, unknown> = {}
    if (typeof req.temperature === 'number' && Number.isFinite(req.temperature)) {
      options.temperature = req.temperature
    }
    if (typeof req.numCtx === 'number' && req.numCtx > 0) {
      options.num_ctx = req.numCtx
    }
    if (req.think !== undefined) body.think = req.think
    if (req.keepAlive !== undefined && req.keepAlive !== '') body.keep_alive = req.keepAlive
    if (Object.keys(options).length > 0) body.options = options
    return body
  }

  parseStreamChunk(raw: string, state: StreamState): NormalizedDelta {
    return parseOllamaNdjsonChunk(raw, state)
  }

  /**
   * Native `/api/show` tool + vision probe (cached in OllamaService).
   * OllamaService is imported lazily so this module stays free of the
   * electron-bound service graph at load time (keeps it unit-testable).
   */
  async probeModel(model: string): Promise<ModelCapabilities> {
    const { ollamaService } = await import('../../../services/OllamaService')
    const { tools, vision, thinking, thinkLevels, contextLength } =
      await ollamaService.probeModel(model)
    return {
      tools,
      vision,
      ...(thinking !== undefined && { thinking }),
      ...(thinkLevels !== undefined && { thinkLevels }),
      contextLength
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    const { ollamaService } = await import('../../../services/OllamaService')
    const models = await ollamaService.listModels()
    // Local = free, so no pricing; context window comes from the cached probe.
    return Promise.all(
      models.map(async (m) => ({
        id: m.name,
        label: m.name,
        contextLength: (await ollamaService.probeModel(m.name)).contextLength
      }))
    )
  }
}

/** Map a loop `ChatMessage` to Ollama's native `/api/chat` message shape. */
function toNativeMessage(m: ChatMessage, includeThinking = true): Record<string, unknown> {
  if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
    // Native wants object-valued arguments and no id/type on replayed tool_calls.
    // Only replay `thinking` after `lastUserIdx` (matches Harmony's `gt $i $lastUserIdx`).
    return {
      role: 'assistant',
      content: m.content ?? '',
      ...(includeThinking && m.thinking && { thinking: m.thinking }),
      tool_calls: m.tool_calls.map((tc) => ({
        function: { name: tc.function.name, arguments: parseArguments(tc.function.arguments) }
      }))
    }
  }
  // Tool results: native uses {role:'tool', content}; tool_call_id is unused.
  if (m.role === 'tool')
    return { role: 'tool', ...(m.tool_name && { tool_name: m.tool_name }), content: m.content }
  // Native takes raw base64 (no data: prefix) alongside the text.
  if (m.images?.length) {
    return { role: m.role, content: m.content, images: m.images.map((img) => img.base64) }
  }
  return { role: m.role, content: m.content }
}

function parseArguments(raw: string): unknown {
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    // the model streamed malformed tool-call arguments: treat them as empty
    return {}
  }
}
