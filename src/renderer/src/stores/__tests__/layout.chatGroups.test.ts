import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DockviewApi } from 'dockview-core'
import { openSpace, setupHarness } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import {
  useLayoutStore,
  dockviewApi,
  workspaceMode,
  OPEN_CHAT_GROUP_CONFIRM_THRESHOLD
} from '../layout'
import { chatPanelId } from '@shared/panelId'
import { COMMAND_SEED } from '@shared/commands'
import type { ChatGroup, ConversationSummary } from '@shared/chatDb'

function makeSummary(
  id: string,
  opts: { groupId?: string | null; pinned?: boolean; updatedAt?: number } = {}
): ConversationSummary {
  return {
    id,
    title: `Chat ${id}`,
    pinned: opts.pinned ?? false,
    agentIcon: '',
    createdAt: 1,
    updatedAt: opts.updatedAt ?? 1,
    messageCount: 0,
    lastMessagePreview: null,
    titleManuallySet: false,
    groupId: opts.groupId ?? null
  }
}

function makeGroup(id: string, name: string): ChatGroup {
  return {
    id,
    name,
    iconKind: 'lucide',
    iconValue: 'i-lucide-folder',
    color: null,
    sortOrder: 0,
    collapsed: false,
    createdAt: 1,
    updatedAt: 1
  }
}

interface FakeGroup {
  id: string
  panels: FakePanel[]
  api: {
    id: string
    location: { type: 'grid' | 'edge' | 'floating' | 'popout' }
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

function fakeGroup(
  id = 'g-center',
  locationType: 'grid' | 'edge' | 'floating' | 'popout' = 'grid'
): FakeGroup {
  return {
    id,
    panels: [],
    api: {
      id,
      location: { type: locationType },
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

function makeDockApi(
  initialGroups: FakeGroup[],
  activeIndex = 0
): {
  api: DockviewApi
  groups: FakeGroup[]
  panels: FakePanel[]
  added: string[]
  removed: string[]
} {
  let nextGroupNum = 1
  const groups = [...initialGroups]
  const panels: FakePanel[] = groups.flatMap((g) => g.panels)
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
      return groups[activeIndex] ?? groups[0]
    },
    getPanel(id: string) {
      return panels.find((p) => p.id === id)
    },
    addGroup() {
      const g = fakeGroup(`g-opened-${nextGroupNum++}`, 'grid')
      groups.push(g)
      return g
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
      let targetGroup: FakeGroup
      const pos = opts.position
      if (pos?.direction === 'within' && pos.referenceGroup) {
        targetGroup =
          typeof pos.referenceGroup === 'string'
            ? (groups.find((g) => g.id === pos.referenceGroup) ?? groups[0])
            : pos.referenceGroup
      } else {
        targetGroup = fakeGroup(`g-split-${nextGroupNum++}`, 'grid')
        groups.push(targetGroup)
      }
      const p = fakePanel(opts.id, opts.params, targetGroup)
      p.api.close = vi.fn(() => {
        api.removePanel(p as unknown as Parameters<DockviewApi['removePanel']>[0])
      })
      panels.push(p)
      added.push(opts.id)
      return p
    },
    removePanel(panel: FakePanel) {
      const idx = panels.indexOf(panel)
      if (idx >= 0) panels.splice(idx, 1)
      const gIdx = panel.group.panels.indexOf(panel)
      if (gIdx >= 0) panel.group.panels.splice(gIdx, 1)
      removed.push(panel.id)
    },
    getEdgeGroup: vi.fn(() => undefined)
  } as unknown as DockviewApi

  return { api, groups, panels, added, removed }
}

describe('WS57-2: chat-group co-docking, Open All & palette commands', () => {
  beforeEach(() => {
    setupHarness()
    openSpace('space-1')
    dockviewApi.value = null
    workspaceMode.value = 'editor'
  })

  it('co-docks a grouped chat into the same main-grid group as its sibling in Editor Mode', async () => {
    workspaceMode.value = 'editor'
    const chatStore = useChatStore()
    const layout = useLayoutStore()
    chatStore.conversations = [
      makeSummary('c1', { groupId: 'grp-a' }),
      makeSummary('c2', { groupId: 'grp-a' })
    ]

    const editorGroup = fakeGroup('g-editor', 'grid')
    fakePanel('editor', undefined, editorGroup)
    const chatGroup = fakeGroup('g-chat', 'grid')
    fakePanel(chatPanelId('c1'), { conversationId: 'c1' }, chatGroup)

    const { api } = makeDockApi([editorGroup, chatGroup], 0)
    dockviewApi.value = api

    const id = await layout.openConversationInGroup('c2', 'grp-a')
    expect(id).toBe(chatPanelId('c2'))
    expect(chatGroup.panels.map((p) => p.id)).toEqual([chatPanelId('c1'), chatPanelId('c2')])
  })

  it('co-docks a grouped chat into the chat zone in Chat Mode when its sibling is in the chat zone', async () => {
    workspaceMode.value = 'chat'
    const chatStore = useChatStore()
    const layout = useLayoutStore()
    chatStore.conversations = [
      makeSummary('c1', { groupId: 'grp-a' }),
      makeSummary('c2', { groupId: 'grp-a' })
    ]

    const zoneGroup = fakeGroup('g-zone', 'grid')
    fakePanel(chatPanelId('c1'), { conversationId: 'c1' }, zoneGroup)

    const { api, groups } = makeDockApi([zoneGroup], 0)
    dockviewApi.value = api

    const id = await layout.openConversationInGroup('c2', 'grp-a')
    expect(id).toBe(chatPanelId('c2'))
    expect(groups).toHaveLength(1)
    expect(zoneGroup.panels.map((p) => p.id)).toEqual([chatPanelId('c1'), chatPanelId('c2')])
  })

  it('co-docks into a side main-grid group in Chat Mode when an unrelated chat occupies the zone', async () => {
    workspaceMode.value = 'chat'
    const chatStore = useChatStore()
    const layout = useLayoutStore()
    chatStore.conversations = [
      makeSummary('other', { groupId: null }),
      makeSummary('c1', { groupId: 'grp-a' }),
      makeSummary('c2', { groupId: 'grp-a' })
    ]

    const zoneGroup = fakeGroup('g-zone', 'grid')
    fakePanel(chatPanelId('other'), { conversationId: 'other' }, zoneGroup)
    const sideGroup = fakeGroup('g-side', 'grid')
    fakePanel(chatPanelId('c1'), { conversationId: 'c1' }, sideGroup)

    const { api } = makeDockApi([zoneGroup, sideGroup], 0)
    dockviewApi.value = api

    await layout.openConversationInGroup('c2', 'grp-a')
    expect(zoneGroup.panels.map((p) => p.id)).toEqual([chatPanelId('other')])
    expect(sideGroup.panels.map((p) => p.id)).toEqual([chatPanelId('c1'), chatPanelId('c2')])
  })

  it('never targets an edge rail even when a sibling chat sits on that rail', async () => {
    workspaceMode.value = 'editor'
    const chatStore = useChatStore()
    const layout = useLayoutStore()
    chatStore.conversations = [
      makeSummary('c-rail', { groupId: 'grp-a' }),
      makeSummary('c2', { groupId: 'grp-a' })
    ]

    const railGroup = fakeGroup('g-rail', 'edge')
    fakePanel(chatPanelId('c-rail'), { conversationId: 'c-rail' }, railGroup)
    const editorGroup = fakeGroup('g-editor', 'grid')
    fakePanel('editor', undefined, editorGroup)

    const { api, panels } = makeDockApi([railGroup, editorGroup], 0)
    dockviewApi.value = api

    await layout.openConversationInGroup('c2', 'grp-a')
    const opened = panels.find((p) => p.id === chatPanelId('c2'))
    expect(opened).toBeDefined()
    expect(opened?.group).not.toBe(railGroup)
    expect(opened?.group.api.location.type).toBe('grid')
    expect(railGroup.panels.map((p) => p.id)).toEqual([chatPanelId('c-rail')])
  })

  it('falls back cleanly to replaceChatZoneConversation in Lite single-chat mode', async () => {
    workspaceMode.value = 'chat'
    const settings = useSettingsStore()
    settings._data['chat.allowMultipleChats'] = false

    const chatStore = useChatStore()
    const layout = useLayoutStore()
    chatStore.conversations = [
      makeSummary('c1', { groupId: 'grp-a', updatedAt: 10 }),
      makeSummary('c2', { groupId: 'grp-a', updatedAt: 20 })
    ]

    const zoneGroup = fakeGroup('g-zone', 'grid')
    fakePanel(chatPanelId('c1'), { conversationId: 'c1' }, zoneGroup)

    const { api } = makeDockApi([zoneGroup], 0)
    dockviewApi.value = api

    const id = await layout.openConversationInGroup('c2', 'grp-a')
    expect(id).toBe(chatPanelId('c2'))
    // Replaced c1 in-place rather than opening a second chat tab.
    expect(zoneGroup.panels.map((p) => p.id)).toEqual([chatPanelId('c2')])
  })

  it('openChatGroup opens all chats in pinned/recency order into one tabbed group and focuses the first', async () => {
    workspaceMode.value = 'editor'
    const chatStore = useChatStore()
    const layout = useLayoutStore()
    chatStore.chatGroups = [makeGroup('grp-a', 'Release')]
    chatStore.conversations = [
      makeSummary('c-old', { groupId: 'grp-a', updatedAt: 10 }),
      makeSummary('c-pinned', { groupId: 'grp-a', pinned: true, updatedAt: 5 }),
      makeSummary('c-new', { groupId: 'grp-a', updatedAt: 30 }),
      makeSummary('c-other', { groupId: 'grp-b', updatedAt: 40 })
    ]

    const editorGroup = fakeGroup('g-editor', 'grid')
    fakePanel('editor', undefined, editorGroup)

    const { api, panels } = makeDockApi([editorGroup], 0)
    dockviewApi.value = api

    const confirm = vi.fn(async () => true)
    const opened = await layout.openChatGroup('grp-a', { confirm })

    expect(confirm).not.toHaveBeenCalled()
    expect(opened).toEqual([chatPanelId('c-pinned'), chatPanelId('c-new'), chatPanelId('c-old')])

    const targetGroup = panels.find((p) => p.id === chatPanelId('c-pinned'))?.group
    expect(targetGroup).toBeDefined()
    expect(targetGroup?.api.location.type).toBe('grid')
    expect(targetGroup?.panels.map((p) => p.id)).toEqual([
      chatPanelId('c-pinned'),
      chatPanelId('c-new'),
      chatPanelId('c-old')
    ])
    // First (pinned) chat was focused after opening all tabs.
    const firstPanel = panels.find((p) => p.id === chatPanelId('c-pinned'))
    expect(firstPanel?.api.setActive).toHaveBeenCalled()
  })

  it('openChatGroup confirms when a group has > 8 chats and respects cancel vs confirm', async () => {
    workspaceMode.value = 'editor'
    const chatStore = useChatStore()
    const layout = useLayoutStore()
    chatStore.chatGroups = [makeGroup('grp-big', 'Big Group')]
    const count = OPEN_CHAT_GROUP_CONFIRM_THRESHOLD + 1
    chatStore.conversations = Array.from({ length: count }, (_, i) =>
      makeSummary(`c-${i}`, { groupId: 'grp-big', updatedAt: count - i })
    )

    const editorGroup = fakeGroup('g-editor', 'grid')
    fakePanel('editor', undefined, editorGroup)
    const { api, panels } = makeDockApi([editorGroup], 0)
    dockviewApi.value = api

    // Cancel path opens nothing.
    const cancelConfirm = vi.fn(async () => false)
    const cancelled = await layout.openChatGroup('grp-big', { confirm: cancelConfirm })
    expect(cancelConfirm).toHaveBeenCalledWith(count, 'Big Group')
    expect(cancelled).toEqual([])
    expect(panels).toHaveLength(1)

    // Confirm path opens all 9 into a single main-grid group.
    const acceptConfirm = vi.fn(async () => true)
    const accepted = await layout.openChatGroup('grp-big', { confirm: acceptConfirm })
    expect(acceptConfirm).toHaveBeenCalledWith(count, 'Big Group')
    expect(accepted).toHaveLength(count)
    const targetGroup = panels.find((p) => p.id === chatPanelId('c-0'))?.group
    expect(targetGroup?.panels).toHaveLength(count)
  })

  it('openChatGroup falls back to opening only the top chat in Lite mode without prompting', async () => {
    workspaceMode.value = 'chat'
    const settings = useSettingsStore()
    settings._data['chat.allowMultipleChats'] = false

    const chatStore = useChatStore()
    const layout = useLayoutStore()
    chatStore.chatGroups = [makeGroup('grp-big', 'Big Group')]
    chatStore.conversations = Array.from({ length: 10 }, (_, i) =>
      makeSummary(`c-${i}`, { groupId: 'grp-big', updatedAt: 100 - i })
    )

    const zoneGroup = fakeGroup('g-zone', 'grid')
    fakePanel(chatPanelId('prev'), { conversationId: 'prev' }, zoneGroup)
    const { api } = makeDockApi([zoneGroup], 0)
    dockviewApi.value = api

    const confirm = vi.fn(async () => true)
    const opened = await layout.openChatGroup('grp-big', { confirm })

    expect(confirm).not.toHaveBeenCalled()
    expect(opened).toEqual([chatPanelId('c-0')])
    expect(zoneGroup.panels.map((p) => p.id)).toEqual([chatPanelId('c-0')])
  })

  it('registers Chat: New Group, Chat: Open Group…, and Chat: Toggle Chat Sidebar in COMMAND_SEED', () => {
    const byId = new Map(COMMAND_SEED.map((c) => [c.id, c]))
    expect(byId.get('chat:new-group')?.label).toBe('Chat: New Group')
    expect(byId.get('chat:open-group')?.label).toBe('Chat: Open Group…')
    expect(byId.get('chat:toggle-sidebar')?.label).toBe('Chat: Toggle Chat Sidebar')
  })
})
