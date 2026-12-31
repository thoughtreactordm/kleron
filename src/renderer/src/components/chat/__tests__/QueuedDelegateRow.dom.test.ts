// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, reactive } from 'vue'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import type { BackgroundTask } from '@shared/streamEvents'
import type { SubagentSpec } from '@renderer/composables/useSubagentSpecs'
import { splitSubagentTabs } from '../subagentTabs'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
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

  it('counts finished delegates as well as open ones', () => {
    const store = useBackgroundTasksStore()
    const event = (id: string, status: 'running' | 'done'): void =>
      store.ingestEvent({
        type: status === 'done' ? 'agent:task-done' : 'agent:task-started',
        agentId: 'detached:count-conv',
        timestamp: Date.now(),
        message: 'Delegate',
        backgroundTask: makeDelegateTask(id, status)
      })
    event('dlg-1', 'running')
    event('dlg-2', 'running')
    event('dlg-1', 'done')
    expect(store.delegateCounts('detached:count-conv')).toMatchObject({ done: 1, running: 1 })
  })

  it('offers Stop delegates only while the chat has delegates, and with no turn running', async () => {
    const stop = vi.fn(async () => 2)
    window.api.claudeStreamStopDelegates = stop
    const conversationId = 'detached:stop-conv'
    const shell: BackgroundTask = { ...makeDelegateTask('sh-1', 'running'), taskType: 'shell' }
    const { wrapper } = mountInApp(ChatWaitingBar, { props: { tasks: [shell], conversationId } })
    const button = (): ReturnType<typeof wrapper.findAll>[number] | undefined =>
      wrapper.findAll('button').find((b) => b.text() === 'Stop delegates')
    expect(button()).toBeUndefined()

    useBackgroundTasksStore().ingestEvent({
      type: 'agent:task-started',
      agentId: conversationId,
      timestamp: Date.now(),
      message: 'Delegate',
      backgroundTask: makeDelegateTask('dlg-1', 'running')
    })
    await wrapper.vm.$nextTick()
    await button()!.trigger('click')
    expect(stop).toHaveBeenCalledWith(conversationId)
  })

  it('stops one task or all of them, only where the agent can stop a single task', async () => {
    const stopTask = vi.fn(async () => {})
    const stopDelegates = vi.fn(async () => 1)
    window.api.claudeStreamStopTask = stopTask
    window.api.claudeStreamStopDelegates = stopDelegates
    const conversationId = 'detached:task-stop-conv'
    const shell = (id: string, stoppable?: true): BackgroundTask => ({
      id,
      taskType: 'local_bash',
      label: 'npm run dev',
      startedAt: 1000,
      status: 'running',
      stoppable
    })
    const props = reactive({
      tasks: [shell('sh-1', true), shell('sh-2')],
      conversationId,
      parked: false
    })
    const { wrapper } = mountInApp(ChatWaitingBar, { props })
    const named = (name: string): ReturnType<typeof wrapper.findAll> =>
      wrapper
        .findAll('button')
        .filter((b) => b.attributes('aria-label') === name || b.text() === name)
    expect(named('Stop this task')).toHaveLength(1)
    expect(named('Stop all')).toHaveLength(0)
    await named('Stop this task')[0]!.trigger('click')
    expect(stopTask).toHaveBeenCalledWith(conversationId, 'sh-1')

    const tasks = [shell('sh-1', true), makeDelegateTask('dlg-1', 'running')]
    for (const backgroundTask of tasks) {
      useBackgroundTasksStore().ingestEvent({
        type: 'agent:task-started',
        agentId: conversationId,
        timestamp: Date.now(),
        message: '',
        backgroundTask
      })
    }
    stopTask.mockClear()
    props.tasks = tasks
    await nextTick()
    expect(named('Stop delegates')).toHaveLength(0)
    await named('Stop all')[0]!.trigger('click')
    expect(stopTask).toHaveBeenCalledTimes(1)
    expect(stopDelegates).toHaveBeenCalledWith(conversationId)

    props.parked = true
    await nextTick()
    expect(named('Stop this task')).toHaveLength(1)
    expect(named('Stop all')).toHaveLength(0)
    await named('Stop')[0]!.trigger('click')
    expect(wrapper.findComponent(ChatWaitingBar).emitted('stop')).toHaveLength(1)
  })

  it('keeps the row and says why when a task could not be stopped', async () => {
    window.api.claudeStreamStopTask = vi.fn(async () => {
      throw new Error('No task found')
    })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = useBackgroundTasksStore()
    const task: BackgroundTask = {
      id: 'sh-1',
      label: 'npm run dev',
      startedAt: 1000,
      status: 'running',
      stoppable: true
    }
    store.ingestEvent({
      type: 'agent:task-started',
      agentId: 'detached:refused-conv',
      timestamp: Date.now(),
      message: '',
      backgroundTask: task
    })
    await store.stopTask('detached:refused-conv', task)
    expect(store.tasksFor('detached:refused-conv')).toHaveLength(1)
    expect(errors.mock.calls[0]![0]).toContain('Couldn\'t stop "npm run dev": No task found')
    errors.mockRestore()
  })

  it('reveals a per-delegate stop on each line, and stops only that job', async () => {
    const stopOne = vi.fn(async () => true)
    window.api.claudeStreamStopDelegate = stopOne
    const conversationId = 'detached:line-stop-conv'
    const shell: BackgroundTask = { ...makeDelegateTask('sh-1', 'running'), taskType: 'shell' }
    const { wrapper } = mountInApp(ChatWaitingBar, {
      props: {
        tasks: [makeDelegateTask('dlg-1', 'running'), makeDelegateTask('dlg-2', 'queued'), shell],
        conversationId
      }
    })
    const stops = wrapper
      .findAll('button')
      .filter((b) => b.attributes('aria-label') === 'Stop this delegate')
    expect(stops).toHaveLength(2)
    let reveal: HTMLElement | null = stops[0]!.element as HTMLElement
    while (reveal && !reveal.className.includes('group-hover:opacity-100')) {
      reveal = reveal.parentElement
    }
    expect(reveal).not.toBeNull()
    expect(reveal!.className).toContain('opacity-0')
    expect(reveal!.className).toContain('group-hover:opacity-100')
    expect(reveal!.className).toContain('group-focus-within:opacity-100')
    // Hover-only stop leads the trailing cluster so status badges stay flush right.
    const row = stops[0]!.element.closest('li')!
    const badge = Array.from(row.querySelectorAll('span')).find(
      (el) => el.textContent === 'Running' && !el.contains(stops[0]!.element)
    )
    expect(badge).toBeDefined()
    expect(
      stops[0]!.element.compareDocumentPosition(badge!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    await stops[1]!.trigger('click')
    expect(stopOne).toHaveBeenCalledWith(conversationId, 'dlg-2')
    // Clicking stop must not bubble to the row and open the subagent drawer.
    expect(wrapper.find('[aria-label="Minimize subagent drawer"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('confirms running a started lost job inline on its card, not in a modal', async () => {
    const conversationId = 'detached:inline-confirm-conv'
    const spec: SubagentSpec = {
      source: 'kleron-delegate',
      prompt: 'Audit files'
    } satisfies SubagentSpec
    const task = makeDelegateTask('dlg-1', 'abandoned', { lostWhile: 'running' })
    const { defineComponent, h, computed } = await import('vue')
    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => conversationId))
        return () => h(ChatSubagentCard, { spec, task })
      }
    })
    const { wrapper } = mountInApp(Host)
    const store = useBackgroundTasksStore()
    store.ingestEvent({
      type: 'agent:task-started',
      agentId: conversationId,
      timestamp: Date.now(),
      message: 'Delegate',
      backgroundTask: task
    })
    const runAgain = vi.spyOn(store, 'runAgain')
    const byLabel = (label: string): ReturnType<typeof wrapper.findAll> =>
      wrapper.findAll('button').filter((b) => b.text() === label)
    expect(byLabel('Run again')).toHaveLength(1)
    await byLabel('Run again')[0]!.trigger('click')
    expect(wrapper.text()).toContain('may have started already and changed some files')
    expect(runAgain).not.toHaveBeenCalled()
    await byLabel('Cancel')[0]!.trigger('click')
    expect(wrapper.text()).not.toContain('may have started already')
    await byLabel('Run again')[0]!.trigger('click')
    // The second click of a double click must not confirm.
    await byLabel('Run again')[0]!.trigger('click', { detail: 2 })
    expect(runAgain).not.toHaveBeenCalled()
    await byLabel('Run again')[0]!.trigger('click', { detail: 1 })
    expect(runAgain).toHaveBeenCalledWith(conversationId, ['dlg-1'], { skipConfirm: true })
    wrapper.unmount()
  })

  it('says Cancelled, not Failed, on a job someone stopped', () => {
    const { wrapper } = mountInApp(ChatSubagentCard, {
      props: {
        spec: { source: 'kleron-delegate', prompt: 'Audit files' } satisfies SubagentSpec,
        task: makeDelegateTask('dlg-1', 'failed', { cancelled: 'running' })
      }
    })
    expect(wrapper.text()).toContain('Cancelled')
    expect(wrapper.text()).not.toContain('Failed')
    expect(wrapper.find('.chat-card--error').exists()).toBe(false)
    wrapper.unmount()
  })

  it('ChatSubagentCard renders a queued delegate with brand identity + "Queued" + slot hint (never "Not tracked" or verbose prefix)', () => {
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
    expect(text).toContain('dlg-5')
    expect(text).not.toContain('Delegate:')
    expect(text).toContain('qwen4')
    expect(text).toContain('Queued')
    expect(text).toContain('Waiting for a slot (#1 in queue, 4 running)')
    expect(text).not.toContain('Not tracked')
    expect(wrapper.find('[aria-label="Ollama · qwen4"]').exists()).toBe(true)

    wrapper.unmount()
  })

  it('ChatSubagentCard elevates completed subagents with brand icon, hue, quiet check, and icon-only inspect', () => {
    const startedAt = Date.now() - 10_000
    const { wrapper } = mountInApp(ChatSubagentCard, {
      props: {
        spec: {
          source: 'claude-native',
          role: 'Explore',
          label: 'Locate tool card renderers',
          model: 'claude-opus-5-6'
        } satisfies SubagentSpec,
        task: {
          id: 'sub-1',
          toolUseId: 'tu-1',
          taskType: 'subagent',
          label: 'Locate tool card renderers',
          startedAt,
          finishedAt: startedAt + 10_000,
          status: 'done',
          subagent: { source: 'claude-native', role: 'Explore', model: 'claude-opus-5-6' }
        }
      }
    })

    const text = wrapper.text()
    expect(text).toContain('Locate tool card renderers')
    expect(text).toContain('Explore')
    expect(text).not.toContain('Subagent (Explore):')
    expect(text).not.toContain('Done')
    expect(text).not.toContain('Inspect')
    expect(text).toContain('10s')
    expect(wrapper.find('[aria-label="Done"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="Open in drawer"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label^="Claude · "]').exists()).toBe(true)
    expect(wrapper.find('.chat-card').attributes('style')).toContain('--tool-hue: var(--ui-orange)')
    // Resting completed card should render zero bordered pills (no model badge, no Done badge).
    expect(wrapper.findAll('[class*="ring-inset"]').length).toBe(1) // only the leading brand chip

    wrapper.unmount()
  })

  it.each([
    ['queued', 'Kleron closed before this job started.'],
    ['running', 'Kleron closed while this job was running. It may have changed some files.'],
    ['unknown', 'Kleron closed before this job finished. It may have started.']
  ] as const)(
    'says what happened to a job lost while %s, and offers Run again',
    (lostWhile, text) => {
      const { wrapper } = mountInApp(ChatSubagentCard, {
        props: {
          spec: { source: 'kleron-delegate', prompt: 'Audit files' } satisfies SubagentSpec,
          task: makeDelegateTask('dlg-1', 'abandoned', { lostWhile })
        }
      })
      expect(wrapper.text()).toContain(text)
      expect(wrapper.text()).toContain('Interrupted')
      // Nobody knows how long it ran, so it does not claim "0s".
      expect(wrapper.text()).not.toContain('0s')
      expect(wrapper.findAll('button').some((b) => b.text() === 'Run again')).toBe(true)
      wrapper.unmount()
    }
  )

  it('offers Run again on a failed job, but not on one that finished or already ran again', () => {
    const offers = (task: BackgroundTask): boolean => {
      const { wrapper } = mountInApp(ChatSubagentCard, {
        props: { spec: { source: 'kleron-delegate', prompt: 'x' } satisfies SubagentSpec, task }
      })
      const found = wrapper.findAll('button').some((b) => b.text() === 'Run again')
      wrapper.unmount()
      return found
    }
    expect(offers(makeDelegateTask('dlg-1', 'failed'))).toBe(true)
    expect(offers(makeDelegateTask('dlg-1', 'done'))).toBe(false)
    expect(offers(makeDelegateTask('dlg-1', 'abandoned', { rerunId: 'dlg-2' }))).toBe(false)
  })

  it('shows where the post-write checks stand once they report on a finished job', async () => {
    setActivePinia(createPinia())
    const store = useBackgroundTasksStore()
    const conv = 'detached:test-conv'
    const event = { agentId: conv, timestamp: Date.now(), message: 'dlg-1' }
    store.ingestEvent({
      ...event,
      type: 'agent:task-started',
      backgroundTask: makeDelegateTask('dlg-1', 'running')
    })
    store.ingestEvent({
      ...event,
      type: 'agent:task-done',
      backgroundTask: makeDelegateTask('dlg-1', 'done')
    })
    store.ingestEvent({
      ...event,
      type: 'agent:task-updated',
      backgroundTask: {
        // Without the prompt, as main sends it: the card keeps the one it has.
        ...makeDelegateTask('dlg-1', 'done', { subagent: undefined }),
        checks: { state: 'failed', gates: [{ name: 'test', passed: false, summary: 'boom' }] }
      }
    })
    const task = store.subagentTask(conv, 'dlg-1')
    expect(task?.subagent?.prompt).toBe('Do work dlg-1')
    expect(store.tasksFor(conv)).toHaveLength(0)

    const spec: SubagentSpec = { source: 'kleron-delegate', prompt: 'Do work dlg-1' }
    const { wrapper } = mountInApp(ChatSubagentCard, { props: { spec, task } })
    expect(wrapper.text()).toContain('Checks failed')
    await wrapper.find('[aria-label="Checks failed: show details"]').trigger('click')
    expect(document.body.textContent).toContain('boom')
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
