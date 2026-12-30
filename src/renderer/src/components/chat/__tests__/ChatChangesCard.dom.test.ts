// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref, shallowReactive } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import { useChatRoutingStore } from '@renderer/stores/chat/routing'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import ChatChangesCard from '../ChatChangesCard.vue'

describe('ChatChangesCard: when it looks at the worktree again', () => {
  let w: VueWrapper

  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    w.unmount()
  })

  it('looks when the reply ends, and again once a turn that waited is over', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const open = ref(true)
    useChatRoutingStore().setTurnCheck(() => open.value)
    const refresh = vi.spyOn(useWorktreesStore(), 'refreshConversationChanges')
    const props = shallowReactive({ conversationId: 'conv-1', streaming: true })
    w = mountInApp(ChatChangesCard, { props, pinia }).wrapper
    refresh.mockClear()

    // The reply ended, but the turn waits on background work.
    props.streaming = false
    await nextTick()
    expect(refresh).toHaveBeenCalledTimes(1)

    open.value = false
    await nextTick()
    expect(refresh).toHaveBeenCalledTimes(2)
  })
})
