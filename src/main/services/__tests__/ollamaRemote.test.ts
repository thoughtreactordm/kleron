// Ollama on another machine: nothing local is started or probed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  baseUrl: 'http://homelab:11434',
  spawn: vi.fn(),
  execFile: vi.fn(),
  fetch: vi.fn()
}))

vi.mock('../SettingsService', () => ({
  settingsService: {
    get: (key: string) =>
      key === 'ollama.enabled' ? true : key === 'ollama.baseUrl' ? h.baseUrl : undefined
  }
}))
vi.mock('../secretsHost', () => ({ getSecretsService: () => ({ get: () => '' }) }))
vi.mock('../../platform/process', () => ({ spawn: h.spawn, execFile: h.execFile }))
vi.mock('../../platform', () => ({ resolveLoginShellPATH: () => undefined }))
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic: vi.fn() }))

import { ollamaErrorPayload } from '../../ipc/ollamaErrors'
import { ollamaDetectService } from '../OllamaDetectService'
import { OllamaUnreachableError, ollamaService } from '../OllamaService'

beforeEach(() => {
  h.baseUrl = 'http://homelab:11434'
  h.fetch.mockRejectedValue(new TypeError('fetch failed'))
  vi.stubGlobal('fetch', h.fetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('a remote Ollama server', () => {
  it('fails with its address and never starts a local server', async () => {
    const error = await ollamaService.showModel('m').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(OllamaUnreachableError)
    expect(ollamaErrorPayload(error)).toMatchObject({
      type: 'UNREACHABLE',
      message: expect.stringContaining('http://homelab:11434')
    })
    expect(h.fetch).toHaveBeenCalledTimes(1)
    expect(h.spawn).not.toHaveBeenCalled()
  })

  it('reports the version of the server, not of a local install', async () => {
    h.fetch.mockResolvedValue({ ok: true, json: async () => ({ version: '0.40.25' }) })
    await expect(ollamaDetectService.detect()).resolves.toEqual({
      installed: true,
      running: true,
      remote: true,
      version: '0.40.25'
    })
    expect(h.execFile).not.toHaveBeenCalled()
  })

  it('reports an unreachable server as not running', async () => {
    await expect(ollamaDetectService.detect()).resolves.toEqual({
      installed: true,
      running: false,
      remote: true
    })
  })
})

it.each(['http://127.0.0.1:11434', 'http://0.0.0.0:11434'])(
  'still starts Ollama at %s',
  async (url) => {
    h.baseUrl = url
    const child = {
      unref: vi.fn(),
      once: (event: string, cb: () => void): void => {
        if (event === 'spawn') cb()
      }
    }
    h.spawn.mockImplementation(() => {
      h.fetch.mockResolvedValue({ ok: true, json: async () => ({ capabilities: ['tools'] }) })
      return child
    })
    await expect(ollamaService.showModel('m')).resolves.toEqual({ capabilities: ['tools'] })
    expect(h.spawn).toHaveBeenCalledWith('ollama', ['serve'], expect.anything())
  }
)
