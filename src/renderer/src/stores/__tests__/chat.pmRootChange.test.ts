import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { nextTick } from 'vue'
import { openSpace, setupHarness, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useWorkspaceStore } from '../workspace'
import type { Workspace } from '@shared/workspace'
import type { ConversationSummary } from '@shared/chatDb'

// A PM-root change inside a workspace re-scopes chat.db in main. The chat list
// follows it, but a thread open at that moment keeps its entry: it carries on
// saving to its own root, and the tab title, header and rename read the list.

const summary = (id: string): ConversationSummary =>
  ({ id, title: id, pinned: false, updatedAt: 1, messageCount: 0 }) as ConversationSummary

function workspace(id: string, pmRootId: string): Workspace {
  return {
    id,
    name: 'ws',
    filePath: null,
    folders: [
      { id: 'f1', path: '/a', name: 'a', available: true },
      { id: 'f2', path: '/b', name: 'b', available: true }
    ],
    pmRootId,
    activeRepo: { kind: 'folder', folderId: pmRootId }
  } as Workspace
}

const listed = (chat: ReturnType<typeof useChatStore>): string[] =>
  chat.conversations.map((c) => c.id)

describe('chat store — PM-root change', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let ws: ReturnType<typeof useWorkspaceStore>
  let rows: ConversationSummary[]

  beforeEach(async () => {
    h = setupHarness()
    openSpace('/a')
    rows = [summary('open-a'), summary('idle-a')]
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [] : rows
    )
    chat = useChatStore()
    ws = useWorkspaceStore()
    ws.workspace = workspace('w1', 'f1')
    await chat.init()
    await vi.waitFor(() => expect(listed(chat)).toEqual(['open-a', 'idle-a']))
  })

  it("shows the new root's chats and keeps the open thread listed", async () => {
    chat.currentConversationId = 'open-a'
    rows = [summary('chat-b')]
    ws.workspace = workspace('w1', 'f2')

    await vi.waitFor(() => expect(listed(chat)).toEqual(['chat-b', 'open-a']))

    // Later reloads keep it while it is open.
    await chat.loadConversations()
    expect(listed(chat)).toEqual(['chat-b', 'open-a'])
  })

  it('a project or workspace open (new workspace id) does not carry threads over', async () => {
    chat.currentConversationId = 'open-a'
    rows = [summary('chat-b')]
    ws.workspace = workspace('w2', 'f2')
    await nextTick()
    await chat.loadConversations()
    expect(listed(chat)).toEqual(['chat-b'])
  })
})
