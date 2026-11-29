// transports/typesafe.ts — TypeSafe direct: `POST /v1/systemone`,
// `Authorization: Bearer <key>` (verified live in WS23-1). Errors arrive as
// `{ detail: { error_type, message } }`.

import {
  DecisionError,
  type DecisionTransport,
  type TransportRequest,
  type TransportResponse
} from '../types'
import { transportModelId } from './modelIds'
import {
  JEV_INPUT_USD_PER_TOKEN,
  nativeUsage,
  normalizeNativeAnswers,
  serializeNativeQuestions
} from './native'

export const TYPESAFE_BASE_URL = 'https://api.typesafe.ai'

export interface TypesafeTransportOptions {
  /** Returns the decrypted key, or '' when unset. */
  getApiKey: () => string
  baseUrl?: string
  fetch?: typeof fetch
}

export class TypesafeTransport implements DecisionTransport {
  readonly id = 'typesafe' as const
  private readonly getApiKey: () => string
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch

  constructor(opts: TypesafeTransportOptions) {
    this.getApiKey = opts.getApiKey
    this.baseUrl = (opts.baseUrl ?? TYPESAFE_BASE_URL).replace(/\/+$/, '')
    this.fetchImpl = opts.fetch ?? fetch
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 0
  }

  async decide(req: TransportRequest): Promise<TransportResponse> {
    const apiKey = this.getApiKey()
    if (!apiKey)
      throw new DecisionError('auth', 'TypeSafe API key is not configured', { transport: this.id })

    const model = transportModelId(this.id, req.model)
    const res = await this.fetchImpl(`${this.baseUrl}/v1/systemone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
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
    return {
      answers: normalizeNativeAnswers(req.questions, body?.answers),
      model: typeof body?.model === 'string' ? body.model : model,
      ...(usage ? { usage, costUsd: usage.inputTokens * JEV_INPUT_USD_PER_TOKEN } : {})
    }
  }

  private errorFor(status: number, body: Record<string, unknown> | null): DecisionError {
    const detail = (body?.detail ?? {}) as { error_type?: string; message?: string }
    const message = `TypeSafe ${status}: ${detail.message ?? detail.error_type ?? 'request failed'}`
    const opts = { transport: this.id, status }
    if (status === 401 || status === 403 || detail.error_type === 'authentication_error') {
      return new DecisionError('auth', message, opts)
    }
    if (detail.error_type === 'max_tokens_exceeded')
      return new DecisionError('oversize', message, opts)
    return new DecisionError('http', message, opts)
  }
}
