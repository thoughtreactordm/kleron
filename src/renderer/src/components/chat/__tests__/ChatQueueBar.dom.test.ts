// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mountInApp, stubWindowApi } from '../../../__tests__/mount'
import ChatQueueBar from '../ChatQueueBar.vue'

const messages = [
  {
    id: 'a',
    text: 'next',
    agentPrompt: 'next',
    displayContent: 'next',
    queuedAt: '2026-10-27T00:00:00Z'
  }
]

describe('ChatQueueBar', () => {
  beforeEach(() => stubWindowApi())
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('says a queue is waiting for background work, and offers to send it now', async () => {
    const { wrapper } = mountInApp(ChatQueueBar, {
      props: { messages, hold: 'parked', streaming: false }
    })
    expect(wrapper.text()).toContain('waits for the background work to finish')
    expect(wrapper.text()).not.toContain('sending...')

    const button = wrapper.findAll('button').find((b) => b.text() === 'Send now')
    await button?.trigger('click')
    expect(wrapper.findComponent(ChatQueueBar).emitted('resume')).toHaveLength(1)
  })
})
