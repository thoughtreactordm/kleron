import type { McpRegistrySearchOptions, McpRegistrySearchResponse } from '@shared/mcpRegistry'

const REGISTRY_SERVERS_URL = 'https://registry.modelcontextprotocol.io/v0/servers'
const DEFAULT_LIMIT = 30

export class McpRegistryService {
  async search(options: McpRegistrySearchOptions = {}): Promise<McpRegistrySearchResponse> {
    const url = new URL(REGISTRY_SERVERS_URL)
    const search = options.search?.trim()
    const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), 100)

    url.searchParams.set('limit', String(limit))
    url.searchParams.set('version', 'latest')
    if (search) url.searchParams.set('search', search)
    if (options.cursor) url.searchParams.set('cursor', options.cursor)

    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15000)
    })

    if (!response.ok) {
      throw new Error(`MCP Registry returned ${response.status} ${response.statusText}`)
    }

    const data: unknown = await response.json()
    if (!isSearchResponse(data)) {
      throw new Error('MCP Registry returned an unexpected response')
    }

    return data
  }
}

function isSearchResponse(value: unknown): value is McpRegistrySearchResponse {
  if (!value || typeof value !== 'object') return false
  const response = value as Record<string, unknown>
  if (!Array.isArray(response.servers)) return false
  if (!response.metadata || typeof response.metadata !== 'object') return false

  const metadata = response.metadata as Record<string, unknown>
  return typeof metadata.count === 'number'
}

export const mcpRegistryService = new McpRegistryService()
