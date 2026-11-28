import { describe, expect, it, vi } from 'vitest'
import { DelegateJobService, type DelegateRunner } from '../DelegateJobService'
import type { DelegateRunResult } from '../runners'

// WS2-27: jobs that share an exclusive resource (a local Ollama server) run one
// at a time, across conversations; every other job keeps its usual slots.

const ok: DelegateRunResult = { success: true, text: 'ok', model: 'm', durationMs: 1 }

/** A runner whose every call is settled by hand, in start order. */
function deferredRunner(): { runner: DelegateRunner; settle: (i: number) => void } {
  const resolvers: Array<(r: DelegateRunResult) => void> = []
  const runner: DelegateRunner = () =>
    new Promise<DelegateRunResult>((resolve) => {
      resolvers.push(resolve)
    })
  return { runner, settle: (i) => resolvers[i](ok) }
}

const localOllama = (model: string): string | undefined =>
  model.startsWith('ollama:') ? 'ollama-local:11434' : undefined

const start = (svc: DelegateJobService, conversationId: string, model: string): string =>
  svc.start({ conversationId, emit: () => {}, model, prompt: 'p' })

const statusOf = (svc: DelegateJobService, conversationId: string, jobId: string): string =>
  (svc.status(conversationId, jobId) as unknown as { status: string }).status

describe('DelegateJobService: one job at a time per exclusive resource', () => {
  it('queues a second local Ollama job until the first finishes', async () => {
    const { runner, settle } = deferredRunner()
    const svc = new DelegateJobService(runner, undefined, localOllama)
    const a = start(svc, 'c1', 'ollama:m')
    const b = start(svc, 'c1', 'ollama:m')

    expect(statusOf(svc, 'c1', a)).toBe('running')
    expect(statusOf(svc, 'c1', b)).toBe('queued')

    settle(0)
    await svc.await('c1', a)
    await vi.waitFor(() => expect(statusOf(svc, 'c1', b)).toBe('running'))
  })

  it('holds the resource across conversations', async () => {
    const { runner, settle } = deferredRunner()
    const svc = new DelegateJobService(runner, undefined, localOllama)
    const a = start(svc, 'c1', 'ollama:m')
    const b = start(svc, 'c2', 'ollama:other')

    expect(statusOf(svc, 'c2', b)).toBe('queued')

    settle(0)
    await svc.await('c1', a)
    await vi.waitFor(() => expect(statusOf(svc, 'c2', b)).toBe('running'))
  })

  it('lets a job that needs nothing exclusive pass a waiting one', () => {
    const { runner } = deferredRunner()
    const svc = new DelegateJobService(runner, undefined, localOllama)
    start(svc, 'c1', 'ollama:m')
    const waiting = start(svc, 'c1', 'ollama:m')
    const other = start(svc, 'c1', 'claude:haiku')

    expect(statusOf(svc, 'c1', waiting)).toBe('queued')
    expect(statusOf(svc, 'c1', other)).toBe('running')
  })

  it('gives the resource to the next job when a queued one is cancelled', async () => {
    const { runner, settle } = deferredRunner()
    const svc = new DelegateJobService(runner, undefined, localOllama)
    const a = start(svc, 'c1', 'ollama:m')
    const b = start(svc, 'c1', 'ollama:m')
    const c = start(svc, 'c1', 'ollama:m')

    svc.cancel('c1', b)
    settle(0)
    await svc.await('c1', a)

    await vi.waitFor(() => expect(statusOf(svc, 'c1', c)).toBe('running'))
  })

  it('runs Ollama jobs side by side when no resource rule is given', () => {
    const { runner } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const a = start(svc, 'c1', 'ollama:m')
    const b = start(svc, 'c1', 'ollama:m')

    expect(statusOf(svc, 'c1', a)).toBe('running')
    expect(statusOf(svc, 'c1', b)).toBe('running')
  })
})
