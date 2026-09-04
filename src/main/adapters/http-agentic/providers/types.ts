// providers/types.ts — the HttpProvider seam: the ONLY per-provider surface in
// the HTTP-agentic runtime. The core owns request shaping, streaming, the tool
// loop, abort, and StreamEvent emission; the provider owns base URL, auth, the
// chat/probe/list endpoints, and wire quirks. See [[kra-runtime-design]] Q1.

import type { NormalizedRequest } from '../request'
import type { NormalizedDelta, StreamState } from '../stream'
import type { ModelCapabilities } from '../capabilities'
import type { AgentBrand } from '../../../../shared/adapters/types'

/** A selectable model exposed by a provider's model-list endpoint. */
export interface ModelInfo {
  id: string
  label?: string
  /** Native OpenAI-compat tool calling, when the catalog advertises it. */
  tools?: boolean
  /** Image input, when the catalog advertises it. */
  vision?: boolean
}

export interface HttpProvider {
  id: AgentBrand
  /** Provider base URL, e.g. `http://localhost:11434` or `https://openrouter.ai/api/v1`. */
  baseUrl(): string
  /** Auth headers merged into every request (`{}` for keyless Ollama). */
  authHeaders(): Record<string, string>
  /** Chat-completions path appended to `baseUrl`, e.g. `/v1/chat/completions`. */
  chatPath: string
  /** Map a NormalizedRequest to the provider's wire body (OpenAI-compat + quirks). */
  buildBody(req: NormalizedRequest): unknown
  /** Parse one raw stream chunk into a merged NormalizedDelta (see `stream.ts`). */
  parseStreamChunk(raw: string, state: StreamState): NormalizedDelta
  /** Per-model capability probe (native `tools[]` support). */
  probeModel(model: string): Promise<ModelCapabilities>
  /** List selectable models from the provider catalog. */
  listModels(): Promise<ModelInfo[]>
}
