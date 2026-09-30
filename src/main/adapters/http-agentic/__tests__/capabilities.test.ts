import { describe, expect, it } from 'vitest'
import { resolveCapabilities, resolveModelCapabilities } from '../capabilities'
import { OpenRouterProvider } from '../providers/openrouter'
import type { HttpProvider } from '../providers/types'

function fakeProvider(
  tools: boolean,
  probe?: () => Promise<{ tools: boolean; vision?: boolean; contextLength?: number }>
): HttpProvider {
  return {
    id: 'ollama',
    chatPath: '/api/chat',
    baseUrl: () => 'http://x',
    authHeaders: () => ({}),
    buildBody: () => ({}),
    parseStreamChunk: () => ({}),
    probeModel: probe ?? (async () => ({ tools })),
    listModels: async () => []
  } as HttpProvider
}

describe('resolveCapabilities', () => {
  it('flips planFlow none→emulated (and taskSource/markerFallback) for a tool-capable model', async () => {
    const caps = await resolveCapabilities(fakeProvider(true), 'ollama', 'qwen-tools')
    expect(caps.planFlow).toBe('emulated')
    expect(caps.taskSource).toBe('mcp')
    expect(caps.usesMarkerFallback).toBe(false)
  })

  it('flips the OpenRouter floor the same way for a tool-capable catalog hit', async () => {
    const caps = await resolveCapabilities(fakeProvider(true), 'openrouter', 'openai/gpt-4o')
    expect(caps.planFlow).toBe('emulated')
    expect(caps.taskSource).toBe('mcp')
    expect(caps.usesMarkerFallback).toBe(false)
  })

  it('records visionInput for a tool-capable vision model', async () => {
    const provider = fakeProvider(true, async () => ({ tools: true, vision: true }))
    const caps = await resolveCapabilities(provider, 'openrouter', 'openai/gpt-4o')
    expect(caps.visionInput).toBe(true)
    expect((await resolveCapabilities(fakeProvider(true), 'ollama', 'qwen')).visionInput).toBe(
      undefined
    )
  })

  it('ignores vision on a tool-less model (no tool results to carry images)', async () => {
    const provider = fakeProvider(false, async () => ({ tools: false, vision: true }))
    const caps = await resolveCapabilities(provider, 'ollama', 'llava')
    expect(caps.visionInput).toBe(undefined)
  })

  it('keeps the static floor for a tool-less model', async () => {
    const caps = await resolveCapabilities(fakeProvider(false), 'ollama', 'tiny-notools')
    expect(caps.planFlow).toBe('none')
    expect(caps.usesMarkerFallback).toBe(true)
  })

  it('falls back to the floor when the probe throws', async () => {
    const provider = fakeProvider(true, async () => {
      throw new Error('show failed')
    })
    const caps = await resolveCapabilities(provider, 'ollama', 'err-model')
    expect(caps.planFlow).toBe('none')
  })
})

describe('resolveModelCapabilities', () => {
  it('returns contextLength when the probe supplies it', async () => {
    const provider = fakeProvider(true, async () => ({ tools: true, contextLength: 128000 }))
    const res = await resolveModelCapabilities(provider, 'openrouter', 'openai/gpt-4o')
    expect(res.capabilities.planFlow).toBe('emulated')
    expect(res.contextLength).toBe(128000)
  })

  it('leaves contextLength undefined when probe fails', async () => {
    const provider = fakeProvider(true, async () => {
      throw new Error('show failed')
    })
    const res = await resolveModelCapabilities(provider, 'openrouter', 'err-model')
    expect(res.capabilities.planFlow).toBe('none')
    expect(res.contextLength).toBeUndefined()
  })
})

describe('OpenRouterProvider.probeModel', () => {
  it('returns the catalog contextLength for a known model', async () => {
    const provider = new OpenRouterProvider({ baseUrl: 'http://x', apiKey: 'k' })
    provider.listModels = async () => [
      { id: 'openai/gpt-4o', label: 'GPT-4o', tools: true, vision: true, contextLength: 128000 }
    ]
    const probe = await provider.probeModel('openai/gpt-4o')
    expect(probe).toEqual({ tools: true, vision: true, contextLength: 128000 })
  })

  it('omits non-positive or missing contextLength', async () => {
    const provider = new OpenRouterProvider({ baseUrl: 'http://x', apiKey: 'k' })
    provider.listModels = async () => [
      { id: 'zero-ctx', label: 'Zero', tools: true, contextLength: 0 },
      { id: 'no-ctx', label: 'None', tools: true }
    ]
    expect(await provider.probeModel('zero-ctx')).toEqual({ tools: true, vision: false })
    expect(await provider.probeModel('no-ctx')).toEqual({ tools: true, vision: false })
  })
})
