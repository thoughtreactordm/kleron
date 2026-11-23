// providerErrors.ts — typed HTTP failures from a provider's chat endpoint, and
// detection of one recoverable class: an upstream refusing native tool calling
// for a model whose catalog advertised it (e.g. a Vercel AI Gateway upstream
// returning 405 "Tool calling is not supported for model: …"). Callers recover
// by rerouting (provider hook) or by dropping the session to the marker grammar.
// Also the shared user-facing mapping for "not configured" / "key rejected".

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

/**
 * True when the server could not parse the tool call the model just emitted
 * (Ollama: HTTP 500 "error parsing tool call: raw='...'"). Nothing has streamed
 * and no tool ran, so the same request can be sent again.
 */
export function isMalformedToolCall(err: unknown): err is ProviderHttpError {
  return (
    err instanceof ProviderHttpError &&
    err.status === 500 &&
    /error parsing tool call/i.test(err.detail)
  )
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
