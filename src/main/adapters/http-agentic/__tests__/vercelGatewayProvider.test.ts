import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  VercelGatewayProvider,
  failedUpstreams,
  parseToolUpstreams,
  parseVercelGatewayModels
} from '../providers/vercelGateway'
import { ProviderHttpError } from '../providerErrors'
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
      vision: true,
      contextLength: 1000000,
      pricing: { promptPerM: 2, completionPerM: 10, cacheReadPerM: 0.2, cacheWritePerM: 2.5 },
      efforts: ['none', 'low', 'medium', 'high', 'xhigh']
    })
    expect(models.find((m) => m.id === 'alibaba/qwen-3-14b')).toMatchObject({
      tools: true,
      vision: false
    })
    expect(models.find((m) => m.id === 'inference-net/schematron-v2-small')?.tools).toBe(false)
  })

  it('maps context_window and per-token input/output pricing to per-M units', () => {
    const models = parseVercelGatewayModels(sampleCatalog)
    expect(models.find((m) => m.id === 'alibaba/qwen-3-14b')).toMatchObject({
      contextLength: 40960,
      pricing: { promptPerM: 0.12, completionPerM: 0.24 }
    })
    expect(models.find((m) => m.id === 'inference-net/schematron-v2-small')).toMatchObject({
      contextLength: 128000,
      pricing: { promptPerM: 0.05, completionPerM: 0.23 }
    })
  })

  it('falls back to the id when name is missing, and returns [] for a malformed payload', () => {
    const [row] = parseVercelGatewayModels({
      data: [
        { id: 'lab/model', type: 'language', modalities: { input: ['text'], output: ['text'] } }
      ]
    })
    expect(row).toEqual({ id: 'lab/model', label: 'lab/model', tools: false, vision: false })
    expect(row.contextLength).toBeUndefined()
    expect(row.pricing).toBeUndefined()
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
    expect(await p.probeModel('anthropic/claude-sonnet-5')).toEqual({
      tools: true,
      vision: true,
      contextLength: 1_000_000,
      efforts: ['none', 'low', 'medium', 'high', 'xhigh']
    })
    expect(await p.probeModel('inference-net/schematron-v2-small')).toEqual({
      tools: false,
      vision: false,
      contextLength: 128_000
    })
    expect(await p.probeModel('unknown/model')).toEqual({ tools: false, vision: false })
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

// Error body shape per the Gateway routing docs; the upstream that rejected
// tools is the failed providerAttempt.
function rejectionBody(failed: string): string {
  return JSON.stringify({
    error: { message: `Tool calling is not supported for model: x`, type: 'AI_APICallError' },
    providerMetadata: {
      gateway: {
        routing: {
          originalModelId: 'meta/llama-4-maverick',
          resolvedProvider: failed,
          modelAttempts: [
            {
              modelId: `${failed}:x`,
              success: false,
              providerAttempts: [{ provider: failed, success: false, error: 'Tool calling…' }]
            }
          ]
        }
      }
    }
  })
}

// Trimmed from the live `GET /v1/models/meta/llama-4-maverick/endpoints` (2026-09-23).
const MAVERICK_ENDPOINTS = {
  data: {
    id: 'meta/llama-4-maverick',
    endpoints: [
      { provider_name: 'bedrock', supported_parameters: ['max_tokens', 'tools', 'tool_choice'] },
      { provider_name: 'deepinfra', supported_parameters: ['max_tokens', 'tools', 'tool_choice'] },
      { provider_name: 'plain-host', supported_parameters: ['max_tokens'] }
    ]
  }
}

describe('Gateway tool rerouting helpers', () => {
  it('reads failed upstreams from providerAttempts', () => {
    expect(failedUpstreams(rejectionBody('deepinfra'))).toEqual(['deepinfra'])
  })

  it('falls back to resolvedProvider and tolerates non-JSON bodies', () => {
    const body = JSON.stringify({
      providerMetadata: { gateway: { routing: { resolvedProvider: 'deepinfra' } } }
    })
    expect(failedUpstreams(body)).toEqual(['deepinfra'])
    expect(failedUpstreams('Method Not Allowed')).toEqual([])
  })

  it('keeps only endpoints that advertise tools', () => {
    expect(parseToolUpstreams(MAVERICK_ENDPOINTS)).toEqual(['bedrock', 'deepinfra'])
    expect(parseToolUpstreams({ data: 'nope' })).toEqual([])
  })
})

describe('VercelGatewayProvider.recoverToolRejection', () => {
  const MODEL = 'meta/llama-4-maverick'
  const provider = (): VercelGatewayProvider =>
    new VercelGatewayProvider({ baseUrl: 'https://ai-gateway.vercel.sh/v1', apiKey: 'vck-test' })
  const req = {
    model: MODEL,
    messages: [],
    tools: [{ type: 'function' as const, function: { name: 't' } }]
  }

  function stubEndpoints(): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        expect(String(url)).toBe(`https://ai-gateway.vercel.sh/v1/models/${MODEL}/endpoints`)
        return new Response(JSON.stringify(MAVERICK_ENDPOINTS), { status: 200 })
      })
    )
  }

  it('pins tool requests to the remaining tool-capable upstreams', async () => {
    stubEndpoints()
    const p = provider()
    const err = new ProviderHttpError(405, 'vercel-gateway', rejectionBody('deepinfra'))
    expect(await p.recoverToolRejection(MODEL, err)).toBe(true)
    expect(p.buildBody(req)).toMatchObject({ providerOptions: { gateway: { only: ['bedrock'] } } })
    // Tool-less requests (marker mode) are left to the Gateway's own routing.
    expect(p.buildBody({ ...req, tools: [] })).not.toHaveProperty('providerOptions')
  })

  it('gives up once every tool-capable upstream has rejected', async () => {
    stubEndpoints()
    const p = provider()
    await p.recoverToolRejection(
      MODEL,
      new ProviderHttpError(405, 'vercel-gateway', rejectionBody('deepinfra'))
    )
    const second = new ProviderHttpError(405, 'vercel-gateway', rejectionBody('bedrock'))
    expect(await p.recoverToolRejection(MODEL, second)).toBe(false)
    expect(p.buildBody(req)).not.toHaveProperty('providerOptions')
  })

  it('cannot reroute when the error names no upstream', async () => {
    stubEndpoints()
    const err = new ProviderHttpError(
      405,
      'vercel-gateway',
      '{"error":{"message":"Tool calling is not supported"}}'
    )
    expect(await provider().recoverToolRejection(MODEL, err)).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('parseVercelGatewayModels — reasoning efforts', () => {
  const effortsOf = (reasoning_options?: unknown): unknown =>
    parseVercelGatewayModels({
      data: [
        {
          id: 'm',
          name: 'm',
          type: 'language',
          ...(reasoning_options !== undefined && { reasoning_options })
        }
      ]
    })[0].efforts

  it('reads the effort control values, leanest first', () => {
    expect(
      effortsOf([
        { type: 'toggle' },
        { type: 'effort', values: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] },
        { type: 'budget_tokens', min: 1024 }
      ])
    ).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })

  it('has no efforts without an effort control', () => {
    expect(effortsOf([{ type: 'toggle' }, { type: 'budget_tokens' }])).toBeUndefined()
    expect(effortsOf()).toBeUndefined()
    expect(effortsOf([{ type: 'effort', values: ['instant'] }])).toBeUndefined()
  })
})
