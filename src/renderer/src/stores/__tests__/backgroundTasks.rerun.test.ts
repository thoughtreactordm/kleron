import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { BackgroundTask } from '@shared/streamEvents'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useBackgroundTasksStore } from '../backgroundTasks'
import { useChatStore } from '../chat'

// What a chat says about delegates that ended with Kleron, and running them again.

const ask = vi.hoisted(() => ({ answer: true, open: vi.fn() }))
vi.mock('@renderer/components/chat/ConfirmRunAgainModal.vue', () => ({ default: {} }))
vi.stubGlobal('useOverlay', () => ({
  create: (_modal: unknown, options: { props: unknown }) => ({
    open: async () => {
      ask.open(options.props)
      return ask.answer
    }
  })
}))

const CONV = 'conv-a'

function task(id: string, overrides: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    id,
    taskType: 'delegate',
    label: 'Delegate (ollama:m): summarize',
    startedAt: 1_000,
    status: 'running',
    cwd: 'C:/repo',
    subagent: { source: 'kleron-delegate', prompt: `Do ${id}`, model: 'ollama:m' },
    ...overrides
  }
}

describe('delegates after a restart', () => {
  let mock: ApiMock
  let upsert: Mock
  let rerun: Mock

  const saved = (...tasks: BackgroundTask[]): void => {
    ;(mock.api.chatListSubagentRuns as Mock).mockResolvedValue(
      tasks.map((t) => ({ conversationId: CONV, taskId: t.id, task: t, steps: [], updatedAt: 1 }))
    )
  }
  const live = (...tasks: BackgroundTask[]): void => {
    ;(mock.api.claudeStreamDelegateTasks as Mock).mockResolvedValue(tasks)
  }

  beforeEach(() => {
    mock = setupHarness()
    upsert = mock.api.chatUpsertSubagentRun as Mock
    rerun = mock.api.claudeStreamRerunDelegates as Mock
    ask.answer = true
    ask.open.mockClear()
    // The chat store owns conversation writes; it persists what this store announces.
    useChatStore()
    useBackgroundTasksStore().init()
  })

  it('saves that a queued job started', () => {
    const term = streamTerminal(CONV)
    mock.emitParserEvent(
      streamEvent('agent:task-started', term, { backgroundTask: task('j', { status: 'queued' }) })
    )
    mock.emitParserEvent(streamEvent('agent:task-updated', term, { backgroundTask: task('j') }))
    mock.emitParserEvent(streamEvent('agent:task-updated', term, { backgroundTask: task('j') }))
    expect(upsert.mock.calls.map(([run]) => run.task.status)).toEqual(['queued', 'running'])
  })

  it('lists the running job first, then the queue in order', () => {
    const term = streamTerminal(CONV)
    const queued = (id: string, startedAt: number, queuePosition: number): BackgroundTask =>
      task(id, { status: 'queued', startedAt, queuePosition })
    const tasks = [queued('b', 1, 2), task('running', { startedAt: 9 }), queued('a', 2, 1)]
    for (const backgroundTask of tasks) {
      mock.emitParserEvent(streamEvent('agent:task-started', term, { backgroundTask }))
    }
    expect(
      useBackgroundTasksStore()
        .tasksFor(CONV)
        .map((t) => t.id)
    ).toEqual(['running', 'a', 'b'])
  })

  it('says how far each lost job was, and saves it', async () => {
    saved(task('ran'), task('waited', { status: 'queued' }), task('old', { cwd: undefined }))
    const store = useBackgroundTasksStore()
    await store.hydrateConversation(CONV)

    const lost = (id: string): unknown => store.subagentTask(CONV, id)
    expect(lost('ran')).toMatchObject({ status: 'abandoned', lostWhile: 'running' })
    expect(lost('waited')).toMatchObject({ status: 'abandoned', lostWhile: 'queued' })
    expect(lost('old')).toMatchObject({ status: 'abandoned', lostWhile: 'unknown' })
    expect(upsert).toHaveBeenCalledTimes(3)
    expect(store.lostDelegates(CONV)).toHaveLength(3)
  })

  it('keeps the real state of jobs main still runs', async () => {
    saved(
      task('going', { status: 'queued', queuePosition: 2 }),
      task('waiting', { status: 'queued', queuePosition: 3 }),
      task('ended')
    )
    live(
      task('going', { subagent: { source: 'kleron-delegate', model: 'ollama:m' } }),
      task('waiting', { status: 'queued', queuePosition: 1 }),
      task('ended', {
        status: 'done',
        finishedAt: 5,
        subagent: { source: 'kleron-delegate', result: 'answer' }
      })
    )
    const store = useBackgroundTasksStore()
    await store.hydrateConversation(CONV)

    expect(store.subagentTask(CONV, 'going')).toMatchObject({
      status: 'running',
      subagent: { prompt: 'Do going' }
    })
    expect(store.subagentTask(CONV, 'going')).not.toHaveProperty('queuePosition')
    expect(store.subagentTask(CONV, 'waiting')).toMatchObject({
      status: 'queued',
      queuePosition: 1
    })
    expect(store.subagentTask(CONV, 'ended')).toMatchObject({
      status: 'done',
      subagent: { prompt: 'Do ended', result: 'answer' }
    })
    expect(store.tasksFor(CONV).map((t) => t.id)).toEqual(['going', 'waiting'])
    expect(store.lostDelegates(CONV)).toEqual([])
  })

  it('runs a job that never started without asking, and links to the new one', async () => {
    saved(task('waited', { status: 'queued' }))
    rerun.mockResolvedValue([{ id: 'waited', jobId: 'new' }])
    const store = useBackgroundTasksStore()
    await store.hydrateConversation(CONV)
    await store.runAgain(CONV, ['waited'])

    expect(ask.open).not.toHaveBeenCalled()
    expect(rerun).toHaveBeenCalledWith(CONV, ['waited'])
    expect(upsert.mock.lastCall![0]).toMatchObject({ taskId: 'waited', task: { rerunId: 'new' } })

    mock.emitParserEvent(
      streamEvent('agent:task-started', streamTerminal(CONV), { backgroundTask: task('new') })
    )
    expect(store.latestRun(CONV, 'waited')?.id).toBe('new')
    expect(store.lostDelegates(CONV)).toEqual([])
    expect(store.delegateCounts(CONV)).toMatchObject({ running: 1, lost: 0 })
  })

  it('asks before a job that may have started, and does nothing on Cancel', async () => {
    saved(task('ran'), task('waited', { status: 'queued' }))
    const store = useBackgroundTasksStore()
    await store.hydrateConversation(CONV)
    ask.answer = false
    await store.runAgain(CONV, ['ran', 'waited'])

    expect(ask.open).toHaveBeenCalledWith({ count: 2, started: 1 })
    expect(rerun).not.toHaveBeenCalled()
  })

  it('plans a rerun without asking: counts jobs and how many had started', async () => {
    saved(task('ran'), task('waited', { status: 'queued' }), task('done', { status: 'done' }))
    const store = useBackgroundTasksStore()
    await store.hydrateConversation(CONV)

    expect(store.rerunPlan(CONV, ['ran', 'waited', 'done'])).toEqual({ count: 2, started: 1 })
    expect(store.rerunPlan(CONV, ['waited'])).toEqual({ count: 1, started: 0 })
  })

  it('does not say a job stopped in the queue may have started', async () => {
    saved(
      task('waiting', { status: 'failed', cancelled: 'queued' }),
      task('going', { status: 'failed', cancelled: 'running' })
    )
    const store = useBackgroundTasksStore()
    await store.hydrateConversation(CONV)
    expect(store.rerunPlan(CONV, ['waiting'])).toEqual({ count: 1, started: 0 })
    expect(store.rerunPlan(CONV, ['going'])).toEqual({ count: 1, started: 1 })
  })

  it('runs a started job without the modal when the caller already confirmed inline', async () => {
    saved(task('ran'))
    rerun.mockResolvedValue([{ id: 'ran', jobId: 'new' }])
    const store = useBackgroundTasksStore()
    await store.hydrateConversation(CONV)
    await store.runAgain(CONV, ['ran'], { skipConfirm: true })

    expect(ask.open).not.toHaveBeenCalled()
    expect(rerun).toHaveBeenCalledWith(CONV, ['ran'])
    expect(store.subagentTask(CONV, 'ran')?.rerunId).toBe('new')
  })

  it('runs a lost rerun again from the job the agent asked for', async () => {
    saved(
      task('first', { status: 'abandoned', lostWhile: 'queued', rerunId: 'second' }),
      task('second', { status: 'queued' })
    )
    rerun.mockResolvedValue([{ id: 'first', jobId: 'third' }])
    const store = useBackgroundTasksStore()
    await store.hydrateConversation(CONV)
    await store.runAgain(CONV, store.lostDelegates(CONV))

    expect(rerun).toHaveBeenCalledWith(CONV, ['first'])
    expect(store.subagentTask(CONV, 'second')?.rerunId).toBe('third')
  })

  it('never links a job to itself', async () => {
    saved(
      task('first', { status: 'abandoned', lostWhile: 'queued', rerunId: 'second' }),
      task('second', { status: 'queued' })
    )
    rerun.mockResolvedValue([{ id: 'first', jobId: 'second' }])
    const store = useBackgroundTasksStore()
    await store.hydrateConversation(CONV)
    await store.runAgain(CONV, ['second'])
    expect(store.latestRun(CONV, 'first')?.id).toBe('second')
  })

  it('keeps the button when main refuses', async () => {
    saved(task('waited', { status: 'queued' }))
    rerun.mockResolvedValue([{ id: 'waited', error: 'The folder is gone.' }])
    const store = useBackgroundTasksStore()
    await store.hydrateConversation(CONV)
    await store.runAgain(CONV, ['waited'])
    expect(store.lostDelegates(CONV)).toEqual(['waited'])
  })
})
