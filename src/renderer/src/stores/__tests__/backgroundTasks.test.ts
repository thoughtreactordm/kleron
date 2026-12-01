import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useBackgroundTasksStore } from '../backgroundTasks'
import { useChatStore } from '../chat'
import type { BackgroundTask } from '@shared/streamEvents'
import type { PersistedSubagentRun } from '@shared/chatDb'

// ---------------------------------------------------------------------------
// Subagent visibility: the existing running-only registry (`tasksFor`/
// `countFor`) must keep its exact terminal-drops-immediately semantics —
// ChatWaitingBar/AgentRunRow depend on it. The new retained subagent registry
// is additive: it survives terminal status, merges partial `subagent` payloads
// field-by-field, and never clobbers a known field with `undefined`.
// ---------------------------------------------------------------------------

function delegateTask(overrides: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    id: 'dlg-1',
    taskType: 'delegate',
    label: 'Delegate (ollama:m): summarize',
    startedAt: 1_000,
    status: 'running',
    ...overrides
  }
}

describe('backgroundTasks store — running-only registry (unchanged)', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useBackgroundTasksStore().init()
  })

  it('tracks a running task then drops it on task-done', () => {
    const store = useBackgroundTasksStore()
    const term = streamTerminal('conv-a')

    mock.emitParserEvent(
      streamEvent('agent:task-started', term, { backgroundTask: delegateTask() })
    )
    expect(store.tasksFor('conv-a')).toHaveLength(1)
    expect(store.countFor('conv-a')).toBe(1)

    mock.emitParserEvent(
      streamEvent('agent:task-done', term, {
        backgroundTask: delegateTask({ status: 'done', finishedAt: 2_000 })
      })
    )
    expect(store.tasksFor('conv-a')).toHaveLength(0)
    expect(store.countFor('conv-a')).toBe(0)
  })

  it('drops an abandoned task reported via task-updated (not task-done) from the running list', () => {
    // Regression guard: the terminal check must not be an explicit
    // `'done' | 'failed'` list. Emitted via task-updated (not task-done) so
    // the `event.type === 'agent:task-done'` short-circuit can't mask a
    // missing status -- this pins that `status !== 'running'` alone is what
    // clears the running-only registry, so an 'abandoned' task can never get
    // stuck here forever.
    const store = useBackgroundTasksStore()
    const term = streamTerminal('conv-a')

    mock.emitParserEvent(
      streamEvent('agent:task-started', term, { backgroundTask: delegateTask() })
    )
    expect(store.tasksFor('conv-a')).toHaveLength(1)

    mock.emitParserEvent(
      streamEvent('agent:task-updated', term, {
        backgroundTask: delegateTask({ status: 'abandoned', finishedAt: 2_000 })
      })
    )
    expect(store.tasksFor('conv-a')).toHaveLength(0)
    expect(store.countFor('conv-a')).toBe(0)
  })
})

describe('backgroundTasks store — retained subagent registry', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useBackgroundTasksStore().init()
  })

  it('is empty for a plain background task with no subagent field', () => {
    const store = useBackgroundTasksStore()
    mock.emitParserEvent(
      streamEvent('agent:task-started', streamTerminal('conv-a'), {
        backgroundTask: { id: 't1', label: 'bash job', startedAt: 1_000, status: 'running' }
      })
    )
    expect(store.subagentTask('conv-a', 't1')).toBeUndefined()
  })

  it('retains a subagent task after it goes terminal, merging fields without clobbering', () => {
    const store = useBackgroundTasksStore()
    const term = streamTerminal('conv-a')
    const longPrompt = 'Summarize this in detail: ' + 'x'.repeat(100)

    mock.emitParserEvent(
      streamEvent('agent:task-started', term, {
        backgroundTask: delegateTask({
          subagent: { source: 'kleron-delegate', prompt: longPrompt, model: 'ollama:m' }
        })
      })
    )

    let task = store.subagentTask('conv-a', 'dlg-1')
    expect(task?.subagent).toEqual({
      source: 'kleron-delegate',
      prompt: longPrompt,
      model: 'ollama:m'
    })
    expect(task?.status).toBe('running')

    // task-done carries only `result` on subagent — prompt/model must survive.
    mock.emitParserEvent(
      streamEvent('agent:task-done', term, {
        backgroundTask: delegateTask({
          status: 'done',
          finishedAt: 2_000,
          subagent: { source: 'kleron-delegate', result: 'the digest' }
        })
      })
    )

    task = store.subagentTask('conv-a', 'dlg-1')
    expect(task?.status).toBe('done')
    expect(task?.finishedAt).toBe(2_000)
    expect(task?.subagent).toEqual({
      source: 'kleron-delegate',
      prompt: longPrompt,
      model: 'ollama:m',
      result: 'the digest'
    })

    // Retained even though the running-only registry already dropped it.
    expect(store.tasksFor('conv-a')).toHaveLength(0)
  })

  it('subagentsForCall matches by toolUseId, oldest first', () => {
    const store = useBackgroundTasksStore()
    const term = streamTerminal('conv-a')

    mock.emitParserEvent(
      streamEvent('agent:task-started', term, {
        backgroundTask: {
          id: 'child-2',
          label: 'Reviewer',
          startedAt: 2_000,
          status: 'running',
          toolUseId: 'call-1',
          subagent: { source: 'antigravity-native', prompt: 'review', role: 'reviewer' }
        }
      })
    )
    mock.emitParserEvent(
      streamEvent('agent:task-started', term, {
        backgroundTask: {
          id: 'child-1',
          label: 'Writer',
          startedAt: 1_000,
          status: 'running',
          toolUseId: 'call-1',
          subagent: { source: 'antigravity-native', prompt: 'write', role: 'writer' }
        }
      })
    )
    mock.emitParserEvent(
      streamEvent('agent:task-started', term, {
        backgroundTask: {
          id: 'unrelated',
          label: 'Other',
          startedAt: 1_500,
          status: 'running',
          toolUseId: 'call-2',
          subagent: { source: 'claude-native', prompt: 'x' }
        }
      })
    )

    const matched = store.subagentsForCall('conv-a', 'call-1')
    expect(matched.map((t) => t.id)).toEqual(['child-1', 'child-2'])
  })

  it('appends subagentStep in arrival order and trims the history in batches back to 500', () => {
    const store = useBackgroundTasksStore()
    const term = streamTerminal('conv-a')

    mock.emitParserEvent(
      streamEvent('agent:task-started', term, {
        backgroundTask: delegateTask({ subagent: { source: 'kleron-delegate', prompt: 'x' } })
      })
    )

    for (let i = 0; i < 700; i++) {
      mock.emitParserEvent(
        streamEvent('agent:task-updated', term, {
          backgroundTask: delegateTask(),
          subagentStep: { kind: 'text', timestamp: i, text: `step-${i}` }
        })
      )
    }

    const steps = store.subagentSteps('conv-a', 'dlg-1')
    // Trimming once per 100 steps past the cap, not on every step, keeps the
    // list between 500 and 600 long.
    expect(steps.length).toBeGreaterThanOrEqual(500)
    expect(steps.length).toBeLessThanOrEqual(600)
    expect(steps[steps.length - 1].text).toBe('step-699')
    const texts = steps.map((s) => s.text)
    expect(texts).toEqual([...texts].sort((a, b) => Number(a!.slice(5)) - Number(b!.slice(5))))
  })

  it('keeps the same subagent object when a step re-sends an identical one', () => {
    const store = useBackgroundTasksStore()
    const term = streamTerminal('conv-a')
    const subagent = { source: 'kleron-delegate' as const, prompt: 'x', role: 'Reviewer' }

    mock.emitParserEvent(
      streamEvent('agent:task-started', term, { backgroundTask: delegateTask({ subagent }) })
    )
    const before = store.subagentTask('conv-a', 'dlg-1')?.subagent

    mock.emitParserEvent(
      streamEvent('agent:task-updated', term, {
        backgroundTask: delegateTask({ subagent: { ...subagent } }),
        subagentStep: { kind: 'text', timestamp: 1, text: 'working' }
      })
    )
    expect(store.subagentTask('conv-a', 'dlg-1')?.subagent).toBe(before)

    mock.emitParserEvent(
      streamEvent('agent:task-updated', term, {
        backgroundTask: delegateTask({ subagent: { ...subagent, role: 'Fixer' } }),
        subagentStep: { kind: 'text', timestamp: 2, text: 'renamed' }
      })
    )
    const after = store.subagentTask('conv-a', 'dlg-1')?.subagent
    expect(after).toBe(before)
    expect(after?.role).toBe('Fixer')
  })

  it('a step mutates its entry in place and keeps the prompt from task-started', () => {
    const store = useBackgroundTasksStore()
    const term = streamTerminal('conv-a')
    const subagent = { source: 'kleron-delegate' as const, prompt: 'summarize' }

    mock.emitParserEvent(
      streamEvent('agent:task-started', term, { backgroundTask: delegateTask({ subagent }) })
    )
    const before = store.subagentsByConversation.get('conv-a')?.get('dlg-1')

    mock.emitParserEvent(
      streamEvent('agent:task-updated', term, {
        backgroundTask: delegateTask({ subagent: undefined }),
        subagentStep: { kind: 'text', timestamp: 1_500, text: 'working' }
      })
    )

    // Same entry object: replacing it would re-run every card that iterates the registry.
    expect(store.subagentsByConversation.get('conv-a')?.get('dlg-1')).toBe(before)
    expect(store.subagentTask('conv-a', 'dlg-1')?.subagent?.prompt).toBe('summarize')
    expect(store.subagentSteps('conv-a', 'dlg-1')).toHaveLength(1)
  })

  it('clear() and dropConversation() forget retained subagent tasks', () => {
    const store = useBackgroundTasksStore()
    const term = streamTerminal('conv-a')
    mock.emitParserEvent(
      streamEvent('agent:task-started', term, {
        backgroundTask: delegateTask({ subagent: { source: 'kleron-delegate', prompt: 'x' } })
      })
    )
    expect(store.subagentTask('conv-a', 'dlg-1')).toBeDefined()

    store.dropConversation('conv-a')
    expect(store.subagentTask('conv-a', 'dlg-1')).toBeUndefined()

    mock.emitParserEvent(
      streamEvent('agent:task-started', term, {
        backgroundTask: delegateTask({ subagent: { source: 'kleron-delegate', prompt: 'x' } })
      })
    )
    expect(store.subagentTask('conv-a', 'dlg-1')).toBeDefined()
    store.clear()
    expect(store.subagentTask('conv-a', 'dlg-1')).toBeUndefined()
  })
})

describe('backgroundTasks store — expand/collapse-all signal', () => {
  beforeEach(() => {
    setupHarness()
    useBackgroundTasksStore().init()
  })

  it('is undefined for a conversation that never received a command', () => {
    const store = useBackgroundTasksStore()
    expect(store.subagentExpandSignal('conv-a')).toBeUndefined()
    expect(store.subagentExpandSignal(null)).toBeUndefined()
  })

  it('setAllSubagentsExpanded records expanded state and bumps a nonce each call', () => {
    const store = useBackgroundTasksStore()

    store.setAllSubagentsExpanded('conv-a', true)
    const first = store.subagentExpandSignal('conv-a')
    expect(first).toEqual({ expanded: true, nonce: 1 })

    // Calling again with the SAME expanded value must still bump the nonce —
    // ChatSubagentCard tells "fired again" apart from "value unchanged" by nonce.
    store.setAllSubagentsExpanded('conv-a', true)
    expect(store.subagentExpandSignal('conv-a')).toEqual({ expanded: true, nonce: 2 })

    store.setAllSubagentsExpanded('conv-a', false)
    expect(store.subagentExpandSignal('conv-a')).toEqual({ expanded: false, nonce: 3 })
  })

  it('keeps signals independent per conversation', () => {
    const store = useBackgroundTasksStore()
    store.setAllSubagentsExpanded('conv-a', true)
    store.setAllSubagentsExpanded('conv-b', false)

    expect(store.subagentExpandSignal('conv-a')).toEqual({ expanded: true, nonce: 1 })
    expect(store.subagentExpandSignal('conv-b')).toEqual({ expanded: false, nonce: 1 })
  })

  it('dropConversation() and clear() forget the signal', () => {
    const store = useBackgroundTasksStore()
    store.setAllSubagentsExpanded('conv-a', true)
    store.dropConversation('conv-a')
    expect(store.subagentExpandSignal('conv-a')).toBeUndefined()

    store.setAllSubagentsExpanded('conv-a', true)
    store.clear()
    expect(store.subagentExpandSignal('conv-a')).toBeUndefined()
  })
})

describe('backgroundTasks store — drawer toggle signal', () => {
  beforeEach(() => {
    setupHarness()
    useBackgroundTasksStore().init()
  })

  it('is undefined for a conversation that never received a toggle command', () => {
    const store = useBackgroundTasksStore()
    expect(store.subagentDrawerToggleSignal('conv-a')).toBeUndefined()
    expect(store.subagentDrawerToggleSignal(null)).toBeUndefined()
  })

  it('toggleSubagentDrawer bumps nonce and carries optional taskId', () => {
    const store = useBackgroundTasksStore()

    store.toggleSubagentDrawer('conv-a')
    expect(store.subagentDrawerToggleSignal('conv-a')).toEqual({ taskId: undefined, nonce: 1 })

    store.toggleSubagentDrawer('conv-a', 'task-1')
    expect(store.subagentDrawerToggleSignal('conv-a')).toEqual({ taskId: 'task-1', nonce: 2 })

    store.toggleSubagentDrawer('conv-a')
    expect(store.subagentDrawerToggleSignal('conv-a')).toEqual({ taskId: undefined, nonce: 3 })
  })

  it('keeps drawer toggle signals independent per conversation', () => {
    const store = useBackgroundTasksStore()
    store.toggleSubagentDrawer('conv-a', 'task-1')
    store.toggleSubagentDrawer('conv-b', 'task-2')

    expect(store.subagentDrawerToggleSignal('conv-a')).toEqual({ taskId: 'task-1', nonce: 1 })
    expect(store.subagentDrawerToggleSignal('conv-b')).toEqual({ taskId: 'task-2', nonce: 1 })
  })

  it('dropConversation() and clear() forget the drawer toggle signal', () => {
    const store = useBackgroundTasksStore()
    store.toggleSubagentDrawer('conv-a', 'task-1')
    store.dropConversation('conv-a')
    expect(store.subagentDrawerToggleSignal('conv-a')).toBeUndefined()

    store.toggleSubagentDrawer('conv-a', 'task-1')
    store.clear()
    expect(store.subagentDrawerToggleSignal('conv-a')).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// SQLite persistence of the retained subagent registry (mirrors agent_runs /
// agentRuns.ts, but event-triggered rather than watcher-debounced — see the
// exact triggers documented on `ingestSubagentEvent`/`hydrateConversation`).
// ---------------------------------------------------------------------------

function persistedSubagentRun(overrides: Partial<PersistedSubagentRun> = {}): PersistedSubagentRun {
  return {
    conversationId: 'conv-a',
    taskId: 'dlg-1',
    task: delegateTask(),
    steps: [],
    updatedAt: 1_000,
    ...overrides
  }
}

describe('backgroundTasks store — subagent run persistence', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    // The chat store owns conversation writes; it persists what this store announces.
    useChatStore()
    useBackgroundTasksStore().init()
  })

  it('persists once on creation and once on the terminal write, never per step', () => {
    const store = useBackgroundTasksStore()
    const term = streamTerminal('conv-a')
    const upsert = mock.api.chatUpsertSubagentRun as ReturnType<typeof vi.fn>

    mock.emitParserEvent(
      streamEvent('agent:task-started', term, {
        backgroundTask: delegateTask({ subagent: { source: 'kleron-delegate', prompt: 'x' } })
      })
    )
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(upsert.mock.calls[0][0]).toMatchObject({
      conversationId: 'conv-a',
      taskId: 'dlg-1',
      steps: []
    })

    for (let i = 0; i < 5; i++) {
      mock.emitParserEvent(
        streamEvent('agent:task-updated', term, {
          backgroundTask: delegateTask(),
          subagentStep: { kind: 'text', timestamp: i, text: `step-${i}` }
        })
      )
    }
    // Steps alone (task still running) must not trigger another persist.
    expect(upsert).toHaveBeenCalledTimes(1)

    mock.emitParserEvent(
      streamEvent('agent:task-done', term, {
        backgroundTask: delegateTask({
          status: 'done',
          finishedAt: 2_000,
          subagent: { source: 'kleron-delegate', result: 'the digest' }
        })
      })
    )
    expect(upsert).toHaveBeenCalledTimes(2)
    const terminalPayload = upsert.mock.calls[1][0]
    expect(terminalPayload.steps).toHaveLength(5)
    expect(terminalPayload.task.status).toBe('done')
    expect(terminalPayload.task.subagent.result).toBe('the digest')
    // Prompt from the creation event must survive onto the terminal write.
    expect(terminalPayload.task.subagent.prompt).toBe('x')

    store.dropConversation('conv-a') // avoid leaking hydration state across tests
  })

  it('caps persisted steps at 200 on the terminal write, keeping the most recent', () => {
    const term = streamTerminal('conv-a')
    const upsert = mock.api.chatUpsertSubagentRun as ReturnType<typeof vi.fn>

    mock.emitParserEvent(
      streamEvent('agent:task-started', term, {
        backgroundTask: delegateTask({ subagent: { source: 'kleron-delegate', prompt: 'x' } })
      })
    )
    for (let i = 0; i < 250; i++) {
      mock.emitParserEvent(
        streamEvent('agent:task-updated', term, {
          backgroundTask: delegateTask(),
          subagentStep: { kind: 'text', timestamp: i, text: `step-${i}` }
        })
      )
    }
    mock.emitParserEvent(
      streamEvent('agent:task-done', term, {
        backgroundTask: delegateTask({ status: 'done', finishedAt: 3_000 })
      })
    )

    const terminalPayload = upsert.mock.calls.at(-1)![0]
    expect(terminalPayload.steps).toHaveLength(200)
    expect(terminalPayload.steps[0].text).toBe('step-50')
    expect(terminalPayload.steps[terminalPayload.steps.length - 1].text).toBe('step-249')
  })

  it('a persist rejection never throws out of event ingestion', () => {
    const term = streamTerminal('conv-a')
    ;(mock.api.chatUpsertSubagentRun as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('disk full')
    )

    expect(() => {
      mock.emitParserEvent(
        streamEvent('agent:task-started', term, {
          backgroundTask: delegateTask({ subagent: { source: 'kleron-delegate', prompt: 'x' } })
        })
      )
    }).not.toThrow()
  })

  it('a synchronous persist throw never throws out of event ingestion', () => {
    const term = streamTerminal('conv-a')
    ;(mock.api.chatUpsertSubagentRun as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('sync boom')
    })

    expect(() => {
      mock.emitParserEvent(
        streamEvent('agent:task-started', term, {
          backgroundTask: delegateTask({ subagent: { source: 'kleron-delegate', prompt: 'x' } })
        })
      )
    }).not.toThrow()
  })

  it('hydrateConversation fills only task ids not already present live', async () => {
    const store = useBackgroundTasksStore()
    const term = streamTerminal('conv-a')

    // A live entry already exists for dlg-1 — hydrate must leave it untouched.
    mock.emitParserEvent(
      streamEvent('agent:task-started', term, {
        backgroundTask: delegateTask({
          subagent: { source: 'kleron-delegate', prompt: 'live prompt' }
        })
      })
    )
    ;(mock.api.chatListSubagentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedSubagentRun({
        taskId: 'dlg-1',
        task: delegateTask({
          subagent: { source: 'kleron-delegate', prompt: 'stale persisted prompt' }
        })
      }),
      persistedSubagentRun({
        taskId: 'dlg-2',
        task: delegateTask({
          id: 'dlg-2',
          status: 'done',
          finishedAt: 500,
          subagent: { source: 'kleron-delegate', prompt: 'other', result: 'done result' }
        }),
        steps: [{ kind: 'text', timestamp: 1, text: 'a step' }]
      })
    ] satisfies PersistedSubagentRun[])

    await store.hydrateConversation('conv-a')

    // Live wins — the persisted (stale) row did not overwrite it.
    expect(store.subagentTask('conv-a', 'dlg-1')?.subagent?.prompt).toBe('live prompt')

    // The missing id was filled in from the persisted row.
    const hydrated = store.subagentTask('conv-a', 'dlg-2')
    expect(hydrated?.status).toBe('done')
    expect(hydrated?.subagent?.result).toBe('done result')
    expect(store.subagentSteps('conv-a', 'dlg-2')).toHaveLength(1)
  })

  it("loadPersistedCounts loads every conversation's counts once", async () => {
    const store = useBackgroundTasksStore()
    const count = mock.api.chatCountSubagentRuns as ReturnType<typeof vi.fn>
    count.mockResolvedValue({ 'conv-a': { total: 3, failed: 1, interrupted: 0 } })

    await store.loadPersistedCounts()
    await store.loadPersistedCounts()

    expect(count).toHaveBeenCalledTimes(1)
    expect(store.persistedCountsFor('conv-a')).toEqual({ total: 3, failed: 1, interrupted: 0 })
    expect(store.persistedCountsFor('conv-b')).toBeUndefined()
  })

  it('loadPersistedCounts allows a retry after a failed load', async () => {
    const store = useBackgroundTasksStore()
    const count = mock.api.chatCountSubagentRuns as ReturnType<typeof vi.fn>
    count.mockRejectedValueOnce(new Error('db locked')).mockResolvedValueOnce({})
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    await store.loadPersistedCounts()
    await store.loadPersistedCounts()

    expect(count).toHaveBeenCalledTimes(2)
    consoleError.mockRestore()
  })

  it('reloadPersistedCounts replaces counts loaded before the project opened', async () => {
    const store = useBackgroundTasksStore()
    const count = mock.api.chatCountSubagentRuns as ReturnType<typeof vi.fn>
    // Mounted before the project opened: the scratch database has none.
    count.mockResolvedValueOnce({})
    await store.loadPersistedCounts()

    count.mockResolvedValueOnce({ 'conv-a': { total: 2, failed: 0, interrupted: 0 } })
    await store.reloadPersistedCounts()

    expect(count).toHaveBeenCalledTimes(2)
    expect(store.persistedCountsFor('conv-a')).toEqual({ total: 2, failed: 0, interrupted: 0 })
  })

  it("a stale counts load does not overwrite a newer project's counts", async () => {
    const store = useBackgroundTasksStore()
    const count = mock.api.chatCountSubagentRuns as ReturnType<typeof vi.fn>
    let resolveStale!: (v: Record<string, unknown>) => void
    count.mockReturnValueOnce(new Promise((r) => (resolveStale = r)))
    const stale = store.loadPersistedCounts()

    count.mockResolvedValueOnce({ 'conv-b': { total: 1, failed: 0, interrupted: 0 } })
    await store.reloadPersistedCounts()
    resolveStale({ 'conv-old': { total: 9, failed: 0, interrupted: 0 } })
    await stale

    expect(store.persistedCountsFor('conv-old')).toBeUndefined()
    expect(store.persistedCountsFor('conv-b')).toEqual({ total: 1, failed: 0, interrupted: 0 })
  })

  it('dropConversation keeps counts of the subagents it drops', async () => {
    const store = useBackgroundTasksStore()
    ;(mock.api.chatListSubagentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedSubagentRun({ task: delegateTask({ status: 'done', finishedAt: 5 }) }),
      persistedSubagentRun({
        taskId: 'dlg-2',
        task: delegateTask({ id: 'dlg-2', status: 'failed', finishedAt: 6 })
      }),
      persistedSubagentRun({
        taskId: 'dlg-3',
        task: delegateTask({ id: 'dlg-3', status: 'running' })
      })
    ] satisfies PersistedSubagentRun[])
    await store.hydrateConversation('conv-a')

    store.dropConversation('conv-a')

    expect(store.subagentsFor('conv-a')).toEqual([])
    expect(store.persistedCountsFor('conv-a')).toEqual({ total: 3, failed: 1, interrupted: 1 })
  })

  it('hydrateConversation is idempotent — a second call does not re-fetch', async () => {
    const store = useBackgroundTasksStore()
    const list = mock.api.chatListSubagentRuns as ReturnType<typeof vi.fn>
    list.mockResolvedValue([])

    await store.hydrateConversation('conv-a')
    await store.hydrateConversation('conv-a')

    expect(list).toHaveBeenCalledTimes(1)
  })

  it('hydrateConversation resolves false on a failed load and allows a retry', async () => {
    const store = useBackgroundTasksStore()
    const list = mock.api.chatListSubagentRuns as ReturnType<typeof vi.fn>
    list.mockRejectedValueOnce(new Error('db locked')).mockResolvedValueOnce([])
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await store.hydrateConversation('conv-a')).toBe(false)
    expect(await store.hydrateConversation('conv-a')).toBe(true)
    expect(list).toHaveBeenCalledTimes(2)
    consoleError.mockRestore()
  })

  it('a persisted run still "running" at hydrate time loads as abandoned, not failed, with no fabricated finishedAt/result', async () => {
    const store = useBackgroundTasksStore()
    ;(mock.api.chatListSubagentRuns as ReturnType<typeof vi.fn>).mockResolvedValue([
      persistedSubagentRun({
        task: delegateTask({
          status: 'running',
          subagent: { source: 'kleron-delegate', prompt: 'interrupted' }
        })
      })
    ] satisfies PersistedSubagentRun[])

    await store.hydrateConversation('conv-a')

    const task = store.subagentTask('conv-a', 'dlg-1')
    expect(task?.status).toBe('abandoned')
    expect(task?.finishedAt).toBeUndefined()
    expect(task?.subagent?.result).toBeUndefined()
    expect(task?.subagent?.prompt).toBe('interrupted')
  })
})

// ---------------------------------------------------------------------------
// `subagentsFor` — the retained per-conversation list the in-panel drawer's tab
// strip reads. Distinct from `tasksFor`, which drops a task the moment it goes
// terminal: the drawer stays open on a finished subagent's result, so its tab
// has to outlive the run.
// ---------------------------------------------------------------------------

describe('backgroundTasks store — subagentsFor (drawer tab source)', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useBackgroundTasksStore().init()
  })

  function startSubagent(convId: string, id: string, startedAt: number, role: string): void {
    mock.emitParserEvent(
      streamEvent('agent:task-started', streamTerminal(convId), {
        backgroundTask: {
          id,
          taskType: 'subagent',
          label: role,
          startedAt,
          status: 'running',
          subagent: { source: 'claude-native', role }
        }
      })
    )
  }

  it('returns an empty list for an unknown or null conversation', () => {
    const store = useBackgroundTasksStore()
    expect(store.subagentsFor('nobody')).toEqual([])
    expect(store.subagentsFor(null)).toEqual([])
    expect(store.subagentsFor(undefined)).toEqual([])
  })

  it('lists every retained subagent oldest first', () => {
    const store = useBackgroundTasksStore()
    startSubagent('conv-a', 'sa-2', 2_000, 'Database Debugger')
    startSubagent('conv-a', 'sa-1', 1_000, 'Codebase Researcher')

    expect(store.subagentsFor('conv-a').map((t) => t.id)).toEqual(['sa-1', 'sa-2'])
  })

  it('KEEPS a finished subagent, unlike the running-only tasksFor', () => {
    const store = useBackgroundTasksStore()
    startSubagent('conv-a', 'sa-1', 1_000, 'Codebase Researcher')
    startSubagent('conv-a', 'sa-2', 2_000, 'Database Debugger')

    mock.emitParserEvent(
      streamEvent('agent:task-done', streamTerminal('conv-a'), {
        backgroundTask: {
          id: 'sa-1',
          taskType: 'subagent',
          label: 'Codebase Researcher',
          startedAt: 1_000,
          finishedAt: 3_000,
          status: 'done',
          subagent: { source: 'claude-native', role: 'Codebase Researcher', result: 'found it' }
        }
      })
    )

    // The bar loses the row...
    expect(store.tasksFor('conv-a').map((t) => t.id)).toEqual(['sa-2'])
    // ...but the drawer keeps the tab, with its result attached.
    const retained = store.subagentsFor('conv-a')
    expect(retained.map((t) => t.id)).toEqual(['sa-1', 'sa-2'])
    expect(retained[0].status).toBe('done')
    expect(retained[0].subagent?.result).toBe('found it')
  })

  it('does not leak subagents across conversations', () => {
    const store = useBackgroundTasksStore()
    startSubagent('conv-a', 'sa-a', 1_000, 'A')
    startSubagent('conv-b', 'sa-b', 1_000, 'B')

    expect(store.subagentsFor('conv-a').map((t) => t.id)).toEqual(['sa-a'])
    expect(store.subagentsFor('conv-b').map((t) => t.id)).toEqual(['sa-b'])
  })
})

describe('backgroundTasks store — detached owners (panel jobs with no chat)', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useBackgroundTasksStore().init()
  })

  it('retains a detached subagent without persisting it, newest 20 only', () => {
    const store = useBackgroundTasksStore()
    const upsert = mock.api.chatUpsertSubagentRun as ReturnType<typeof vi.fn>
    const owner = 'detached:prose'

    for (let i = 1; i <= 22; i++) {
      mock.emitParserEvent(
        streamEvent('agent:task-started', owner, {
          backgroundTask: delegateTask({
            id: `dlg-${i}`,
            startedAt: i,
            subagent: { source: 'kleron-delegate', prompt: `p${i}` }
          })
        })
      )
    }
    mock.emitParserEvent(
      streamEvent('agent:task-done', owner, {
        backgroundTask: delegateTask({ id: 'dlg-22', status: 'done', finishedAt: 50 })
      })
    )

    expect(upsert).not.toHaveBeenCalled()
    const detached = store.detachedSubagents()
    expect(detached).toHaveLength(20)
    expect(detached[0]).toMatchObject({ owner, task: { id: 'dlg-3' } })
    expect(detached.at(-1)?.task.status).toBe('done')
  })

  it('ignores task events from an unknown, non-detached agent', () => {
    const store = useBackgroundTasksStore()
    mock.emitParserEvent(
      streamEvent('agent:task-started', 'no-such-terminal', {
        backgroundTask: delegateTask({ subagent: { source: 'kleron-delegate' } })
      })
    )
    expect(store.detachedSubagents()).toHaveLength(0)
  })
})

describe('backgroundTasks store — unregistered subagent row', () => {
  it('drops a running row the parser never registered when its task-done arrives', () => {
    const mock = setupHarness()
    const store = useBackgroundTasksStore()
    store.init()
    const term = streamTerminal('conv-a')
    // Shape routeSubagentStep emits for a child message with an unknown parent.
    const row = delegateTask({
      id: 'toolu_orphan',
      toolUseId: 'toolu_orphan',
      taskType: 'local_agent',
      subagent: { source: 'claude-native', role: 'general-purpose' }
    })

    mock.emitParserEvent(streamEvent('agent:task-updated', term, { backgroundTask: row }))
    expect(store.countFor('conv-a')).toBe(1)

    mock.emitParserEvent(
      streamEvent('agent:task-done', term, {
        backgroundTask: { ...row, status: 'done', finishedAt: 2_000 }
      })
    )
    expect(store.countFor('conv-a')).toBe(0)
    expect(store.tasksFor('conv-a')).toHaveLength(0)
    expect(store.subagentTask('conv-a', 'toolu_orphan')?.status).toBe('done')
  })
})
