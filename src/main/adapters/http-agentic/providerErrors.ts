// providerErrors.ts — typed HTTP failures from a provider's chat endpoint, and
// detection of one recoverable class: an upstream refusing native tool calling
// for a model whose catalog advertised it (e.g. a Vercel AI Gateway upstream
// returning 405 "Tool calling is not supported for model: …"). Callers recover
// by rerouting (provider hook) or by dropping the session to the marker grammar.

/** Response body kept for recovery hooks (routing metadata can sit past 500 chars). */
const MAX_DETAIL_CHARS = 20_000

export class ProviderHttpError extends Error {
  readonly status: number
  readonly providerId: string
  /** Raw response body (capped) — the message carries only a 500-char excerpt. */
  readonly detail: string

  constructor(status: number, providerId: string, detail: string) {
    super(`HTTP ${status} from ${providerId}: ${detail.slice(0, 500)}`)
    this.name = 'ProviderHttpError'
    this.status = status
    this.providerId = providerId
    this.detail = detail.slice(0, MAX_DETAIL_CHARS)
  }
}

// Phrasings seen across OpenAI-compat upstreams: Gateway/DeepInfra "Tool calling
// is not supported for model", Ollama "… does not support tools", OpenRouter
// "No endpoints found that support tool use".
const TOOL_REJECTION =
  /tool[\s_-]*(?:calling|calls|use|choice)?\s+(?:is\s+)?not supported|does(?: not|n't) support tool|no endpoints found that support tool/i

/** True when a 4xx provider error says the model/upstream can't take `tools[]`. */
export function isToolRejection(err: unknown): err is ProviderHttpError {
  return (
    err instanceof ProviderHttpError &&
    err.status >= 400 &&
    err.status < 500 &&
    TOOL_REJECTION.test(err.detail)
  )
}
