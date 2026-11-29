// providers/vercelGateway.ts — Vercel AI Gateway adapter on the shared
// OpenAI-compat chat path. Base URL already includes `/v1`, so chat is
// `/chat/completions`. Auth is a Bearer AI Gateway API key. Catalog + tool
// probe both come from `GET /models`, which returns far more than the bare
// OpenAI shape: `type` (language/image/embedding/…), `modalities`, and
// `supported_parameters` (∋ `"tools"`).
//
// Tool rerouting: the catalog's `tools` flag is the union over a model's
// upstreams, and an upstream can still reject `tools[]` (DeepInfra's Llama 4
// Maverick returns 405 "Tool calling is not supported"). On that rejection we
// read the failed upstream from the error's `providerMetadata.gateway.routing`,
// then pin the model to the remaining tool-capable upstreams from
// `GET /models/{id}/endpoints` via `providerOptions.gateway.only`.

import { OpenAiCompatProvider } from './openaiCompat'
import { createCatalogCache } from './catalogCache'
import {
  parseCatalogEfforts,
  parseContextLength,
  parsePricingPerM,
  probeFromCatalog
} from './catalogFields'
import { buildChatBody, type NormalizedRequest } from '../request'
import type { ModelInfo } from './types'
import type { ModelCapabilities } from '../capabilities'
import type { ProviderHttpError } from '../providerErrors'

export interface VercelGatewayProviderConfig {
  baseUrl: string
  apiKey: string
}

const catalog = createCatalogCache()

/** Per model: upstreams that rejected native tools (accumulates across reroutes). */
const toolRejectedUpstreams = new Map<string, Set<string>>()
/** Per model: upstreams to pin tool-bearing requests to (`providerOptions.gateway.only`). */
const toolUpstreamPins = new Map<string, string[]>()

export class VercelGatewayProvider extends OpenAiCompatProvider {
  constructor(config: VercelGatewayProviderConfig) {
    super({
      id: 'vercel-gateway',
      baseUrl: config.baseUrl,
      chatPath: '/chat/completions',
      authHeaders: { Authorization: `Bearer ${config.apiKey}` }
    })
  }

  async probeModel(model: string): Promise<ModelCapabilities> {
    return probeFromCatalog(await this.listModels(), model)
  }

  listModels(): Promise<ModelInfo[]> {
    return catalog.load(this, () => fetchVercelGatewayCatalog(this.baseUrl(), this.authHeaders()))
  }

  invalidateCatalog(): void {
    catalog.invalidate()
    toolRejectedUpstreams.clear()
    toolUpstreamPins.clear()
  }

  buildBody(req: NormalizedRequest): unknown {
    const body = buildChatBody(req)
    const pin = req.tools?.length ? toolUpstreamPins.get(req.model) : undefined
    if (pin) body.providerOptions = { gateway: { only: pin } }
    return body
  }

  async recoverToolRejection(model: string, err: ProviderHttpError): Promise<boolean> {
    const failed = failedUpstreams(err.detail)
    if (failed.length === 0) return false
    const rejected = toolRejectedUpstreams.get(model) ?? new Set<string>()
    for (const upstream of failed) rejected.add(upstream)
    toolRejectedUpstreams.set(model, rejected)

    let candidates: string[]
    try {
      candidates = (await fetchToolUpstreams(this.baseUrl(), this.authHeaders(), model)).filter(
        (upstream) => !rejected.has(upstream)
      )
    } catch {
      // the upstream lookup failed (offline, gateway error): no recovery; the original rejection stands
      return false
    }
    if (candidates.length === 0) {
      toolUpstreamPins.delete(model)
      return false
    }
    toolUpstreamPins.set(model, candidates)
    return true
  }
}

/**
 * Upstream slugs that failed in a Gateway error body, from
 * `providerMetadata.gateway.routing.modelAttempts[].providerAttempts[]`
 * (`success: false`), falling back to `finalProvider` / `resolvedProvider`.
 */
export function failedUpstreams(detail: string): string[] {
  let routing: Record<string, unknown> | undefined
  try {
    const parsed = JSON.parse(detail) as {
      providerMetadata?: { gateway?: { routing?: Record<string, unknown> } }
    }
    routing = parsed.providerMetadata?.gateway?.routing
  } catch {
    // the error body isn't JSON (a plain-text or HTML error): no upstream attempts to read
    return []
  }
  if (!routing) return []

  const out = new Set<string>()
  const modelAttempts = Array.isArray(routing.modelAttempts) ? routing.modelAttempts : []
  for (const attempt of modelAttempts as Array<{ providerAttempts?: unknown }>) {
    const providerAttempts = Array.isArray(attempt?.providerAttempts)
      ? attempt.providerAttempts
      : []
    for (const pa of providerAttempts as Array<{ provider?: unknown; success?: unknown }>) {
      if (pa?.success === false && typeof pa.provider === 'string') out.add(pa.provider)
    }
  }
  if (out.size === 0) {
    const fallback = routing.finalProvider ?? routing.resolvedProvider
    if (typeof fallback === 'string' && fallback) out.add(fallback)
  }
  return [...out]
}

/** Upstream slugs whose endpoint advertises `tools`, from `GET /models/{id}/endpoints`. */
async function fetchToolUpstreams(
  baseUrl: string,
  headers: Record<string, string>,
  model: string
): Promise<string[]> {
  const res = await fetch(`${baseUrl}/models/${model}/endpoints`, {
    method: 'GET',
    headers: { Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(15_000)
  })
  if (!res.ok) throw new Error(`Vercel AI Gateway endpoints failed: HTTP ${res.status}`)
  return parseToolUpstreams(await res.json())
}

export function parseToolUpstreams(payload: unknown): string[] {
  const data =
    payload && typeof payload === 'object' && 'data' in payload
      ? (payload as { data: unknown }).data
      : undefined
  const endpoints =
    data && typeof data === 'object' && Array.isArray((data as { endpoints?: unknown }).endpoints)
      ? ((data as { endpoints: unknown[] }).endpoints as Array<Record<string, unknown>>)
      : []
  const out: string[] = []
  for (const ep of endpoints) {
    const name = ep?.provider_name
    const params = ep?.supported_parameters
    if (typeof name === 'string' && Array.isArray(params) && params.includes('tools')) {
      if (!out.includes(name)) out.push(name)
    }
  }
  return out
}

async function fetchVercelGatewayCatalog(
  baseUrl: string,
  headers: Record<string, string>
): Promise<ModelInfo[]> {
  const res = await fetch(`${baseUrl}/models`, {
    method: 'GET',
    headers: { Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(30_000)
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => res.statusText)
    throw new Error(
      `Vercel AI Gateway listModels failed: HTTP ${res.status} ${detail.slice(0, 200)}`
    )
  }
  const payload: unknown = await res.json()
  return parseVercelGatewayModels(payload)
}

export function parseVercelGatewayModels(payload: unknown): ModelInfo[] {
  const data =
    payload && typeof payload === 'object' && 'data' in payload
      ? (payload as { data: unknown }).data
      : payload
  if (!Array.isArray(data)) return []

  const out: ModelInfo[] = []
  for (const row of data) {
    const parsed = parseVercelGatewayModelRow(row)
    if (parsed) out.push(parsed)
  }
  out.sort((a, b) => {
    if (a.tools !== b.tools) return a.tools ? -1 : 1
    return a.label.localeCompare(b.label)
  })
  return out
}

function parseVercelGatewayModelRow(row: unknown): ModelInfo | null {
  if (!row || typeof row !== 'object') return null
  const rec = row as Record<string, unknown>
  const id = typeof rec.id === 'string' ? rec.id : ''
  if (!id || rec.type !== 'language') return null

  const modalities =
    rec.modalities && typeof rec.modalities === 'object'
      ? (rec.modalities as Record<string, unknown>)
      : undefined
  const outputs = modalities?.output
  if (Array.isArray(outputs) && !outputs.includes('text')) return null

  const inputs = modalities?.input
  const vision = Array.isArray(inputs) && inputs.includes('image')
  const supported = rec.supported_parameters
  const tools = Array.isArray(supported) && supported.includes('tools')
  const label = typeof rec.name === 'string' && rec.name.trim() ? rec.name : id
  const contextLength = parseContextLength(rec.context_window)
  const price =
    rec.pricing && typeof rec.pricing === 'object'
      ? (rec.pricing as Record<string, unknown>)
      : undefined
  const pricing =
    price &&
    parsePricingPerM(price.input, price.output, {
      read: price.input_cache_read,
      write: price.input_cache_write
    })

  const efforts = parseCatalogEfforts(effortValues(rec.reasoning_options))

  return { id, label, tools, vision, contextLength, pricing, ...(efforts && { efforts }) }
}

/**
 * The `values` of a catalog row's `effort` reasoning control. A model with only
 * a `toggle` or `budget_tokens` control (or no `reasoning_options`) has none.
 */
function effortValues(options: unknown): unknown {
  if (!Array.isArray(options)) return undefined
  const effort = options.find(
    (o): o is { values?: unknown } =>
      !!o && typeof o === 'object' && (o as { type?: unknown }).type === 'effort'
  )
  return effort?.values
}
