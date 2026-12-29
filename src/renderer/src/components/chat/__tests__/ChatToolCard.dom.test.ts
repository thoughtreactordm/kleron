// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import type { ChatMessagePart } from '@shared/chat'
import ChatToolCard from '../ChatToolCard.vue'

type ToolResultPart = Extract<ChatMessagePart, { type: 'tool-result' }>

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

  it('expands instead of opening the file when a card with a file has a body', async () => {
    ;({ wrapper } = mountInApp(ChatToolCard, {
      props: {
        toolUse: {
          type: 'tool-use',
          callId: 'c1',
          toolName: 'Read',
          summary: 'src/a.ts',
          filePath: '/repo/src/a.ts'
        },
        result: { type: 'tool-result', callId: 'c1', content: 'const a = 1' }
      }
    }))
    await wrapper
      .findAll('span')
      .find((s) => s.text() === 'src/a.ts')!
      .trigger('click')
    expect(wrapper.find('.chat-card-body').exists()).toBe(true)
  })

  it('stays collapsed by hand when the result arrives and cards are kept open', async () => {
    const result = ref<ToolResultPart>()
    const Host = defineComponent(
      () => () =>
        h(ChatToolCard, {
          toolUse: { type: 'tool-use', callId: 'c1', toolName: 'Bash', summary: 'git status' },
          thinking: [{ type: 'thinking', text: 'Checking the tree' }],
          result: result.value,
          streaming: true,
          keepExpanded: true
        })
    )
    ;({ wrapper } = mountInApp(Host))
    expect(wrapper.find('.chat-card-body').exists()).toBe(true)

    await wrapper
      .findAll('span')
      .find((s) => s.text() === 'git status')!
      .trigger('click')
    expect(wrapper.find('.chat-card-body').exists()).toBe(false)

    result.value = { type: 'tool-result', callId: 'c1', content: 'nothing to commit' }
    await nextTick()
    expect(wrapper.find('.chat-card-body').exists()).toBe(false)
  })
})
