import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useAgentRunsStore } from '../agentRuns'
import { useProjectLifecycle } from '../../composables/useProjectLifecycle'
import type { Project } from '../../types'
import type { PersistedAgentRun } from '@shared/chatDb'

function project(path: string): Project {
  return { name: path.split('/').pop() ?? path, path } as Project
}

// Regression guards: run aggregates survive restart through SQLite, run metric changes are
// persisted, and a stale electron-store timeline key is cleared, or ignored when corrupt, on
// project open without throwing.

function persistedRun(overrides: Partial<PersistedAgentRun> = {}): PersistedAgentRun {
  return {
    conversationId: 'conv-hist',
    model: 'claude-opus-4-8',
    agentLabel: 'Claude',
    agentIcon: null,
    worktreeId: null,
    branch: '(main)',
    status: 'done',
    costUsd: 2.5,
    turnCount: 4,
    filesChanged: 7,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheCreateTokens: null,
    usageSource: null,
    creditsUsed: null,
    creditUnit: null,
    toolCalls: null,
    toolErrors: null,
    busyMs: null,
    waitingMs: null,
    diffFiles: null,
    linesAdded: null,
    linesRemoved: null,
    startedAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T01:00:00.000Z',
    ...overrides
  }
}

describe('agentRuns store — persistence (C2)', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
  })

  it('loads historical runs into the store on project open (no live feed)', async () => {
    ;(mock.api.chatListAgentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedRun({ conversationId: 'conv-hist', costUsd: 2.5, turnCount: 4, filesChanged: 7 })
    ])

    const runs = useAgentRunsStore()
    runs.init()
    expect(runs.runs).toHaveLength(0)

    // Simulate project open: the store hydrates its ledger from SQLite.
    await runs.loadPersisted()

    expect(runs.runs).toHaveLength(1)
    const run = runs.byConversationId('conv-hist')!
    expect(run).toBeDefined()
    expect(run.model).toBe('claude-opus-4-8')
    expect(run.costUsd).toBe(2.5)
    expect(run.turnCount).toBe(4)
    expect(run.filesChanged).toBe(7)
    // No live session ⇒ derives to 'done', and lands in history.
    expect(run.status).toBe('done')
    expect(runs.historyGroups.map((g) => g.conversationId)).toContain('conv-hist')
  })

  it('keeps the busy clock of a turn that is running when its space opens', async () => {
    const chat = useChatStore()
    const convId = await chat.ensureConversation('dispatched')
    const term = streamTerminal(convId)
    const runs = useAgentRunsStore()
    runs.init()
    mock.emitParserEvent(streamEvent('turn:start', term, { timestamp: 1_000 }))
    const { model } = runs.byConversationId(convId)!
    ;(mock.api.chatListAgentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedRun({ conversationId: convId, model, status: 'running' })
    ])

    await runs.loadPersisted()
    mock.emitParserEvent(streamEvent('turn:end', term, { timestamp: 5_000 }))

    expect(runs.byConversationId(convId)!.busyMs).toBe(4_000)
  })

  it('flags a chat whose run was saved as running, unless its session is still there', async () => {
    ;(mock.api.chatListAgentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedRun({ conversationId: 'conv-lost', status: 'running' }),
      persistedRun({ conversationId: 'conv-live', status: 'running' })
    ])
    mock.api.claudeStreamIsAlive = vi.fn(async (id: string) => id === 'conv-live')

    const runs = useAgentRunsStore()
    await runs.loadPersisted()

    expect(useChatStore().getSessionStatus('conv-lost')).toBe('error')
    expect(useChatStore().getSessionStatus('conv-live')).toBeNull()
  })

  it('restores persisted tokens, and null tokens (pre-migration rows) as undefined', async () => {
    ;(mock.api.chatListAgentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedRun({
        conversationId: 'conv-tok',
        inputTokens: 182_000,
        outputTokens: 9_400,
        cacheReadTokens: 50_000,
        cacheCreateTokens: 0
      }),
      persistedRun({ conversationId: 'conv-legacy' })
    ])

    const runs = useAgentRunsStore()
    runs.init()
    await runs.loadPersisted()

    const tok = runs.byConversationId('conv-tok')!
    expect(tok.inputTokens).toBe(182_000)
    expect(tok.outputTokens).toBe(9_400)
    expect(tok.cacheReadTokens).toBe(50_000)
    expect(tok.cacheCreateTokens).toBe(0)
    const legacy = runs.byConversationId('conv-legacy')!
    expect(legacy.inputTokens).toBeUndefined()
    expect(legacy.outputTokens).toBeUndefined()
  })

  it('restores a run usage source and its credits in their own unit', async () => {
    ;(mock.api.chatListAgentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedRun({
        conversationId: 'conv-kiro',
        costUsd: 0,
        usageSource: 'kiro',
        creditsUsed: 3.5,
        creditUnit: 'credits'
      })
    ])

    const runs = useAgentRunsStore()
    runs.init()
    await runs.loadPersisted()

    const run = runs.byConversationId('conv-kiro')!
    expect(run.usageSource).toBe('kiro')
    expect(run.creditsUsed).toBe(3.5)
    expect(run.creditUnit).toBe('credits')
  })

  it('restores tool and time activity, and null (pre-migration) activity as undefined', async () => {
    ;(mock.api.chatListAgentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedRun({
        conversationId: 'conv-act',
        toolCalls: 12,
        toolErrors: 2,
        busyMs: 90_000,
        waitingMs: 15_000
      }),
      persistedRun({ conversationId: 'conv-old' })
    ])

    const runs = useAgentRunsStore()
    runs.init()
    await runs.loadPersisted()

    const act = runs.byConversationId('conv-act')!
    expect(act.toolCalls).toBe(12)
    expect(act.toolErrors).toBe(2)
    expect(act.busyMs).toBe(90_000)
    expect(act.waitingMs).toBe(15_000)
    const old = runs.byConversationId('conv-old')!
    expect(old.toolCalls).toBeUndefined()
    expect(old.busyMs).toBeUndefined()
    expect(old.waitingMs).toBeUndefined()
  })

  it("keeps a discarded worktree run's churn, and leaves main-checkout runs without it", async () => {
    ;(mock.api.chatListAgentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedRun({
        conversationId: 'conv-gone',
        worktreeId: 'wt-gone',
        branch: 'wt/gone',
        diffFiles: 9,
        linesAdded: 412,
        linesRemoved: 38
      }),
      persistedRun({ conversationId: 'conv-main' })
    ])

    const runs = useAgentRunsStore()
    runs.init()
    await runs.loadPersisted()

    const gone = runs.conversationGroups.find((g) => g.conversationId === 'conv-gone')!
    expect([gone.diffFiles, gone.linesAdded, gone.linesRemoved]).toEqual([9, 412, 38])
    const main = runs.byConversationId('conv-main')!
    expect(main.linesAdded).toBeUndefined()
    expect(main.diffFiles).toBeUndefined()
  })

  it('carries a persisted run worktree id/branch when no live binding exists', async () => {
    ;(mock.api.chatListAgentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedRun({ conversationId: 'conv-wt', worktreeId: 'wt-9', branch: 'wt/feature' })
    ])

    const runs = useAgentRunsStore()
    runs.init()
    await runs.loadPersisted()

    const run = runs.byConversationId('conv-wt')!
    expect(run.worktreeId).toBe('wt-9')
    expect(run.branch).toBe('wt/feature')
  })

  it('persists a run snapshot to SQLite when its metrics change', async () => {
    vi.useFakeTimers()
    try {
      const runs = useAgentRunsStore()
      runs.init()

      const upsert = mock.api.chatUpsertAgentRun as ReturnType<typeof vi.fn>

      // A live parser feed mutates the run's metrics.
      mock.emitParserEvent(
        streamEvent('agent:started', streamTerminal('conv-a'), { agentLabel: 'Claude' })
      )
      mock.emitParserCost({
        agentId: streamTerminal('conv-a'),
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 1.75,
        cacheCreateTokens: 0,
        cacheReadTokens: 0
      })

      mock.emitParserEvent(
        streamEvent('agent:usage', streamTerminal('conv-a'), {
          usageSource: 'claude',
          inputTokens: 1_200,
          outputTokens: 80
        })
      )

      // Persist is debounced — fire the timer.
      await vi.runAllTimersAsync()

      expect(upsert).toHaveBeenCalled()
      const payload = upsert.mock.calls.at(-1)![0]
      expect(payload.conversationId).toBe('conv-a')
      expect(payload).toHaveProperty('model')
      expect(payload.agentLabel).toBe('Claude')
      expect(payload.costUsd).toBe(1.75)
      expect(payload.inputTokens).toBe(1_200)
      expect(payload.outputTokens).toBe(80)
      // Unreported fields persist as null, not zero.
      expect(payload.cacheReadTokens).toBeNull()
      expect(payload.creditsUsed).toBeNull()
      expect(payload.usageSource).toBe('claude')
      // Activity starts at zero for a live run, so it persists as a number.
      expect(payload.toolCalls).toBe(0)
      expect(payload.busyMs).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not re-persist runs it just loaded (load suppresses the watcher)', async () => {
    vi.useFakeTimers()
    try {
      ;(mock.api.chatListAgentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([persistedRun()])
      const runs = useAgentRunsStore()
      runs.init()
      const upsert = mock.api.chatUpsertAgentRun as ReturnType<typeof vi.fn>

      await runs.loadPersisted()
      await vi.runAllTimersAsync()

      // Loading historical data alone must not trigger a write-back storm.
      expect(upsert).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('agentRuns store — stale electron-store timeline key cleanup (C5 / D-PERSIST)', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useAgentRunsStore().init()
  })

  it('clears a legacy persisted timeline key on project open without throwing', async () => {
    const storeGet = mock.api.storeGet as ReturnType<typeof vi.fn>
    const storeSet = mock.api.storeSet as ReturnType<typeof vi.fn>
    // Legacy data present under the timeline key.
    storeGet.mockResolvedValue([{ runId: 'old', events: [] }])

    const lifecycle = useProjectLifecycle()
    await lifecycle.emitOpen(project('/home/user/proj'), 'space-a')

    const expectedKey = 'timeline__home_user_proj'
    expect(storeGet).toHaveBeenCalledWith(expectedKey)
    expect(storeSet).toHaveBeenCalledWith(expectedKey, null)
  })

  it('ignores garbage/corrupted legacy data on first launch (no throw)', async () => {
    const storeGet = mock.api.storeGet as ReturnType<typeof vi.fn>
    // A read that throws (corrupted store) must be swallowed.
    storeGet.mockRejectedValue(new Error('corrupted store'))

    const lifecycle = useProjectLifecycle()
    await expect(lifecycle.emitOpen(project('/some/where'), 'space-a')).resolves.toBeUndefined()
  })
})
