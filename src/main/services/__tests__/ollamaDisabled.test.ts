// Local models off: no fetch, no spawn, no probe from the Ollama services.
import { afterEach, describe, expect, it, vi } from 'vitest'

const settings = vi.hoisted(() => ({ enabled: false }))
const spawnMock = vi.hoisted(() => vi.fn())
const execFileMock = vi.hoisted(() => vi.fn())

vi.mock('../SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'ollama.enabled' ? settings.enabled : undefined)
  }
}))
vi.mock('../secretsHost', () => ({ getSecretsService: () => ({ get: () => '' }) }))
vi.mock('../../platform/process', () => ({ spawn: spawnMock, execFile: execFileMock }))
vi.mock('../../platform', () => ({ resolveLoginShellPATH: () => undefined }))
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic: vi.fn() }))
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic: vi.fn() }))

import { ollamaService, OllamaDisabledError } from '../OllamaService'
import { ollamaDetectService } from '../OllamaDetectService'
import { resolveProvider } from '../../adapters/http-agentic/providers/resolve'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  settings.enabled = false
})

describe('ollama disabled', () => {
  it('listModels rejects without touching the network', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ollamaService.listModels()).rejects.toBeInstanceOf(OllamaDisabledError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('generate never auto-starts the daemon', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ollamaService.generate('hi', 'm')).rejects.toBeInstanceOf(OllamaDisabledError)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it('detect reports disabled without probing', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ollamaDetectService.detect()).resolves.toEqual({
      installed: false,
      running: false,
      disabled: true
    })
    expect(execFileMock).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('listLoadedModels is empty and silent', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ollamaService.listLoadedModels()).resolves.toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('pull and delete are refused without touching the network', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ollamaService.pullModel('m', vi.fn())).rejects.toBeInstanceOf(OllamaDisabledError)
    await expect(ollamaService.deleteModel('m')).rejects.toBeInstanceOf(OllamaDisabledError)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it('probeModel reports no tools without touching the network', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(ollamaService.probeModel('never-probed')).resolves.toEqual({ tools: false })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('probeModel derives the per-head size when the model does not report it', async () => {
    settings.enabled = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          capabilities: ['completion'],
          model_info: {
            'general.architecture': 'granite',
            'granite.block_count': 40,
            'granite.attention.head_count': 32,
            'granite.attention.head_count_kv': 8,
            'granite.embedding_length': 2048
          }
        })
      )
    )
    await expect(ollamaService.probeModel('granite-head-size')).resolves.toMatchObject({
      kvHeads: 8,
      headDim: 64
    })
  })

  it('probeModel reads the size from the details when the model info has no count', async () => {
    settings.enabled = true
    const details = { family: 'granite', parameter_size: '3.8B' }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ capabilities: ['completion'], details, model_info: {} }))
    )
    const { parameterCount } = await ollamaService.probeModel('granite-no-count')
    expect(parameterCount).toBeCloseTo(3.8e9)
  })

  it('probeModel leaves out layers that share an earlier cache', async () => {
    settings.enabled = true
    const pattern = Array.from({ length: 42 }, (_, i) => i % 6 !== 5)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          capabilities: ['completion'],
          model_info: {
            'general.architecture': 'gemma4',
            'gemma4.block_count': 42,
            'gemma4.attention.head_count_kv': 2,
            'gemma4.attention.key_length': 512,
            'gemma4.attention.shared_kv_layers': 18,
            'gemma4.attention.sliding_window': 512,
            'gemma4.attention.sliding_window_pattern': pattern
          }
        })
      )
    )
    await expect(ollamaService.probeModel('gemma4-shared')).resolves.toMatchObject({
      kvLayers: 4,
      swaLayers: 20
    })
  })

  it('switching off while the daemon starts stops the request, and switching on again works', async () => {
    settings.enabled = true
    const fetchMock = vi.fn(async () => {
      throw new Error('ECONNREFUSED')
    })
    vi.stubGlobal('fetch', fetchMock)
    spawnMock.mockImplementation(() => ({
      unref: vi.fn(),
      once: (event: string, cb: () => void) => {
        if (event === 'spawn') {
          settings.enabled = false
          cb()
        }
      }
    }))
    await expect(ollamaService.generate('hi', 'm')).rejects.toBeInstanceOf(OllamaDisabledError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    settings.enabled = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ response: 'hello' }) }))
    )
    await expect(ollamaService.generate('hi', 'm')).resolves.toBe('hello')
  })
})

describe('chats and delegates while disabled', () => {
  it('no provider is handed out', () => {
    expect(() => resolveProvider('ollama')).toThrow(OllamaDisabledError)
  })

  it('a session opened before the switch is refused its next request', () => {
    settings.enabled = true
    const provider = resolveProvider('ollama')
    const request = { model: 'm', messages: [{ role: 'user' as const, content: 'hi' }] }
    expect(() => provider.buildBody(request)).not.toThrow()
    settings.enabled = false
    expect(() => provider.buildBody(request)).toThrow(OllamaDisabledError)
  })

  it('forgets listed models, so nothing advertises them', async () => {
    settings.enabled = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ models: [{ name: 'm' }] }) }))
    )
    await ollamaService.listModels()
    expect(ollamaService.cachedModelNames()).toEqual(['m'])
    settings.enabled = false
    expect(ollamaService.cachedModelNames()).toEqual([])
  })
})

describe('ollama enabled', () => {
  it('listModels is passive: a refused connection never spawns the daemon', async () => {
    settings.enabled = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('fetch failed ECONNREFUSED')
      })
    )
    await expect(ollamaService.listModels()).rejects.toThrow(/ECONNREFUSED/)
    expect(spawnMock).not.toHaveBeenCalled()
  })
})
