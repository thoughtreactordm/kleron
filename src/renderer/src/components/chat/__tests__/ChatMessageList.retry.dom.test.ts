// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { computed, defineComponent, h, nextTick } from 'vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { useFocusedChatRetry } from '@renderer/composables/useChatRetry'
import { useChatStore } from '@renderer/stores/chat'
import type { AgentConfig, ChatMessage } from '@renderer/types'
import ChatMessageList from '../ChatMessageList.vue'

const CONV = 'retry-list'
const AGENT = { id: 'opus', label: 'Opus', brand: 'claude' } as AgentConfig

const message = (id: string, role: ChatMessage['role'], extra = {}): ChatMessage => ({
  id,
  role,
  content: `text of ${id}`,
  timestamp: '2026-12-28T10:00:00Z',
  ...extra
})

describe('Retry in the message list', () => {
  let wrapper: VueWrapper
  let chat: ReturnType<typeof useChatStore>
  const retried = vi.fn()

  async function mountList(messages: ChatMessage[]): Promise<void> {
    const pinia = createPinia()
    setActivePinia(pinia)
    chat = useChatStore()
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue(AGENT)
    chat.ensureConvState(CONV)
    for (const m of messages) chat.addMessageTo(CONV, m)
    chat.currentConversationId = CONV
    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV))
        const { retryLastMessage } = useFocusedChatRetry()
        const onRetry = (confirmed?: boolean): void =>
          confirmed ? void retried() : void retryLastMessage()
        return () => h(ChatMessageList, { messages: chat.getMessagesFor(CONV), onRetry })
      }
    })
    wrapper = mountInApp(Host, { pinia }).wrapper
    await settle()
  }
  const button = (name: string): DOMWrapper<Element> | undefined =>
    wrapper.findAll('button').find((b) => (b.attributes('aria-label') ?? b.text()) === name)
  const question = (): DOMWrapper<Element> =>
    wrapper.find('[role="group"][aria-label="Confirm retrying"]')

  beforeEach(() => {
    stubWindowApi()
    retried.mockReset()
  })
  afterEach(() => wrapper?.unmount())

  describe('on a turn that changed files', () => {
    beforeEach(async () => {
      const card = {
        type: 'diff-card',
        baselineSha: 'abc',
        cwd: '/repo',
        files: [{ filePath: 'a.ts', patch: '', additions: 1, deletions: 0 }]
      }
      await mountList([message('u1', 'user'), message('a1', 'agent', { parts: [card] })])
      await button('Retry')!.trigger('click')
      await nextTick()
    })

    it('asks under the reply, with the focus on Cancel', () => {
      expect(question().text()).toContain("This turn changed 1 file. Retrying doesn't undo it.")
      expect(document.activeElement?.textContent).toContain('Cancel')
      expect(retried).not.toHaveBeenCalled()
    })

    it('Escape closes it and gives the focus back to Retry', async () => {
      await question().trigger('keydown', { key: 'Escape' })
      await nextTick()
      expect(question().exists()).toBe(false)
      expect(document.activeElement).toBe(button('Retry')!.element)
    })

    it('the second click of a double click does not confirm', async () => {
      const confirm = question().findAll('button')[1]!
      await confirm.trigger('click', { detail: 2 })
      expect(retried).not.toHaveBeenCalled()
      await confirm.trigger('click', { detail: 1 })
      expect(retried).toHaveBeenCalledTimes(1)
    })
  })

  describe('with an earlier answer', () => {
    const answers = { shown: 2, total: 2 }
    const arrows = (): DOMWrapper<Element> =>
      wrapper.find('[role="group"][aria-label="Answers to this question"]')
    const showAnswer = vi.fn(async () => ({
      before: [],
      after: [{ ...message('a1', 'agent'), parts: [] }],
      sessionIds: {},
      placement: null,
      answers: { shown: 1, total: 2 }
    }))

    beforeEach(() => stubWindowApi({ chatShowAnswer: showAnswer }))

    it('the arrows on the reply swap it, and keep the focus', async () => {
      await mountList([message('u1', 'user', { answers }), message('a2', 'agent')])
      expect(arrows().text()).toBe('2 of 2')
      expect(button('Later answer')!.attributes('disabled')).toBeDefined()

      await button('Earlier answer')!.trigger('click')
      await vi.waitFor(() => expect(arrows().text()).toBe('1 of 2'))
      expect(wrapper.text()).toContain('text of a1')
      expect(wrapper.text()).not.toContain('text of a2')
      expect(wrapper.text()).toContain('Your next message goes on from this answer.')
      expect(document.activeElement).toBe(button('Later answer')!.element)
    })

    it('stay but do nothing once the chat has gone on', async () => {
      await mountList([
        message('u1', 'user', { answers: { shown: 1, total: 2 } }),
        message('a1', 'agent'),
        message('u2', 'user')
      ])
      expect(arrows().text()).toBe('1 of 2')
      expect(button('Later answer')!.attributes('disabled')).toBeDefined()
      expect(wrapper.text()).not.toContain('Your next message goes on')
    })

    it('sit under the question when its newest try gave no answer', async () => {
      await mountList([message('u1', 'user', { answers })])
      expect(button('Earlier answer')!.attributes('disabled')).toBeUndefined()
    })

    it('are not there for a question that was never retried', async () => {
      await mountList([message('u1', 'user'), message('a1', 'agent')])
      expect(arrows().exists()).toBe(false)
    })
  })
})
