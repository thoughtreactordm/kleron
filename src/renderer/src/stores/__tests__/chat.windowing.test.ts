import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { openSpace, setupHarness, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import type { ChatMessage } from '../../types'

// Windowed message rendering with lazy older-page loading. Hydration loads only the tail page,
// 'Show earlier' prepends older pages and advances the cursor, and the window offset keeps
// persisted sortOrder globally correct though only the tail lives in memory.

import type { PersistedChatMessage } from '@shared/chatDb'

function persistedMsg(
  id: string,
  sortOrder: number,
  role: 'user' | 'agent' = 'user'
): PersistedChatMessage {
  return {
    id,
    conversationId: 'conv-test',
    role,
    content: id,
    displayContent: null,
    timestamp: String(sortOrder),
    terminalId: null,
    agentLabel: null,
    agentIcon: null,
    agentBrand: null,
    agentModel: null,
    sortOrder,
    parts: []
  }
}

function mockPage(
  h: ApiMock,
  page: {
    messages: unknown[]
    hasMore: boolean
    nextBeforeSortOrder: number | null
    nextBeforeRowId?: number | null
  }
): void {
  ;(h.api.chatGetMessages as ReturnType<typeof vi.fn>).mockResolvedValueOnce(page)
}

describe('chat store — windowed rendering (WS20-9)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
  })

  it('shares one tail read between startup and a mounting panel', async () => {
    openSpace()
    ;(h.api.storeGet as Mock).mockResolvedValue('conv-test')
    ;(h.api.chatGetConversation as Mock).mockResolvedValue({ id: 'conv-test' })
    let finish!: (page: unknown) => void
    ;(h.api.chatGetMessages as Mock).mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve))
    )
    const boot = chat.init()
    await vi.waitFor(() => expect(chat.isHydratingFor('conv-test')).toBe(true))
    const panel = chat.hydrateConversation('conv-test')
    expect(h.api.chatGetMessages).toHaveBeenCalledTimes(1)
    expect(h.api.chatGetConversation).toHaveBeenCalledTimes(1)
    expect(h.api.claudeStreamIsAlive).toHaveBeenCalledTimes(1)
    finish({ messages: [persistedMsg('latest', 1)], hasMore: false })
    await Promise.all([boot, panel])
    expect(chat.isHydratingFor('conv-test')).toBe(false)
    expect(chat.getMessagesFor('conv-test')[0]?.id).toBe('latest')
  })

  it('clears a failed shared read so a later open can retry', async () => {
    ;(h.api.chatGetMessages as Mock).mockRejectedValueOnce(new Error('read failed'))
    const reads = [chat.hydrateConversation('conv-test'), chat.hydrateConversation('conv-test')]
    expect((await Promise.allSettled(reads)).map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(chat.isHydratingFor('conv-test')).toBe(false)
    await chat.hydrateConversation('conv-test')
    expect(h.api.chatGetMessages).toHaveBeenCalledTimes(2)
  })

  it('hydrate loads only the tail page and records the older-page cursor', async () => {
    mockPage(h, {
      messages: [persistedMsg('m50', 50), persistedMsg('m51', 51)],
      hasMore: true,
      nextBeforeSortOrder: 50
    })

    await chat.hydrateConversation('conv-big')

    expect(chat.getMessagesFor('conv-big').map((m) => m.id)).toEqual(['m50', 'm51'])
    // Paged read requested, not the full-history read.
    const call = (h.api.chatGetMessages as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(call[1]).toMatchObject({ limit: 50 })
    expect(chat.hasMoreOlderFor('conv-big')).toBe(true)
    expect(chat.loadingOlderFor('conv-big')).toBe(false)
  })

  it('loadOlderMessages prepends an older page and advances the cursor', async () => {
    mockPage(h, {
      messages: [persistedMsg('m50', 50), persistedMsg('m51', 51)],
      hasMore: true,
      nextBeforeSortOrder: 50
    })
    await chat.hydrateConversation('conv-big')

    // Next-older page: fetched with beforeSortOrder = 50 (the oldest loaded).
    mockPage(h, {
      messages: [persistedMsg('m0', 0), persistedMsg('m1', 1)],
      hasMore: false,
      nextBeforeSortOrder: null
    })
    await chat.loadOlderMessages('conv-big')

    expect(chat.getMessagesFor('conv-big').map((m) => m.id)).toEqual(['m0', 'm1', 'm50', 'm51'])
    expect(chat.hasMoreOlderFor('conv-big')).toBe(false)
    const olderCall = (h.api.chatGetMessages as ReturnType<typeof vi.fn>).mock.calls[1]
    expect(olderCall[1]).toMatchObject({ beforeSortOrder: 50 })
  })

  it('asks for each older page by the row id of the oldest loaded message too', async () => {
    mockPage(h, {
      messages: [persistedMsg('m50', 50)],
      hasMore: true,
      nextBeforeSortOrder: 50,
      nextBeforeRowId: 7
    })
    await chat.hydrateConversation('conv-tied')
    mockPage(h, {
      messages: [persistedMsg('tied', 50)],
      hasMore: true,
      nextBeforeSortOrder: 50,
      nextBeforeRowId: 6
    })
    await chat.loadOlderMessages('conv-tied')
    mockPage(h, { messages: [], hasMore: false, nextBeforeSortOrder: null, nextBeforeRowId: null })
    await chat.loadOlderMessages('conv-tied')

    expect(chat.getMessagesFor('conv-tied').map((m) => m.id)).toEqual(['tied', 'm50'])
    const calls = (h.api.chatGetMessages as ReturnType<typeof vi.fn>).mock.calls
    expect(calls[1][1]).toMatchObject({ beforeSortOrder: 50, beforeRowId: 7 })
    expect(calls[2][1]).toMatchObject({ beforeSortOrder: 50, beforeRowId: 6 })
  })

  it('is a no-op when there are no older messages', async () => {
    mockPage(h, { messages: [persistedMsg('m0', 0)], hasMore: false, nextBeforeSortOrder: null })
    await chat.hydrateConversation('conv-small')

    const before = (h.api.chatGetMessages as ReturnType<typeof vi.fn>).mock.calls.length
    await chat.loadOlderMessages('conv-small')
    expect((h.api.chatGetMessages as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before)
  })

  it('saves a new message at the end of a chat that is only partly loaded', async () => {
    // Hydrate a windowed thread whose oldest loaded message is at sortOrder 950.
    mockPage(h, {
      messages: [persistedMsg('m950', 950), persistedMsg('m951', 951, 'agent')],
      hasMore: true,
      nextBeforeSortOrder: 950
    })
    await chat.hydrateConversation('conv-jumbo')

    // Append + persist a fresh tail message (local index 2).
    const fresh: ChatMessage = {
      id: 'fresh',
      role: 'user',
      content: 'newest',
      timestamp: '2026-01-01T00:00:00Z'
    }
    chat.addMessageTo('conv-jumbo', fresh)
    await chat.persistMessage('conv-jumbo', fresh)

    const addCall = (h.api.chatAddMessage as ReturnType<typeof vi.fn>).mock.calls.at(-1)
    // Nothing comes after it, so the database puts it last.
    expect(addCall?.[1].before).toEqual([])
  })
})
