import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DockviewApi } from 'dockview-core'
import { setupHarness } from './_harness'
import { useChatStore } from '../chat'
import { useLayoutStore, dockviewApi, repairChatPanels, workspaceMode } from '../layout'
import { chatPanelId } from '@shared/panelId'
import type { ConversationSummary } from '@shared/chatDb'

function summary(id: string, title = id): ConversationSummary {
  return {
    id,
    title,
    pinned: false,
    agentIcon: '',
    createdAt: 1,
    updatedAt: 1,
    messageCount: 0,
    lastMessagePreview: null,
    titleManuallySet: false
  }
}

interface FakeGroup {
  id: string
  panels: FakePanel[]
  api: {
    id: string
    location: { type: 'grid' }
    setConstraints: ReturnType<typeof vi.fn>
  }
  header: { hidden: boolean }
}

interface FakePanel {
  id: string
  params: Record<string, unknown> | undefined
  group: FakeGroup
  api: {
    setActive: ReturnType<typeof vi.fn>
    close: ReturnType<typeof vi.fn>
    updateParameters: (p: Record<string, unknown>) => void
  }
}

function fakeGroup(id = 'g-center'): FakeGroup {
  return {
    id,
    panels: [],
    api: {
      id,
      location: { type: 'grid' },
      setConstraints: vi.fn()
    },
    header: { hidden: false }
  }
}

function fakePanel(id: string, params?: Record<string, unknown>, group?: FakeGroup): FakePanel {
  const g = group ?? fakeGroup()
  const panel: FakePanel = {
    id,
    params,
    group: g,
    api: {
      setActive: vi.fn(),
      close: vi.fn(),
      updateParameters: (p: Record<string, unknown>) => {
        panel.params = { ...panel.params, ...p }
      }
    }
  }
  g.panels.push(panel)
  return panel
}

function fakeApi(initial: FakePanel[]): {
  api: DockviewApi
  panels: FakePanel[]
  added: string[]
  removed: string[]
} {
  const panels = [...initial]
  const groups = [...new Set(initial.map((p) => p.group))]
  if (groups.length === 0) groups.push(fakeGroup())
  const added: string[] = []
  const removed: string[] = []
  const api = {
    get panels() {
      return panels
    },
    get groups() {
      return groups
    },
    get activeGroup() {
      return groups[0]
    },
    getPanel(id: string) {
      return panels.find((p) => p.id === id)
    },
    addPanel(opts: { id: string; params?: Record<string, unknown> }) {
      const existing = panels.find((p) => p.id === opts.id)
      if (existing) return existing
      const p = fakePanel(opts.id, opts.params, groups[0])
      panels.push(p)
      added.push(opts.id)
      return p
    },
    removePanel(panel: FakePanel) {
      const i = panels.findIndex((p) => p.id === panel.id)
      if (i !== -1) {
        removed.push(panel.id)
        panels.splice(i, 1)
      }
      const gi = panel.group.panels.indexOf(panel)
      if (gi !== -1) panel.group.panels.splice(gi, 1)
    }
  } as unknown as DockviewApi
  return { api, panels, added, removed }
}

describe('layout — canonical chat panels', () => {
  let chat: ReturnType<typeof useChatStore>
  let layout: ReturnType<typeof useLayoutStore>

  beforeEach(() => {
    setupHarness()
    chat = useChatStore()
    layout = useLayoutStore()
    workspaceMode.value = 'chat'
    dockviewApi.value = null
  })

  it('openConversationPanel focuses an already-mounted conversation instead of duplicating', async () => {
    const convId = 'conv-a'
    const id = chatPanelId(convId)
    const { api, added } = fakeApi([fakePanel(id, { conversationId: convId })])
    dockviewApi.value = api

    const returned = await layout.openConversationPanel(convId)
    expect(returned).toBe(id)
    expect(added).toEqual([])
    expect(api.getPanel(id)?.api.setActive).toHaveBeenCalled()
  })

  it('openConversationPanel adds exactly one canonical panel per conversation', async () => {
    const { api, added } = fakeApi([])
    dockviewApi.value = api

    const a = await layout.openConversationPanel('conv-a')
    const aAgain = await layout.openConversationPanel('conv-a')
    const b = await layout.openConversationPanel('conv-b')

    expect(a).toBe(chatPanelId('conv-a'))
    expect(aAgain).toBe(a)
    expect(b).toBe(chatPanelId('conv-b'))
    expect(added).toEqual([chatPanelId('conv-a'), chatPanelId('conv-b')])
    expect(api.panels.map((p) => p.id).sort()).toEqual(
      [chatPanelId('conv-a'), chatPanelId('conv-b')].sort()
    )
  })

  it('replaceChatZoneConversation focuses an already-mounted conversation instead of duplicating', async () => {
    const convId = 'conv-a'
    const id = chatPanelId(convId)
    const { api, added } = fakeApi([fakePanel(id, { conversationId: convId })])
    dockviewApi.value = api

    await layout.replaceChatZoneConversation(convId)
    expect(added).toEqual([])
    expect(api.getPanel(id)?.api.setActive).toHaveBeenCalled()
  })

  it('swapConversationPanel replaces the from panel with to in the same group', async () => {
    const fromId = chatPanelId('conv-a')
    const { api, added, removed } = fakeApi([fakePanel(fromId, { conversationId: 'conv-a' })])
    dockviewApi.value = api

    await layout.swapConversationPanel('conv-a', 'conv-b')

    expect(added).toEqual([chatPanelId('conv-b')])
    expect(removed).toEqual([fromId])
    expect(api.getPanel(fromId)).toBeUndefined()
    expect(api.getPanel(chatPanelId('conv-b'))).toBeTruthy()
  })

  it('deleteConversation closes the docked panel for that conversation', async () => {
    const convId = 'conv-gone'
    const id = chatPanelId(convId)
    const panel = fakePanel(id, { conversationId: convId })
    const { api } = fakeApi([panel])
    dockviewApi.value = api

    await chat.deleteConversation(convId)
    expect(panel.api.close).toHaveBeenCalled()
  })
})

describe('layout — chat panel restore repair', () => {
  let h: ReturnType<typeof setupHarness>
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    workspaceMode.value = 'chat'
  })

  it('repairs a corrupted conversationId param from the panel id instead of dropping the panel', async () => {
    ;(h.api.chatListConversationSummaries as ReturnType<typeof vi.fn>).mockResolvedValue([
      summary('conv-a', 'Alpha')
    ])
    await chat.loadConversations()

    const panel = fakePanel(chatPanelId('conv-a'), { conversationId: 'wrong-id' })
    const { api, removed } = fakeApi([panel])

    await repairChatPanels(api)

    expect(removed).toEqual([])
    expect(panel.params?.conversationId).toBe('conv-a')
    expect(api.getPanel(chatPanelId('conv-a'))).toBe(panel)
  })

  it('migrates a leftover numbered chat-2 panel to the canonical id', async () => {
    ;(h.api.chatListConversationSummaries as ReturnType<typeof vi.fn>).mockResolvedValue([
      summary('conv-a', 'Alpha')
    ])
    await chat.loadConversations()

    const numbered = fakePanel('chat-2', { conversationId: 'conv-a' })
    const { api, removed, added } = fakeApi([numbered])

    await repairChatPanels(api)

    expect(removed).toContain('chat-2')
    expect(api.getPanel('chat-2')).toBeUndefined()
    expect(api.getPanel(chatPanelId('conv-a'))).toBeTruthy()
    expect(added).toContain(chatPanelId('conv-a'))
  })

  it('prunes a panel whose conversation was deleted', async () => {
    ;(h.api.chatListConversationSummaries as ReturnType<typeof vi.fn>).mockResolvedValue([
      summary('conv-keep', 'Keep')
    ])
    await chat.loadConversations()

    const stale = fakePanel(chatPanelId('conv-gone'), { conversationId: 'conv-gone' })
    const keep = fakePanel(chatPanelId('conv-keep'), { conversationId: 'conv-keep' })
    const { api, removed } = fakeApi([stale, keep])

    await repairChatPanels(api)

    expect(removed).toContain(chatPanelId('conv-gone'))
    expect(api.getPanel(chatPanelId('conv-gone'))).toBeUndefined()
    expect(api.getPanel(chatPanelId('conv-keep'))).toBe(keep)
  })
})
