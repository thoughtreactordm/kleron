// providers/openaiCompat.ts — generic OpenAI-compatible HttpProvider. All three
// WS2 providers speak (or shim) OpenAI `/chat/completions`, so the core uses ONE
// chat path across them (Q1). This generic provider supplies base URL + auth +
// the shared SSE parser; per-provider files override probe/list: Ollama native
// `/api/show` + `/api/tags`, OpenRouter `GET /models` (`supported_parameters`),
// Kimi routing (later card). `probeModel`/`listModels` here are floor stubs.

import { buildChatBody, type NormalizedRequest } from '../request'
import { parseOpenAiCompatChunk, type NormalizedDelta, type StreamState } from '../stream'
import type { HttpProvider, ModelInfo } from './types'
import type { ModelCapabilities } from '../capabilities'
import type { AgentBrand } from '../../../../shared/adapters/types'

export interface OpenAiCompatConfig {
  id: AgentBrand
  baseUrl: string
  /** Defaults to `/v1/chat/completions`. */
  chatPath?: string
  /** Bearer/other auth headers; omit for keyless providers (Ollama). */
  authHeaders?: Record<string, string>
}

export class OpenAiCompatProvider implements HttpProvider {
  readonly id: AgentBrand
  readonly chatPath: string
  private readonly _baseUrl: string
  private readonly _authHeaders: Record<string, string>

  constructor(config: OpenAiCompatConfig) {
    this.id = config.id
    this._baseUrl = config.baseUrl.replace(/\/+$/, '')
    this.chatPath = config.chatPath ?? '/v1/chat/completions'
    this._authHeaders = config.authHeaders ?? {}
  }

  baseUrl(): string {
    return this._baseUrl
  }

  authHeaders(): Record<string, string> {
    return this._authHeaders
  }

  buildBody(req: NormalizedRequest): unknown {
    return buildChatBody(req)
  }

  parseStreamChunk(raw: string, state: StreamState): NormalizedDelta {
    return parseOpenAiCompatChunk(raw, state)
  }

  // Floor stubs — OpenRouter/Kimi override with a real catalog probe; Ollama
  // uses its own native provider rather than this class.
  async probeModel(model: string): Promise<ModelCapabilities> {
    void model
    return { tools: false }
  }

  async listModels(): Promise<ModelInfo[]> {
    return []
  }

  invalidateCatalog(): void {
    // No catalog cache at the floor; caching providers override.
  }
}
