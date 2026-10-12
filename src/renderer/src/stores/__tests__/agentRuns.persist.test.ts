import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useAgentRunsStore } from '../agentRuns'
import { useProjectLifecycle } from '../../composables/useProjectLifecycle'
import type { Project } from '../../types'
import type { PersistedAgentRun } from '@shared/chatDb'

function project(path: string): Project {
  return { name: path.split('/').pop() ?? path, path } as Project
}

// ---------------------------------------------------------------------------
// C2 regression guards: run aggregates survive restart via SQLite, run metric
// changes are persisted, and the stale electron-store timeline key is cleared
// (or ignored on garbage) on project open without throwing.
// ---------------------------------------------------------------------------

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

      // Persist is debounced — fire the timer.
      await vi.runAllTimersAsync()

      expect(upsert).toHaveBeenCalled()
      const payload = upsert.mock.calls.at(-1)![0]
      expect(payload.conversationId).toBe('conv-a')
      expect(payload).toHaveProperty('model')
      expect(payload.agentLabel).toBe('Claude')
      expect(payload.costUsd).toBe(1.75)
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
    // Register the agentRuns project-lifecycle hooks (cleanup + loadPersisted).
    useAgentRunsStore().init()
  })

  it('clears a legacy persisted timeline key on project open without throwing', async () => {
    const storeGet = mock.api.storeGet as ReturnType<typeof vi.fn>
    const storeSet = mock.api.storeSet as ReturnType<typeof vi.fn>
    // Legacy data present under the timeline key.
    storeGet.mockResolvedValue([{ runId: 'old', events: [] }])

    const lifecycle = useProjectLifecycle()
    await lifecycle.emitOpen(project('/home/user/proj'))

    // The legacy key was read and then cleared (set to null).
    const expectedKey = 'timeline__home_user_proj'
    expect(storeGet).toHaveBeenCalledWith(expectedKey)
    expect(storeSet).toHaveBeenCalledWith(expectedKey, null)
  })

  it('ignores garbage/corrupted legacy data on first launch (no throw)', async () => {
    const storeGet = mock.api.storeGet as ReturnType<typeof vi.fn>
    // A read that throws (corrupted store) must be swallowed.
    storeGet.mockRejectedValue(new Error('corrupted store'))

    const lifecycle = useProjectLifecycle()
    await expect(lifecycle.emitOpen(project('/some/where'))).resolves.toBeUndefined()
  })
})
