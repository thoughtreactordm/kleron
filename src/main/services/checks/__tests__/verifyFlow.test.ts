import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VERIFY_MAX_FAILURES, type CheckRun, type VerifyChatEvent } from '../../../../shared/checks'
import type { KanbanCard } from '../../../../shared/kanban'
import { composeRunLog, type CheckRunRequest } from '../CheckRunner'
import { VerifyFlow, type VerifyFlowDeps } from '../verifyFlow'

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

  const fail = async (): Promise<void> => {
    next = Promise.resolve(makeRun('failed'))
    cards.set('c1', card('in-review'))
    await flow.start(ROOT, 'c1')
  }

  it("runs in the chat's folder, and a pass keeps the card in In Review and releases it", async () => {
    await flow.start(ROOT, 'c1')
    expect(runs).toEqual([{ dir: '/proj/wt', pmRoot: ROOT, cardId: 'c1', stage: 'verify' }])
    expect(cards.get('c1')!.status).toBe('in-review')
    expect(deps.reachedReview).toHaveBeenCalledWith(cards.get('c1'), ROOT)
    expect(events).toEqual([])
  })

  it('a card without a chat or worktree verifies in the checkout', async () => {
    chat = null
    await flow.start(ROOT, 'c1')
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
    await flow.start(ROOT, 'c1')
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
    await flow.start(ROOT, 'c1')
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
    await flow.start(ROOT, 'c1')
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
    expect(flow.start(ROOT, 'c1')).toBeNull()
    expect(runs).toHaveLength(0)
    expect(flow.isDeferred(ROOT, 'c1')).toBe(true)

    jobRunning = false
    next = Promise.resolve(makeRun('passed'))
    await flow.resumeDeferred('job-1')
    expect(flow.isDeferred(ROOT, 'c1')).toBe(false)
    expect(runs).toEqual([{ dir: '/wt/job', pmRoot: ROOT, cardId: 'c1', stage: 'verify' }])
    expect(passed).toHaveBeenCalledWith('job-1')
  })

  it('ignores a run whose card left In Review meanwhile, and a cancelled run', async () => {
    let settle!: (run: CheckRun) => void
    next = new Promise((resolve) => (settle = resolve))
    const done = flow.start(ROOT, 'c1')
    cards.set('c1', card('in-progress'))
    settle(makeRun('failed'))
    await done
    expect(events).toEqual([])
    cards.set('c1', card('in-review'))
    next = Promise.resolve(makeRun('cancelled'))
    await flow.start(ROOT, 'c1')
    expect(cards.get('c1')!.status).toBe('in-review')
  })

  it('starts one run per card at a time', async () => {
    let settle!: (run: CheckRun) => void
    next = new Promise((resolve) => (settle = resolve))
    const first = flow.start(ROOT, 'c1')
    expect(flow.start(ROOT, 'c1')).toBeNull()
    settle(makeRun('passed'))
    await first
    expect(runs).toHaveLength(1)
  })

  it('says why when the checks cannot run, and leaves the card in In Review', async () => {
    next = Promise.reject(new Error('checks.json is invalid.'))
    await flow.start(ROOT, 'c1')
    expect(deps.notify).toHaveBeenCalledWith(
      "Couldn't run the checks",
      expect.stringContaining('checks.json is invalid.')
    )
    expect(cards.get('c1')!.status).toBe('in-review')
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
    await flow.start(ROOT, 'c1')
    expect(cards.get('c1')!.status).toBe('in-progress')
    expect(events).toEqual([])
    expect(deps.notify).toHaveBeenCalledWith(
      'Checks failed on "Card one"',
      expect.stringContaining(`test failed in ${ROOT}`)
    )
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
