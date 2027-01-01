import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({
  handlers: new Map<string, (event?: unknown, args?: unknown) => Promise<unknown>>(),
  openSecurityAudit: vi.fn(),
  appendAudit: vi.fn(),
  auditDecision: vi.fn(),
  runOllamaAbTest: vi.fn(),
  listCatalog: vi.fn(),
  cycleMock: vi.fn(),
  planMock: vi.fn(),
  pullMock: vi.fn(),
  abortPullMock: vi.fn(),
  trustMock: vi.fn(),
  assertMock: vi.fn(),
  previewMock: vi.fn(),
  deleteMock: vi.fn(),
  server: { baseUrl: '' },
  broadcast: vi.fn()
}))

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/x' } }))
vi.mock('../typedIpc', () => ({
  handleIpc: (c: string, fn: (event?: unknown, args?: unknown) => Promise<unknown>): void => {
    hoisted.handlers.set(c, fn)
  },
  onIpcMessage: (c: string, fn: (event?: unknown, args?: unknown) => Promise<unknown>): void => {
    hoisted.handlers.set(c, fn)
  }
}))
vi.mock('../../security/auditLog', () => ({
  openSecurityAudit: hoisted.openSecurityAudit,
  appendAudit: hoisted.appendAudit,
  auditDecision: hoisted.auditDecision
}))
vi.mock('../../services/ollamaAbRunner', () => ({ runOllamaAbTest: hoisted.runOllamaAbTest }))
vi.mock('../../services/OllamaCatalogService', () => ({
  listCatalog: hoisted.listCatalog,
  invalidateOllamaCatalogCache: vi.fn()
}))
vi.mock('../../services/OllamaCatalogStore', () => ({ ollamaCatalogStore: { open: vi.fn() } }))
vi.mock('../../services/ollamaEvalCycle', () => ({
  runEvalCycle: hoisted.cycleMock,
  planEvalCycle: hoisted.planMock
}))
vi.mock('../../services/ollamaPullGate', () => ({ currentDisk: vi.fn() }))
vi.mock('../../services/OllamaHwfitService', () => ({ ollamaHwfitService: {} }))
vi.mock('../../services/OllamaLedgerService', () => ({ ollamaLedger: { open: vi.fn() } }))
vi.mock('../../services/ollamaPolicy', () => ({ setModelTrust: hoisted.trustMock }))
vi.mock('../../services/OllamaService', () => ({
  assertOllamaEnabled: hoisted.assertMock,
  ollamaService: {
    previewPull: hoisted.previewMock,
    pullModel: hoisted.pullMock,
    abortPull: hoisted.abortPullMock,
    forgetProbe: vi.fn(),
    deleteModel: hoisted.deleteMock,
    pullDeps: (): { baseUrl: string } => ({ ...hoisted.server })
  }
}))
vi.mock('../../services/SettingsService', () => ({ settingsService: { get: vi.fn() } }))
vi.mock('../../services/windowBroadcast', () => ({ broadcast: hoisted.broadcast }))
vi.mock('../ollamaErrors', () => ({
  ollamaErrorPayload: (e: Error): { type: string; message: string } => ({
    type: 'UNKNOWN',
    message: e.message
  })
}))

import type { EvalDownloads } from '../../services/ollamaEvalCycle'
import {
  abortEvaluations,
  evalCycleDeps,
  registerOllamaCatalogHandlers
} from '../ollamaCatalogHandlers'

type Handler = (event?: unknown, args?: unknown) => Promise<unknown>

const event: { sender: { isDestroyed: () => boolean; send: (...args: unknown[]) => void } } = {
  sender: { isDestroyed: (): boolean => false, send: vi.fn() }
}

let seenSignal: AbortSignal | undefined

/** A cycle that runs until it is aborted, as the real one does. */
function cycleUntilAborted(input: { signal: AbortSignal }): Promise<unknown> {
  seenSignal = input.signal
  return new Promise((resolve) => {
    input.signal.addEventListener('abort', () => resolve({ aborted: true }), { once: true })
  })
}

const call = async (channel: string, args?: unknown): Promise<unknown> => {
  const fn: Handler | undefined = hoisted.handlers.get(channel)
  if (fn === undefined) throw new Error(`no handler for ${channel}`)
  return fn(event, args)
}

beforeEach((): void => {
  hoisted.handlers.clear()
  vi.clearAllMocks()
  registerOllamaCatalogHandlers()
})

afterEach((): void => {
  hoisted.handlers.clear()
  vi.clearAllMocks()
})

describe('registerOllamaCatalogHandlers', (): void => {
  it('rejects every channel while ollama is off without calling services', async (): Promise<void> => {
    hoisted.assertMock.mockImplementation((): never => {
      throw new Error('off')
    })
    const channels: readonly string[] = [
      'ollama:catalogList',
      'ollama:catalogPullPreview',
      'ollama:ledgerTrust',
      'ollama:evalCyclePlan',
      'ollama:evalCycleStart',
      'ollama:evalCycleActive'
    ]
    for (const channel of channels) {
      await expect(
        call(channel, { model: 'm:1b', trust: 'tools', runId: 'r1' })
      ).resolves.toMatchObject({ ok: false, error: { message: 'off' } })
    }
    expect(hoisted.listCatalog).not.toHaveBeenCalled()
    expect(hoisted.trustMock).not.toHaveBeenCalled()
    expect(hoisted.cycleMock).not.toHaveBeenCalled()
    expect(hoisted.previewMock).not.toHaveBeenCalled()
  })

  it('resolves ok false when listCatalog rejects', async (): Promise<void> => {
    hoisted.assertMock.mockImplementation((): void => undefined)
    hoisted.listCatalog.mockRejectedValue(new Error('nope'))
    await expect(call('ollama:catalogList')).resolves.toMatchObject({
      ok: false,
      error: { message: 'nope' }
    })
  })

  it('guards ledgerTrust by level and forwards trusted levels', async (): Promise<void> => {
    hoisted.assertMock.mockImplementation((): void => undefined)
    await expect(
      call('ollama:ledgerTrust', { model: 'm:1b', trust: 'everything' })
    ).resolves.toMatchObject({ ok: false })
    expect(hoisted.trustMock).not.toHaveBeenCalled()
    await expect(
      call('ollama:ledgerTrust', { model: 'm:1b', trust: 'tools', digest: 'abc' })
    ).resolves.toEqual({ ok: true, result: undefined })
    expect(hoisted.trustMock).toHaveBeenCalledWith('m:1b', 'tools', 'abc')
  })

  it('refuses a second evaluation and aborts on abort message', async (): Promise<void> => {
    hoisted.assertMock.mockImplementation((): void => undefined)
    hoisted.cycleMock.mockImplementation(cycleUntilAborted)
    const first: Promise<unknown> = call('ollama:evalCycleStart', { runId: 'r1', candidates: [] })
    await Promise.resolve()
    await expect(
      call('ollama:evalCycleStart', { runId: 'r2', candidates: [] })
    ).resolves.toMatchObject({ ok: false, error: { message: 'An evaluation is already running.' } })
    await call('ollama:evalCycleAbort', { runId: 'r1' })
    expect(seenSignal?.aborted).toBe(true)
    await first
  })

  it('reports the running evaluation for a reloaded window, then clears it', async (): Promise<void> => {
    hoisted.assertMock.mockImplementation((): void => undefined)
    const result = {
      aborted: false,
      winners: {},
      scores: [],
      skipped: [],
      evicted: [],
      proposedEvictions: []
    }
    hoisted.cycleMock.mockImplementation(
      (input: { onProgress: (p: unknown) => void; signal: AbortSignal }): Promise<unknown> => {
        input.onProgress({ model: 'm:1b', done: 2, total: 9 })
        return new Promise((resolve) => {
          input.signal.addEventListener('abort', () => resolve({ ...result, aborted: true }), {
            once: true
          })
        })
      }
    )
    const pending: Promise<unknown> = call('ollama:evalCycleStart', { runId: 'r1', candidates: [] })
    await Promise.resolve()

    await expect(call('ollama:evalCycleActive')).resolves.toEqual({
      ok: true,
      result: { runId: 'r1', progress: { model: 'm:1b', done: 2, total: 9 } }
    })
    expect(hoisted.broadcast).toHaveBeenCalledWith('ollama:evalCycleProgress', {
      model: 'm:1b',
      done: 2,
      total: 9
    })

    await call('ollama:evalCycleAbort', { runId: 'r1' })
    await pending
    await expect(call('ollama:evalCycleActive')).resolves.toEqual({ ok: true, result: null })
    expect(hoisted.broadcast).toHaveBeenCalledWith('ollama:evalCycleDone', {
      runId: 'r1',
      result: expect.objectContaining({ aborted: true })
    })
  })

  it('broadcasts a null-record done when the evaluation fails, so reloaded windows unwedge', async (): Promise<void> => {
    hoisted.assertMock.mockImplementation((): void => undefined)
    hoisted.cycleMock.mockRejectedValue(new Error('cycle exploded'))
    const res = (await call('ollama:evalCycleStart', {
      runId: 'r2',
      candidates: []
    })) as { ok: boolean }
    expect(res.ok).toBe(false)
    expect(hoisted.broadcast).toHaveBeenCalledWith('ollama:evalCycleDone', {
      runId: 'r2',
      result: null,
      error: 'cycle exploded'
    })
    await expect(call('ollama:evalCycleActive')).resolves.toEqual({ ok: true, result: null })
  })
})

describe('abortEvaluations', (): void => {
  it('aborts the running evaluation signal', async (): Promise<void> => {
    hoisted.assertMock.mockImplementation((): void => undefined)
    hoisted.cycleMock.mockImplementation(cycleUntilAborted)
    const pending: Promise<unknown> = call('ollama:evalCycleStart', { runId: 'r1', candidates: [] })
    await Promise.resolve()
    abortEvaluations()
    expect(seenSignal?.aborted).toBe(true)
    await pending
  })

  it('neither deletes nor downloads on another server than the one it started on', async () => {
    const deps = evalCycleDeps()
    const consent = { reason: 'evaluation' as const, agreed: true }
    await deps.deleteModel('lost:1b', consent)
    expect(hoisted.deleteMock).toHaveBeenCalledTimes(1)
    hoisted.server.baseUrl = 'http://10.0.0.2:11434'
    try {
      await expect(deps.deleteModel('lost:1b', consent)).rejects.toThrow('address changed')
      const pulled = deps.downloads?.pull('new:1b', new AbortController().signal, vi.fn())
      await expect(pulled).rejects.toThrow('address changed')
    } finally {
      hoisted.server.baseUrl = ''
    }
    expect(hoisted.deleteMock).toHaveBeenCalledTimes(1)
    expect(hoisted.pullMock).not.toHaveBeenCalled()
  })

  describe('downloads in an evaluation', () => {
    async function downloads(): Promise<EvalDownloads> {
      hoisted.planMock.mockResolvedValueOnce({ plan: { steps: [] } })
      const res = await call('ollama:evalCyclePlan', { candidates: [], agreedEvictions: [] })
      expect(res).toEqual({ ok: true, result: { steps: [] } })
      return hoisted.planMock.mock.calls[0][1].downloads
    }

    it.each([
      [{ effect: 'allow', code: 'OK', reason: '' }, undefined],
      [{ effect: 'deny', code: 'OVER_BUDGET', reason: 'Too big.' }, undefined],
      [
        { effect: 'deny', code: 'DAEMON_TOO_OLD', reason: 'Old.', remedy: 'Update.' },
        'Old. Update.'
      ]
    ])('leaves space to the plan and reports any other refusal: %o', async (decision, reason) => {
      hoisted.previewMock.mockResolvedValueOnce({ decision })
      expect(await (await downloads()).refusal('new:1b')).toBe(reason)
    })

    it('stops the running download when the evaluation stops', async () => {
      const abort = new AbortController()
      let finish = (): void => undefined
      hoisted.pullMock.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
      const pulled = (await downloads()).pull('new:1b', abort.signal, vi.fn())
      expect(hoisted.abortPullMock).not.toHaveBeenCalled()
      abort.abort()
      expect(hoisted.abortPullMock).toHaveBeenCalledWith('new:1b')
      finish()
      await pulled
    })
  })
})
