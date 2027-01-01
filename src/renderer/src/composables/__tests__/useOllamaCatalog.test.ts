import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError }))
vi.mock('@renderer/stores/settings', () => ({ useSettingsStore: () => ({ get: () => true }) }))
vi.mock('../useOllamaModels', () => ({
  useOllamaModels: () => ({ listInstalled: vi.fn(async () => undefined) })
}))

afterEach((): void => {
  vi.unstubAllGlobals()
})

describe('useOllamaCatalog', () => {
  it('starts an evaluation with values that survive the trip to main', async (): Promise<void> => {
    const result = { winners: {}, scores: [], skipped: [], evicted: [], proposedEvictions: [] }
    const start = vi.fn(async (payload: unknown) => {
      structuredClone(payload)
      return { ok: true, result }
    })
    vi.stubGlobal('window', {
      api: {
        onOllamaEvalCycleProgress: (): (() => void) => (): void => undefined,
        ollamaEvalCycleStart: start,
        ollamaCatalogList: async () => ({ ok: false, error: { type: 'X', message: 'x' } })
      }
    })
    const { useOllamaCatalog } = await import('../useOllamaCatalog')
    const picked = ref(['one:1b', 'two:1b'])
    const agreed = ref(['two:1b'])
    const { startEvaluation, evalResult } = useOllamaCatalog()
    await startEvaluation({ candidates: picked.value, agreedEvictions: agreed.value })
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        candidates: ['one:1b', 'two:1b'],
        agreedEvictions: ['two:1b']
      })
    )
    expect(evalResult.value).toEqual(result)
    expect(notifyError).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: 'The evaluation stopped' })
    )
  })

  it('hydrates a running evaluation after a reload and lands its result', async (): Promise<void> => {
    vi.resetModules()
    let doneCallback: ((result: unknown) => void) | undefined
    vi.stubGlobal('window', {
      api: {
        onOllamaEvalCycleProgress: (): (() => void) => (): void => undefined,
        onOllamaEvalCycleDone: (cb: (result: unknown) => void): (() => void) => {
          doneCallback = cb
          return (): void => undefined
        },
        ollamaEvalCycleActive: async () => ({
          ok: true,
          result: { runId: 'eval-x', progress: { model: 'm:1b', done: 4, total: 9 } }
        })
      }
    })
    const { useOllamaCatalog } = await import('../useOllamaCatalog')
    const { evalRunId, evalProgress, evalResult, hydrateEvaluation } = useOllamaCatalog()
    evalRunId.value = ''
    await hydrateEvaluation()
    expect(evalRunId.value).toBe('eval-x')
    expect(evalProgress.value).toEqual({ model: 'm:1b', done: 4, total: 9 })

    const result = {
      winners: { chat: 'm:1b' },
      scores: [],
      skipped: [],
      evicted: [],
      proposedEvictions: []
    }
    doneCallback?.(result)
    expect(evalResult.value).toBeNull()
    expect(evalRunId.value).toBe('eval-x')

    doneCallback?.({ runId: 'eval-x', result })
    expect(evalResult.value).toEqual(result)
    expect(evalRunId.value).toBe('')

    // One that fails says so here too: the window that started it is gone.
    evalRunId.value = ''
    await hydrateEvaluation()
    notifyError.mockClear()
    doneCallback?.({ runId: 'eval-x', result: null, error: 'Ollama went away' })
    expect(evalRunId.value).toBe('')
    expect(notifyError).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'The evaluation stopped' })
    )
  })

  it.each([
    ['rejects', { ollamaEvalCycleActive: async () => Promise.reject(new Error('gone')) }],
    ['refuses', { ollamaEvalCycleActive: async () => ({ ok: false, error: { message: 'off' } }) }],
    [
      'has no progress channel',
      {
        onOllamaEvalCycleProgress: () => {
          throw new Error('no bridge')
        }
      }
    ]
  ])('logs and carries on when main %s', async (_what, api) => {
    vi.resetModules()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubGlobal('window', { api: { onOllamaEvalCycleProgress: () => () => undefined, ...api } })
    const { useOllamaCatalog } = await import('../useOllamaCatalog')
    const { evalRunId, hydrateEvaluation } = useOllamaCatalog()
    await expect(hydrateEvaluation()).resolves.toBeUndefined()
    expect(evalRunId.value).toBe('')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[ollama:eval]'), expect.any(Error))
    warn.mockRestore()
  })

  it('a load after a change never settles for one already under way', async (): Promise<void> => {
    vi.resetModules()
    const lists: ((list: unknown) => void)[] = []
    vi.stubGlobal('window', {
      api: { ollamaCatalogList: () => new Promise((resolve) => lists.push(resolve)) }
    })
    const { useOllamaCatalog } = await import('../useOllamaCatalog')
    const { catalog, load } = useOllamaCatalog()
    const before = load()
    const after = load()
    expect(lists).toHaveLength(2)
    lists[1]({ ok: true, result: { rows: ['new'] } })
    lists[0]({ ok: true, result: { rows: ['old'] } })
    await Promise.all([before, after])
    expect(catalog.value).toEqual({ rows: ['new'] })
  })
})
