import { describe, expect, it } from 'vitest'
import { resolveCapabilities } from '../capabilities'
import type { HttpProvider } from '../providers/types'

function fakeProvider(tools: boolean, probe?: () => Promise<{ tools: boolean }>): HttpProvider {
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
