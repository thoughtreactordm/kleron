import { beforeEach, describe, expect, it, vi } from 'vitest'

type Handler = (event: unknown, payload?: unknown) => unknown

const h = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  state: { enabled: true, change: (): void => undefined },
  abortAll: vi.fn(),
  abortEvaluations: vi.fn(),
  run: vi.fn(),
  pull: vi.fn(),
  broadcast: vi.fn(),
  loaded: 0,
  settings: {} as Record<string, unknown>
}))

vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }))
vi.mock('../typedIpc', () => ({
  handleIpc: (channel: string, fn: Handler) => h.handlers.set(channel, fn),
  onIpcMessage: (channel: string, fn: Handler) => h.handlers.set(channel, fn)
}))
vi.mock('../../services/OllamaService', () => ({
  isOllamaEnabled: () => h.state.enabled,
  ollamaService: {
    abortAll: h.abortAll,
    pullModel: h.pull,
    probeModel: async () => ({ tools: false }),
    generate: vi.fn(async () => 'ok'),
    listModels: async () => [{ name: 'held:1b' }, { name: 'ok:1b' }]
  },
  OllamaDisabledError: class extends Error {}
}))
vi.mock('../../services/OllamaDetectService', () => ({
  ollamaDetectService: { detect: vi.fn() },
  buildInstallCommand: vi.fn()
}))
vi.mock('../../services/ollamaRuntime', () => ({
  loadedNumCtx: async (_model: string, need = 0) => (need <= h.loaded ? h.loaded : undefined),
  ollamaRuntimeFor: vi.fn(async () => ({ think: false, numCtx: 16384 }))
}))
vi.mock('../../services/ollamaPolicy', () => ({
  isModelLoadable: (model: string) => model !== 'held:1b'
}))
vi.mock('../../services/OllamaHwfitService', () => ({ ollamaHwfitService: { recommend: vi.fn() } }))
vi.mock('../../services/ollamaAbRunner', () => ({
  exportAbRun: vi.fn(),
  listAbRuns: vi.fn(),
  readAbRun: vi.fn(),
  runOllamaAbTest: h.run,
  saveAbRun: vi.fn()
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => h.settings[key],
    onChange: (fn: () => void) => {
      h.state.change = fn
    }
  }
}))
vi.mock('../../diagnostics/record', () => ({ recordDiagnostic: vi.fn() }))
vi.mock('../../services/projectState', () => ({ getCurrentProjectPath: () => null }))
vi.mock('../ollamaCatalogHandlers', () => ({
  abortEvaluations: h.abortEvaluations,
  registerOllamaCatalogHandlers: vi.fn()
}))
vi.mock('../ollamaErrors', () => ({ ollamaErrorPayload: vi.fn() }))
vi.mock('../../services/windowBroadcast', () => ({ broadcast: h.broadcast }))

import { registerOllamaHandlers } from '../ollamaHandlers'

const event = { sender: { isDestroyed: () => false, send: vi.fn() } }

async function call(channel: string, payload: unknown): Promise<unknown> {
  const handler = h.handlers.get(channel)
  if (!handler) throw new Error(`no handler for ${channel}`)
  return handler(event, payload)
}

/** Starts an A/B run that only ends when it is aborted. */
function start(runId: string): { signal: AbortSignal; done: Promise<unknown> } {
  let signal: AbortSignal | undefined
  h.run.mockImplementationOnce((opts: { signal: AbortSignal }) => {
    signal = opts.signal
    return new Promise((resolve) => {
      opts.signal.addEventListener('abort', () => resolve({ id: runId }), { once: true })
    })
  })
  const done = call('ollama:abRun', { runId, cells: [], tasks: [] })
  if (!signal) throw new Error('the run did not start')
  return { signal, done }
}

beforeEach(() => {
  vi.clearAllMocks()
  h.handlers.clear()
  h.state.enabled = true
  registerOllamaHandlers()
})

describe('listing models', () => {
  it('marks the models Kleron refuses to run', async () => {
    await expect(call('ollama:listModels', undefined)).resolves.toEqual({
      ok: true,
      result: [
        { name: 'held:1b', quarantined: true },
        { name: 'ok:1b', quarantined: false }
      ]
    })
  })
})

describe('pulling a model', () => {
  it.each([
    [{ versionOverride: true }, {}],
    [{ overrideToken: true }, {}],
    [{ overrideToken: 'tok' }, { overrideToken: 'tok' }]
  ])('passes on only a go-ahead token: %o', async (extra, passed) => {
    await call('ollama:pull', { model: 'new:1b', ...extra })
    expect(h.pull).toHaveBeenCalledWith('new:1b', expect.any(Function), 'user', passed)
  })
})

describe('A/B runs', () => {
  it('refuses to start while local models are off', async () => {
    h.state.enabled = false
    await expect(
      call('ollama:abRun', { runId: 'r1', cells: [], tasks: [] })
    ).resolves.toMatchObject({ ok: false, error: { type: 'OLLAMA_DISABLED' } })
    expect(h.run).not.toHaveBeenCalled()
  })

  it('reports the active run for a reloaded window, then clears it', async () => {
    h.run.mockImplementationOnce(
      (opts: {
        onProgress: (p: { cellIndex: number; taskId: string; done: boolean }) => void
        signal: AbortSignal
      }) => {
        opts.onProgress({ cellIndex: 0, taskId: 't1', done: true })
        return new Promise((resolve) => {
          opts.signal.addEventListener('abort', () => resolve({ id: 'r1' }), { once: true })
        })
      }
    )
    const done = call('ollama:abRun', { runId: 'r1', cells: [], tasks: [] })
    await Promise.resolve()

    await expect(call('ollama:abActive', undefined)).resolves.toEqual({
      ok: true,
      result: { runId: 'r1', progress: { cellIndex: 0, taskId: 't1', done: true } }
    })
    expect(h.broadcast).toHaveBeenCalledWith('ollama:abProgress', {
      runId: 'r1',
      cellIndex: 0,
      taskId: 't1',
      done: true
    })

    await call('ollama:abAbort', { runId: 'r1' })
    await done
    await expect(call('ollama:abActive', undefined)).resolves.toEqual({ ok: true, result: null })
    expect(h.broadcast).toHaveBeenCalledWith('ollama:abDone', {
      runId: 'r1',
      record: { id: 'r1' },
      saved: true
    })
  })

  it('refuses a second run while one is active, then allows it after', async () => {
    const one = start('r1')
    await expect(
      call('ollama:abRun', { runId: 'r2', cells: [], tasks: [] })
    ).resolves.toMatchObject({ ok: false, error: { type: 'AB_ALREADY_RUNNING' } })
    expect(h.run).toHaveBeenCalledTimes(1)
    expect(one.signal.aborted).toBe(false)

    await call('ollama:abAbort', { runId: 'r1' })
    await one.done

    const two = start('r2')
    await call('ollama:abAbort', { runId: 'r2' })
    await two.done
    expect(h.run).toHaveBeenCalledTimes(2)
  })
})

describe('switching local models off', () => {
  it('stops runs, downloads and evaluations', async () => {
    const running = start('r1')
    h.state.enabled = false
    h.state.change()
    expect(running.signal.aborted).toBe(true)
    expect(h.abortAll).toHaveBeenCalledTimes(1)
    expect(h.abortEvaluations).toHaveBeenCalledTimes(1)
    await running.done
  })

  it('stops nothing when another setting changes', async () => {
    const running = start('r1')
    h.state.change()
    expect(running.signal.aborted).toBe(false)
    expect(h.abortAll).not.toHaveBeenCalled()
    expect(h.abortEvaluations).not.toHaveBeenCalled()
    await call('ollama:abAbort', { runId: 'r1' })
    await running.done
  })
})

describe('helper generate context matching', () => {
  const sentFor = async (prompt: string): Promise<unknown> => {
    const { ollamaRuntimeFor } = await import('../../services/ollamaRuntime')
    await call('ollama:generate', { prompt, model: 'gemma4:e4b' })
    expect(ollamaRuntimeFor).toHaveBeenLastCalledWith(
      'gemma4:e4b',
      'helper',
      expect.objectContaining({ think: false })
    )
    return vi.mocked(ollamaRuntimeFor).mock.lastCall?.[2]?.numCtx
  }

  beforeEach(() => {
    h.settings = { 'ollama.numCtx': 16384 }
  })

  it('uses the context the model is loaded with, so a helper call never reloads it', async () => {
    h.loaded = 4096
    expect(await sentFor('title')).toBe(4096)
    h.loaded = 65536
    expect(await sentFor('title')).toBe(65536)
  })

  it('asks for the set context when the prompt does not fit the loaded one', async () => {
    h.loaded = 2048
    expect(await sentFor('+ diff line'.repeat(700))).toBe(16384)
  })
})
