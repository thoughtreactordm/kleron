import { afterEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useUsageStore } from '@renderer/stores/usage'
import ChatUsageHUD from '../ChatUsageHUD.vue'

let wrapper: VueWrapper

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})

describe('ChatUsageHUD', () => {
  it('rounds a token count just under a million up to 1.0M', async () => {
    stubWindowApi()
    ;({ wrapper } = mountInApp(ChatUsageHUD, { props: { conversationId: 'conv-1' } }))
    useUsageStore().ingest({
      type: 'agent:usage',
      agentId: 'stream:conv-1',
      timestamp: 1,
      inputTokens: 999_999,
      outputTokens: 999_900,
      message: ''
    })
    await settle()
    expect(wrapper.text()).toContain('1.0M in / 999.9K out')
  })
})
