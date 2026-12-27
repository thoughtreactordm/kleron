import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CHECK_DEFAULTS,
  VERIFY_MAX_FAILURES,
  type CheckRun,
  type VerifyChatEvent
} from '../../../../shared/checks'
import type { KanbanCard } from '../../../../shared/kanban'
import type { ChildProcess } from '../../../platform/process'
import { CheckRunner, composeRunLog, type CheckRunRequest } from '../CheckRunner'
import {
  VerifyFlow,
  type VerifyFlowDeps,
  type VerifySettlement,
  type VerifyStartHandle
} from '../verifyFlow'
import { boundTaskIdCache, invalidateBoundTaskCache } from '../../../kleron-tools/conversation'

const ROOT = '/proj'

function makeRun(status: CheckRun['status'], over: Partial<CheckRun> = {}): CheckRun {
  return {
    id: 'run',
    dir: ROOT,
    pmRoot: ROOT,
    cardId: 'c1',
    stage: 'verify',
    status,
    sharedCheckout: false,
    startedAt: 0,
    results: [],
    digest: status === 'failed' ? 'Checks failed: 1 of 1 (verify, 1s).\n✗ lint' : undefined,
    ...over
  }
}

describe('VerifyFlow', () => {
  let cards: Map<string, KanbanCard>
  let runs: CheckRunRequest[]
  let next: Promise<CheckRun>
  let chat: { conversationId: string; dir: string | null } | null
  let events: VerifyChatEvent[]
  let deps: VerifyFlowDeps
  let flow: VerifyFlow

  const card = (status = 'in-review'): KanbanCard =>
    ({ taskId: 'c1', title: 'Card one', status }) as unknown as KanbanCard

  beforeEach(() => {
    cards = new Map([['c1', card()]])
    runs = []
    next = Promise.resolve(makeRun('passed'))
    chat = { conversationId: 'conv-1', dir: '/proj/wt' }
    events = []
    deps = {
      run: (req) => {
        runs.push(req)
        return next
      },
      board: () => ({
        getCard: async (id) => cards.get(id) ?? null,
        moveCard: async (id, status) => {
          const moved = { ...cards.get(id)!, status }
          cards.set(id, moved)
          return moved
        }
      }),
      verifies: () => true,
      chatFor: () => chat,
      defaultDir: () => ROOT,
      reachedReview: vi.fn(),
      releaseChat: vi.fn(),
      toChat: (e) => events.push(e),
      notify: vi.fn()
    }
    flow = new VerifyFlow(deps)
  })

  const awaitActive = async (handle: VerifyStartHandle | null): Promise<VerifySettlement> => {
    expect(handle).not.toBeNull()
    if (!handle || handle.kind !== 'active') throw new Error('expected active handle')
    return await handle.promise
  }

  const fail = async (): Promise<void> => {
    next = Promise.resolve(makeRun('failed'))
    cards.set('c1', card('in-review'))
    await awaitActive(flow.start(ROOT, 'c1'))
  }

  it("runs in the chat's folder, and a pass keeps the card in In Review and releases it", async () => {
    await awaitActive(flow.start(ROOT, 'c1'))
    expect(runs).toEqual([
      expect.objectContaining({
        dir: '/proj/wt',
        pmRoot: ROOT,
        cardId: 'c1',
        stage: 'verify',
        trigger: 'verify',
        conversationId: 'conv-1'
      })
    ])
    expect(cards.get('c1')!.status).toBe('in-review')
    expect(deps.reachedReview).toHaveBeenCalledWith(cards.get('c1'), ROOT)
    expect(events).toEqual([])
  })

  it('a card without a chat or worktree verifies in the checkout', async () => {
    chat = null
    await awaitActive(flow.start(ROOT, 'c1'))
    expect(runs[0].dir).toBe(ROOT)
  })

  it('a fail sends the digest into the chat and moves the card back to In Progress', async () => {
    await fail()
    expect(cards.get('c1')!.status).toBe('in-progress')
    expect(events).toEqual([
      expect.objectContaining({ kind: 'bounce', conversationId: 'conv-1', failures: 1 })
    ])
    expect(events[0].digest).toContain('✗ lint')
    expect(deps.reachedReview).not.toHaveBeenCalled()
  })

  it(`stops sending after ${VERIFY_MAX_FAILURES} failures in a row and posts the stuck choices`, async () => {
    for (let i = 0; i < VERIFY_MAX_FAILURES; i++) await fail()
    expect(events.map((e) => e.kind)).toEqual(['bounce', 'bounce', 'stuck'])
    expect(events[2].failures).toBe(VERIFY_MAX_FAILURES)
  })

  it('a pass resets the run of failures', async () => {
    await fail()
    await fail()
    cards.set('c1', card('in-review'))
    next = Promise.resolve(makeRun('passed'))
    await awaitActive(flow.start(ROOT, 'c1'))
    await fail()
    expect(events.at(-1)).toMatchObject({ kind: 'bounce', failures: 1 })
  })

  it('a hint and retry sends the digest again with the hint and a fresh run of tries', async () => {
    for (let i = 0; i < VERIFY_MAX_FAILURES; i++) await fail()
    await flow.resolveStuck({
      pmRoot: ROOT,
      cardId: 'c1',
      conversationId: 'conv-1',
      action: 'retry',
      hint: 'run the formatter'
    })
    expect(events.at(-1)).toMatchObject({ kind: 'bounce', hint: 'run the formatter' })
    await fail()
    expect(events.at(-1)).toMatchObject({ kind: 'bounce', failures: 1 })
    await expect(
      flow.resolveStuck({ pmRoot: ROOT, cardId: 'c1', conversationId: 'conv-1', action: 'todo' })
    ).rejects.toThrow(/isn't stuck/)
  })

  it('To Do moves the card there and releases the chat', async () => {
    for (let i = 0; i < VERIFY_MAX_FAILURES; i++) await fail()
    await flow.resolveStuck({
      pmRoot: ROOT,
      cardId: 'c1',
      conversationId: 'conv-1',
      action: 'todo'
    })
    expect(cards.get('c1')!.status).toBe('todo')
    expect(deps.releaseChat).toHaveBeenCalledWith(ROOT, 'c1', 'conv-1')
  })

  it('a squad job gets the digest itself and the board is left to its routing', async () => {
    const failed = vi.fn()
    flow.setSquad({ jobFor: () => ({ jobId: 'job-1', dir: '/wt/job' }), failed })
    next = Promise.resolve(makeRun('failed'))
    await awaitActive(flow.start(ROOT, 'c1'))
    expect(runs[0].dir).toBe('/wt/job')
    expect(failed).toHaveBeenCalledWith('job-1', expect.stringContaining('✗ lint'))
    expect(cards.get('c1')!.status).toBe('in-review')
    expect(events).toEqual([])
  })

  it('calls squad.passed when checks pass on a squad job and keeps card in In Review (SH10)', async () => {
    const passed = vi.fn()
    const failed = vi.fn()
    flow.setSquad({ jobFor: () => ({ jobId: 'job-1', dir: '/wt/job' }), passed, failed })
    next = Promise.resolve(makeRun('passed'))
    await awaitActive(flow.start(ROOT, 'c1'))
    expect(runs[0].dir).toBe('/wt/job')
    expect(passed).toHaveBeenCalledWith('job-1')
    expect(failed).not.toHaveBeenCalled()
    expect(cards.get('c1')!.status).toBe('in-review')
  })

  it('defers verification while a squad job is still running and runs in its worktree on settle (SH10)', async () => {
    let jobRunning = true
    const passed = vi.fn()
    flow.setSquad({
      jobFor: () => ({ jobId: 'job-1', dir: '/wt/job', running: jobRunning }),
      passed,
      failed: vi.fn()
    })
    expect(flow.start(ROOT, 'c1')).toEqual({ kind: 'deferred', jobId: 'job-1' })
    expect(runs).toHaveLength(0)
    expect(flow.isDeferred(ROOT, 'c1')).toBe(true)

    jobRunning = false
    next = Promise.resolve(makeRun('passed'))
    await awaitActive(flow.resumeDeferred('job-1'))
    expect(flow.isDeferred(ROOT, 'c1')).toBe(false)
    expect(runs).toEqual([
      expect.objectContaining({
        dir: '/wt/job',
        pmRoot: ROOT,
        cardId: 'c1',
        stage: 'verify',
        trigger: 'verify'
      })
    ])
    expect(passed).toHaveBeenCalledWith('job-1')
  })

  it('ignores a run whose card left In Review meanwhile, and a cancelled run', async () => {
    let settle!: (run: CheckRun) => void
    next = new Promise((resolve) => (settle = resolve))
    const handle = flow.start(ROOT, 'c1')
    cards.set('c1', card('in-progress'))
    settle(makeRun('failed'))
    await awaitActive(handle)
    expect(events).toEqual([])
    cards.set('c1', card('in-review'))
    next = Promise.resolve(makeRun('cancelled'))
    await awaitActive(flow.start(ROOT, 'c1'))
    expect(cards.get('c1')!.status).toBe('in-review')
  })

  it('starts one run per card at a time and joins an already in-flight run', async () => {
    let settle!: (run: CheckRun) => void
    next = new Promise((resolve) => (settle = resolve))
    const first = flow.start(ROOT, 'c1')
    const second = flow.start(ROOT, 'c1')
    expect(first.kind).toBe('active')
    expect(second).toEqual(first)
    settle(makeRun('passed'))
    await awaitActive(first)
    expect(runs).toHaveLength(1)
  })

  it('says why when the checks cannot run, leaves the card in In Review, and notifies the owning chat', async () => {
    next = Promise.reject(new Error('checks.json is invalid.'))
    const settlement = await awaitActive(flow.start(ROOT, 'c1'))
    expect(settlement).toMatchObject({ outcome: 'start-failed', error: 'checks.json is invalid.' })
    expect(deps.notify).toHaveBeenCalledWith(
      "Couldn't run the checks",
      expect.stringContaining('checks.json is invalid.')
    )
    expect(cards.get('c1')!.status).toBe('in-review')
    expect(events).toEqual([
      expect.objectContaining({
        kind: 'start-failed',
        conversationId: 'conv-1',
        cardId: 'c1',
        reason: 'checks.json is invalid.'
      })
    ])
  })

  it('route 1 (no binding): routes failures and notices to fallbackConversationId without assigning', async () => {
    chat = null
    deps.chatDir = (_pmRoot, convId) => (convId === 'conv-fallback' ? '/proj/fallback-wt' : null)
    next = Promise.resolve(makeRun('failed'))
    await awaitActive(flow.start(ROOT, 'c1', { fallbackConversationId: 'conv-fallback' }))
    expect(runs[0]).toMatchObject({
      dir: '/proj/fallback-wt',
      conversationId: 'conv-fallback',
      trigger: 'verify'
    })
    expect(cards.get('c1')!.status).toBe('in-progress')
    expect(events).toEqual([
      expect.objectContaining({ kind: 'bounce', conversationId: 'conv-fallback', failures: 1 })
    ])
    expect(deps.notify).not.toHaveBeenCalled()
  })

  it('route 2 (user cancel C10): keeps card in In Review, notifies chat, and kickBack moves to In Progress', async () => {
    next = Promise.resolve(makeRun('cancelled', { id: 'run-u1', cancelReason: 'user' }))
    await awaitActive(flow.start(ROOT, 'c1'))

    expect(cards.get('c1')!.status).toBe('in-review')
    expect(deps.reachedReview).not.toHaveBeenCalled()
    expect(events).toEqual([
      expect.objectContaining({
        kind: 'cancelled',
        conversationId: 'conv-1',
        cardId: 'c1',
        runId: 'run-u1'
      })
    ])

    const kicked = await flow.kickBack(ROOT, 'run-u1')
    expect(kicked).toBe(true)
    expect(cards.get('c1')!.status).toBe('in-progress')
    expect(events.at(-1)).toMatchObject({
      kind: 'kicked-back',
      conversationId: 'conv-1',
      cardId: 'c1',
      runId: 'run-u1'
    })
    // Second kickBack is a no-op since card is no longer In Review.
    expect(await flow.kickBack(ROOT, 'run-u1')).toBe(false)
  })

  it('route 2 (cancel with kickBack C10): moves card to In Progress and emits a single kicked-back notice', async () => {
    let settle!: (run: CheckRun) => void
    const runPromise = new Promise<CheckRun>((resolve) => (settle = resolve))
    deps.start = (req) => {
      runs.push(req)
      return { runId: 'run-kb-1', done: runPromise }
    }
    const handle = flow.start(ROOT, 'c1')
    expect(handle.kind).toBe('active')
    if (handle.kind !== 'active') return

    flow.markKickBackOnCancel(handle.runId)
    settle(makeRun('cancelled', { id: 'run-kb-1', cancelReason: 'user' }))
    await handle.promise

    expect(cards.get('c1')!.status).toBe('in-progress')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      kind: 'kicked-back',
      conversationId: 'conv-1',
      cardId: 'c1',
      runId: 'run-kb-1'
    })
  })

  it('kickBack works for a persisted cancelled verify run via deps.getRun', async () => {
    deps.getRun = (_pmRoot, runId) =>
      runId === 'run-persisted'
        ? makeRun('cancelled', {
            id: 'run-persisted',
            cancelReason: 'user',
            trigger: 'verify',
            conversationId: 'conv-persisted'
          })
        : null
    expect(await flow.kickBack(ROOT, 'run-persisted')).toBe(true)
    expect(cards.get('c1')!.status).toBe('in-progress')
    expect(events).toEqual([
      expect.objectContaining({
        kind: 'kicked-back',
        conversationId: 'conv-persisted',
        runId: 'run-persisted'
      })
    ])
  })

  it('route 2 (concurrent same-dir runs): queues FIFO through CheckRunner and delivers both cards to their chats', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kleron-vf-queue-'))
    try {
      const children: Array<{ finish: (code: number) => void }> = []
      const runner = new CheckRunner({
        spawn: () => {
          const proc = Object.assign(new EventEmitter(), {
            stdout: new PassThrough(),
            stderr: new PassThrough(),
            kill: () => true
          }) as unknown as ChildProcess
          children.push({ finish: (code) => proc.emit('close', code) })
          return proc
        },
        loadChecks: () => ({
          status: 'ok',
          checks: [{ ...CHECK_DEFAULTS, on: ['verify'], name: 'lint', command: 'lint' }]
        }),
        isSharedCheckout: () => false
      })

      cards.set('c2', {
        taskId: 'c2',
        title: 'Card two',
        status: 'in-review'
      } as unknown as KanbanCard)
      const chatsByCard: Record<string, { conversationId: string; dir: string }> = {
        c1: { conversationId: 'conv-1', dir },
        c2: { conversationId: 'conv-2', dir }
      }
      const queuedFlow = new VerifyFlow({
        ...deps,
        run: (req) => runner.run(req),
        chatFor: (_pmRoot, cardId) => chatsByCard[cardId] ?? null,
        defaultDir: () => dir
      })

      const h1 = queuedFlow.start(dir, 'c1')
      const h2 = queuedFlow.start(dir, 'c2')
      expect(children).toHaveLength(1)

      children[0].finish(1)
      await awaitActive(h1)
      await vi.waitFor(() => expect(children).toHaveLength(2))
      children[1].finish(1)
      await awaitActive(h2)

      expect(events.map((e) => [e.cardId, e.conversationId, e.kind])).toEqual([
        ['c1', 'conv-1', 'bounce'],
        ['c2', 'conv-2', 'bounce']
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('route 4 (old squad job): prefers the current chat binding when it is not the squad job chat', async () => {
    const failed = vi.fn()
    flow.setSquad({
      jobFor: () => ({ jobId: 'old-job', dir: '/wt/old-squad', chatId: 'conv-squad' }),
      failed
    })
    next = Promise.resolve(makeRun('failed'))
    await awaitActive(flow.start(ROOT, 'c1'))

    // Bound chat is conv-1 !== conv-squad, so conv-1 wins over the finished squad job.
    expect(runs[0]).toMatchObject({ dir: '/proj/wt', conversationId: 'conv-1' })
    expect(failed).not.toHaveBeenCalled()
    expect(cards.get('c1')!.status).toBe('in-progress')
    expect(events).toEqual([
      expect.objectContaining({ kind: 'bounce', conversationId: 'conv-1', failures: 1 })
    ])
  })

  it('route 4 (squad job): routes to squad job when bound chat is the squad job own chat', async () => {
    const failed = vi.fn()
    chat = { conversationId: 'conv-squad', dir: '/wt/squad' }
    flow.setSquad({
      jobFor: () => ({ jobId: 'job-2', dir: '/wt/squad', chatId: 'conv-squad' }),
      failed
    })
    next = Promise.resolve(makeRun('failed'))
    await awaitActive(flow.start(ROOT, 'c1'))

    expect(runs[0]).toMatchObject({ dir: '/wt/squad', conversationId: 'conv-squad' })
    expect(failed).toHaveBeenCalledWith('job-2', expect.stringContaining('✗ lint'))
    expect(events).toEqual([])
  })

  it('route 3 (cache invalidation): invalidateBoundTaskCache drops entries by taskId and conversationId', () => {
    boundTaskIdCache.clear()
    boundTaskIdCache.set('conv-a', 'task-1')
    boundTaskIdCache.set('conv-b', 'task-2')
    boundTaskIdCache.set('conv-c', 'task-1')

    invalidateBoundTaskCache('task-1')
    expect(boundTaskIdCache.has('conv-a')).toBe(false)
    expect(boundTaskIdCache.has('conv-c')).toBe(false)
    expect(boundTaskIdCache.get('conv-b')).toBe('task-2')

    invalidateBoundTaskCache('other', 'conv-b')
    expect(boundTaskIdCache.has('conv-b')).toBe(false)
  })

  it('notifies the user with failing check names and dir when an unbound card fails', async () => {
    chat = null
    next = Promise.resolve(
      makeRun('failed', {
        results: [
          {
            name: 'test',
            command: 'npm run test:run',
            parser: 'vitest',
            blocking: 'hard',
            status: 'failed',
            exitCode: 1,
            failures: [],
            failureCount: 1
          }
        ]
      })
    )
    await awaitActive(flow.start(ROOT, 'c1'))
    expect(cards.get('c1')!.status).toBe('in-progress')
    expect(events).toEqual([])
    expect(deps.notify).toHaveBeenCalledWith(
      'Checks failed on "Card one"',
      expect.stringContaining(`test failed in ${ROOT}`)
    )
  })

  it('in-call delivery claim (C5): confirmDelivery suppresses duplicate bounce while moving card back', async () => {
    let settle!: (run: CheckRun) => void
    const runPromise = new Promise<CheckRun>((resolve) => (settle = resolve))
    deps.start = (req) => {
      runs.push(req)
      return { runId: 'chk-fast-1', done: runPromise }
    }
    const handle = flow.start(ROOT, 'c1')
    expect(handle.kind).toBe('active')
    if (handle.kind !== 'active') return
    expect(handle.runId).toBe('chk-fast-1')
    expect(flow.claimDelivery(handle.runId)).toBe(true)

    settle(makeRun('failed', { id: 'chk-fast-1' }))
    const settlement = await handle.promise
    expect(settlement.outcome).toBe('failed')
    expect(cards.get('c1')!.status).toBe('in-progress')
    expect(events).toEqual([])

    flow.confirmDelivery(handle.runId)
    expect(events).toEqual([])
  })

  it('in-call delivery claim (C5): releaseDelivery before settle lets settle send follow-up once', async () => {
    let settle!: (run: CheckRun) => void
    const runPromise = new Promise<CheckRun>((resolve) => (settle = resolve))
    deps.start = (req) => {
      runs.push(req)
      return { runId: 'chk-slow-1', done: runPromise }
    }
    const handle = flow.start(ROOT, 'c1')
    if (handle.kind !== 'active') throw new Error('expected active')
    expect(flow.claimDelivery(handle.runId)).toBe(true)
    flow.releaseDelivery(handle.runId)

    settle(makeRun('failed', { id: 'chk-slow-1' }))
    await handle.promise
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ kind: 'bounce', runId: 'chk-slow-1' })
  })

  it('in-call delivery claim (C5): releaseDelivery after settle flushes held follow-up exactly once', async () => {
    let settle!: (run: CheckRun) => void
    const runPromise = new Promise<CheckRun>((resolve) => (settle = resolve))
    deps.start = (req) => {
      runs.push(req)
      return { runId: 'chk-race-1', done: runPromise }
    }
    const handle = flow.start(ROOT, 'c1')
    if (handle.kind !== 'active') throw new Error('expected active')
    expect(flow.claimDelivery(handle.runId)).toBe(true)

    settle(makeRun('failed', { id: 'chk-race-1' }))
    await handle.promise
    expect(events).toEqual([])

    flow.releaseDelivery(handle.runId)
    flow.releaseDelivery(handle.runId)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ kind: 'bounce', runId: 'chk-race-1' })
  })

  it('CheckRunner.latestForCard checks active and queued runs before persisted store', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kleron-latest-card-'))
    try {
      const children: Array<{ finish: (code: number) => void }> = []
      const stored = makeRun('failed', { id: 'stored-1', cardId: 'c1', dir, pmRoot: dir })
      const runner = new CheckRunner({
        spawn: () => {
          const proc = Object.assign(new EventEmitter(), {
            stdout: new PassThrough(),
            stderr: new PassThrough(),
            kill: () => true
          }) as unknown as ChildProcess
          children.push({ finish: (code) => proc.emit('close', code) })
          return proc
        },
        loadChecks: () => ({
          status: 'ok',
          checks: [{ ...CHECK_DEFAULTS, on: ['verify'], name: 'lint', command: 'lint' }]
        }),
        store: () => ({
          save: () => {},
          get: () => null,
          tail: () => null,
          latestForCard: (cardId) => (cardId === 'c1' ? [stored] : []),
          latestForDir: () => [],
          recent: () => [stored],
          delete: () => false
        }),
        isSharedCheckout: () => false
      })

      // Only persisted run exists initially.
      expect(runner.latestForCard(dir, 'c1')?.id).toBe('stored-1')

      // Start an active run for c2 and a queued run for c1 in the same dir.
      const h2 = runner.start({ dir, pmRoot: dir, cardId: 'c2' })
      const h1 = runner.start({ dir, pmRoot: dir, cardId: 'c1' })
      expect(runner.latestForCard(dir, 'c2')).toMatchObject({ id: h2.runId, status: 'running' })
      expect(runner.latestForCard(dir, 'c1')).toMatchObject({ id: h1.runId, status: 'queued' })

      children[0].finish(0)
      await h2.done
      await vi.waitFor(() => expect(children).toHaveLength(2))
      expect(runner.latestForCard(dir, 'c1')).toMatchObject({ id: h1.runId, status: 'running' })

      children[1].finish(0)
      await h1.done
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('composeRunLog appends the run dir and digest footer on failed runs', () => {
    const failedRun = makeRun('failed', {
      digest: 'Checks failed: 1 of 1 (verify, 1.0s).\n✗ test (1 failing)'
    })
    const log = composeRunLog(failedRun, () => '')
    expect(log).toContain(`── Summary (${ROOT}) ──`)
    expect(log).toContain('✗ test (1 failing)')
  })
})
