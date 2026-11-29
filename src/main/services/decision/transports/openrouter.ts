// transports/openrouter.ts — Jev via OpenRouter. WS23-1 found Jev is NOT served
// on `/chat/completions` (400 naming the real route): it's `POST
// /api/alpha/decisions` with the TypeSafe-native body and answers. Errors
// arrive as `{ error: { message, code } }`; an upstream size error is
// stringified inside `message`. Cost comes back as `usage.cost` (USD) without
// asking, so no `usage: { include: true }` is sent — the native route wasn't
// probed with extra body fields.

import {
  openRouterAuthHeaders,
  type OpenRouterProviderConfig
} from '../../../adapters/http-agentic/providers/openrouter'
import {
  DecisionError,
  type DecisionTransport,
  type TransportRequest,
  type TransportResponse
} from '../types'
import { transportModelId } from './modelIds'
import { nativeUsage, normalizeNativeAnswers, serializeNativeQuestions } from './native'

export interface OpenRouterTransportOptions {
  /** Same resolution as the OpenRouter brand; `apiKey` is '' when unset. */
  getConfig: () => OpenRouterProviderConfig
  fetch?: typeof fetch
}

export class OpenRouterTransport implements DecisionTransport {
  readonly id = 'openrouter' as const
  private readonly getConfig: () => OpenRouterProviderConfig
  private readonly fetchImpl: typeof fetch

  constructor(opts: OpenRouterTransportOptions) {
    this.getConfig = opts.getConfig
    this.fetchImpl = opts.fetch ?? fetch
  }

  isConfigured(): boolean {
    return this.getConfig().apiKey.length > 0
  }

  async decide(req: TransportRequest): Promise<TransportResponse> {
    const config = this.getConfig()
    if (!config.apiKey)
      throw new DecisionError('auth', 'OpenRouter API key is not configured', {
        transport: this.id
      })

    const model = transportModelId(this.id, req.model)
    const res = await this.fetchImpl(openRouterDecisionsUrl(config.baseUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...openRouterAuthHeaders(config) },
      body: JSON.stringify({
        state: req.state,
        model,
        questions: serializeNativeQuestions(req.questions)
      }),
      signal: req.signal
    })
    // non-JSON error page or empty body: no payload, errorFor classifies by status alone
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null

    if (!res.ok) throw this.errorFor(res.status, body)

    const usage = nativeUsage(body?.usage)
    const cost = (body?.usage as { cost?: unknown } | undefined)?.cost
    return {
      answers: normalizeNativeAnswers(req.questions, body?.answers),
      model: typeof body?.model === 'string' ? body.model : model,
      ...(usage ? { usage } : {}),
      ...(typeof cost === 'number' ? { costUsd: cost } : {})
    }
  }

  private errorFor(status: number, body: Record<string, unknown> | null): DecisionError {
    const error = (body?.error ?? {}) as { message?: string }
    const message = `OpenRouter ${status}: ${error.message ?? 'request failed'}`
    const opts = { transport: this.id, status }
    if (status === 401 || status === 403) return new DecisionError('auth', message, opts)
    if (error.message?.includes('max_tokens_exceeded'))
      return new DecisionError('oversize', message, opts)
    return new DecisionError('http', message, opts)
  }
}

/**
 * The decisions route lives beside the `/v1` API root: `…/api/v1` →
 * `…/api/alpha/decisions`. A base URL without a `/v1` suffix falls back to the
 * host's `/api/alpha/decisions`.
 */
export function openRouterDecisionsUrl(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '')
  if (base.endsWith('/v1')) return `${base.slice(0, -3)}/alpha/decisions`
  return `${new URL(base).origin}/api/alpha/decisions`
}
