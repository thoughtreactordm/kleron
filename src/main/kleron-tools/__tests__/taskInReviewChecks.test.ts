import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckRun, VerifyChatEvent } from '../../../shared/checks'
import type { KanbanCard } from '../../../shared/kanban'
import type { CheckRunHandle } from '../../services/checks/CheckRunner'
import { VerifyFlow } from '../../services/checks/verifyFlow'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))

vi.mock('../../services/windowBroadcast', () => ({
  broadcast: () => {},
  onBroadcast: () => () => {}
}))

vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'archive.kanban' ? false : undefined),
    getMode: () => 'advanced'
  }
}))

vi.mock('../../services/ChatDatabase', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const dbs = new Map<string, InstanceType<typeof DatabaseSync>>()
  return {
    getChatDatabase: (projectPath: string) => {
      let db = dbs.get(projectPath)
      if (!db) {
        db = new DatabaseSync(':memory:')
        db.exec(
          `CREATE TABLE task_worktrees (
             task_id TEXT PRIMARY KEY, worktree_id TEXT,
             conversation_id TEXT, created_at TEXT NOT NULL)`
        )
        dbs.set(projectPath, db)
      }
      return db
    },
    searchMessages: () => [],
    hashProjectPath: (projectPath: string) => projectPath
  }
})

const hoisted = vi.hoisted(() => ({
  flow: null as VerifyFlow | null,
  getRun: vi.fn<(pmRoot: string, runId: string) => CheckRun | null>(() => null),
  latestForCard: vi.fn<(pmRoot: string, cardId: string) => CheckRun | null>(() => null)
}))

vi.mock('../../services/checks', () => ({
  checkRunner: {
    getRun: (pmRoot: string, runId: string) => hoisted.getRun(pmRoot, runId),
    latestForCard: (pmRoot: string, cardId: string) => hoisted.latestForCard(pmRoot, cardId)
  },
  checkoutDirOf: (pmRoot: string) => pmRoot
}))

vi.mock('../../services/checks/verifyFlowMain', () => ({
  verifyFlow: {
    verifies: (root: string | null | undefined) => hoisted.flow!.verifies(root),
    start: (pmRoot: string, cardId: string, opts?: { fallbackConversationId?: string | null }) =>
      hoisted.flow!.start(pmRoot, cardId, opts),
    claimDelivery: (runId: string) => hoisted.flow!.claimDelivery(runId),
    confirmDelivery: (runId: string) => hoisted.flow!.confirmDelivery(runId),
    releaseDelivery: (runId: string) => hoisted.flow!.releaseDelivery(runId)
  },
  startVerifyOnEntry: (card: KanbanCard) => card
}))

import { kanbanServiceFor } from '../../services/KanbanService'
import { assignTaskToConversation } from '../../services/TaskWorktreeService'
import { showOnlyFolder } from '../../services/__tests__/spaceFixtures'
import type { KleronToolContext } from '../core'
import { boundTaskIdCache } from '../conversation'
import {
  IN_REVIEW_MIN_WAIT_MS,
  IN_REVIEW_WAIT_BUDGET_MS,
  taskInReview,
  taskStatus
} from '../kanban'

function makeRun(status: CheckRun['status'], over: Partial<CheckRun> = {}): CheckRun {
  return {
    id: 'chk-1',
    dir: '/proj',
    pmRoot: '/proj',
    cardId: 'card-1',
    stage: 'verify',
    status,
    sharedCheckout: false,
    startedAt: 1000,
    finishedAt: status === 'running' || status === 'queued' ? undefined : 2500,
    durationMs: status === 'running' || status === 'queued' ? undefined : 1500,
    results: [
      {
        name: 'lint',
        command: 'npm run lint',
        parser: 'lines',
        blocking: 'hard',
        status: status === 'failed' ? 'failed' : status === 'passed' ? 'passed' : 'pending',
        exitCode: status === 'failed' ? 1 : status === 'passed' ? 0 : null,
        durationMs: status === 'running' || status === 'queued' ? undefined : 1500,
        failures: [],
        failureCount: status === 'failed' ? 2 : 0
      }
    ],
    digest: status === 'failed' ? 'Checks failed: 1 of 1.\n✗ lint (2 errors)' : undefined,
    ...over
  }
}

let root: string
let cardId: string
let events: VerifyChatEvent[]
let nextHandle: () => CheckRunHandle

function makeCtx(over: Partial<KleronToolContext> = {}): KleronToolContext {
  return {
    conversationId: 'conv-1',
    cwd: root,
    brand: 'claude',
    emit: () => {},
    requestDecision: async () => ({ behavior: 'allow' }) as never,
    ...over
  }
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'kleron-inreview-checks-'))
  showOnlyFolder(root)
  const svc = kanbanServiceFor(root)
  await svc.init()
  const card = await svc.createCard({ title: 'WS70-3 card', status: 'in-progress' })
  cardId = card.taskId
  assignTaskToConversation(root, { taskId: cardId, conversationId: 'conv-1' })
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

beforeEach(async () => {
  vi.useFakeTimers()
  boundTaskIdCache.clear()
  events = []
  hoisted.getRun.mockReset().mockReturnValue(null)
  hoisted.latestForCard.mockReset().mockReturnValue(null)
  await kanbanServiceFor(root).moveCard(cardId, 'in-progress')

  nextHandle = () => ({
    runId: 'chk-default',
    done: Promise.resolve(makeRun('passed', { id: 'chk-default', cardId, pmRoot: root, dir: root }))
  })

  hoisted.flow = new VerifyFlow({
    start: () => nextHandle(),
    board: (pmRoot) => kanbanServiceFor(pmRoot),
    verifies: () => true,
    chatFor: (_pmRoot, id) => (id === cardId ? { conversationId: 'conv-1', dir: root } : null),
    defaultDir: () => root,
    reachedReview: vi.fn(),
    releaseChat: vi.fn(),
    toChat: (e) => events.push(e),
    notify: vi.fn()
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('kleron_task_in_review in-call verify & exactly-once delivery (WS70-3)', () => {
  it('fast pass (<45s) returns structured check results + runId with no follow-up message', async () => {
    let settle!: (run: CheckRun) => void
    const done = new Promise<CheckRun>((resolve) => (settle = resolve))
    nextHandle = () => ({ runId: 'chk-pass-1', done })

    const pending = taskInReview.handler({}, makeCtx())
    await vi.advanceTimersByTimeAsync(2_000)
    settle(makeRun('passed', { id: 'chk-pass-1', cardId, pmRoot: root, dir: root }))

    const res = await pending
    expect(res.isError).toBeFalsy()
    const payload = JSON.parse(res.content)
    expect(payload).toMatchObject({
      taskId: cardId,
      status: 'in-review',
      runId: 'chk-pass-1',
      checkRun: {
        runId: 'chk-pass-1',
        status: 'passed',
        checks: [{ name: 'lint', status: 'passed', durationMs: 1500, failureCount: 0 }]
      }
    })
    expect(payload.digest).toBeUndefined()
    expect(events).toEqual([])
  })

  it('fast fail (<45s) returns structured failure + digest in-call and skips duplicate follow-up message', async () => {
    let settle!: (run: CheckRun) => void
    const done = new Promise<CheckRun>((resolve) => (settle = resolve))
    nextHandle = () => ({ runId: 'chk-fail-1', done })

    const pending = taskInReview.handler({}, makeCtx())
    await vi.advanceTimersByTimeAsync(3_000)
    settle(makeRun('failed', { id: 'chk-fail-1', cardId, pmRoot: root, dir: root }))

    const res = await pending
    expect(res.isError).toBeFalsy()
    const payload = JSON.parse(res.content)
    expect(payload).toMatchObject({
      taskId: cardId,
      status: 'in-progress',
      runId: 'chk-fail-1',
      digest: expect.stringContaining('✗ lint'),
      checkRun: {
        runId: 'chk-fail-1',
        status: 'failed',
        checks: [{ name: 'lint', status: 'failed', durationMs: 1500, failureCount: 2 }],
        digest: expect.stringContaining('✗ lint')
      }
    })
    expect((await kanbanServiceFor(root).getCard(cardId))?.status).toBe('in-progress')
    expect(events).toEqual([])
  })

  it('slow run (>45s) returns runId + end-turn guidance and sends follow-up message once on finish', async () => {
    let settle!: (run: CheckRun) => void
    const done = new Promise<CheckRun>((resolve) => (settle = resolve))
    nextHandle = () => ({ runId: 'chk-slow-1', done })
    hoisted.getRun.mockReturnValue(
      makeRun('running', { id: 'chk-slow-1', cardId, pmRoot: root, dir: root })
    )

    const pending = taskInReview.handler({}, makeCtx())
    await vi.advanceTimersByTimeAsync(IN_REVIEW_WAIT_BUDGET_MS)

    const res = await pending
    const payload = JSON.parse(res.content)
    expect(payload).toMatchObject({
      taskId: cardId,
      status: 'in-review',
      runId: 'chk-slow-1',
      checkRun: { runId: 'chk-slow-1', status: 'running' },
      verify: expect.stringContaining('end your turn')
    })
    expect(events).toEqual([])

    settle(makeRun('failed', { id: 'chk-slow-1', cardId, pmRoot: root, dir: root }))
    await vi.waitFor(() => expect(events).toHaveLength(1))
    expect(events[0]).toMatchObject({
      kind: 'bounce',
      runId: 'chk-slow-1',
      conversationId: 'conv-1'
    })
  })

  it('counts approval wait time (gateOr) toward the 45s budget and hands off immediately when <5s remain', async () => {
    let settle!: (run: CheckRun) => void
    const done = new Promise<CheckRun>((resolve) => (settle = resolve))
    nextHandle = () => ({ runId: 'chk-queued-1', done })
    hoisted.getRun.mockReturnValue(
      makeRun('queued', { id: 'chk-queued-1', cardId, pmRoot: root, dir: root })
    )

    const ctx = makeCtx({
      requestDecision: async () => {
        const waitMs = IN_REVIEW_WAIT_BUDGET_MS - IN_REVIEW_MIN_WAIT_MS + 1_000
        await new Promise((r) => setTimeout(r, waitMs))
        return { behavior: 'allow' } as never
      }
    })

    const pending = taskInReview.handler({}, ctx)
    // Advance just past approval wait (41s) — <5s left, so no extra wait timer should block.
    await vi.advanceTimersByTimeAsync(41_000)

    const res = await pending
    const payload = JSON.parse(res.content)
    expect(payload).toMatchObject({
      runId: 'chk-queued-1',
      checkRun: { runId: 'chk-queued-1', status: 'queued' },
      verify: expect.stringContaining('end your turn')
    })

    // Follow-up message still delivers once when run finishes.
    settle(makeRun('failed', { id: 'chk-queued-1', cardId, pmRoot: root, dir: root }))
    await vi.waitFor(() => expect(events).toHaveLength(1))
    expect(events[0]).toMatchObject({ kind: 'bounce', runId: 'chk-queued-1' })
  })

  it('subtracts partial approval wait from remaining 45s budget', async () => {
    let settle!: (run: CheckRun) => void
    const done = new Promise<CheckRun>((resolve) => (settle = resolve))
    nextHandle = () => ({ runId: 'chk-budget-1', done })

    const ctx = makeCtx({
      requestDecision: async () => {
        await new Promise((r) => setTimeout(r, 20_000))
        return { behavior: 'allow' } as never
      }
    })

    let resolved = false
    const pending = taskInReview.handler({}, ctx).then((r) => {
      resolved = true
      return r
    })

    // 20s approval + 24s run = 44s total -> still waiting.
    await vi.advanceTimersByTimeAsync(44_000)
    expect(resolved).toBe(false)

    // 1s more -> 45s total -> times out and hands off!
    await vi.advanceTimersByTimeAsync(1_000)
    const res = await pending
    expect(resolved).toBe(true)
    expect(JSON.parse(res.content)).toMatchObject({
      runId: 'chk-budget-1',
      checkRun: { runId: 'chk-budget-1', status: 'running' }
    })

    settle(makeRun('passed', { id: 'chk-budget-1', cardId, pmRoot: root, dir: root }))
  })

  it('aborted MCP call releases claim so follow-up message goes out once when run finishes', async () => {
    let settle!: (run: CheckRun) => void
    const done = new Promise<CheckRun>((resolve) => (settle = resolve))
    let started = false
    nextHandle = () => {
      started = true
      return { runId: 'chk-abort-1', done }
    }

    const ac = new AbortController()
    const pending = taskInReview.handler({}, makeCtx({ signal: ac.signal }))
    await vi.waitFor(() => expect(started).toBe(true))
    await vi.advanceTimersByTimeAsync(5_000)
    ac.abort()
    await pending

    expect(events).toEqual([])
    settle(makeRun('failed', { id: 'chk-abort-1', cardId, pmRoot: root, dir: root }))
    await vi.waitFor(() => expect(events).toHaveLength(1))
    expect(events[0]).toMatchObject({ kind: 'bounce', runId: 'chk-abort-1' })
  })

  it('aborted MCP call after settle still emits held follow-up message once', async () => {
    let settle!: (run: CheckRun) => void
    const done = new Promise<CheckRun>((resolve) => (settle = resolve))
    let started = false
    nextHandle = () => {
      started = true
      return { runId: 'chk-abort-race', done }
    }

    const ac = new AbortController()
    // Hook handle.promise before waitForVerify attaches its continuation so abort fires
    // right after VerifyFlow.settle() stores the held-back bounce and before tool return.
    const origStart = hoisted.flow!.start.bind(hoisted.flow!)
    vi.spyOn(hoisted.flow!, 'start').mockImplementation((pmRoot, id, opts) => {
      const handle = origStart(pmRoot, id, opts)
      if (handle.kind === 'active') {
        void handle.promise.then(() => ac.abort())
      }
      return handle
    })

    const pending = taskInReview.handler({}, makeCtx({ signal: ac.signal }))
    await vi.waitFor(() => expect(started).toBe(true))
    settle(makeRun('failed', { id: 'chk-abort-race', cardId, pmRoot: root, dir: root }))
    await pending

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ kind: 'bounce', runId: 'chk-abort-race' })
  })

  it('handles deferred squad verification cleanly without waiting 45s', async () => {
    hoisted.flow!.setSquad({
      jobFor: () => ({ jobId: 'job-running', dir: root, running: true }),
      failed: vi.fn()
    })

    const res = await taskInReview.handler({}, makeCtx())
    const payload = JSON.parse(res.content)
    expect(payload).toMatchObject({
      taskId: cardId,
      deferred: true,
      jobId: 'job-running',
      verify: expect.stringContaining('end your turn')
    })
  })

  it('joins an already in-flight verify run cleanly without starting a duplicate', async () => {
    let settle!: (run: CheckRun) => void
    const done = new Promise<CheckRun>((resolve) => (settle = resolve))
    let starts = 0
    nextHandle = () => {
      starts += 1
      return { runId: 'chk-joined-1', done }
    }

    // Move card and start verify run before kleron_task_in_review runs.
    await kanbanServiceFor(root).moveCard(cardId, 'in-review')
    hoisted.flow!.start(root, cardId)
    expect(starts).toBe(1)

    const claimSpy = vi.spyOn(hoisted.flow!, 'claimDelivery')
    const pending = taskInReview.handler({}, makeCtx())
    await vi.waitFor(() => expect(claimSpy).toHaveBeenCalledWith('chk-joined-1'))
    settle(makeRun('passed', { id: 'chk-joined-1', cardId, pmRoot: root, dir: root }))

    const res = await pending
    expect(starts).toBe(1)
    expect(JSON.parse(res.content)).toMatchObject({
      runId: 'chk-joined-1',
      checkRun: { runId: 'chk-joined-1', status: 'passed' }
    })
  })
})

describe('kleron_task_status latestCheckRun (WS70-3, C6)', () => {
  it('returns latestCheckRun with per-check details and digest on failure', async () => {
    hoisted.latestForCard.mockReturnValue(
      makeRun('failed', { id: 'chk-status-fail', cardId, pmRoot: root, dir: root })
    )

    const res = await taskStatus.handler({}, makeCtx())
    const payload = JSON.parse(res.content)
    expect(payload).toMatchObject({
      bound: true,
      taskId: cardId,
      latestCheckRun: {
        runId: 'chk-status-fail',
        status: 'failed',
        startedAt: 1000,
        finishedAt: 2500,
        checks: [{ name: 'lint', status: 'failed', durationMs: 1500, failureCount: 2 }],
        digest: expect.stringContaining('✗ lint')
      }
    })
  })

  it('omits digest on passed run and omits latestCheckRun when none exists', async () => {
    hoisted.latestForCard.mockReturnValue(
      makeRun('passed', { id: 'chk-status-pass', cardId, pmRoot: root, dir: root })
    )
    const passed = JSON.parse((await taskStatus.handler({}, makeCtx())).content)
    expect(passed.latestCheckRun).toMatchObject({
      runId: 'chk-status-pass',
      status: 'passed',
      checks: [{ name: 'lint', status: 'passed', durationMs: 1500, failureCount: 0 }]
    })
    expect(passed.latestCheckRun.digest).toBeUndefined()

    hoisted.latestForCard.mockReturnValue(null)
    const none = JSON.parse((await taskStatus.handler({}, makeCtx())).content)
    expect(none.bound).toBe(true)
    expect(none.latestCheckRun).toBeUndefined()
  })
})
