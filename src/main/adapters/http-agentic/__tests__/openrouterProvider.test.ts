import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenRouterProvider, parseOpenRouterModels } from '../providers/openrouter'
import { invalidateAllCatalogs } from '../providers/catalogCache'

afterEach(() => {
  invalidateAllCatalogs()
  vi.unstubAllGlobals()
})

const sampleCatalog = {
  data: [
    {
      id: 'openai/gpt-4o',
      name: 'OpenAI: GPT-4o',
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
      supported_parameters: ['tools', 'temperature'],
      context_length: 128000,
      pricing: { prompt: '0.0000025', completion: '0.00001' }
    },
    {
      id: 'meta-llama/llama-3.2-3b-instruct',
      name: 'Meta: Llama 3.2 3B Instruct',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      supported_parameters: ['temperature']
    },
    {
      id: 'openai/text-embedding-3-small',
      name: 'OpenAI: Text Embedding 3 Small',
      architecture: { input_modalities: ['text'], output_modalities: ['embeddings'] },
      supported_parameters: []
    }
  ]
}

function stubCatalogFetch(payload: unknown = sampleCatalog, status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (status !== 200) {
        return new Response('nope', { status, statusText: 'Denied' })
      }
      expect(String(url)).toBe('https://openrouter.ai/api/v1/models')
      expect(init?.method).toBe('GET')
      const headers = new Headers(init?.headers)
      expect(headers.get('Authorization')).toBe('Bearer sk-test')
      expect(headers.get('HTTP-Referer')).toBe('https://kleron.app')
      expect(headers.get('X-Title')).toBe('Kleron')
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    })
  )
}

describe('parseOpenRouterModels', () => {
  it('keeps text models, flags tools/vision, and drops embeddings', () => {
    const models = parseOpenRouterModels(sampleCatalog)
    expect(models.map((m) => m.id)).toEqual(['openai/gpt-4o', 'meta-llama/llama-3.2-3b-instruct'])
    expect(models.find((m) => m.id === 'openai/gpt-4o')).toEqual({
      id: 'openai/gpt-4o',
      label: 'OpenAI: GPT-4o',
      tools: true,
      vision: true,
      contextLength: 128000,
      pricing: { promptPerM: 2.5, completionPerM: 10 }
    })
    expect(models.find((m) => m.id === 'meta-llama/llama-3.2-3b-instruct')?.tools).toBe(false)
  })

  it('leaves contextLength/pricing undefined when absent or unusable', () => {
    const [bare] = parseOpenRouterModels({ data: [{ id: 'lab/bare' }] })
    expect(bare.contextLength).toBeUndefined()
    expect(bare.pricing).toBeUndefined()
    // `-1` is OpenRouter's variable-price sentinel (openrouter/auto); a half price is unknown.
    const [auto, half, free] = parseOpenRouterModels({
      data: [
        { id: 'a/auto', context_length: 0, pricing: { prompt: '-1', completion: '-1' } },
        { id: 'b/half', pricing: { prompt: '0.000001' } },
        { id: 'c/free', context_length: '32768', pricing: { prompt: '0', completion: '0' } }
      ]
    })
    expect(auto.contextLength).toBeUndefined()
    expect(auto.pricing).toBeUndefined()
    expect(half.pricing).toBeUndefined()
    expect(free.contextLength).toBe(32768)
    expect(free.pricing).toEqual({ promptPerM: 0, completionPerM: 0 })
  })

  it('keeps cache rates only when the catalog lists them', () => {
    const [cached, plain] = parseOpenRouterModels({
      data: [
        {
          id: 'a/cached',
          pricing: {
            prompt: '0.000003',
            completion: '0.000015',
            input_cache_read: '0.0000003',
            input_cache_write: '0.00000375'
          }
        },
        {
          id: 'b/plain',
          pricing: { prompt: '0.000001', completion: '0.000002', input_cache_read: '-1' }
        }
      ]
    })
    expect(cached.pricing).toEqual({
      promptPerM: 3,
      completionPerM: 15,
      cacheReadPerM: 0.3,
      cacheWritePerM: 3.75
    })
    expect(plain.pricing).toEqual({ promptPerM: 1, completionPerM: 2 })
  })

  it('returns [] for a malformed payload', () => {
    expect(parseOpenRouterModels(null)).toEqual([])
    expect(parseOpenRouterModels({ data: 'nope' })).toEqual([])
  })
})

describe('OpenRouterProvider', () => {
  const provider = (): OpenRouterProvider =>
    new OpenRouterProvider({
      baseUrl: 'https://openrouter.ai/api/v1/',
      apiKey: 'sk-test',
      referer: 'https://kleron.app',
      title: 'Kleron'
    })

  it('targets /chat/completions on the v1 base with Bearer + ranking headers', () => {
    const p = provider()
    expect(p.id).toBe('openrouter')
    expect(p.baseUrl()).toBe('https://openrouter.ai/api/v1')
    expect(p.chatPath).toBe('/chat/completions')
    expect(p.authHeaders()).toEqual({
      Authorization: 'Bearer sk-test',
      'HTTP-Referer': 'https://kleron.app',
      'X-Title': 'Kleron'
    })
  })

  it('omits empty ranking headers', () => {
    const p = new OpenRouterProvider({
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'sk-test',
      referer: '  ',
      title: ''
    })
    expect(p.authHeaders()).toEqual({ Authorization: 'Bearer sk-test' })
  })

  it('builds an OpenAI-compat streaming body', () => {
    const body = provider().buildBody({
      model: 'openai/gpt-4o',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }]
    }) as Record<string, unknown>
    expect(body.stream).toBe(true)
    expect(body.model).toBe('openai/gpt-4o')
    expect(body.tools).toHaveLength(1)
  })

  it('lists models and probes tools from the catalog', async () => {
    stubCatalogFetch()
    const p = provider()
    const listed = await p.listModels()
    expect(listed.map((m) => m.id)).toEqual(['openai/gpt-4o', 'meta-llama/llama-3.2-3b-instruct'])
    expect(await p.probeModel('openai/gpt-4o')).toEqual({
      tools: true,
      vision: true,
      contextLength: 128_000
    })
    expect(await p.probeModel('meta-llama/llama-3.2-3b-instruct')).toEqual({
      tools: false,
      vision: false
    })
    expect(await p.probeModel('unknown/model')).toEqual({ tools: false, vision: false })
    // catalog is cached — a second list does not re-fetch
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('refetches after invalidateCatalog and dedupes concurrent loads', async () => {
    stubCatalogFetch()
    const p = provider()
    await Promise.all([p.listModels(), p.listModels(), p.probeModel('openai/gpt-4o')])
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

describe('parseOpenRouterModels — reasoning efforts', () => {
  const row = (id: string, reasoning?: unknown): Record<string, unknown> => ({
    id,
    name: id,
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['tools'],
    ...(reasoning !== undefined && { reasoning })
  })
  const effortsOf = (reasoning?: unknown): unknown =>
    parseOpenRouterModels({ data: [row('m', reasoning)] })[0].efforts

  it('keeps the listed levels Kleron can send, leanest first', () => {
    expect(
      effortsOf({ supported_efforts: ['max', 'xhigh', 'high', 'medium', 'low', 'minimal', 'none'] })
    ).toEqual(['none', 'low', 'medium', 'high', 'xhigh', 'max'])
  })

  it('reads null supported_efforts as every level', () => {
    expect(effortsOf({ supported_efforts: null })).toEqual([
      'none',
      'low',
      'medium',
      'high',
      'xhigh',
      'max'
    ])
  })

  it('drops none for a mandatory reasoner', () => {
    expect(effortsOf({ mandatory: true, supported_efforts: ['high', 'low', 'none'] })).toEqual([
      'low',
      'high'
    ])
  })

  it('has no efforts for a toggle-only model, a non-reasoner, or only unknown levels', () => {
    expect(effortsOf({ mandatory: false, default_enabled: true })).toBeUndefined()
    expect(effortsOf()).toBeUndefined()
    expect(effortsOf({ supported_efforts: ['minimal'] })).toBeUndefined()
  })
})
