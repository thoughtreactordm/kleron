// The HttpProvider seam, the only per-provider surface in the HTTP-agentic runtime. The core owns
// request shaping, streaming, the tool loop, abort and StreamEvent emission; the provider owns
// base URL, auth, chat/probe/list endpoints and wire quirks.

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
  listModels(): Promise<ModelInfo[]>
  /** Drop any cached catalog so the next probe/list hits the network. */
  invalidateCatalog?(): void
  /**
   * An upstream rejected native tools for `model` despite the catalog advertising them. Adjust
   * routing (e.g. pin to other upstreams) and resolve true if re-sending may succeed; false gives
   * up, and the session drops to the marker grammar.
   */
  recoverToolRejection?(model: string, err: ProviderHttpError): Promise<boolean>
  /** False when the user allowed `model` to chat but not to act. Unset means allowed. */
  toolsAllowed?(model: string): boolean
}
