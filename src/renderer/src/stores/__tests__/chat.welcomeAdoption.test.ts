import { beforeEach, describe, expect, it, type Mock } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'

// A welcome chat moves into the project opened next: on open, the chat store
// asks main to move the live conversations before it reloads the chat list, so
// the moved thread is in that list and keeps its place on screen.

describe('chat store — welcome chat moves into the opened project', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
  })

  // One sequence, not separate tests: lifecycle callbacks are module-global, so
  // a second test's emitOpen would also run the first test's store.
  it('moves the live welcome conversation before reloading the list, and only then', async () => {
    const calls: string[] = []
    ;(h.api.chatAdoptScratchConversations as Mock).mockImplementation(async (ids: string[]) => {
      calls.push(`adopt:${ids.join(',')}`)
      return ids
    })
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async () => {
      calls.push('list')
      return []
    })
    const lifecycle = useProjectLifecycle()

    // Nothing open on the welcome screen: nothing to move.
    await lifecycle.emitOpen({ path: '/projects/a', name: 'a' })
    expect(calls).toEqual(['list'])

    // Close tears chat state down, then a welcome chat starts.
    await lifecycle.emitClose()
    chat.currentConversationId = 'welcome-1'
    calls.length = 0
    await lifecycle.emitOpen({ path: '/projects/b', name: 'b' })

    expect(calls).toEqual(['adopt:welcome-1', 'list'])
    expect(chat.currentConversationId).toBe('welcome-1')
  })
})
