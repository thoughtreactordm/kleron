import { beforeEach, describe, expect, it, type Mock } from 'vitest'
import { openSpace, setupHarness, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { atHub } from '@renderer/composables/hubState'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { ConversationSummary } from '@shared/chatDb'

// The Hub chat keeps its own db, list and focus (spec-hub), whether or not a
// space is open behind it, and going Hub ↔ space leaves each chat where it was.

const summary = (id: string): ConversationSummary =>
  ({ id, title: id, pinned: false, updatedAt: 1, messageCount: 0 }) as ConversationSummary

describe('chat store — the Hub chat keeps its own scope', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [summary('hub-1')] : [summary('space-1')]
    )
    chat = useChatStore()
  })

  it('lists the Hub db and the space db apart', async () => {
    openSpace()
    await chat.loadConversations()
    expect(chat.hubConversations.map((c) => c.id)).toEqual(['hub-1'])
    expect(chat.conversations.map((c) => c.id)).toEqual(['space-1'])
    expect(chat.summaryOf('hub-1')?.title).toBe('hub-1')
    expect(chat.inHub('hub-1')).toBe(true)
    expect(chat.inHub('space-1')).toBe(false)
  })

  it('with no project, only the Hub list loads', async () => {
    await chat.loadConversations()
    expect(chat.hubConversations.map((c) => c.id)).toEqual(['hub-1'])
    expect(chat.conversations).toEqual([])
    expect(h.api.chatListConversationSummaries).not.toHaveBeenCalledWith('space')
  })

  it('a chat started in the Hub goes to the Hub db with no project cwd, even with a space open', async () => {
    openSpace()
    atHub.value = true
    const id = await chat.ensureConversation('hello')

    expect(h.api.chatCreateConversation).toHaveBeenCalledWith(
      expect.objectContaining({ id, cwd: null }),
      'hub'
    )
    expect(chat.inHub(id)).toBe(true)
    expect(chat.cwdFor(id)).toBeNull()
    expect(chat.hubConversationId).toBe(id)
    // The Hub's focus is never persisted, so the space's restore is untouched.
    expect(h.api.storeSet).not.toHaveBeenCalledWith('chat.lastConversationId', id)
  })

  it('Hub ↔ space keeps each focus, and a panel focus at the Hub moves only the space', () => {
    openSpace()
    chat.currentConversationId = 'space-1'
    atHub.value = true
    expect(chat.currentConversationId).toBeNull()
    chat.currentConversationId = 'hub-1'

    // The grid's active-panel watcher, firing while the Hub is up.
    chat.setCurrentConversation('space-2')
    expect(chat.currentConversationId).toBe('hub-1')
    expect(chat.spaceConversationId).toBe('space-2')

    atHub.value = false
    expect(chat.currentConversationId).toBe('space-2')
    atHub.value = true
    expect(chat.currentConversationId).toBe('hub-1')
  })

  // One sequence: lifecycle callbacks are module-global, so a second test's
  // emit would also run the first test's store.
  it('closing a space keeps the Hub chat, and opening one does not take it', async () => {
    const lifecycle = useProjectLifecycle()
    openSpace()
    await chat.loadConversations()
    chat.setCurrentConversation('space-1')
    atHub.value = true
    chat.currentConversationId = 'hub-1'
    chat.addMessageTo('hub-1', { id: 'm1', role: 'user', content: 'hi', timestamp: 1 } as never)

    const spaceA = shownSpaceId.value!
    shownSpaceId.value = null
    await lifecycle.emitShow(null, spaceA)
    await lifecycle.emitClose(spaceA)
    expect(chat.currentConversationId).toBe('hub-1')
    expect(chat.getMessagesFor('hub-1').map((m) => m.id)).toEqual(['m1'])
    expect(chat.spaceConversationId).toBeNull()
    expect(chat.conversations).toEqual([])

    // B opens behind the Hub.
    openSpace('/projects/b')
    atHub.value = true
    await lifecycle.emitOpen({ path: '/projects/b', name: 'b' }, shownSpaceId.value!)
    expect(chat.currentConversationId).toBe('hub-1')
    expect(chat.inHub('hub-1')).toBe(true)
  })
})
