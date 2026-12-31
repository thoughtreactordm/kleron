// Typed provider HTTP failures, and detection of one recoverable case: an upstream refusing native
// tool calling for a model whose catalog advertised it. Callers recover by rerouting or by
// dropping to the marker grammar. Also maps "not configured" and 401 to user-facing messages.

import { agentBrandLabel } from '../../../shared/agentBrands'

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

/** An error the provider sent inside a reply that had already started. */
export class ProviderStreamError extends Error {
  readonly detail: string

  constructor(providerId: string, detail: string) {
    super(`${providerId} failed while answering: ${detail}`)
    this.name = 'ProviderStreamError'
    this.detail = detail.slice(0, MAX_DETAIL_CHARS)
  }
}

// Ollama words this per model family. gpt-oss: "error parsing tool call: ...". Qwen writes its
// calls as XML and gets Go's bare XML error; older Qwen 3 models get a JSON one.
const MALFORMED_TOOL_CALL =
  /error parsing tool call|XML syntax error on line \d+|expected element type <function>|failed to parse JSON: |empty function name/i

const MAX_QUOTED_ERROR_CHARS = 300

/**
 * What the server said about a tool call it could not read, or undefined for any other failure.
 * It arrives as an HTTP 500, or inside the reply once some of it has streamed. No tool ran either
 * way, so the same request can be sent again.
 */
export function malformedToolCallError(err: unknown): string | undefined {
  const known =
    err instanceof ProviderStreamError || (err instanceof ProviderHttpError && err.status === 500)
  if (!known || !MALFORMED_TOOL_CALL.test(err.detail)) return undefined
  // Ollama can echo the whole call ahead of the reason; only the reason helps.
  const reason = errorText(err.detail).replace(/raw='[\s\S]*', err=/, '')
  return reason.slice(0, MAX_QUOTED_ERROR_CHARS)
}

/** The message inside a `{"error":"..."}` body, or the text itself. */
function errorText(detail: string): string {
  try {
    const { error } = JSON.parse(detail) as { error?: unknown }
    return typeof error === 'string' ? error : detail
  } catch {
    // not a JSON body: the text is the message
    return detail
  }
}

/** A provider failure classified for the user (catalog IPC + delegate results). */
export interface ProviderErrorPayload {
  type: 'NOT_CONFIGURED' | 'UNAUTHORIZED' | 'UNKNOWN'
  message: string
}

/**
 * Classify a provider failure: a missing key (`resolveProvider` throws "…not
 * configured…") or an HTTP 401 get a clear message; anything else passes through.
 */
export function providerErrorPayload(brand: string, err: unknown): ProviderErrorPayload {
  const message = err instanceof Error ? err.message : String(err)
  if (/not configured/i.test(message)) {
    return { type: 'NOT_CONFIGURED', message }
  }
  if (/HTTP 401/.test(message)) {
    return { type: 'UNAUTHORIZED', message: `${agentBrandLabel(brand)} API key was rejected` }
  }
  return { type: 'UNKNOWN', message }
}
