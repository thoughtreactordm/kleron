// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DOMWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { computed, defineComponent, h, nextTick, ref } from 'vue'
import type { BackgroundTask } from '@shared/streamEvents'
import type { SessionStopReason } from '@shared/sessionStop'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import TurnCutOffRow from '../TurnCutOffRow.vue'

const CONV = 'cut-off-conv'
const WARNING = 'started already'

const lostTask = (id: string): BackgroundTask => ({
  id,
  taskType: 'delegate',
  label: `Delegate: ${id}`,
  startedAt: 1000,
  status: 'abandoned',
  lostWhile: 'running',
  subagent: { source: 'kleron-delegate', prompt: `Do ${id}`, model: 'ollama:qwen4' }
})

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- inferred helper
function mountRow(reason: SessionStopReason = 'app-quit') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const isLatest = ref(true)
  vi.spyOn(useChatStore(), 'cutOffFor').mockImplementation(() =>
    isLatest.value ? { id: 'm1', reason } : null
  )
  const store = useBackgroundTasksStore()
  const ingest = (task: BackgroundTask): void =>
    store.ingestEvent({
      type: 'agent:task-started',
      agentId: 'stream:' + CONV,
      timestamp: Date.now(),
      message: 'Delegate',
      backgroundTask: task
    })
  ingest(lostTask('dlg-1'))
  ingest(lostTask('dlg-2'))
  const runAgain = vi.spyOn(store, 'runAgain').mockResolvedValue()
  const Host = defineComponent({
    setup() {
      provideChatConversation(computed(() => CONV))
      return () => h(TurnCutOffRow, { reason, messageId: 'm1' })
    }
  })
  const { wrapper } = mountInApp(Host, { pinia })
  const button = (label: string): DOMWrapper<Element> | undefined =>
    wrapper.findAll('button').find((b) => b.text() === label)
  return { wrapper, runAgain, ingest, isLatest, button }
}

describe('TurnCutOffRow', () => {
  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('asks in place before it runs started delegates again, with the focus on Cancel', async () => {
    const { wrapper, runAgain, button } = mountRow()
    await button('Run 2 delegates again')!.trigger('click')
    expect(wrapper.text()).toContain(WARNING)
    expect(document.activeElement).toBe(button('Cancel')!.element)
    expect(runAgain).not.toHaveBeenCalled()
    await button('Run 2 delegates again')!.trigger('click', { detail: 1 })
    expect(runAgain).toHaveBeenCalledWith(CONV, ['dlg-1', 'dlg-2'], { skipConfirm: true })
    expect(wrapper.text()).not.toContain(WARNING)
    wrapper.unmount()
  })

  it('gives the focus back to its button on Escape', async () => {
    const { wrapper, runAgain, button } = mountRow()
    await button('Run 2 delegates again')!.trigger('click')
    await button('Cancel')!.trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(wrapper.text()).not.toContain(WARNING)
    expect(document.activeElement).toBe(button('Run 2 delegates again')!.element)
    expect(runAgain).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('stops asking once the chat has moved on', async () => {
    const { wrapper, isLatest, button } = mountRow()
    await button('Run 2 delegates again')!.trigger('click')
    isLatest.value = false
    await nextTick()
    expect(wrapper.text()).not.toContain(WARNING)
    expect(wrapper.text()).not.toContain('Run 0 delegates again')
    wrapper.unmount()
  })

  it('stops asking when a delegate was run again from its card', async () => {
    const { wrapper, ingest, button } = mountRow()
    await button('Run 2 delegates again')!.trigger('click')
    ingest({ ...lostTask('dlg-1'), rerunId: 'dlg-3' })
    await nextTick()
    expect(wrapper.text()).not.toContain(WARNING)
    expect(button('Run 1 delegate again')).toBeDefined()
    wrapper.unmount()
  })

  it.each<SessionStopReason>(['error-reap', 'worktree-lost'])(
    'has the switch for this chat after %s, and it is off until pressed',
    async (reason) => {
      const { wrapper, isLatest } = mountRow(reason)
      const chat = useChatStore()
      const sw = wrapper.get('[role=switch]')
      expect(chat.autoContinueFor(CONV)).toBe(false)
      await sw.trigger('click')
      expect(chat.autoContinueFor(CONV)).toBe(true)
      isLatest.value = false
      await nextTick()
      expect(wrapper.find('[role=switch]').exists()).toBe(false)
      wrapper.unmount()
    }
  )

  it('has no switch after an ending that Kleron never continues', () => {
    const { wrapper } = mountRow('app-quit')
    expect(wrapper.find('[role=switch]').exists()).toBe(false)
    wrapper.unmount()
  })
})
