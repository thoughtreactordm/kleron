import { tmpdir } from 'os'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// kleron_delegate: which task class a started job carries. The caller's class wins; a routed write
// job with none takes the router's; a read-only job carries none, so the runner keeps its
// read-digest default.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: () => undefined, getMode: () => 'advanced' }
}))

const h = vi.hoisted(() => ({
  start: vi.fn<(params: Record<string, unknown>) => string>(() => 'dlg-1'),
  resolve: vi.fn()
}))

vi.mock('../../services/delegate', () => ({
  delegateJobService: { start: h.start, takeEarlierJobs: () => [], takeCheckReport: () => null },
  resolveDelegateModel: h.resolve,
  knownDelegateIds: () => [],
  describeDelegateIds: () => ''
}))

import { delegate } from '../delegate'
import type { KleronToolContext } from '../core'

const ctx = { conversationId: 'task-class-conv', emit: () => {} } as unknown as KleronToolContext

const routed = (taskClass: string): unknown => ({
  id: 'ollama:gpt-oss:20b',
  source: 'router',
  route: { profile: { taskClass } }
})

async function startedWith(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await delegate.handler({ prompt: 'p', ...args } as never, ctx)
  expect(JSON.parse(result.content)).toMatchObject({ jobId: 'dlg-1', status: 'started' })
  expect(h.start).toHaveBeenCalledTimes(1)
  return h.start.mock.calls[0][0]
}

beforeEach(() => {
  h.start.mockClear()
  h.resolve.mockReset()
})

describe('kleron_delegate task class', () => {
  it("gives a routed write job the router's task class", async () => {
    h.resolve.mockResolvedValue(routed('codegen'))

    const params = await startedWith({ needs: ['write'] })

    expect(params).toMatchObject({ writable: true, taskClass: 'codegen' })
  })

  it("keeps the caller's task class over the router's on a write job", async () => {
    h.resolve.mockResolvedValue(routed('codegen'))

    const params = await startedWith({ needs: ['write'], taskClass: 'search' })

    expect(params).toMatchObject({ writable: true, taskClass: 'search' })
  })

  it("leaves a routed read-only job without the router's task class", async () => {
    h.resolve.mockResolvedValue(routed('reasoning'))

    const params = await startedWith({})

    expect(params).not.toHaveProperty('taskClass')
    expect(params).not.toHaveProperty('writable')
  })

  it('starts an unrouted write job with no task class', async () => {
    h.resolve.mockResolvedValue({ id: 'ollama:gpt-oss:20b', source: 'explicit' })

    const params = await startedWith({ needs: ['write'], model: 'ollama:gpt-oss:20b' })

    expect(params).toMatchObject({ writable: true })
    expect(params).not.toHaveProperty('taskClass')
  })
})

describe('kleron_delegate runtime', () => {
  it('passes the normalized override to the job', async () => {
    h.resolve.mockResolvedValue({ id: 'ollama:qwen3.8:27b-gpu', source: 'explicit' })

    const params = await startedWith({
      model: 'ollama:qwen3.8:27b-gpu',
      runtime: { think: 'off', numPredict: 1, numCtx: 32768 }
    })

    expect(params.runtime).toEqual({ think: 'off', numPredict: 16, numCtx: 32768 })
  })

  it('starts no job when the model is not an Ollama model', async () => {
    h.resolve.mockResolvedValue({ id: 'claude:haiku', source: 'explicit' })

    const result = await delegate.handler(
      { prompt: 'p', model: 'claude:haiku', runtime: { think: 'off' } } as never,
      ctx
    )

    expect(result.isError).toBe(true)
    expect(result.content).toContain('Ollama models only')
    expect(h.start).not.toHaveBeenCalled()
  })

  it('carries the steering plan defaults when no runtime is passed', async () => {
    h.resolve.mockResolvedValue({ id: 'ollama:qwen3.8:27b-gpu', source: 'explicit' })

    const params = await startedWith({ model: 'ollama:qwen3.8:27b-gpu' })

    // `params.runtime` is what the caller passed. The plan's defaults stay apart, because the
    // model's profile and the caller both outrank them.
    expect(params.runtime).toBeUndefined()
    expect(params.steering).toMatchObject({
      runtime: { think: 'off', numPredict: 2048 }
    })
  })
})
