// providers/vercelGateway.ts — Vercel AI Gateway adapter on the shared
// OpenAI-compat chat path. Base URL already includes `/v1`, so chat is
// `/chat/completions`. Auth is a Bearer AI Gateway API key. Catalog + tool
// probe both come from `GET /models`, which returns far more than the bare
// OpenAI shape: `type` (language/image/embedding/…), `modalities`, and
// `supported_parameters` (∋ `"tools"`).

import { OpenAiCompatProvider } from './openaiCompat'
import { createCatalogCache } from './catalogCache'
import type { ModelInfo } from './types'
import type { ModelCapabilities } from '../capabilities'

export interface VercelGatewayProviderConfig {
  baseUrl: string
  apiKey: string
}

const catalog = createCatalogCache()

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
    const models = await this.listModels()
    const hit = models.find((m) => m.id === model)
    return { tools: hit?.tools === true }
  }

  listModels(): Promise<ModelInfo[]> {
    return catalog.load(this, () => fetchVercelGatewayCatalog(this.baseUrl(), this.authHeaders()))
  }

  invalidateCatalog(): void {
    catalog.invalidate()
  }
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

  return { id, label, tools, vision }
}
