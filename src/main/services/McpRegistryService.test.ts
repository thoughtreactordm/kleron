import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpRegistryService } from './McpRegistryService'

const VALID_RESPONSE = {
  servers: [],
  metadata: { count: 0, nextCursor: 'next-page' }
}

describe('McpRegistryService', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('requests latest server versions with search and pagination options', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(VALID_RESPONSE))
    vi.stubGlobal('fetch', fetchMock)

    const result = await new McpRegistryService().search({
      search: ' filesystem ',
      cursor: 'page-2',
      limit: 500
    })

    expect(result).toEqual(VALID_RESPONSE)
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.origin).toBe('https://registry.modelcontextprotocol.io')
    expect(url.pathname).toBe('/v0/servers')
    expect(url.searchParams.get('search')).toBe('filesystem')
    expect(url.searchParams.get('cursor')).toBe('page-2')
    expect(url.searchParams.get('limit')).toBe('100')
    expect(url.searchParams.get('version')).toBe('latest')
  })

  it('reports upstream HTTP failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 503 }))
    )

    await expect(new McpRegistryService().search()).rejects.toThrow('MCP Registry returned 503')
  })

  it('rejects unexpected response payloads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ servers: 'invalid' }))
    )

    await expect(new McpRegistryService().search()).rejects.toThrow(
      'MCP Registry returned an unexpected response'
    )
  })
})

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  })
}
