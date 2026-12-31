import { describe, expect, it, vi } from 'vitest'
import {
  DelegateJobService,
  isAwaitTimeout,
  type DelegateEmit,
  type DelegateJobRecord,
  type DelegateRunner
} from '../DelegateJobService'
import type { DelegateRunResult } from '../runners'
import type { StreamEvent, SubagentStep } from '../../../../shared/streamEvents'
import type { RouteDecision } from '../../../../shared/delegate/route'

const ok = (text: string): DelegateRunResult => ({
  success: true,
  text,
  model: 'ollama:m',
  inputTokens: 3,
  outputTokens: 4,
  durationMs: 1
})

/** A runner whose every call is settled manually, so queueing is deterministic. */
function deferredRunner(): {
  runner: DelegateRunner
  settle: (i: number, result: DelegateRunResult) => void
  calls: () => number
} {
  const resolvers: Array<(r: DelegateRunResult) => void> = []
  const runner: DelegateRunner = () =>
    new Promise<DelegateRunResult>((resolve) => {
      resolvers.push(resolve)
    })
  return {
    runner,
    settle: (i, result) => resolvers[i](result),
    calls: () => resolvers.length
  }
}

const noopEmit: DelegateEmit = () => {}

const params = (
  conversationId: string,
  prompt: string,
  emit: DelegateEmit = noopEmit
): Parameters<DelegateJobService['start']>[0] => ({
  conversationId,
  emit,
  model: 'ollama:m',
  prompt
})

describe('DelegateJobService', () => {
  it('starts a job, returns a jobId immediately, and awaits its result', async () => {
    const svc = new DelegateJobService(async () => ok('the digest'))
    const jobId = svc.start(params('c1', 'summarize'))
    expect(jobId).toMatch(/^dlg-[a-z0-9]{4}-1$/)
    const result = await svc.await('c1', jobId)
    expect(result?.success).toBe(true)
    expect(result?.text).toBe('the digest')
  })

  it('never reuses a job id from an earlier app session', () => {
    // Each app session builds its own service, and its counter restarts at 1.
    const ids = new Set<string>()
    for (let session = 0; session < 5; session++) {
      const svc = new DelegateJobService(async () => ok('x'))
      ids.add(svc.start(params('c1', 'first')))
      ids.add(svc.start(params('c1', 'second')))
    }
    expect(ids.size).toBe(10)
  })

  it('returns a cached result for a late await after completion', async () => {
    const svc = new DelegateJobService(async () => ok('done'))
    const jobId = svc.start(params('c1', 'x'))
    await svc.await('c1', jobId)
    const again = await svc.await('c1', jobId)
    expect(again?.text).toBe('done')
    const snap = svc.status('c1', jobId)
    expect(snap).toMatchObject({ status: 'done', success: true })
  })

  it('fans out multiple jobs and awaits each independently', async () => {
    const svc = new DelegateJobService(async (o) => ok(`ran ${o.prompt}`))
    const a = svc.start(params('c1', 'A'))
    const b = svc.start(params('c1', 'B'))
    const [ra, rb] = await Promise.all([svc.await('c1', a), svc.await('c1', b)])
    expect(ra?.text).toBe('ran A')
    expect(rb?.text).toBe('ran B')
  })

  it('caps concurrency at 4 per conversation and queues the rest FIFO', async () => {
    const { runner, settle, calls } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const ids = Array.from({ length: 6 }, (_, i) => svc.start(params('c1', `job-${i}`)))
    // Only 4 run immediately; jobs 5 and 6 are queued.
    expect(calls()).toBe(4)
    expect(svc.status('c1', ids[4])).toMatchObject({ status: 'queued' })
    // Finish one running job → exactly one queued job starts.
    settle(0, ok('r0'))
    await svc.await('c1', ids[0])
    expect(calls()).toBe(5)
    settle(1, ok('r1'))
    await svc.await('c1', ids[1])
    expect(calls()).toBe(6)
  })

  it('does not let one conversation block another', () => {
    const { runner, calls } = deferredRunner()
    const svc = new DelegateJobService(runner)
    for (let i = 0; i < 4; i++) svc.start(params('c1', `c1-${i}`))
    svc.start(params('c2', 'c2-job'))
    // c1 saturates its 4 slots; c2's job still runs (separate budget).
    expect(calls()).toBe(5)
  })

  it('await times out without cancelling the job', async () => {
    const { runner, settle } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const jobId = svc.start(params('c1', 'slow'))
    const timedOut = await svc.await('c1', jobId, 0.02) // 20ms
    expect(timedOut?.success).toBe(false)
    expect(timedOut && isAwaitTimeout(timedOut)).toBe(true)
    expect(timedOut).toMatchObject({ stillRunning: true, status: 'running' })
    // Job still completes; a later await sees the real result.
    settle(0, ok('eventually'))
    const later = await svc.await('c1', jobId)
    expect(later?.text).toBe('eventually')
    expect(later && isAwaitTimeout(later)).toBe(false)
  })

  it('an await that ends first reports the job as still running, and a later await gets the result', async () => {
    const { runner, settle } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const jobId = svc.start(params('c1', 'slow'))
    const result = await svc.await('c1', jobId, 0.01)
    expect(result?.success).toBe(false)
    expect(isAwaitTimeout(result!)).toBe(true)
    expect(result).toMatchObject({ stillRunning: true, status: 'running' })

    settle(0, ok('done'))
    const later = await svc.await('c1', jobId)
    expect(later).toMatchObject({ success: true, text: 'done' })
    expect(isAwaitTimeout(later!)).toBe(false)
  })

  it('an await that ends first on a queued job says queued', async () => {
    const { runner } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const ids = Array.from({ length: 5 }, (_, i) => svc.start(params('c1', `job-${i}`)))
    const result = await svc.await('c1', ids[4], 0.01)
    expect(result).toMatchObject({ stillRunning: true, status: 'queued' })
  })

  it('returns null when awaiting an unknown job or another conversation’s job', async () => {
    const svc = new DelegateJobService(async () => ok('x'))
    const jobId = svc.start(params('c1', 'x'))
    expect(await svc.await('c1', 'dlg-999')).toBeNull()
    expect(await svc.await('c2', jobId)).toBeNull()
    expect(svc.status('c2', jobId)).toBeNull()
  })

  it('surfaces a runner throw as a failed result, not a rejection', async () => {
    const svc = new DelegateJobService(async () => {
      throw new Error('boom')
    })
    const jobId = svc.start(params('c1', 'x'))
    const result = await svc.await('c1', jobId)
    expect(result?.success).toBe(false)
    expect(result?.error).toMatch(/boom/)
    expect(svc.status('c1', jobId)).toMatchObject({ status: 'failed' })
  })

  it('emits task-started then task-done with taskType delegate', async () => {
    const events: StreamEvent['type'][] = []
    const taskTypes = new Set<string>()
    const emit = (e: Omit<StreamEvent, 'agentId' | 'timestamp'>): void => {
      events.push(e.type)
      if (e.backgroundTask) taskTypes.add(e.backgroundTask.taskType ?? '')
    }
    const svc = new DelegateJobService(async () => ok('done'))
    const jobId = svc.start(params('c1', 'x', emit))
    await svc.await('c1', jobId)
    expect(events).toEqual(['agent:task-started', 'agent:task-done'])
    expect(taskTypes).toEqual(new Set(['delegate']))
  })

  it('emits the full prompt (not promptHead) and model on started, and the result on done', async () => {
    const longPrompt = 'Summarize this in detail: ' + 'x'.repeat(100)
    const events: StreamEvent[] = []
    const emit = (e: Omit<StreamEvent, 'agentId' | 'timestamp'>): void => {
      events.push({ ...e, agentId: 'a', timestamp: 0 })
    }
    const svc = new DelegateJobService(async () => ok('the digest'))
    const jobId = svc.start(params('c1', longPrompt, emit))
    await svc.await('c1', jobId)

    const started = events.find((e) => e.type === 'agent:task-started')!
    expect(started.backgroundTask?.subagent).toEqual({
      source: 'kleron-delegate',
      prompt: longPrompt,
      model: 'ollama:m'
    })
    // The full prompt survives (unlike the truncated label/promptHead).
    expect(started.backgroundTask?.subagent?.prompt).toBe(longPrompt)
    expect(started.backgroundTask?.subagent?.prompt?.length).toBeGreaterThan(80)

    const done = events.find((e) => e.type === 'agent:task-done')!
    expect(done.backgroundTask?.subagent).toEqual({
      source: 'kleron-delegate',
      result: 'the digest'
    })
    expect(jobId).toMatch(/^dlg-/)
  })

  it('surfaces the error message as the subagent result when the job fails', async () => {
    const events: StreamEvent[] = []
    const emit = (e: Omit<StreamEvent, 'agentId' | 'timestamp'>): void => {
      events.push({ ...e, agentId: 'a', timestamp: 0 })
    }
    const svc = new DelegateJobService(async () => {
      throw new Error('boom')
    })
    const jobId = svc.start(params('c1', 'x', emit))
    await svc.await('c1', jobId)

    const done = events.find((e) => e.type === 'agent:task-done')!
    expect(done.backgroundTask?.subagent?.result).toMatch(/boom/)
  })

  it('lists all jobs for a conversation via status()', async () => {
    const svc = new DelegateJobService(async () => ok('x'))
    svc.start(params('c1', 'A'))
    svc.start(params('c1', 'B'))
    const list = svc.status('c1')
    expect(Array.isArray(list)).toBe(true)
    expect((list as unknown[]).length).toBe(2)
  })

  it('clearConversation drops the conversation’s jobs', async () => {
    const { runner } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const jobId = svc.start(params('c1', 'x'))
    svc.clearConversation('c1')
    expect(await svc.await('c1', jobId)).toBeNull()
    expect(svc.status('c1')).toEqual([])
  })

  it('fails a queued job whose folder is gone instead of running it elsewhere', async () => {
    const { runner, settle, calls } = deferredRunner()
    const svc = new DelegateJobService(runner)
    for (let i = 0; i < 4; i++) svc.start(params('c1', `job-${i}`))
    const jobId = svc.start({ ...params('c1', 'x'), cwd: '/no/such/folder/for-delegates' })
    expect(svc.status('c1', jobId)).toMatchObject({ status: 'queued' })
    settle(0, ok('x'))
    const result = await svc.await('c1', jobId)
    expect(result?.error).toMatch(/no longer exists: \/no\/such\/folder/)
    expect(calls()).toBe(4)
  })

  it('a cancelled job says why: queued, running, and in a wait that was open', async () => {
    const results: Array<string | undefined> = []
    const emit: DelegateEmit = (e) => {
      if (e.type === 'agent:task-done') results.push(e.backgroundTask?.subagent?.result)
    }
    const svc = new DelegateJobService(
      ({ signal }) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )
    const ids = Array.from({ length: 5 }, (_, i) => svc.start(params('c1', `job-${i}`, emit)))
    const waits = ids.map((id) => svc.await('c1', id))

    svc.cancelAll('c1', 'all', 'Cancelled because its chat was deleted.')
    svc.clearConversation('c1')

    for (const wait of await Promise.all(waits)) {
      expect(wait).toMatchObject({
        success: false,
        error: 'Cancelled because its chat was deleted.'
      })
    }
    expect(results).toEqual(Array(5).fill('Cancelled because its chat was deleted.'))
    expect(svc.status('c1')).toEqual([])
  })

  it('cancel settles a queued job immediately and aborts a running one', async () => {
    const { runner, settle, calls } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const ids = Array.from({ length: 5 }, (_, i) => svc.start(params('c1', `job-${i}`)))
    expect(calls()).toBe(4)
    expect(svc.status('c1', ids[4])).toMatchObject({ status: 'queued' })

    expect(svc.cancel('c1', ids[4])).toBe(true)
    const queued = await svc.await('c1', ids[4])
    expect(queued?.success).toBe(false)
    expect(queued?.error).toMatch(/cancelled/i)

    expect(svc.cancel('c1', ids[0])).toBe(true)
    settle(0, {
      success: false,
      text: '',
      model: 'ollama:m',
      durationMs: 1,
      error: 'Delegate was cancelled.'
    })
    const running = await svc.await('c1', ids[0])
    expect(running?.error).toMatch(/cancelled/i)
    expect(svc.cancel('c1', 'dlg-missing')).toBe(false)
  })

  it('cancelAll aborts running jobs, drops queued ones and leaves other conversations alone', async () => {
    const { runner, settle, calls } = deferredRunner()
    const signals: AbortSignal[] = []
    const svc = new DelegateJobService((o) => {
      if (o.signal) signals.push(o.signal)
      return runner(o)
    })
    const c1 = Array.from({ length: 6 }, (_, i) => svc.start(params('c1', `c1-${i}`)))
    const c2 = svc.start(params('c2', 'c2-job'))
    expect(calls()).toBe(5) // c1's four slots + c2's one

    const outcome = svc.cancelAll('c1')
    expect(outcome).toEqual({ cancelled: c1, alreadyFinished: [] })
    // c1's runners see the abort; c2's does not.
    expect(signals.slice(0, 4).every((s) => s.aborted)).toBe(true)
    expect(signals[4].aborted).toBe(false)

    // Queued jobs settle at once as cancelled.
    for (const id of c1.slice(4)) {
      expect(await svc.await('c1', id)).toMatchObject({
        success: false,
        error: expect.stringMatching(/cancelled/i)
      })
    }

    // The running runners return on their abort; no queued job starts in the freed slots.
    for (let i = 0; i < 4; i++) settle(i, fail('Delegate was cancelled.'))
    for (const id of c1.slice(0, 4)) {
      expect(await svc.await('c1', id, 1)).toMatchObject({ success: false })
    }
    expect(calls()).toBe(5)
    expect((svc.status('c1') as { status: string }[]).every((j) => j.status === 'failed')).toBe(
      true
    )

    // c2 is untouched and still finishes normally.
    expect(svc.status('c2', c2)).toMatchObject({ status: 'running' })
    settle(4, ok('c2 done'))
    expect(await svc.await('c2', c2)).toMatchObject({ success: true, text: 'c2 done' })
  })

  it("cancelAll with scope 'queued' drops queued jobs and lets running ones finish", async () => {
    const { runner, settle, calls } = deferredRunner()
    const signals: AbortSignal[] = []
    const svc = new DelegateJobService((o) => {
      if (o.signal) signals.push(o.signal)
      return runner(o)
    })
    const jobs = Array.from({ length: 6 }, (_, i) => svc.start(params('c1', `c1-${i}`)))
    expect(calls()).toBe(4)

    expect(svc.cancelAll('c1', 'queued')).toEqual({
      cancelled: jobs.slice(4),
      alreadyFinished: []
    })
    expect(signals.some((s) => s.aborted)).toBe(false)
    for (const id of jobs.slice(4)) {
      expect(await svc.await('c1', id)).toMatchObject({
        success: false,
        error: expect.stringMatching(/cancelled/i)
      })
    }

    // The running jobs finish normally, and no queued job takes a freed slot.
    for (let i = 0; i < 4; i++) settle(i, ok(`done ${i}`))
    for (const id of jobs.slice(0, 4)) {
      expect(await svc.await('c1', id)).toMatchObject({ success: true })
    }
    expect(calls()).toBe(4)
  })

  it('cancelAll reports finished jobs without touching them', async () => {
    const { runner, settle } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const done = svc.start(params('c1', 'quick'))
    const live = svc.start(params('c1', 'slow'))
    settle(0, ok('finished'))
    await svc.await('c1', done)

    expect(svc.cancelAll('c1')).toEqual({ cancelled: [live], alreadyFinished: [done] })
    expect(svc.status('c1', done)).toMatchObject({ status: 'done', success: true })
    expect(svc.cancelAll('c-none')).toEqual({ cancelled: [], alreadyFinished: [] })
  })

  it('a cancelled running job emits task-done as failed, so its card ends', async () => {
    const events: StreamEvent[] = []
    const { runner, settle } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const jobId = svc.start(params('c1', 'x', (e) => events.push(e as StreamEvent)))
    svc.cancelAll('c1')
    settle(0, fail('Delegate was cancelled.'))
    await svc.await('c1', jobId)
    const done = events.find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: jobId, status: 'failed' })
    expect(done?.backgroundTask?.subagent?.result).toMatch(/cancelled/i)
  })

  it('a cancelled queued job emits queued task-started followed by failed task-done', async () => {
    const events: StreamEvent[] = []
    const { runner } = deferredRunner()
    const svc = new DelegateJobService(runner)
    for (let i = 0; i < 4; i++) svc.start(params('c1', `running-${i}`))
    const queued = svc.start(params('c1', 'waiting', (e) => events.push(e as StreamEvent)))
    expect(svc.status('c1', queued)).toMatchObject({ status: 'queued' })

    svc.cancelAll('c1', 'queued')

    expect(events.map((e) => e.type)).toEqual(['agent:task-started', 'agent:task-done'])
    expect(events[0].backgroundTask).toMatchObject({
      id: queued,
      taskType: 'delegate',
      status: 'queued',
      subagent: { source: 'kleron-delegate', prompt: 'waiting' }
    })
    expect(events[1].backgroundTask).toMatchObject({
      id: queued,
      taskType: 'delegate',
      status: 'failed',
      subagent: { source: 'kleron-delegate', prompt: 'waiting' }
    })
    expect(events[1].backgroundTask?.subagent?.model).toBeTruthy()
    expect(events[1].backgroundTask?.subagent?.result).toMatch(/cancelled/i)
  })
})

// A delegate's steps ride agent:task-updated with subagentStep, the same rail Claude-native and
// Antigravity children use, so the background-tasks store and SubagentDetail render them without a
// second pipeline.

describe('DelegateJobService — subagent activity events', () => {
  const step = (kind: SubagentStep['kind'], text: string): SubagentStep => ({
    kind,
    timestamp: 1_000,
    text
  })

  it('forwards each runner step as agent:task-updated carrying the step', async () => {
    const events: StreamEvent[] = []
    const emit: DelegateEmit = (e) => events.push(e as StreamEvent)

    const svc = new DelegateJobService(async (o) => {
      o.onStep?.(step('text', 'thinking'))
      o.onStep?.(step('tool-use', 'read_file'))
      return ok('done')
    })
    const jobId = svc.start(params('c1', 'go', emit))
    await svc.await('c1', jobId)

    const updates = events.filter((e) => e.type === 'agent:task-updated')
    expect(updates).toHaveLength(2)
    expect(updates[0].subagentStep).toMatchObject({ kind: 'text', text: 'thinking' })
    expect(updates[1].subagentStep).toMatchObject({ kind: 'tool-use', text: 'read_file' })
    // Every update identifies the job it belongs to, so the store merges by id.
    expect(updates.every((e) => e.backgroundTask?.id === jobId)).toBe(true)
  })

  // The prompt went out on task-started and the renderer merges by id; resending
  // it per step would be wasted IPC (mirrors StreamParserService.routeSubagentStep).
  it('omits the subagent payload on step updates', async () => {
    const events: StreamEvent[] = []
    const emit: DelegateEmit = (e) => events.push(e as StreamEvent)

    const svc = new DelegateJobService(async (o) => {
      o.onStep?.(step('text', 'x'))
      return ok('done')
    })
    await svc.await('c1', svc.start(params('c1', 'the full prompt', emit)))

    const started = events.find((e) => e.type === 'agent:task-started')
    const updated = events.find((e) => e.type === 'agent:task-updated')
    expect(started?.backgroundTask?.subagent?.prompt).toBe('the full prompt')
    expect(updated?.backgroundTask?.subagent).toBeUndefined()
  })

  it('still emits the start/done pair for a runner that reports no steps', async () => {
    const events: StreamEvent[] = []
    const emit: DelegateEmit = (e) => events.push(e as StreamEvent)

    const svc = new DelegateJobService(async () => ok('quiet'))
    await svc.await('c1', svc.start(params('c1', 'go', emit)))

    expect(events.map((e) => e.type)).toEqual(['agent:task-started', 'agent:task-done'])
  })

  it('orders steps between task-started and task-done', async () => {
    const events: StreamEvent[] = []
    const emit: DelegateEmit = (e) => events.push(e as StreamEvent)

    const svc = new DelegateJobService(async (o) => {
      o.onStep?.(step('text', 'a'))
      return ok('done')
    })
    await svc.await('c1', svc.start(params('c1', 'go', emit)))

    expect(events.map((e) => e.type)).toEqual([
      'agent:task-started',
      'agent:task-updated',
      'agent:task-done'
    ])
  })
})

const ROUTE: RouteDecision = {
  model: 'ollama:qwen3:8b',
  tier: 'local',
  baseTier: 'local',
  source: 'heuristic',
  profile: {
    taskClass: 'read-digest',
    complexity: 1,
    needsWrite: false,
    needsVision: false,
    needsLongCtx: false,
    confidence: 0.65
  },
  reasons: [],
  escalationPath: ['claude:haiku']
}

const fail = (error: string): DelegateRunResult => ({
  success: false,
  text: '',
  model: 'x',
  durationMs: 5,
  costUsd: 0.01,
  error
})

const routed = (
  emit: DelegateEmit = noopEmit,
  escalation: Parameters<DelegateJobService['start']>[0]['escalation'] | null = {
    model: 'claude:haiku',
    tier: 'cheap'
  }
): Parameters<DelegateJobService['start']>[0] => ({
  conversationId: 'c1',
  emit,
  model: ROUTE.model,
  prompt: 'summarize',
  route: ROUTE,
  ...(escalation && { escalation })
})

describe('DelegateJobService — escalation', () => {
  it('succeeds on the first run: one hop, no escalation', async () => {
    const ids: string[] = []
    const events: StreamEvent[] = []
    const svc = new DelegateJobService(async (o) => {
      ids.push(o.id)
      return ok('digest')
    })
    const jobId = svc.start(routed((e) => events.push(e as StreamEvent)))
    const result = await svc.await('c1', jobId)
    expect(result?.success).toBe(true)
    expect(ids).toEqual(['ollama:qwen3:8b'])
    const done = events.find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask?.route).toEqual({
      tier: 'local',
      model: 'ollama:qwen3:8b',
      source: 'heuristic',
      confidence: 0.65,
      profile: ROUTE.profile,
      reasons: [],
      hops: [{ model: 'ollama:qwen3:8b', tier: 'local' }]
    })
  })

  it('fail → hop → success: reruns once on the escalation model and records both hops', async () => {
    const ids: string[] = []
    const events: StreamEvent[] = []
    const svc = new DelegateJobService(async (o) => {
      ids.push(o.id)
      return o.id === 'ollama:qwen3:8b'
        ? fail('timed out')
        : { ...ok('better'), model: 'haiku', costUsd: 0.02 }
    })
    const jobId = svc.start(routed((e) => events.push(e as StreamEvent)))
    const result = await svc.await('c1', jobId)

    expect(ids).toEqual(['ollama:qwen3:8b', 'claude:haiku'])
    expect(result).toMatchObject({ success: true, text: 'better', model: 'haiku' })
    // The failed run's time and spend are kept.
    expect(result?.durationMs).toBe(6)
    expect(result?.costUsd).toBeCloseTo(0.03)
    expect(svc.status('c1', jobId)).toMatchObject({ model: 'claude:haiku', status: 'done' })

    const hop = events.find(
      (e) => e.type === 'agent:task-updated' && e.backgroundTask?.route?.model === 'claude:haiku'
    )
    expect(hop?.backgroundTask?.label).toContain('claude:haiku')
    const done = events.find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask?.route).toMatchObject({
      tier: 'cheap',
      model: 'claude:haiku',
      hops: [
        { model: 'ollama:qwen3:8b', tier: 'local', error: 'timed out' },
        { model: 'claude:haiku', tier: 'cheap' }
      ]
    })
  })

  it('fail → hop → fail: returns the escalated failure, never a third run', async () => {
    const ids: string[] = []
    const svc = new DelegateJobService(async (o) => {
      ids.push(o.id)
      return fail(`${o.id} broke`)
    })
    const events: StreamEvent[] = []
    const jobId = svc.start(routed((e) => events.push(e as StreamEvent)))
    const result = await svc.await('c1', jobId)
    expect(ids).toEqual(['ollama:qwen3:8b', 'claude:haiku'])
    expect(result).toMatchObject({ success: false, error: 'claude:haiku broke' })
    const done = events.find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask?.status).toBe('failed')
    expect(done?.backgroundTask?.route?.hops).toHaveLength(2)
  })

  it('frees the local server when it moves to a model that does not use it', async () => {
    const runner = vi.fn(async (o: { id: string; prompt: string }) =>
      o.prompt === 'summarize' && o.id.startsWith('ollama:')
        ? fail('boom')
        : new Promise<DelegateRunResult>(() => {})
    )
    const svc = new DelegateJobService(runner, undefined, (model) =>
      model.startsWith('ollama:') ? 'ollama-local:11434' : undefined
    )
    svc.start(routed())
    svc.start({ conversationId: 'c2', emit: noopEmit, model: 'ollama:m', prompt: 'waiting' })

    await vi.waitFor(() => expect(runner).toHaveBeenCalledTimes(3))
    expect(runner.mock.calls.map(([o]) => o.id).sort()).toEqual([
      'claude:haiku',
      'ollama:m',
      'ollama:qwen3:8b'
    ])
  })

  it('escalation disabled (no target): a failure is returned as-is', async () => {
    const ids: string[] = []
    const svc = new DelegateJobService(async (o) => {
      ids.push(o.id)
      return fail('nope')
    })
    const jobId = svc.start(routed(noopEmit, null))
    const result = await svc.await('c1', jobId)
    expect(ids).toEqual(['ollama:qwen3:8b'])
    expect(result?.error).toBe('nope')
  })

  it('cancelled mid-run: does not escalate', async () => {
    const { runner, settle, calls } = deferredRunner()
    const svc = new DelegateJobService(runner)
    const jobId = svc.start(routed())
    svc.cancel('c1', jobId)
    settle(0, fail('Delegate was cancelled.'))
    const result = await svc.await('c1', jobId)
    expect(result?.error).toBe('Delegate was cancelled.')
    expect(calls()).toBe(1)
  })

  it('cancelled mid-hop: the escalated run is aborted and its failure returned', async () => {
    const { runner, settle, calls } = deferredRunner()
    const signals: AbortSignal[] = []
    const svc = new DelegateJobService((o) => {
      if (o.signal) signals.push(o.signal)
      return runner(o)
    })
    const jobId = svc.start(routed())
    settle(0, fail('timed out'))
    await vi.waitFor(() => expect(calls()).toBe(2))
    svc.cancel('c1', jobId)
    expect(signals[1].aborted).toBe(true)
    settle(1, fail('Delegate was cancelled.'))
    const result = await svc.await('c1', jobId)
    expect(result).toMatchObject({ success: false, error: 'Delegate was cancelled.' })
    expect(calls()).toBe(2)
  })

  it('explicit/default jobs carry no route', async () => {
    const events: StreamEvent[] = []
    const svc = new DelegateJobService(async () => ok('x'))
    const jobId = svc.start(params('c1', 'x', (e) => events.push(e as StreamEvent)))
    await svc.await('c1', jobId)
    expect(events.every((e) => e.backgroundTask?.route === undefined)).toBe(true)
  })
})

describe('DelegateJobService — onFinished', () => {
  it('hands each run of an escalated job to the hook, once, after settling', async () => {
    const records: DelegateJobRecord[] = []
    const runner = vi
      .fn<DelegateRunner>()
      .mockResolvedValueOnce(fail('boom'))
      .mockResolvedValueOnce(ok('done'))
    const svc = new DelegateJobService(runner, (r) => records.push(r))
    const jobId = svc.start(routed())
    await svc.await('c1', jobId)
    expect(records).toHaveLength(1)
    const [rec] = records
    expect(rec).toMatchObject({
      jobId,
      conversationId: 'c1',
      model: 'claude:haiku',
      cancelled: false
    })
    expect(rec.runs.map((r) => r.model)).toEqual(['ollama:qwen3:8b', 'claude:haiku'])
    expect(rec.route?.tier).toBe('cheap')
    expect(rec.route?.hops).toHaveLength(2)
    expect(rec.params.route).toBe(ROUTE)
  })

  it('records a job cancelled while queued, with no runs', async () => {
    const records: DelegateJobRecord[] = []
    const { runner } = deferredRunner()
    const svc = new DelegateJobService(runner, (r) => records.push(r))
    const ids = Array.from({ length: 5 }, (_, i) => svc.start(params('c1', `p${i}`)))
    svc.cancel('c1', ids[4])
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ jobId: ids[4], cancelled: true, runs: [] })
  })

  it('a throwing hook does not break the job', async () => {
    const svc = new DelegateJobService(
      async () => ok('fine'),
      () => {
        throw new Error('db down')
      }
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await svc.await('c1', svc.start(params('c1', 'x')))
    expect(result?.success).toBe(true)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('DelegateJobService per-job runtime', () => {
  it('leaves runtime out when no layer resolved a value', async () => {
    const svc = new DelegateJobService(async (o) => ({
      success: true,
      text: 'ok',
      model: o.id,
      durationMs: 1,
      runtime: {}
    }))
    const jobId = svc.start({ ...params('c1', 'p'), model: 'ollama:m' })
    expect(await svc.await('c1', jobId)).not.toHaveProperty('runtime')
  })

  const runtime = { think: 'off' as const, numPredict: 2048 }

  it('hands the override to the runner and echoes it on the result', async () => {
    const seen: unknown[] = []
    const svc = new DelegateJobService(async (o) => {
      seen.push(o.runtime)
      return ok('x')
    })
    const jobId = svc.start({ ...params('c1', 'p'), runtime })
    const result = await svc.await('c1', jobId)
    expect(seen).toEqual([runtime])
    expect(result?.runtime).toEqual(runtime)
  })

  it('does not echo it for a model that is not Ollama', async () => {
    const svc = new DelegateJobService(async () => ok('x'))
    const jobId = svc.start({ ...params('c1', 'p'), model: 'claude:haiku', runtime })
    const result = await svc.await('c1', jobId)
    expect(result?.runtime).toBeUndefined()
  })

  it('leaves the result alone when no override was passed', async () => {
    const svc = new DelegateJobService(async () => ok('x'))
    const jobId = svc.start(params('c1', 'p'))
    const result = await svc.await('c1', jobId)
    expect(result).not.toHaveProperty('runtime')
  })

  it('forwards disallowBash to the runner when set', async () => {
    const seen: (boolean | undefined)[] = []
    const svc = new DelegateJobService(async (o) => {
      seen.push(o.disallowBash)
      return ok('x')
    })
    const j1 = svc.start({ ...params('widget:demo', 'p1'), disallowBash: true })
    const j2 = svc.start(params('c1', 'p2'))
    await svc.await('widget:demo', j1)
    await svc.await('c1', j2)
    expect(seen).toEqual([true, undefined])
  })
})
