import { afterEach, describe, expect, it, vi } from 'vitest'
import { VercelGatewayProvider, parseVercelGatewayModels } from '../providers/vercelGateway'
import { invalidateAllCatalogs } from '../providers/catalogCache'
// Rows captured from the live `GET https://ai-gateway.vercel.sh/v1/models`
// (2026-09-23), descriptions stripped.
import sampleCatalog from './fixtures/vercelGatewayModels.json'

afterEach(() => {
  invalidateAllCatalogs()
  vi.unstubAllGlobals()
})

function stubCatalogFetch(payload: unknown = sampleCatalog, status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (status !== 200) {
        return new Response('nope', { status, statusText: 'Denied' })
      }
      expect(String(url)).toBe('https://ai-gateway.vercel.sh/v1/models')
      expect(init?.method).toBe('GET')
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer vck-test')
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    })
  )
}

describe('parseVercelGatewayModels', () => {
  it('keeps text-out language models, sorted tools-first then by label', () => {
    const models = parseVercelGatewayModels(sampleCatalog)
    expect(models.map((m) => m.id)).toEqual([
      'anthropic/claude-sonnet-5',
      'alibaba/qwen-3-14b',
      'google/gemini-3-pro-image',
      'inference-net/schematron-v2-small'
    ])
  })

  it('drops embedding and image rows even when they output text', () => {
    const ids = parseVercelGatewayModels(sampleCatalog).map((m) => m.id)
    expect(ids).not.toContain('alibaba/qwen3-embedding-0.6b')
    expect(ids).not.toContain('bfl/flux-2-flex')
  })

  it('flags tools from supported_parameters and vision from modalities.input', () => {
    const models = parseVercelGatewayModels(sampleCatalog)
    expect(models.find((m) => m.id === 'anthropic/claude-sonnet-5')).toEqual({
      id: 'anthropic/claude-sonnet-5',
      label: 'Claude Sonnet 5',
      tools: true,
      vision: true
    })
    expect(models.find((m) => m.id === 'alibaba/qwen-3-14b')).toMatchObject({
      tools: true,
      vision: false
    })
    expect(models.find((m) => m.id === 'inference-net/schematron-v2-small')?.tools).toBe(false)
  })

  it('falls back to the id when name is missing, and returns [] for a malformed payload', () => {
    const [row] = parseVercelGatewayModels({
      data: [
        { id: 'lab/model', type: 'language', modalities: { input: ['text'], output: ['text'] } }
      ]
    })
    expect(row).toEqual({ id: 'lab/model', label: 'lab/model', tools: false, vision: false })
    expect(parseVercelGatewayModels(null)).toEqual([])
    expect(parseVercelGatewayModels({ data: 'nope' })).toEqual([])
  })
})

describe('VercelGatewayProvider', () => {
  const provider = (): VercelGatewayProvider =>
    new VercelGatewayProvider({ baseUrl: 'https://ai-gateway.vercel.sh/v1/', apiKey: 'vck-test' })

  it('targets /chat/completions on the v1 base with Bearer auth', () => {
    const p = provider()
    expect(p.id).toBe('vercel-gateway')
    expect(p.baseUrl()).toBe('https://ai-gateway.vercel.sh/v1')
    expect(p.chatPath).toBe('/chat/completions')
    expect(p.authHeaders()).toEqual({ Authorization: 'Bearer vck-test' })
  })

  it('lists models and probes tools from one cached catalog fetch', async () => {
    stubCatalogFetch()
    const p = provider()
    expect((await p.listModels()).map((m) => m.id)).toContain('anthropic/claude-sonnet-5')
    expect(await p.probeModel('anthropic/claude-sonnet-5')).toEqual({ tools: true })
    expect(await p.probeModel('inference-net/schematron-v2-small')).toEqual({ tools: false })
    expect(await p.probeModel('unknown/model')).toEqual({ tools: false })
    expect(fetch).toHaveBeenCalledTimes(1)
    p.invalidateCatalog()
    await p.listModels()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('surfaces a catalog HTTP error', async () => {
    stubCatalogFetch(undefined, 401)
    await expect(provider().listModels()).rejects.toThrow(/HTTP 401/)
  })
})
