import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { DockviewApi, SerializedDockview } from 'dockview-core'
import { openSpace, setupHarness } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import {
  useLayoutStore,
  dockviewApi,
  lockChatZone,
  repairChatPanels,
  workspaceMode
} from '../layout'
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
    },
    clear() {
      panels.length = 0
    },
    fromJSON: vi.fn(),
    toJSON: vi.fn(() => ({})),
    getEdgeGroup: vi.fn(() => undefined),
    addEdgeGroup: vi.fn((pos: string) => {
      const eg = fakeGroup(`edge-${pos}`)
      groups.push(eg)
      return {
        id: eg.id,
        collapse: vi.fn(),
        isCollapsed: vi.fn(() => false)
      }
    }),
    removeEdgeGroup: vi.fn()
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

describe('layout — one open chat (WS24-3)', () => {
  let chat: ReturnType<typeof useChatStore>
  let settings: ReturnType<typeof useSettingsStore>
  let layout: ReturnType<typeof useLayoutStore>

  beforeEach(() => {
    setupHarness()
    chat = useChatStore()
    settings = useSettingsStore()
    layout = useLayoutStore()
    workspaceMode.value = 'chat'
    dockviewApi.value = null
  })

  const ids = (api: DockviewApi): string[] => api.panels.map((p) => p.id)

  it('opens a second chat panel beside the first when multiple chats are allowed', async () => {
    const { api } = fakeApi([fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' })])
    dockviewApi.value = api

    await layout.openConversationPanel('conv-b')
    expect(ids(api)).toEqual([chatPanelId('conv-a'), chatPanelId('conv-b')])
  })

  it('replaces the open chat instead of adding a second one when off', async () => {
    settings._data['chat.allowMultipleChats'] = false
    const { api, removed } = fakeApi([
      fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' })
    ])
    dockviewApi.value = api

    const id = await layout.openConversationPanel('conv-b')
    expect(id).toBe(chatPanelId('conv-b'))
    expect(ids(api)).toEqual([chatPanelId('conv-b')])
    expect(removed).toEqual([chatPanelId('conv-a')])
  })

  it('still focuses an already-open conversation when off', async () => {
    settings._data['chat.allowMultipleChats'] = false
    const { api, added } = fakeApi([fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' })])
    dockviewApi.value = api

    await layout.openConversationPanel('conv-a')
    expect(added).toEqual([])
    expect(ids(api)).toEqual([chatPanelId('conv-a')])
  })

  it('closes extra chats when turned off, keeping the zone occupant and live turns', async () => {
    const zone = fakeGroup()
    const { api } = fakeApi([
      fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, zone),
      fakePanel(chatPanelId('conv-b'), { conversationId: 'conv-b' }),
      fakePanel(chatPanelId('conv-c'), { conversationId: 'conv-c' }),
      fakePanel('explorer')
    ])
    dockviewApi.value = api
    chat.ensureConvState('conv-c').streamingTurnTerminalId = 'term-c'

    settings._data['chat.allowMultipleChats'] = false
    await nextTick()
    expect(ids(api)).toEqual([chatPanelId('conv-a'), chatPanelId('conv-c'), 'explorer'])

    // The live turn ends → its panel closes too.
    chat.ensureConvState('conv-c').streamingTurnTerminalId = null
    await nextTick()
    await nextTick()
    expect(ids(api)).toEqual([chatPanelId('conv-a'), 'explorer'])
  })

  it('keeps the zone chat under one-chat even while a prose tab is in front of it', async () => {
    const zone = fakeGroup()
    const zoneChat = fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, zone)
    const prose = fakePanel('prose', undefined, zone)
    ;(zone as unknown as { activePanel?: FakePanel }).activePanel = prose
    const { api } = fakeApi([
      zoneChat,
      prose,
      fakePanel(chatPanelId('conv-b'), { conversationId: 'conv-b' })
    ])
    dockviewApi.value = api

    settings._data['chat.allowMultipleChats'] = false
    await nextTick()
    expect(ids(api)).toEqual([chatPanelId('conv-a'), 'prose'])
  })
})

describe('layout — chat panel restore repair', () => {
  let h: ReturnType<typeof setupHarness>
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    openSpace()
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

describe('layout — restore fallback & generation guard', () => {
  let h: ReturnType<typeof setupHarness>
  let chat: ReturnType<typeof useChatStore>
  let layout: ReturnType<typeof useLayoutStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    layout = useLayoutStore()
    workspaceMode.value = 'chat'
    dockviewApi.value = null
  })

  it('builds default preset and logs error when api.fromJSON throws', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { api } = fakeApi([])
    dockviewApi.value = api
    layout.savedState = {} as unknown as SerializedDockview
    ;(api.fromJSON as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('corrupted snapshot JSON')
    })

    await layout.restoreLiveLayout()

    expect(errorSpy).toHaveBeenCalledWith(
      '[layout] snapshot restore failed, seeding default layout',
      expect.any(Error)
    )
    expect(api.panels.length).toBeGreaterThan(0)
    errorSpy.mockRestore()
  })

  it('generation guard prevents stale async restore from mutating replaced api', async () => {
    expect(chat.conversations).toHaveLength(0)

    let resolveSummaries!: (val: ConversationSummary[]) => void
    const deferred = new Promise<ConversationSummary[]>((resolve) => {
      resolveSummaries = resolve
    })
    ;(h.api.chatListConversationSummaries as ReturnType<typeof vi.fn>).mockReturnValue(deferred)

    const api1 = fakeApi([])
    dockviewApi.value = api1.api

    // Start first restore — seeds layout, enters finishRestore -> repairChatPanels -> awaits loadConversations
    const restorePromise1 = layout.restoreLiveLayout()

    const addedCount = api1.added.length
    const removedCount = api1.removed.length

    // Simulate second mount / burst while the first is awaiting:
    // Switch to api2 and start second restore (increments generation)
    const api2 = fakeApi([])
    dockviewApi.value = api2.api
    const restorePromise2 = layout.restoreLiveLayout()

    // Resolve deferred loadConversations promise
    resolveSummaries([summary('conv-1', 'One')])

    await Promise.all([restorePromise1, restorePromise2])

    // Assert that api1 received no further mutations after the second restore superseded it
    expect(api1.added.length).toBe(addedCount)
    expect(api1.removed.length).toBe(removedCount)
  })
})

describe('layout — chat zone tab strip and conversation sync', () => {
  let layout: ReturnType<typeof useLayoutStore>

  function edgeGroup(id: string): FakeGroup {
    const group = fakeGroup(id)
    ;(group.api as { location: { type: string } }).location = { type: 'edge' }
    return group
  }

  beforeEach(() => {
    setupHarness()
    useChatStore()
    layout = useLayoutStore()
    workspaceMode.value = 'chat'
    dockviewApi.value = null
  })

  it('lockChatZone hides the strip of a zone that holds only chat', () => {
    const zone = fakeGroup('g-zone')
    fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, zone)
    const { api } = fakeApi([...zone.panels])

    lockChatZone(api)

    expect(zone.header.hidden).toBe(true)
  })

  it('lockChatZone keeps the strip when another tab shares the zone', () => {
    const zone = fakeGroup('g-zone')
    // Hidden while the chat was alone; a prose tab then joined the group.
    zone.header.hidden = true
    fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, zone)
    fakePanel('prose', undefined, zone)
    const { api } = fakeApi([...zone.panels])

    lockChatZone(api)

    expect(zone.header.hidden).toBe(false)
  })

  it('lockChatZone gives a former zone its strip back', () => {
    const zone = fakeGroup('g-zone')
    const former = fakeGroup('g-former')
    former.header.hidden = true
    fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, zone)
    fakePanel('prose', undefined, former)
    const { api } = fakeApi([...zone.panels, ...former.panels])

    lockChatZone(api)

    expect(zone.header.hidden).toBe(true)
    expect(former.header.hidden).toBe(false)
  })

  it('lockChatZone leaves edge rails alone', () => {
    const zone = fakeGroup('g-zone')
    const rail = edgeGroup('g-rail')
    rail.header.hidden = true
    fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, zone)
    fakePanel('terminal', undefined, rail)
    const { api } = fakeApi([...zone.panels, ...rail.panels])

    lockChatZone(api)

    expect(rail.header.hidden).toBe(true)
  })

  it('syncChatZoneConvId keeps the zone conversation while a prose tab is active', () => {
    const zone = fakeGroup('g-zone')
    fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, zone)
    const prose = fakePanel('prose', undefined, zone)
    ;(zone as unknown as { activePanel?: FakePanel }).activePanel = prose
    const { api } = fakeApi([...zone.panels])
    dockviewApi.value = api

    layout.syncChatZoneConvId(api)

    expect(layout.chatZoneConvId).toBe('conv-a')
  })

  it('syncChatZoneConvId clears the zone conversation when no grid group holds a chat', () => {
    const rail = edgeGroup('g-rail')
    fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, rail)
    const { api } = fakeApi([...rail.panels])
    dockviewApi.value = api

    layout.syncChatZoneConvId(api)

    expect(layout.chatZoneConvId).toBeNull()
  })

  it('replaceChatZoneConversation swaps out the chat, not the prose tab in front of it', async () => {
    const zone = fakeGroup('g-zone')
    const chatPanel = fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, zone)
    const prose = fakePanel('prose', undefined, zone)
    ;(zone as unknown as { activePanel?: FakePanel }).activePanel = prose
    const { api, added, removed } = fakeApi([chatPanel, prose])
    dockviewApi.value = api

    await layout.replaceChatZoneConversation('conv-b')

    expect(added).toEqual([chatPanelId('conv-b')])
    expect(removed).toEqual([chatPanelId('conv-a')])
    expect(api.getPanel('prose')).toBe(prose)
    expect(layout.chatZoneConvId).toBe('conv-b')
  })
})
