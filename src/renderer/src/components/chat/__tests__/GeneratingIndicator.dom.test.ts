import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick, ref, type Ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import GeneratingIndicator from '../GeneratingIndicator.vue'
import AgentMessage from '../AgentMessage.vue'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { useChatStore } from '@renderer/stores/chat'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import type { LiveBusyStatus } from '@shared/chat/liveActivity'
import type { ChatMessage } from '@renderer/types'

describe('GeneratingIndicator', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-11T12:00:10.000Z'))
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('renders icon, shimmer label, optional detail, and ticks elapsed timer every 1s', async () => {
    const startedAt = new Date('2026-12-11T12:00:06.000Z').getTime()
    const status = ref<LiveBusyStatus>({
      phase: 'delegating',
      icon: 'i-lucide-bot',
      label: 'Waiting on 1 delegate…',
      detail: 'Researcher · sonnet-4-6',
      startedAt
    })

    const Host = defineComponent({
      setup: () => () => h(GeneratingIndicator, { status: status.value })
    })

    ;({ wrapper } = mountInApp(Host))
    await nextTick()

    expect(wrapper.text()).toContain('Waiting on 1 delegate…')
    expect(wrapper.text()).toContain('Researcher · sonnet-4-6')
    expect(wrapper.find('.tabular-nums').text()).toBe('0:04')

    vi.advanceTimersByTime(3000)
    await nextTick()
    expect(wrapper.find('.tabular-nums').text()).toBe('0:07')
  })

  it('announces status politely only on phase transitions, not on 1s ticks or same-phase updates', async () => {
    const startedAt = new Date('2026-12-11T12:00:00.000Z').getTime()
    const status = ref<LiveBusyStatus>({
      phase: 'connecting',
      icon: 'i-lucide-loader-circle',
      label: 'Connecting…',
      startedAt
    })

    const Host = defineComponent({
      setup: () => () => h(GeneratingIndicator, { status: status.value })
    })

    ;({ wrapper } = mountInApp(Host))
    await nextTick()

    const liveRegion = wrapper.find('[role="status"]')
    expect(liveRegion.exists()).toBe(true)
    expect(liveRegion.attributes('aria-live')).toBe('polite')
    expect(liveRegion.text()).toBe('Connecting…')

    // Timer ticks must not alter the screen-reader announcement.
    vi.advanceTimersByTime(4000)
    await nextTick()
    expect(liveRegion.text()).toBe('Connecting…')

    // Phase transition connecting -> tool updates the live region.
    status.value = {
      phase: 'tool',
      icon: 'i-lucide-file-text',
      label: 'Reading layout.ts…',
      startedAt
    }
    await nextTick()
    expect(liveRegion.text()).toBe('Reading layout.ts…')

    // Same-phase tool swap updates visual label without spamming the live region.
    status.value = {
      phase: 'tool',
      icon: 'i-lucide-file-pen-line',
      label: 'Editing WikiEditView.vue…',
      startedAt
    }
    await nextTick()
    expect(wrapper.find('.busy-shimmer').text()).toBe('Editing WikiEditView.vue…')
    expect(liveRegion.text()).toBe('Reading layout.ts…')

    // Next phase transition tool -> writing announces again.
    status.value = {
      phase: 'writing',
      icon: 'i-lucide-pen-line',
      label: 'Writing reply…',
      startedAt
    }
    await nextTick()
    expect(liveRegion.text()).toBe('Writing reply…')
  })
})

describe('AgentMessage busy indicator suppression', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-11T12:00:10.000Z'))
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  function mountAgentMsg(msgRef: Ref<ChatMessage>, convId = 'conv-1'): VueWrapper {
    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => convId))
        return () =>
          h(AgentMessage, {
            msg: msgRef.value,
            onMarkdownClick: () => {}
          })
      }
    })
    return mountInApp(Host).wrapper
  }

  it('does not double-render waiting-permission alongside ChatWaitingBar or pending permissions', async () => {
    const msg = ref<ChatMessage>({
      id: 'm1',
      role: 'agent',
      content: '',
      timestamp: '2026-12-11T12:00:05.000Z',
      streaming: true,
      parts: [{ type: 'tool-use', toolName: 'kleron_ask_user', callId: 'q1', summary: 'Ask user' }]
    })

    wrapper = mountAgentMsg(msg)
    await nextTick()

    // With neither ChatWaitingBar nor ChatPermissionPrompt active, indicator shows.
    expect(wrapper.findComponent(GeneratingIndicator).exists()).toBe(true)
    expect(wrapper.findComponent(GeneratingIndicator).props('status').phase).toBe(
      'waiting-permission'
    )

    // Once a background task makes ChatWaitingBar visible, waiting-permission suppresses.
    const bgStore = useBackgroundTasksStore()
    const chatStore = useChatStore()
    chatStore.startAgentMessage('stream:conv-1', 'Claude')
    bgStore.ingestEvent({
      type: 'agent:task-started',
      agentId: 'stream:conv-1',
      message: 'Delegate running',
      timestamp: Date.now(),
      backgroundTask: {
        id: 't1',
        taskType: 'delegate',
        label: 'Researcher',
        startedAt: Date.now(),
        status: 'running',
        subagent: { source: 'kleron-delegate', role: 'Researcher' }
      }
    })
    await nextTick()

    expect(wrapper.findComponent(GeneratingIndicator).exists()).toBe(false)
  })
})
