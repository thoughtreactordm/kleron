// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import ChatToolCard from '../ChatToolCard.vue'

describe('ChatToolCard', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  it('expands when the summary text of a card with no file is clicked', async () => {
    ;({ wrapper } = mountInApp(ChatToolCard, {
      props: {
        toolUse: { type: 'tool-use', callId: 'c1', toolName: 'Bash', summary: 'git status' },
        result: { type: 'tool-result', callId: 'c1', content: 'nothing to commit' }
      }
    }))
    expect(wrapper.find('.chat-card-body').exists()).toBe(false)

    const summary = wrapper.findAll('span').find((s) => s.text() === 'git status')!
    await summary.trigger('click')

    expect(wrapper.find('.chat-card-body').exists()).toBe(true)
  })
})
