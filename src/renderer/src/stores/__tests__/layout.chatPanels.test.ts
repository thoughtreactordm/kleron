import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

const diag = vi.hoisted(() => ({
  events: [] as Array<{
    tag: string
    msg: string
    data?: Record<string, unknown>
    level?: string
  }>
}))
vi.mock('@renderer/diagnostics/install', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@renderer/diagnostics/install')>()
  return {
    ...actual,
    diagEvent: (tag: string, msg: string, data?: Record<string, unknown>, level?: string) => {
      diag.events.push({ tag, msg, data, level })
    }
  }
})
import type { DockviewApi, SerializedDockview } from 'dockview-core'
import { openSpace, setupHarness } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { startupSpans } from '@renderer/diagnostics/install'
import {
  useLayoutStore,
  chatZoneGroup,
  dockviewApi,
  isDockRebuilding,
  lockChatZone,
  pinChatZone,
  repairChatPanels,
  runDockRebuild,
  serializeLayout,
  workspaceMode
} from '../layout'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'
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

function fakeApi(
  initial: FakePanel[],
  fakeOpts?: { dock?: boolean }
): {
  api: DockviewApi
  panels: FakePanel[]
  added: string[]
  removed: string[]
} {
  const dock = fakeOpts?.dock === true
  let nextGroupNum = 1
  const panels = [...initial]
  const groups = [...new Set(initial.map((p) => p.group))]
  if (groups.length === 0) groups.push(fakeGroup())
  const added: string[] = []
  const removed: string[] = []
  const wireClose = (panel: FakePanel): void => {
    if (!dock) return
    panel.api.close = vi.fn(() => {
      api.removePanel(panel as unknown as Parameters<DockviewApi['removePanel']>[0])
    })
  }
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
    addPanel(opts: {
      id: string
      params?: Record<string, unknown>
      position?: {
        referenceGroup?: FakeGroup | string
        referencePanel?: string
        direction?: string
      }
    }) {
      const existing = panels.find((p) => p.id === opts.id)
      if (existing) return existing
      let targetGroup = groups[0]
      if (dock) {
        const pos = opts.position
        if (pos?.direction === 'within' && pos.referenceGroup) {
          targetGroup =
            typeof pos.referenceGroup === 'string'
              ? (groups.find((g) => g.id === pos.referenceGroup) ?? groups[0])
              : pos.referenceGroup
        } else if (pos?.direction === 'within' && pos.referencePanel) {
          const refPanel = panels.find((p) => p.id === pos.referencePanel)
          if (refPanel) {
            targetGroup = refPanel.group
          } else {
            targetGroup = fakeGroup(`g-new-${nextGroupNum++}`)
            groups.push(targetGroup)
          }
        } else {
          targetGroup = fakeGroup(`g-new-${nextGroupNum++}`)
          groups.push(targetGroup)
        }
      }
      const p = fakePanel(opts.id, opts.params, targetGroup)
      wireClose(p)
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
      if (dock && panel.group.panels.length === 0) {
        const gIdx = groups.indexOf(panel.group)
        if (gIdx !== -1) groups.splice(gIdx, 1)
      }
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
  for (const p of panels) wireClose(p)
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

  it('deleteConversation replaces the zone chat instead of emptying the zone', async () => {
    const convId = 'conv-gone'
    const id = chatPanelId(convId)
    const panel = fakePanel(id, { conversationId: convId })
    const { api, removed } = fakeApi([panel])
    dockviewApi.value = api
    layout.syncChatZoneConvId(api)

    await chat.deleteConversation(convId)
    expect(api.getPanel(id)).toBeUndefined()
    expect(removed).toContain(id)
    expect(panel.group.panels).toHaveLength(1)
    expect(panel.group.panels[0].id).not.toBe(id)
    expect(panel.group.panels[0].id.startsWith('chat:')).toBe(true)
  })

  it('deleteConversation closes a docked panel outside the zone', async () => {
    const zone = fakeGroup('g-zone')
    const side = fakeGroup('g-side')
    const zonePanel = fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, zone)
    const sidePanel = fakePanel(chatPanelId('conv-gone'), { conversationId: 'conv-gone' }, side)
    const { api, added } = fakeApi([zonePanel, sidePanel])
    dockviewApi.value = api
    layout.syncChatZoneConvId(api)

    await chat.deleteConversation('conv-gone')
    expect(sidePanel.api.close).toHaveBeenCalled()
    expect(added).toEqual([])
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

    // The zone was pinned before the prose tab joined it. Unpinned, the search would prefer conv-b's
    // chat-only group (the flipped-layout repair).
    pinChatZone(api, zone.id)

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

  it("seeds the replacement before pruning the zone's only chat, so the zone keeps its place", async () => {
    ;(h.api.chatListConversationSummaries as ReturnType<typeof vi.fn>).mockResolvedValue([
      summary('conv-keep', 'Keep')
    ])
    await chat.loadConversations()

    const gone = chatPanelId('conv-gone')
    const { api } = fakeApi([fakePanel(gone, { conversationId: 'conv-gone' })])
    const addPanel = vi.spyOn(api, 'addPanel')
    const removePanel = vi.spyOn(api, 'removePanel')

    await repairChatPanels(api)

    expect(addPanel).toHaveBeenCalledTimes(1)
    expect(addPanel.mock.calls[0][0]).toMatchObject({
      id: chatPanelId('conv-keep'),
      position: { direction: 'within' }
    })
    expect(addPanel.mock.invocationCallOrder[0]).toBeLessThan(
      removePanel.mock.invocationCallOrder[0]
    )
    expect(api.getPanel(gone)).toBeUndefined()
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
    diag.events.length = 0
    const { api } = fakeApi([])
    dockviewApi.value = api
    layout.savedState = {} as unknown as SerializedDockview
    ;(api.fromJSON as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('corrupted snapshot JSON')
    })

    await layout.restoreLiveLayout()

    expect(diag.events).toContainEqual(
      expect.objectContaining({
        tag: 'layout',
        msg: 'snapshot restore failed; seeding the default layout',
        level: 'error'
      })
    )
    expect(api.panels.length).toBeGreaterThan(0)
    errorSpy.mockRestore()
  })

  it('records layout.fromJSON and layout.restore startup spans during restoreLiveLayout', async () => {
    const beforeCount = startupSpans().length
    const center = fakeGroup('g-center')
    const { api } = fakeApi([fakePanel('wiki', undefined, center)])
    dockviewApi.value = api
    layout.savedState = { chatZoneGroupId: 'g-center' } as unknown as SerializedDockview

    await layout.restoreLiveLayout()

    const added = startupSpans().slice(beforeCount)
    expect(added.map((s) => s.label)).toEqual(
      expect.arrayContaining(['layout.fromJSON', 'layout.restore'])
    )
  })

  it('restores the pinned zone from the snapshot instead of searching', async () => {
    openSpace()
    ;(h.api.chatListConversationSummaries as ReturnType<typeof vi.fn>).mockResolvedValue([
      summary('conv-a'),
      summary('conv-b')
    ])
    await chat.loadConversations()

    // Neither group holds only chat and the right group's chat is listed first, so a search would
    // pick g-right.
    const right = fakeGroup('g-right')
    const center = fakeGroup('g-center')
    const { api } = fakeApi([
      fakePanel(chatPanelId('conv-b'), { conversationId: 'conv-b' }, right),
      fakePanel('wiki', undefined, right),
      fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, center),
      fakePanel('prose', undefined, center)
    ])
    dockviewApi.value = api
    layout.savedState = { chatZoneGroupId: 'g-center' } as unknown as SerializedDockview

    await layout.restoreLiveLayout()

    expect(center.panels.map((p) => p.id)).toEqual([chatPanelId('conv-a'), 'prose'])
    expect(right.panels.map((p) => p.id)).toEqual([chatPanelId('conv-b'), 'wiki'])
    expect(chatZoneGroup(api)).toBe(center)
    expect(layout.chatZoneConvId).toBe('conv-a')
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

    const restorePromise1 = layout.restoreLiveLayout()

    const addedCount = api1.added.length
    const removedCount = api1.removed.length

    const api2 = fakeApi([])
    dockviewApi.value = api2.api
    const restorePromise2 = layout.restoreLiveLayout()

    resolveSummaries([summary('conv-1', 'One')])

    await Promise.all([restorePromise1, restorePromise2])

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

describe('layout — pinned chat zone', () => {
  let h: ReturnType<typeof setupHarness>
  let chat: ReturnType<typeof useChatStore>
  let layout: ReturnType<typeof useLayoutStore>

  beforeEach(() => {
    h = setupHarness()
    openSpace()
    chat = useChatStore()
    layout = useLayoutStore()
    workspaceMode.value = 'chat'
    dockviewApi.value = null
  })

  function setConversations(ids: string[]): void {
    ;(h.api.chatListConversationSummaries as ReturnType<typeof vi.fn>).mockResolvedValue(
      ids.map((id) => summary(id))
    )
  }

  function buildStandardDock(withRightChatB = false): ReturnType<typeof fakeApi> & {
    center: FakeGroup
    right: FakeGroup
  } {
    const center = fakeGroup('g-center')
    const right = fakeGroup('g-right')
    const panels: FakePanel[] = [
      fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, center),
      fakePanel('kanban', undefined, right),
      fakePanel('wiki', undefined, right)
    ]
    if (withRightChatB) {
      panels.push(fakePanel(chatPanelId('conv-b'), { conversationId: 'conv-b' }, right))
    }
    const res = fakeApi(panels, { dock: true })
    dockviewApi.value = res.api
    layout.syncChatZoneConvId(res.api)
    return { ...res, center, right }
  }

  it('keeps the zone on the centre group through the trace sequence', async () => {
    setConversations(['conv-a', 'conv-b', 'conv-c'])
    await chat.loadConversations()
    const { api, center, right } = buildStandardDock()

    setConversations(['conv-b', 'conv-c'])
    await chat.deleteConversation('conv-a')
    expect(chatZoneGroup(api)).toBe(center)
    expect(center.panels).toHaveLength(1)
    expect(center.panels[0].id.startsWith('chat:')).toBe(true)
    expect(layout.isChatZoneGroup('g-right')).toBe(false)

    const nextConvId = layout.chatZoneConvId!
    const remaining = ['conv-b', 'conv-c'].filter((id) => id !== nextConvId)
    setConversations(remaining)
    await chat.deleteConversation(nextConvId)
    expect(chatZoneGroup(api)).toBe(center)
    expect(center.panels).toHaveLength(1)
    expect(center.panels[0].id.startsWith('chat:')).toBe(true)
    expect(layout.isChatZoneGroup('g-right')).toBe(false)

    await layout.openConversationPanel('conv-x', {
      referenceGroup: right,
      direction: 'within'
    } as unknown as Parameters<typeof layout.openConversationPanel>[1])
    expect(chatZoneGroup(api)).toBe(center)
    expect(layout.isChatZoneGroup('g-right')).toBe(false)
    expect(right.panels.map((p) => p.id)).toContain(chatPanelId('conv-x'))
  })

  it('keeps the zone on the centre group when another group already holds a chat', async () => {
    setConversations(['conv-b', 'conv-a', 'conv-c'])
    await chat.loadConversations()
    const { api, center, right } = buildStandardDock(true)

    setConversations(['conv-b', 'conv-c'])
    await chat.deleteConversation('conv-a')

    expect(chatZoneGroup(api)).toBe(center)
    expect(center.panels.map((p) => p.id)).toEqual([chatPanelId('conv-c')])
    expect(right.panels.map((p) => p.id)).toContain(chatPanelId('conv-b'))
    expect(layout.isChatZoneGroup('g-right')).toBe(false)
  })

  it('opens a new conversation in the zone when every other conversation is already open', async () => {
    setConversations(['conv-b', 'conv-a'])
    await chat.loadConversations()
    const { center, right } = buildStandardDock(true)

    setConversations(['conv-b'])
    await chat.deleteConversation('conv-a')

    expect(h.api.chatCreateConversation).toHaveBeenCalled()
    expect(center.panels).toHaveLength(1)
    expect(center.panels[0].id.startsWith('chat:')).toBe(true)
    expect(center.panels[0].id).not.toBe(chatPanelId('conv-a'))
    expect(center.panels[0].id).not.toBe(chatPanelId('conv-b'))
    expect(right.panels.map((p) => p.id)).toContain(chatPanelId('conv-b'))
  })

  it('resolves a flipped layout to the chat-only group', () => {
    const right = fakeGroup('g-right')
    const center = fakeGroup('g-center')
    const { api } = fakeApi(
      [
        fakePanel('kanban', undefined, right),
        fakePanel('wiki', undefined, right),
        fakePanel(chatPanelId('conv-a'), { conversationId: 'conv-a' }, right),
        fakePanel(chatPanelId('conv-b'), { conversationId: 'conv-b' }, center)
      ],
      { dock: true }
    )
    dockviewApi.value = api

    expect(chatZoneGroup(api)).toBe(center)
  })

  it('the pin outlives a change in panel order', () => {
    const { api, panels, center } = buildStandardDock(true)
    expect(chatZoneGroup(api)).toBe(center)

    const convBPanel = panels.find((p) => p.id === chatPanelId('conv-b'))!
    panels.unshift(panels.splice(panels.indexOf(convBPanel), 1)[0])
    panels.push(fakePanel('prose', undefined, center))

    expect(chatZoneGroup(api)).toBe(center)
  })

  it('a dock rebuild drops the pin and the saved id restores it', () => {
    const { api, panels, center, right } = buildStandardDock(true)
    expect(chatZoneGroup(api)).toBe(center)

    const convBPanel = panels.find((p) => p.id === chatPanelId('conv-b'))!
    panels.unshift(panels.splice(panels.indexOf(convBPanel), 1)[0])
    panels.push(fakePanel('prose', undefined, center))

    expect((serializeLayout(api) as { chatZoneGroupId?: string }).chatZoneGroupId).toBe('g-center')

    runDockRebuild(() => undefined)
    expect(chatZoneGroup(api)).toBe(right)

    pinChatZone(api, 'g-center')
    expect(chatZoneGroup(api)).toBe(center)

    pinChatZone(api, 'no-such-group')
    expect(chatZoneGroup(api)).toBe(right)
  })

  it('prunes stale closed-space chat panels under runDockRebuild and never re-mounts read-only ids', async () => {
    const lifecycle = useProjectLifecycle()
    openSpace('/projects/a')
    ;(h.api.chatListConversationSummaries as ReturnType<typeof vi.fn>).mockImplementation(
      async (scope?: string) => (scope === 'hub' ? [] : [summary('conv-closed')])
    )
    await chat.loadConversations()
    chat.setCurrentConversation('conv-closed')
    await lifecycle.emitClose('space:/projects/a')

    openSpace('/projects/b')
    ;(h.api.chatListConversationSummaries as ReturnType<typeof vi.fn>).mockImplementation(
      async (scope?: string) => (scope === 'hub' ? [] : [summary('conv-new')])
    )
    await chat.loadConversations()

    const { api } = fakeApi([
      fakePanel(chatPanelId('conv-closed'), { conversationId: 'conv-closed' })
    ])
    dockviewApi.value = api

    const rebuildingOnRemove: boolean[] = []
    const origRemove = api.removePanel.bind(api)
    api.removePanel = ((panel: Parameters<DockviewApi['removePanel']>[0]) => {
      rebuildingOnRemove.push(isDockRebuilding())
      origRemove(panel)
    }) as DockviewApi['removePanel']

    expect(chat.isReadOnlyFor('conv-closed')).toBe(true)
    expect(layout.unmountedConversationId()).toBe('conv-new')

    await repairChatPanels(api)

    expect(rebuildingOnRemove).toEqual([true])
    expect(api.getPanel(chatPanelId('conv-closed'))).toBeUndefined()
    expect(api.getPanel(chatPanelId('conv-new'))).toBeTruthy()
  })
})
