// providers/openrouter.ts — OpenRouter adapter on the shared OpenAI-compat
// chat path. Base URL already includes `/api/v1`, so chat is `/chat/completions`
// (not `/v1/chat/completions`). Auth is Bearer; optional HTTP-Referer / X-Title
// are ranking headers OpenRouter documents, not body fields. Catalog + tool
// probe both come from `GET /models` (`supported_parameters` ∋ `"tools"`).
// See [[kra-runtime-design]] Q1/Q3/Q7 and card 9.

import { OpenAiCompatProvider } from './openaiCompat'
import type { ModelInfo } from './types'
import type { ModelCapabilities } from '../capabilities'
import type { OpenRouterModelInfo } from '../../../../shared/openrouter'

export interface OpenRouterProviderConfig {
  baseUrl: string
  apiKey: string
  referer?: string
  title?: string
}

const CATALOG_TTL_MS = 5 * 60 * 1000

interface CatalogCache {
  cacheKey: string
  models: OpenRouterModelInfo[]
  fetchedAt: number
}

let catalog: CatalogCache | null = null
let inflight: { cacheKey: string; promise: Promise<OpenRouterModelInfo[]> } | null = null

/** Drop the in-memory catalog so the next probe/list hits the network. */
export function invalidateOpenRouterCatalog(): void {
  catalog = null
  inflight = null
}

export class OpenRouterProvider extends OpenAiCompatProvider {
  constructor(config: OpenRouterProviderConfig) {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.apiKey}`
    }
    const referer = config.referer?.trim()
    const title = config.title?.trim()
    if (referer) headers['HTTP-Referer'] = referer
    if (title) headers['X-Title'] = title
    super({
      id: 'openrouter',
      baseUrl: config.baseUrl,
      chatPath: '/chat/completions',
      authHeaders: headers
    })
  }

  async probeModel(model: string): Promise<ModelCapabilities> {
    const models = await this.loadCatalog()
    const hit = models.find((m) => m.id === model)
    return { tools: hit?.tools === true }
  }

  async listModels(): Promise<ModelInfo[]> {
    const models = await this.loadCatalog()
    return models.map((m) => ({
      id: m.id,
      label: m.label,
      tools: m.tools,
      vision: m.vision
    }))
  }

  /** Full catalog (tools/vision) used by the picker IPC. */
  async listOpenRouterModels(force = false): Promise<OpenRouterModelInfo[]> {
    return this.loadCatalog(force)
  }

  private loadCatalog(force = false): Promise<OpenRouterModelInfo[]> {
    const cacheKey = `${this.baseUrl()}|${this.authHeaders().Authorization ?? ''}`
    const now = Date.now()
    if (
      !force &&
      catalog &&
      catalog.cacheKey === cacheKey &&
      now - catalog.fetchedAt < CATALOG_TTL_MS
    ) {
      return Promise.resolve(catalog.models)
    }
    if (!force && inflight && inflight.cacheKey === cacheKey) return inflight.promise

    const promise = fetchOpenRouterCatalog(this.baseUrl(), this.authHeaders())
      .then((models) => {
        catalog = { cacheKey, models, fetchedAt: Date.now() }
        inflight = null
        return models
      })
      .catch((err) => {
        inflight = null
        throw err
      })
    inflight = { cacheKey, promise }
    return promise
  }
}

async function fetchOpenRouterCatalog(
  baseUrl: string,
  headers: Record<string, string>
): Promise<OpenRouterModelInfo[]> {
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

export function parseOpenRouterModels(payload: unknown): OpenRouterModelInfo[] {
  const data =
    payload && typeof payload === 'object' && 'data' in payload
      ? (payload as { data: unknown }).data
      : payload
  if (!Array.isArray(data)) return []

  const out: OpenRouterModelInfo[] = []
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

function parseOpenRouterModelRow(row: unknown): OpenRouterModelInfo | null {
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

  return { id, label, tools, vision }
}
