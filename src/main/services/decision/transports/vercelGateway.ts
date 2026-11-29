// transports/vercelGateway.ts — Jev via Vercel AI Gateway's AI SDK v4
// evaluation-model route (verified live in WS23-1): `POST
// {host}/v4/ai/evaluation-model`, model in the `ai-model-id` header, body
// `{ state, questions }`. Differences from the native shape:
//   - yes/no is `boolean` (answers `{ probability }`)
//   - confidence lives in `providerMetadata.typesafe.confidence[questionId]`
//   - cost is `providerMetadata.gateway.cost` / `marketCost` as strings
// Oversize state surfaces as a 503 indistinguishable from an outage; the
// service's client-side token budget keeps that from reaching the wire.

import type { VercelGatewayProviderConfig } from '../../../adapters/http-agentic/providers/vercelGateway'
import {
  DecisionError,
  type DecisionTransport,
  type TransportRequest,
  type TransportResponse
} from '../types'
import { transportModelId } from './modelIds'
import { normalizeNativeAnswers, serializeNativeQuestions } from './native'

export interface VercelGatewayTransportOptions {
  /** Same resolution as the Vercel AI Gateway brand; `apiKey` is '' when unset. */
  getConfig: () => VercelGatewayProviderConfig
  fetch?: typeof fetch
}

export class VercelGatewayTransport implements DecisionTransport {
  readonly id = 'vercel-gateway' as const
  private readonly getConfig: () => VercelGatewayProviderConfig
  private readonly fetchImpl: typeof fetch

  constructor(opts: VercelGatewayTransportOptions) {
    this.getConfig = opts.getConfig
    this.fetchImpl = opts.fetch ?? fetch
  }

  isConfigured(): boolean {
    return this.getConfig().apiKey.length > 0
  }

  async decide(req: TransportRequest): Promise<TransportResponse> {
    const config = this.getConfig()
    if (!config.apiKey)
      throw new DecisionError('auth', 'Vercel AI Gateway API key is not configured', {
        transport: this.id
      })

    const model = transportModelId(this.id, req.model)
    const res = await this.fetchImpl(`${new URL(config.baseUrl).origin}/v4/ai/evaluation-model`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
        'ai-gateway-protocol-version': '0.0.1',
        'ai-gateway-auth-method': 'api-key',
        'ai-evaluation-model-specification-version': '4',
        'ai-model-id': model
      },
      body: JSON.stringify({ state: req.state, questions: serializeVercelQuestions(req) }),
      signal: req.signal
    })
    // non-JSON error page or empty body: no payload, errorFor classifies by status alone
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null

    if (!res.ok) throw this.errorFor(res.status, body)

    const meta = (body?.providerMetadata ?? {}) as {
      typesafe?: { confidence?: Record<string, unknown> }
      gateway?: { cost?: unknown; marketCost?: unknown }
    }
    const usage = vercelUsage(body?.usage)
    const costUsd = vercelCost(meta.gateway)
    return {
      answers: normalizeNativeAnswers(
        req.questions,
        withConfidence(body?.answers, meta.typesafe?.confidence)
      ),
      model: typeof body?.model === 'string' ? body.model : model,
      ...(usage ? { usage } : {}),
      ...(costUsd !== undefined ? { costUsd } : {})
    }
  }

  private errorFor(status: number, body: Record<string, unknown> | null): DecisionError {
    const error = (body?.error ?? {}) as { message?: string; type?: string }
    const message = `Vercel AI Gateway ${status}: ${error.message ?? error.type ?? 'request failed'}`
    const opts = { transport: this.id, status }
    if (status === 401 || status === 403 || error.type === 'authentication_error') {
      return new DecisionError('auth', message, opts)
    }
    return new DecisionError('http', message, opts)
  }
}

/** Native serialization with yes/no renamed `noul` → `boolean` (AI SDK v4). */
function serializeVercelQuestions(req: TransportRequest): Record<string, unknown> {
  const out = serializeNativeQuestions(req.questions)
  for (const [id, q] of Object.entries(out)) {
    const wire = q as Record<string, unknown>
    if (wire.type === 'noul') out[id] = { ...wire, type: 'boolean' }
  }
  return out
}

/** Lift `providerMetadata.typesafe.confidence[id]` onto each answer. */
function withConfidence(raw: unknown, confidence: Record<string, unknown> | undefined): unknown {
  if (!raw || typeof raw !== 'object' || !confidence) return raw
  const out: Record<string, unknown> = {}
  for (const [id, a] of Object.entries(raw as Record<string, unknown>)) {
    const c = confidence[id]
    out[id] = a && typeof a === 'object' && typeof c === 'number' ? { ...a, confidence: c } : a
  }
  return out
}

function vercelUsage(raw: unknown): { inputTokens: number; outputTokens: number } | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const u = raw as Record<string, unknown>
  if (typeof u.inputTokens !== 'number') return undefined
  return {
    inputTokens: u.inputTokens,
    outputTokens: typeof u.outputTokens === 'number' ? u.outputTokens : 0
  }
}

/** `cost` is what the account is billed; it read "0" in WS23-1, so fall back to `marketCost`. */
function vercelCost(
  gateway: { cost?: unknown; marketCost?: unknown } | undefined
): number | undefined {
  const cost = Number(gateway?.cost)
  if (Number.isFinite(cost) && cost > 0) return cost
  const market = Number(gateway?.marketCost)
  return Number.isFinite(market) && gateway?.marketCost !== undefined ? market : undefined
}
