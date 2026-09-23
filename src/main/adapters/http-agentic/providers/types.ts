// providers/types.ts — the HttpProvider seam: the ONLY per-provider surface in
// the HTTP-agentic runtime. The core owns request shaping, streaming, the tool
// loop, abort, and StreamEvent emission; the provider owns base URL, auth, the
// chat/probe/list endpoints, and wire quirks. See [[kra-runtime-design]] Q1.

import type { NormalizedRequest } from '../request'
import type { NormalizedDelta, StreamState } from '../stream'
import type { ModelCapabilities } from '../capabilities'
import type { AgentBrand } from '../../../../shared/adapters/types'
import type { CatalogModelInfo } from '../../../../shared/httpAgentic'
import type { ProviderHttpError } from '../providerErrors'

/** A selectable model exposed by a provider's model-list endpoint. */
export type ModelInfo = CatalogModelInfo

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
  /** Drop any cached catalog so the next probe/list hits the network. */
  invalidateCatalog?(): void
  /**
   * An upstream rejected native tool calling for `model` despite the catalog
   * advertising it. Adjust routing (e.g. pin to other upstreams) and resolve
   * true when re-sending the same request may succeed; false to give up (the
   * session then drops to the marker grammar).
   */
  recoverToolRejection?(model: string, err: ProviderHttpError): Promise<boolean>
}
