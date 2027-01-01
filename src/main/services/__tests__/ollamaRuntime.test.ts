import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  overrides: {} as Record<string, unknown>,
  loaded: [] as { name: string; contextLength?: number }[]
}))
const DEFAULTS: Record<string, unknown> = {
  'agents.httpAgentic.temperature': 0.3,
  'ollama.numCtx': 16384
}

vi.mock('../SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key in h.overrides ? h.overrides[key] : DEFAULTS[key]),
    getOverrideKeys: () => Object.keys(h.overrides)
  }
}))
vi.mock('../OllamaService', () => ({
  ollamaService: {
    probeModel: async () => ({ tools: true }),
    listLoadedModels: async () => h.loaded
  }
}))

import { toOllamaWire } from '@shared/ollamaRuntime'
import {
  chatNumCtx,
  delegateNumCtx,
  ollamaChatTemperature,
  ollamaRuntimeFor
} from '../ollamaRuntime'

const sent = async (): Promise<number | undefined> =>
  toOllamaWire(await ollamaRuntimeFor('m:1b', 'chat', { temperature: ollamaChatTemperature() }))
    .options.temperature

beforeEach(() => {
  h.overrides = {}
  h.loaded = []
})

describe('ollama chat temperature', () => {
  it("leaves the model's own in place while the setting is untouched", async () => {
    expect(await sent()).toBeUndefined()
  })

  it('sends a value the user chose, even when it equals the default', async () => {
    h.overrides = { 'agents.httpAgentic.temperature': 0.3 }
    expect(await sent()).toBe(0.3)
  })

  it("lets the model's profile win", async () => {
    h.overrides = {
      'agents.httpAgentic.temperature': 0.9,
      'ollama.modelProfiles': { 'm:1b': { temperature: 0.5 } }
    }
    expect(await sent()).toBe(0.5)
    h.overrides['ollama.modelProfiles'] = { 'm:1b': { temperature: 'model' } }
    expect(await sent()).toBeUndefined()
  })
})

describe('ollama chat context', () => {
  it('uses the loaded context when it has at least the default room', async () => {
    expect(await chatNumCtx('m')).toBe(16384)
    h.loaded = [{ name: 'm:latest', contextLength: 32768 }]
    expect(await chatNumCtx('m')).toBe(32768)
    h.loaded = [{ name: 'm:latest', contextLength: 8192 }]
    expect(await chatNumCtx('m')).toBe(16384)
  })

  it('sends exactly the size the user set', async () => {
    h.overrides = { 'ollama.numCtx': 8192 }
    h.loaded = [{ name: 'm:latest', contextLength: 32768 }]
    expect(await chatNumCtx('m')).toBe(8192)
  })
})

describe('ollama delegate context', () => {
  it('follows the chat size until it has one of its own', () => {
    h.overrides = { 'ollama.numCtx': 32768, 'ollama.delegateNumCtx': 0 }
    expect(delegateNumCtx()).toBe(32768)
    h.overrides['ollama.delegateNumCtx'] = 8192
    expect(delegateNumCtx()).toBe(8192)
  })
})
