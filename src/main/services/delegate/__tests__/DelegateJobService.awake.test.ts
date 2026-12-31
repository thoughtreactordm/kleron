import { describe, expect, it } from 'vitest'
import { DelegateJobService, type DelegateRunner } from '../DelegateJobService'
import type { DelegateRunResult } from '../runners'

const ok = (model: string): DelegateRunResult => ({
  success: true,
  text: 'ok',
  model,
  durationMs: 10
})

function deferredRunner(): {
  runner: DelegateRunner
  release: (index: number, result?: DelegateRunResult) => void
} {
  const resolvers: Array<(r: DelegateRunResult) => void> = []
  const runner: DelegateRunner = (opts) =>
    new Promise<DelegateRunResult>((resolve) => {
      resolvers.push(resolve)
      opts.signal?.addEventListener('abort', () =>
        resolve({ success: false, text: '', model: 'm', durationMs: 1, error: 'aborted' })
      )
    })
  return {
    runner,
    release: (index, result) => resolvers[index](result ?? ok('m'))
  }
}

function recorder(): {
  held: string[]
  released: number
  holder: { hold: (r: string) => () => void }
} {
  const held: string[] = []
  let released = 0
  return {
    held,
    get released() {
      return released
    },
    holder: {
      hold: (reason: string) => {
        held.push(reason)
        return () => {
          released += 1
        }
      }
    }
  }
}

const start = (svc: DelegateJobService, conversationId = 'c1'): string =>
  svc.start({ conversationId, emit: () => {}, model: 'm', prompt: 'do it' })

const tick = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('DelegateJobService keep-awake holds', () => {
  it('holds from start (queued counts) until the job finishes', async () => {
    const { runner, release } = deferredRunner()
    const awake = recorder()
    const svc = new DelegateJobService(runner, undefined, undefined, undefined, awake.holder)
    const jobId = start(svc)
    expect(awake.held).toHaveLength(1)
    expect(awake.released).toBe(0)

    release(0)
    await svc.await('c1', jobId, 5)
    await tick()
    expect(awake.released).toBe(1)
  })

  it('releases a queued job cancelled before it runs', async () => {
    const { runner, release } = deferredRunner()
    const awake = recorder()
    const svc = new DelegateJobService(runner, undefined, () => 'ollama', undefined, awake.holder)
    const first = start(svc)
    const queued = start(svc)
    expect(awake.held).toHaveLength(2)

    svc.cancel('c1', queued)
    expect(awake.released).toBe(1)

    release(0)
    await svc.await('c1', first, 5)
    await tick()
    expect(awake.released).toBe(2)
  })

  it('releases a cancelled running job when its runner settles', async () => {
    const { runner } = deferredRunner()
    const awake = recorder()
    const svc = new DelegateJobService(runner, undefined, undefined, undefined, awake.holder)
    const jobId = start(svc)

    svc.cancel('c1', jobId)
    await svc.await('c1', jobId, 5)
    await tick()
    expect(awake.released).toBe(1)
  })

  it('releases on error and when the conversation is cleared', async () => {
    const { runner, release } = deferredRunner()
    const awake = recorder()
    const svc = new DelegateJobService(runner, undefined, undefined, undefined, awake.holder)
    const failed = start(svc)
    release(0, { success: false, text: '', model: 'm', durationMs: 1, error: 'boom' })
    await svc.await('c1', failed, 5)
    await tick()
    expect(awake.released).toBe(1)

    const running = start(svc)
    expect(awake.held).toHaveLength(2)
    svc.clearConversation('c1')
    await svc.await('c1', running, 5).catch(() => undefined)
    await tick()
    expect(awake.released).toBe(2)
  })

  it.each([
    ['crashes', () => Promise.reject(new Error('spawn EPIPE'))],
    [
      'goes silent and is stopped',
      () =>
        Promise.resolve({
          success: false,
          text: '',
          model: 'm',
          durationMs: 1,
          error: 'No output for 120s'
        })
    ]
  ])('releases when the runner %s', async (_what, runner: DelegateRunner) => {
    const awake = recorder()
    const svc = new DelegateJobService(runner, undefined, undefined, undefined, awake.holder)
    const jobId = start(svc)
    await expect(svc.await('c1', jobId, 5)).resolves.toMatchObject({ success: false })
    await tick()
    expect([awake.held.length, awake.released]).toEqual([1, 1])
  })

  it('holds nothing when no holder is wired', async () => {
    const { runner, release } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const jobId = start(svc)
    release(0)
    await expect(svc.await('c1', jobId, 5)).resolves.toMatchObject({ success: true })
  })
})
