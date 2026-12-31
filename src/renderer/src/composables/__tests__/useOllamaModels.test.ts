import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const state = { enabled: false }
  return {
    state,
    listMock: vi.fn(),
    detectMock: vi.fn(),
    pullMock: vi.fn()
  }
})

vi.mock('@renderer/stores/settings', () => ({
  useSettingsStore: () => ({
    get: (key: string): unknown => (key === 'ollama.enabled' ? h.state.enabled : undefined)
  })
}))

vi.mock('@renderer/utils/notifyError', () => ({
  notifyError: vi.fn()
}))

describe('useOllamaModels', () => {
  beforeEach(async (): Promise<void> => {
    vi.resetModules()
    h.state.enabled = false
    h.listMock.mockReset()
    h.detectMock.mockReset()
    h.pullMock.mockReset()
    h.listMock.mockResolvedValue({
      ok: true,
      result: [
        { name: 'b:1b', size: 1, modified_at: '' },
        { name: 'a:1b', size: 1, modified_at: '' }
      ]
    })
    const api = {
      ollamaListModels: h.listMock,
      ollamaDetect: h.detectMock,
      ollamaPull: h.pullMock,
      onOllamaPullProgress: (): (() => void) => (): void => undefined
    }
    vi.stubGlobal('window', { api })
  })

  afterEach((): void => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('lists nothing on import and call', async (): Promise<void> => {
    const { useOllamaModels } = await import('../useOllamaModels')
    useOllamaModels()
    expect(h.listMock).not.toHaveBeenCalled()
    expect(h.detectMock).not.toHaveBeenCalled()
  })

  it('stays silent while disabled', async (): Promise<void> => {
    h.state.enabled = false
    const { useOllamaModels } = await import('../useOllamaModels')
    const models = useOllamaModels()
    await models.ensureModelsLoaded()
    await models.listInstalled()
    expect(h.listMock).not.toHaveBeenCalled()
    const detected = await models.detect()
    expect(detected).toEqual({ installed: false, running: false, disabled: true })
    expect(h.detectMock).not.toHaveBeenCalled()
  })

  it('lists installed sorted by name while enabled', async (): Promise<void> => {
    h.state.enabled = true
    const { useOllamaModels } = await import('../useOllamaModels')
    const models = useOllamaModels()
    await models.listInstalled()
    expect(h.listMock).toHaveBeenCalledTimes(1)
    expect(models.installed.value.map((m) => m.name)).toEqual(['a:1b', 'b:1b'])
  })

  it('never falls back to a quarantined model for helper features', async (): Promise<void> => {
    h.state.enabled = true
    h.listMock.mockResolvedValue({
      ok: true,
      result: [
        { name: 'held:1b', size: 1, modified_at: '', quarantined: true },
        { name: 'ok:7b', size: 7, modified_at: '', quarantined: false }
      ]
    })
    const { useOllama } = await import('../useOllama')
    await expect(useOllama().resolveModelFor('tabNaming')).resolves.toBe('ok:7b')
  })

  it('notices when a trust change lets an open model use tools', async (): Promise<void> => {
    h.state.enabled = true
    const capabilities = vi.fn(async () => ({ tools: false, thinking: false }))
    Object.assign(window.api, { ollamaModelCapabilities: capabilities })
    const { useOllamaModels } = await import('../useOllamaModels')
    const models = useOllamaModels()
    await models.ensureToolSupport('a:1b')
    expect(models.supportsTools('a:1b')).toBe(false)

    capabilities.mockResolvedValue({ tools: true, thinking: true })
    await models.listInstalled()
    await vi.waitFor(() => expect(models.supportsTools('a:1b')).toBe(true))
    expect(models.thinkEffortsFor('a:1b')).not.toEqual([])
  })

  it('keeps the refused pull message', async (): Promise<void> => {
    h.state.enabled = true
    h.pullMock.mockResolvedValue({ ok: false, error: { type: 'OVER_BUDGET', message: 'Too big' } })
    const { useOllamaModels } = await import('../useOllamaModels')
    const models = useOllamaModels()
    await models.pull('x:1b')
    expect(models.pulls['x:1b']).toEqual({ status: 'error', progress: null, error: 'Too big' })
  })
})
