// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { computed, defineComponent, h, type Component } from 'vue'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useChatStore } from '@renderer/stores/chat'
import AnswerArrows from '../AnswerArrows.vue'
import UserMessage from '../UserMessage.vue'

const CONV = 'remote-conv'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- inferred helper
function mountIn(remote: boolean, component: Component, props: Record<string, unknown>) {
  const pinia = createPinia()
  setActivePinia(pinia)
  vi.spyOn(useChatStore(), 'isReadOnlyFor').mockReturnValue(false)
  const Host = defineComponent({
    setup() {
      provideChatConversation(computed(() => CONV))
      provideChatEmbed({ embedded: false, remote })
      return () => h(component, props)
    }
  })
  return mountInApp(Host, { pinia }).wrapper
}

// A phone may not delete or replace messages, so an action that would end the session first and
// then be refused must not be offered there.
describe('what a phone is offered in a thread', () => {
  beforeEach(() => {
    stubWindowApi()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it.each([
    [false, false],
    [true, true]
  ])('answer arrows, with remote %s, are disabled: %s', (remote, disabled) => {
    const wrapper = mountIn(remote, AnswerArrows, { answers: { shown: 2, total: 3 } })

    expect(wrapper.text()).toContain('2 of 3')
    for (const button of wrapper.findAll('button')) {
      expect(button.attributes('disabled') !== undefined).toBe(disabled)
    }
  })

  it.each([
    [false, true],
    [true, false]
  ])('Rewind, with remote %s, is offered: %s', (remote, offered) => {
    const msg = { id: 'u1', role: 'user', content: 'hello', timestamp: '2026-12-29T00:00:00.000Z' }
    const wrapper = mountIn(remote, UserMessage, { msg, onMarkdownClick: () => {} })

    expect(wrapper.find('[aria-label="Rewind to here"]').exists()).toBe(offered)
  })
})
