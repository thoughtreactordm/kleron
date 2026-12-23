import { describe, expect, it } from 'vitest'
import { DelegateJobService } from '../DelegateJobService'
import type { DelegateRunResult } from '../runners'
import type { DelegateRunner } from '../DelegateJobService'

// WS21-20: queued delegate jobs emit their task lifecycle events immediately
// (`agent:task-started` with `status: 'queued'`, queue position, running
// siblings) and transition via `agent:task-updated` when a slot frees.

type EmittedEvent = Parameters<Parameters<DelegateJobService['start']>[0]['emit']>[0]

const ok = (model: string): DelegateRunResult => ({
  success: true,
  text: 'ok',
  model,
  durationMs: 10
})

/** A runner whose every call is settled by hand, in start order. */
function deferredRunner(): { runner: DelegateRunner; release: (index: number) => void } {
  const resolvers: Array<(r: DelegateRunResult) => void> = []
  const runner: DelegateRunner = () =>
    new Promise<DelegateRunResult>((resolve) => {
      resolvers.push(resolve)
    })
  return { runner, release: (index) => resolvers[index](ok('m')) }
}

describe('DelegateJobService queued task events (WS21-20)', () => {
  it('dispatches 5 jobs in one conversation: 4 running, 5th queued then transitions', async () => {
    const { runner, release } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const eventsByJob: Record<string, EmittedEvent[]> = {}
    const emit = (event: EmittedEvent): void => {
      const id = (event.backgroundTask?.id ?? '') as string
      ;(eventsByJob[id] ??= []).push(event)
    }
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      ids.push(
        svc.start({
          conversationId: 'c1',
          model: 'ollama:qwen4:35b-a3b-q4_K_M',
          prompt: 'Task ' + i,
          cwd: '/tmp',
          projectRoot: '/tmp',
          emit
        })
      )
    }

    // The first four jobs occupy the conversation's slots and start immediately.
    for (const id of ids.slice(0, 4)) {
      const events = eventsByJob[id] ?? []
      expect(events).toHaveLength(1)
      expect(events[0].type).toBe('agent:task-started')
      expect(events[0].backgroundTask?.status).toBe('running')
    }

    // The fifth has no slot: it reports queued immediately, with queue position.
    const queued = eventsByJob[ids[4]] ?? []
    expect(queued).toHaveLength(1)
    expect(queued[0].type).toBe('agent:task-started')
    expect(queued[0].backgroundTask?.status).toBe('queued')
    expect(queued[0].backgroundTask?.queuePosition).toBe(1)
    expect(queued[0].backgroundTask?.runningSiblings).toBe(4)
    expect(queued[0].backgroundTask?.taskType).toBe('delegate')
    expect(queued[0].backgroundTask?.subagent?.source).toBe('kleron-delegate')

    // Releasing one job frees a slot: the queued job transitions to running.
    release(0)
    await svc.await('c1', ids[0])
    await Promise.resolve()
    const afterRelease = eventsByJob[ids[4]] ?? []
    expect(afterRelease).toHaveLength(2)
    expect(afterRelease[1].type).toBe('agent:task-updated')
    expect(afterRelease[1].backgroundTask?.status).toBe('running')

    // Release the rest cleanly so no promises hang.
    release(1)
    release(2)
    release(3)
    release(4)
    for (const id of ids.slice(1)) await svc.await('c1', id)
  })

  it('cancelling a queued job emits agent:task-done with status failed', async () => {
    const { runner, release } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const eventsByJob: Record<string, EmittedEvent[]> = {}
    const emit = (event: EmittedEvent): void => {
      const id = (event.backgroundTask?.id ?? '') as string
      ;(eventsByJob[id] ??= []).push(event)
    }
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      ids.push(
        svc.start({
          conversationId: 'c1',
          model: 'ollama:qwen4:35b-a3b-q4_K_M',
          prompt: 'Task ' + i,
          cwd: '/tmp',
          projectRoot: '/tmp',
          emit
        })
      )
    }
    expect((eventsByJob[ids[4]] ?? [])[0].backgroundTask?.status).toBe('queued')

    svc.cancel('c1', ids[4])

    const cancelled = eventsByJob[ids[4]] ?? []
    expect(cancelled.map((e) => e.type)).toEqual(['agent:task-started', 'agent:task-done'])
    expect(cancelled[1].backgroundTask).toMatchObject({ status: 'failed', cancelled: 'queued' })

    for (const id of ids.slice(0, 4)) release(ids.indexOf(id))
    for (const id of ids.slice(0, 4)) await svc.await('c1', id)
  })

  it('exclusive-key queueing emits queued immediately and transitions on release', async () => {
    const { runner, release } = deferredRunner()
    const svc = new DelegateJobService(runner, undefined, () => 'ollama')
    const eventsByJob: Record<string, EmittedEvent[]> = {}
    const emit = (event: EmittedEvent): void => {
      const id = (event.backgroundTask?.id ?? '') as string
      ;(eventsByJob[id] ??= []).push(event)
    }
    const start = (model: string): string =>
      svc.start({ conversationId: 'c1', model, prompt: 'p', emit })

    const a = start('ollama:m')
    const b = start('ollama:m')

    const aEvents = eventsByJob[a] ?? []
    expect(aEvents).toHaveLength(1)
    expect(aEvents[0].backgroundTask?.status).toBe('running')
    const bEvents = eventsByJob[b] ?? []
    expect(bEvents).toHaveLength(1)
    expect(bEvents[0].type).toBe('agent:task-started')
    expect(bEvents[0].backgroundTask?.status).toBe('queued')
    expect(bEvents[0].backgroundTask?.queuePosition).toBe(1)

    release(0)
    await svc.await('c1', a)
    await Promise.resolve()
    const afterRelease = eventsByJob[b] ?? []
    expect(afterRelease).toHaveLength(2)
    expect(afterRelease[1].type).toBe('agent:task-updated')
    expect(afterRelease[1].backgroundTask?.status).toBe('running')

    release(1)
    await svc.await('c1', b)
  })

  it('tells waiting jobs their new place when one starts or is cancelled', async () => {
    const { runner, release } = deferredRunner()
    const svc = new DelegateJobService(runner, undefined, () => 'ollama')
    const places: Record<string, (number | undefined)[]> = {}
    const start = (prompt: string): string =>
      svc.start({
        conversationId: 'c1',
        model: 'ollama:m',
        prompt,
        emit: ({ backgroundTask: task }) => {
          if (task?.status === 'queued') (places[prompt] ??= []).push(task.queuePosition)
        }
      })
    const first = start('first')
    start('second')
    const third = start('third')
    start('fourth')
    expect(places).toEqual({ second: [1], third: [2], fourth: [3] })

    release(0)
    await svc.await('c1', first)
    await Promise.resolve()
    expect(places).toEqual({ second: [1], third: [2, 1], fourth: [3, 2] })

    svc.cancel('c1', third)
    expect(places).toEqual({ second: [1], third: [2, 1], fourth: [3, 2, 1] })

    svc.cancelAll('c1')
    release(1)
    expect(places.fourth).toEqual([3, 2, 1])
  })
})
