// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import type { BackgroundTask } from '@shared/streamEvents'
import type { SubagentSpec } from '@renderer/composables/useSubagentSpecs'
import { splitSubagentTabs } from '../subagentTabs'
import ChatSubagentCard from '../ChatSubagentCard.vue'
import ChatWaitingBar from '../ChatWaitingBar.vue'

describe('Queued delegate rows (WS21-20)', () => {
  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  const makeDelegateTask = (
    id: string,
    status: BackgroundTask['status'],
    extra?: Partial<BackgroundTask>
  ): BackgroundTask => ({
    id,
    taskType: 'delegate',
    label: 'Delegate (ollama:qwen4): ' + id,
    startedAt: 1000,
    status,
    subagent: { source: 'kleron-delegate', prompt: 'Do work ' + id, model: 'ollama:qwen4' },
    ...extra
  })

  it('backgroundTasks store keeps 4 running + 1 queued delegate job active, then transitions queued → running and clears queue metadata', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useBackgroundTasksStore()

    for (const id of ['dlg-1', 'dlg-2', 'dlg-3', 'dlg-4']) {
      store.ingestEvent({
        type: 'agent:task-started',
        agentId: 'detached:test-conv',
        timestamp: Date.now(),
        message: 'Delegate (ollama:qwen4): ' + id,
        backgroundTask: makeDelegateTask(id, 'running')
      })
    }
    store.ingestEvent({
      type: 'agent:task-started',
      agentId: 'detached:test-conv',
      timestamp: Date.now(),
      message: 'Delegate (ollama:qwen4): dlg-5',
      backgroundTask: makeDelegateTask('dlg-5', 'queued', { queuePosition: 1, runningSiblings: 4 })
    })

    expect(store.tasksFor('detached:test-conv')).toHaveLength(5)

    const queuedTask = store.subagentTask('detached:test-conv', 'dlg-5')
    expect(queuedTask?.status).toBe('queued')
    expect(queuedTask?.queuePosition).toBe(1)
    expect(queuedTask?.runningSiblings).toBe(4)

    store.ingestEvent({
      type: 'agent:task-updated',
      agentId: 'detached:test-conv',
      timestamp: Date.now(),
      message: 'Delegate (ollama:qwen4): dlg-5',
      backgroundTask: makeDelegateTask('dlg-5', 'running')
    })

    const runningTask = store.subagentTask('detached:test-conv', 'dlg-5')
    expect(runningTask?.status).toBe('running')
    expect(runningTask?.queuePosition).toBeUndefined()
    expect(runningTask?.runningSiblings).toBeUndefined()
  })

  it('ChatSubagentCard renders a queued delegate as "Delegate:" + "Queued" + slot hint (never "Not tracked")', () => {
    const spec: SubagentSpec = {
      source: 'kleron-delegate',
      prompt: 'Audit files',
      model: 'ollama:qwen4'
    }
    const { wrapper } = mountInApp(ChatSubagentCard, {
      props: {
        spec,
        task: makeDelegateTask('dlg-5', 'queued', { queuePosition: 1, runningSiblings: 4 })
      }
    })

    const text = wrapper.text()
    expect(text).toContain('Delegate:')
    expect(text).toContain('Queued')
    expect(text).toContain('Waiting for a slot (#1 in queue, 4 running)')
    expect(text).not.toContain('Not tracked')

    wrapper.unmount()
  })

  it('ChatWaitingBar counts running and queued subagents accurately in its headline', () => {
    const tasks: BackgroundTask[] = [
      makeDelegateTask('dlg-1', 'running'),
      makeDelegateTask('dlg-2', 'running'),
      makeDelegateTask('dlg-3', 'running'),
      makeDelegateTask('dlg-4', 'running'),
      makeDelegateTask('dlg-5', 'queued', { queuePosition: 1, runningSiblings: 4 })
    ]
    const { wrapper } = mountInApp(ChatWaitingBar, {
      props: { tasks, conversationId: 'detached:test-conv', parked: false }
    })

    expect(wrapper.text()).toContain('4 subagents running, 1 queued')

    wrapper.unmount()
  })

  it('splitSubagentTabs keeps both running and queued delegate jobs in active tabs (running first, then queued)', () => {
    const tasks: BackgroundTask[] = [
      makeDelegateTask('dlg-1', 'running'),
      makeDelegateTask('dlg-2', 'running'),
      makeDelegateTask('dlg-3', 'running'),
      makeDelegateTask('dlg-4', 'running'),
      makeDelegateTask('dlg-5', 'queued', { queuePosition: 1, runningSiblings: 4 }),
      makeDelegateTask('dlg-0', 'done')
    ]
    const split = splitSubagentTabs(tasks, null, 5)

    expect(split.tabs.map((t): string => t.id)).toContain('dlg-5')

    const runningCount = split.tabs.filter((t) => t.status === 'running').length
    expect(runningCount).toBe(4)

    const dlg5Index = split.tabs.findIndex((t) => t.id === 'dlg-5')
    expect(dlg5Index).toBe(4)

    expect(split.history.map((t): string => t.id)).toContain('dlg-0')
  })
})
