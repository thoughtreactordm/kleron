import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DockviewApi } from 'dockview-core'
import type { ConversationSummary } from '@shared/chatDb'
import { openSpace, setupHarness, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useLayoutStore, pinChatZone, workspaceMode } from '../layout'

function summary(id: string): ConversationSummary {
  return {
    id,
    title: id,
    pinned: false,
    agentIcon: '',
    createdAt: 1,
    updatedAt: 1,
    messageCount: 0,
    lastMessagePreview: null,
    titleManuallySet: false
  }
}

let harness: ApiMock

async function seedConversations(...ids: string[]): Promise<void> {
  ;(harness.api.chatListConversationSummaries as ReturnType<typeof vi.fn>).mockResolvedValue(
    ids.map(summary)
  )
  await useChatStore().loadConversations()
}

interface FakePanel {
  id: string
  group: FakeGroup
  api: { id: string; close: () => void }
}

interface FakeGroup {
  id: string
  api: { id: string; location: { type: string } }
  header: { hidden: boolean }
  panels: FakePanel[]
  activePanel: FakePanel | undefined
}

function fakeGroup(id: string, panels: FakePanel[] = []): FakeGroup {
  const group: FakeGroup = {
    id,
    api: { id, location: { type: 'grid' } },
    header: { hidden: false },
    panels,
    get activePanel() {
      return panels[0]
    }
  } as FakeGroup
  for (const panel of panels) panel.group = group
  return group
}

function fakePanel(id: string, group: FakeGroup): FakePanel {
  return { id, group, api: { id, close: () => undefined } }
}

function fakeApi(groups: FakeGroup[]): {
  api: DockviewApi
  added: Array<{ id: string; position?: unknown }>
  panels: FakePanel[]
} {
  const panels: FakePanel[] = groups.flatMap((g) => g.panels)
  const added: Array<{ id: string; position?: unknown }> = []
  const api = {
    get panels() {
      return panels
    },
    get groups() {
      return groups
    },
    getPanel(id: string) {
      return panels.find((p) => p.id === id)
    },
    addPanel(opts: { id: string; position?: { referenceGroup?: FakeGroup } }) {
      const target = opts.position?.referenceGroup ?? groups[0]
      const panel = fakePanel(opts.id, target)
      target.panels.push(panel)
      panels.push(panel)
      added.push({ id: opts.id, position: opts.position })
      return panel
    },
    removePanel(panel: FakePanel) {
      const i = panels.indexOf(panel)
      if (i >= 0) panels.splice(i, 1)
      const j = panel.group.panels.indexOf(panel)
      if (j >= 0) panel.group.panels.splice(j, 1)
    }
  }
  return { api: api as unknown as DockviewApi, added, panels }
}

describe('ensureChatZoneAfterRemoval', () => {
  beforeEach(() => {
    harness = setupHarness()
    openSpace()
  })

  it('re-adds the removed chat panel into the surviving empty zone group', async () => {
    await seedConversations('conv1')
    const layout = useLayoutStore()
    workspaceMode.value = 'chat'

    const zone = fakeGroup('zone-1')
    const other = fakeGroup('other-1', [fakePanel('explorer:1', fakeGroup('tmp'))])
    other.panels[0].group = other
    const { api, added } = fakeApi([zone, other])
    zone.panels = [fakePanel('chat:conv1', zone)]
    pinChatZone(api, 'zone-1')
    zone.panels = []

    layout.ensureChatZoneAfterRemoval(api, 'chat:conv1')

    expect(added).toHaveLength(1)
    expect(added[0]?.id).toBe('chat:conv1')
    expect((added[0]?.position as { referenceGroup?: FakeGroup })?.referenceGroup).toBe(zone)
    expect(zone.panels.map((p) => p.id)).toEqual(['chat:conv1'])
  })

  it('does nothing when the zone still has a chat panel', async () => {
    await seedConversations('conv1', 'conv2')
    const layout = useLayoutStore()
    workspaceMode.value = 'chat'

    const zone = fakeGroup('zone-1')
    const occupant = fakePanel('chat:conv2', zone)
    zone.panels = [occupant]
    const { api, added } = fakeApi([zone])

    layout.ensureChatZoneAfterRemoval(api, 'chat:conv1')
    expect(added).toHaveLength(0)
  })

  it('does nothing when the panel is already present again', async () => {
    await seedConversations('conv1')
    const layout = useLayoutStore()
    workspaceMode.value = 'chat'

    const zone = fakeGroup('zone-1')
    const occupant = fakePanel('chat:conv1', zone)
    zone.panels = [occupant]
    const { api, added } = fakeApi([zone])
    pinChatZone(api, 'zone-1')

    layout.ensureChatZoneAfterRemoval(api, 'chat:conv1')
    expect(added).toHaveLength(0)
  })

  it('the deferred variant never re-adds synchronously, only after the microtask', async () => {
    await seedConversations('conv1')
    const layout = useLayoutStore()
    workspaceMode.value = 'chat'

    const zone = fakeGroup('zone-1')
    const other = fakeGroup('other-1', [fakePanel('explorer:1', fakeGroup('tmp'))])
    other.panels[0]!.group = other
    const { api, added } = fakeApi([zone, other])
    zone.panels = [fakePanel('chat:conv1', zone)]
    pinChatZone(api, 'zone-1')
    zone.panels = []

    layout.deferEnsureChatZoneAfterRemoval(api, 'chat:conv1', () => true)
    expect(added).toHaveLength(0)
    await Promise.resolve()
    expect(added.map((a) => a.id)).toEqual(['chat:conv1'])

    layout.deferEnsureChatZoneAfterRemoval(api, 'chat:conv1', () => false)
    await Promise.resolve()
    expect(added).toHaveLength(1)
  })

  it('does nothing in editor mode', async () => {
    await seedConversations('conv1')
    const layout = useLayoutStore()
    workspaceMode.value = 'editor'

    const zone = fakeGroup('zone-1')
    const { api, added } = fakeApi([zone])
    layout.ensureChatZoneAfterRemoval(api, 'chat:conv1')
    expect(added).toHaveLength(0)
  })

  it('seeds a new conversation when the removed chat conversation no longer exists', async () => {
    const layout = useLayoutStore()
    workspaceMode.value = 'chat'

    const zone = fakeGroup('zone-1')
    const { api, added } = fakeApi([zone])
    pinChatZone(api, 'missing-group')

    layout.ensureChatZoneAfterRemoval(api, 'chat:gone')
    await vi.waitFor(() => expect(added.length).toBeGreaterThan(0))
    expect(added[0]?.id).toMatch(/^chat:/)
  })

  it('does nothing for a non-chat removal', async () => {
    const layout = useLayoutStore()
    workspaceMode.value = 'chat'

    const zone = fakeGroup('zone-1')
    const { api, added } = fakeApi([zone])
    layout.ensureChatZoneAfterRemoval(api, 'explorer:1')
    await Promise.resolve()
    expect(added).toHaveLength(0)
  })
})
