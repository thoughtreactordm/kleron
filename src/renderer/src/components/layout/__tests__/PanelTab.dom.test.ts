import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import type { DockviewApi, DockviewPanelApi } from 'dockview-core'
import UIcon from '@nuxt/ui/components/Icon.vue'
import PanelTab from '@renderer/components/layout/PanelTab.vue'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type { ChatGroup, ConversationSummary } from '@shared/chatDb'

vi.mock('@renderer/composables/useLeaveChatGate', () => ({
  confirmLeaveChat: vi.fn(async () => true)
}))

function makeGroup(overrides: Partial<ChatGroup> = {}): ChatGroup {
  return {
    id: 'grp-1',
    name: 'Backend',
    iconKind: 'lucide',
    iconValue: 'i-lucide-database',
    color: 'emerald',
    sortOrder: 0,
    collapsed: false,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function makeConversation(overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id: 'conv-1',
    title: 'Schema migration',
    pinned: false,
    agentIcon: 'i-lucide-bot',
    createdAt: 1000,
    updatedAt: 1000,
    messageCount: 2,
    lastMessagePreview: null,
    titleManuallySet: false,
    groupId: 'grp-1',
    ...overrides
  }
}

function makePanelParams(
  panelId: string,
  title = 'Schema migration'
): {
  api: DockviewPanelApi
  params: Record<string, unknown>
  containerApi: DockviewApi
} {
  const api = {
    id: panelId,
    title,
    close: vi.fn(),
    moveTo: vi.fn(),
    onDidTitleChange: vi.fn(() => ({ dispose: vi.fn() })),
    group: {
      panels: [],
      api: { location: { type: 'grid' } }
    }
  } as unknown as DockviewPanelApi

  const containerApi = {
    hasMaximizedGroup: vi.fn(() => false),
    exitMaximizedGroup: vi.fn(),
    getPanel: vi.fn(),
    maximizeGroup: vi.fn(),
    removePanel: vi.fn()
  } as unknown as DockviewApi

  return {
    api,
    params: {},
    containerApi
  }
}

describe('PanelTab chat group icon and tint', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  function mountTab(panelId: string, title?: string): ReturnType<typeof mountInApp> {
    const res = mountInApp(PanelTab, {
      props: { params: makePanelParams(panelId, title) }
    })
    wrapper = res.wrapper
    return res
  }

  function tabIconName(): string | null {
    const iconComp = wrapper
      .findAllComponents(UIcon)
      .find((c) => c.classes().includes('panel-tab-icon'))
    return iconComp ? (iconComp.props('name') as string) : null
  }

  it('shows the default chat icon with no tint when the conversation is ungrouped', async () => {
    mountTab('chat:conv-1')
    const chat = useChatStore()
    chat.conversations = [makeConversation({ groupId: null })]
    await settle()

    expect(wrapper.find('[data-chat-group-tint]').exists()).toBe(false)
    expect(wrapper.find('[data-panel-tab-emoji]').exists()).toBe(false)
    expect(tabIconName()).toBe('i-lucide-message-square')
  })

  it('uses the group Lucide icon and semantic tint for a grouped chat by default', async () => {
    mountTab('chat:conv-1')
    const chat = useChatStore()
    chat.chatGroups = [
      makeGroup({ iconKind: 'lucide', iconValue: 'i-lucide-database', color: 'emerald' })
    ]
    chat.conversations = [makeConversation({ groupId: 'grp-1' })]
    await settle()

    expect(wrapper.find('[data-chat-group-tint="success"]').exists()).toBe(true)
    expect(wrapper.find('[data-panel-tab-emoji]').exists()).toBe(false)
    expect(tabIconName()).toBe('i-lucide-database')
  })

  it('renders an emoji group icon and semantic tint when the group uses an emoji', async () => {
    mountTab('chat:conv-1')
    const chat = useChatStore()
    chat.chatGroups = [makeGroup({ iconKind: 'emoji', iconValue: '🚀', color: 'sky' })]
    chat.conversations = [makeConversation({ groupId: 'grp-1' })]
    await settle()

    expect(wrapper.find('[data-chat-group-tint="info"]').exists()).toBe(true)
    const emojiEl = wrapper.find('[data-panel-tab-emoji]')
    expect(emojiEl.exists()).toBe(true)
    expect(emojiEl.text()).toBe('🚀')
    expect(tabIconName()).toBeNull()
  })

  it('renders the group icon without a tint attribute when the group has no color', async () => {
    mountTab('chat:conv-1')
    const chat = useChatStore()
    chat.chatGroups = [makeGroup({ iconKind: 'lucide', iconValue: 'i-lucide-rocket', color: null })]
    chat.conversations = [makeConversation({ groupId: 'grp-1' })]
    await settle()

    expect(wrapper.find('[data-chat-group-tint]').exists()).toBe(false)
    expect(tabIconName()).toBe('i-lucide-rocket')
  })

  it('falls back to the default chat icon and removes tint when chat.showGroupIconOnTabs is false', async () => {
    mountTab('chat:conv-1')
    const chat = useChatStore()
    const settings = useSettingsStore()
    chat.chatGroups = [makeGroup({ iconKind: 'emoji', iconValue: '🔥', color: 'rose' })]
    chat.conversations = [makeConversation({ groupId: 'grp-1' })]
    await settle()

    expect(wrapper.find('[data-chat-group-tint="error"]').exists()).toBe(true)
    expect(wrapper.find('[data-panel-tab-emoji]').text()).toBe('🔥')

    settings._applyChanged({ 'chat.showGroupIconOnTabs': false })
    await settle()

    expect(wrapper.find('[data-chat-group-tint]').exists()).toBe(false)
    expect(wrapper.find('[data-panel-tab-emoji]').exists()).toBe(false)
    expect(tabIconName()).toBe('i-lucide-message-square')
  })
})
