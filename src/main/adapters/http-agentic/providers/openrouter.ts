// providers/openrouter.ts — OpenRouter adapter on the shared OpenAI-compat
// chat path. Base URL already includes `/api/v1`, so chat is `/chat/completions`
// (not `/v1/chat/completions`). Auth is Bearer; optional HTTP-Referer / X-Title
// are ranking headers OpenRouter documents, not body fields. Catalog + tool
// probe both come from `GET /models` (`supported_parameters` ∋ `"tools"`).
// See [[kra-runtime-design]] Q1/Q3/Q7 and card 9.

import { OpenAiCompatProvider } from './openaiCompat'
import { createCatalogCache } from './catalogCache'
import {
  parseCatalogEfforts,
  parseContextLength,
  parsePricingPerM,
  probeFromCatalog
} from './catalogFields'
import { buildChatBody, type NormalizedRequest } from '../request'
import { EFFORT_ORDER } from '../../../../shared/agents/chatBounds'
import type { ReasoningEffort } from '../../../../shared/modelCapabilities'
import type { ModelInfo } from './types'
import type { ModelCapabilities } from '../capabilities'

export interface OpenRouterProviderConfig {
  baseUrl: string
  apiKey: string
  referer?: string
  title?: string
}

const catalog = createCatalogCache()

/** Bearer auth + the optional ranking headers. Shared with the Jev decision transport. */
export function openRouterAuthHeaders(config: OpenRouterProviderConfig): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`
  }
  const referer = config.referer?.trim()
  const title = config.title?.trim()
  if (referer) headers['HTTP-Referer'] = referer
  if (title) headers['X-Title'] = title
  return headers
}

export class OpenRouterProvider extends OpenAiCompatProvider {
  constructor(config: OpenRouterProviderConfig) {
    super({
      id: 'openrouter',
      baseUrl: config.baseUrl,
      chatPath: '/chat/completions',
      authHeaders: openRouterAuthHeaders(config)
    })
  }

  /** Opt into usage accounting so the terminal chunk carries `usage.cost` (USD). */
  buildBody(req: NormalizedRequest): unknown {
    return { ...buildChatBody(req), usage: { include: true } }
  }

  async probeModel(model: string): Promise<ModelCapabilities> {
    return probeFromCatalog(await this.listModels(), model)
  }

  listModels(): Promise<ModelInfo[]> {
    return catalog.load(this, () => fetchOpenRouterCatalog(this.baseUrl(), this.authHeaders()))
  }

  invalidateCatalog(): void {
    catalog.invalidate()
  }
}

async function fetchOpenRouterCatalog(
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
    throw new Error(`OpenRouter listModels failed: HTTP ${res.status} ${detail.slice(0, 200)}`)
  }
  const payload: unknown = await res.json()
  return parseOpenRouterModels(payload)
}

export function parseOpenRouterModels(payload: unknown): ModelInfo[] {
  const data =
    payload && typeof payload === 'object' && 'data' in payload
      ? (payload as { data: unknown }).data
      : payload
  if (!Array.isArray(data)) return []

  const out: ModelInfo[] = []
  for (const row of data) {
    const parsed = parseOpenRouterModelRow(row)
    if (parsed) out.push(parsed)
  }
  out.sort((a, b) => {
    if (a.tools !== b.tools) return a.tools ? -1 : 1
    return a.label.localeCompare(b.label)
  })
  return out
}

function parseOpenRouterModelRow(row: unknown): ModelInfo | null {
  if (!row || typeof row !== 'object') return null
  const rec = row as Record<string, unknown>
  const id = typeof rec.id === 'string' ? rec.id : ''
  if (!id) return null

  const architecture =
    rec.architecture && typeof rec.architecture === 'object'
      ? (rec.architecture as Record<string, unknown>)
      : undefined
  const outputs = architecture?.output_modalities
  if (Array.isArray(outputs) && !outputs.includes('text')) return null

  const inputs = architecture?.input_modalities
  const vision = Array.isArray(inputs) && inputs.includes('image')
  const supported = rec.supported_parameters
  const tools = Array.isArray(supported) && supported.includes('tools')
  const label = typeof rec.name === 'string' && rec.name.trim() ? rec.name : id
  const contextLength = parseContextLength(rec.context_length)
  const price =
    rec.pricing && typeof rec.pricing === 'object'
      ? (rec.pricing as Record<string, unknown>)
      : undefined
  const pricing =
    price &&
    parsePricingPerM(price.prompt, price.completion, {
      read: price.input_cache_read,
      write: price.input_cache_write
    })

  const efforts = parseOpenRouterEfforts(rec.reasoning)

  return { id, label, tools, vision, contextLength, pricing, ...(efforts && { efforts }) }
}

/**
 * Effort levels from a catalog row's `reasoning` object. `supported_efforts`
 * missing means the model has no effort control (a toggle or budget only);
 * `null` means it accepts every level. A `mandatory` reasoner rejects `none`.
 */
function parseOpenRouterEfforts(reasoning: unknown): ReasoningEffort[] | undefined {
  if (!reasoning || typeof reasoning !== 'object') return undefined
  const rec = reasoning as Record<string, unknown>
  if (!('supported_efforts' in rec)) return undefined
  const listed = rec.supported_efforts === null ? EFFORT_ORDER : rec.supported_efforts
  const efforts = parseCatalogEfforts(listed)
  if (rec.mandatory !== true) return efforts
  const kept = efforts?.filter((e) => e !== 'none')
  return kept?.length ? kept : undefined
}
