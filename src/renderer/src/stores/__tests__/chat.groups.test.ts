import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useChatStore } from '../chat'
import { setupHarness, openSpace, type ApiMock } from './_harness'
import type { ChatGroup, ConversationSummary } from '@shared/chatDb'

function makeGroup(overrides: Partial<ChatGroup> & { id: string; name: string }): ChatGroup {
  return {
    iconKind: 'tabler',
    iconValue: 'i-tabler-folder',
    color: null,
    sortOrder: 0,
    collapsed: false,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function makeSummary(
  overrides: Partial<ConversationSummary> & { id: string; title: string }
): ConversationSummary {
  return {
    pinned: false,
    agentIcon: '',
    createdAt: 1000,
    updatedAt: 1000,
    messageCount: 1,
    lastMessagePreview: null,
    titleManuallySet: false,
    groupId: null,
    ...overrides
  }
}

describe('chat store — groups slice & setSidebarOpen', () => {
  let mock: ApiMock
  const apiFn = (name: string): ReturnType<typeof vi.fn> =>
    mock.api[name] as ReturnType<typeof vi.fn>

  beforeEach(() => {
    mock = setupHarness()
    openSpace('/projects/groups')
  })

  it('setSidebarOpen sets sidebarOpen explicitly alongside toggleSidebar', () => {
    const store = useChatStore()
    expect(store.sidebarOpen).toBe(false)

    store.setSidebarOpen(true)
    expect(store.sidebarOpen).toBe(true)

    store.setSidebarOpen(true)
    expect(store.sidebarOpen).toBe(true)

    store.setSidebarOpen(false)
    expect(store.sidebarOpen).toBe(false)

    store.toggleSidebar()
    expect(store.sidebarOpen).toBe(true)
  })

  it('loads, creates, updates, toggles collapsed, and reorders groups', async () => {
    const g1 = makeGroup({ id: 'g1', name: 'Alpha', sortOrder: 0, createdAt: 100 })
    const g2 = makeGroup({ id: 'g2', name: 'Beta', sortOrder: 1, createdAt: 200 })
    apiFn('chatListGroups').mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [] : [g2, g1]
    )

    const store = useChatStore()
    await store.loadGroups()
    expect(store.chatGroups.map((g) => g.id)).toEqual(['g1', 'g2'])

    const g3 = makeGroup({ id: 'g3', name: 'Gamma', sortOrder: 2, createdAt: 300 })
    apiFn('chatCreateGroup').mockResolvedValueOnce(g3)
    const created = await store.createGroup({ name: 'Gamma' })
    expect(created?.id).toBe('g3')
    expect(store.chatGroups.map((g) => g.id)).toEqual(['g1', 'g2', 'g3'])

    apiFn('chatUpdateGroup').mockResolvedValueOnce({ ...g1, collapsed: true })
    await store.toggleGroupCollapsed('g1')
    expect(mock.api.chatUpdateGroup).toHaveBeenCalledWith('g1', { collapsed: true }, 'space')
    expect(store.chatGroups.find((g) => g.id === 'g1')?.collapsed).toBe(true)

    await store.reorderGroups(['g3', 'g1', 'g2'])
    expect(mock.api.chatReorderGroups).toHaveBeenCalledWith(['g3', 'g1', 'g2'], 'space')
    expect(store.chatGroups.map((g) => g.id)).toEqual(['g3', 'g1', 'g2'])
  })

  it('deleteGroup ungroups its conversations optimistically and rolls back on failure', async () => {
    const g1 = makeGroup({ id: 'g1', name: 'Work', sortOrder: 0 })
    apiFn('chatListGroups').mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [] : [g1]
    )
    apiFn('chatListConversationSummaries').mockImplementation(async (scope?: string) =>
      scope === 'hub'
        ? []
        : [
            makeSummary({ id: 'c1', title: 'In group', groupId: 'g1' }),
            makeSummary({ id: 'c2', title: 'Ungrouped', groupId: null })
          ]
    )

    const store = useChatStore()
    await Promise.all([store.loadGroups(), store.loadConversations()])

    // Failure rolls back both the deleted group and its conversations' groupId
    apiFn('chatDeleteGroup').mockRejectedValueOnce(new Error('db locked'))
    await store.deleteGroup('g1')
    expect(store.chatGroups.map((g) => g.id)).toEqual(['g1'])
    expect(store.conversations.find((c) => c.id === 'c1')?.groupId).toBe('g1')

    // Success removes the group and sets member conversations to groupId = null
    apiFn('chatDeleteGroup').mockResolvedValueOnce(undefined)
    await store.deleteGroup('g1')
    expect(store.chatGroups).toEqual([])
    expect(store.conversations.find((c) => c.id === 'c1')?.groupId).toBeNull()
  })

  it('setConversationGroup moves chats and rolls back on dropped write or error', async () => {
    apiFn('chatListConversationSummaries').mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [] : [makeSummary({ id: 'c1', title: 'Chat', groupId: null })]
    )
    const store = useChatStore()
    await store.loadConversations()

    // Dropped write (null return) rolls back
    apiFn('chatSetConversationGroup').mockResolvedValueOnce(null)
    await store.setConversationGroup('c1', 'g1')
    expect(store.conversations.find((c) => c.id === 'c1')?.groupId).toBeNull()

    // Successful move updates summary
    apiFn('chatSetConversationGroup').mockResolvedValueOnce(undefined)
    await store.setConversationGroup('c1', 'g1')
    expect(store.conversations.find((c) => c.id === 'c1')?.groupId).toBe('g1')

    // Ungroup back to null
    apiFn('chatSetConversationGroup').mockResolvedValueOnce(undefined)
    await store.setConversationGroup('c1', null)
    expect(store.conversations.find((c) => c.id === 'c1')?.groupId).toBeNull()
  })

  it('conversationsInGroup sorts pinned first then updatedAt DESC within each section', async () => {
    apiFn('chatListConversationSummaries').mockImplementation(async (scope?: string) =>
      scope === 'hub'
        ? []
        : [
            makeSummary({ id: 'g-unpin', title: 'Unpin', groupId: 'g1', updatedAt: 500 }),
            makeSummary({
              id: 'g-pin-old',
              title: 'Pin Old',
              groupId: 'g1',
              pinned: true,
              updatedAt: 100
            }),
            makeSummary({
              id: 'g-pin-new',
              title: 'Pin New',
              groupId: 'g1',
              pinned: true,
              updatedAt: 300
            }),
            makeSummary({ id: 'u-unpin', title: 'U Unpin', groupId: null, updatedAt: 600 }),
            makeSummary({
              id: 'u-pin',
              title: 'U Pin',
              groupId: null,
              pinned: true,
              updatedAt: 200
            })
          ]
    )
    const store = useChatStore()
    await store.loadConversations()

    expect(store.conversationsInGroup('g1').map((c) => c.id)).toEqual([
      'g-pin-new',
      'g-pin-old',
      'g-unpin'
    ])
    expect(store.conversationsInGroup(null).map((c) => c.id)).toEqual(['u-pin', 'u-unpin'])
  })

  it('refreshes groups and conversations when chat:groups-changed fires', async () => {
    const store = useChatStore()
    await store.init()

    apiFn('chatListGroups').mockClear()
    apiFn('chatListConversationSummaries').mockClear()

    mock.emitChatGroupsChanged()
    await Promise.resolve()

    expect(mock.api.chatListGroups).toHaveBeenCalled()
    expect(mock.api.chatListConversationSummaries).toHaveBeenCalled()
  })
})
