import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import type { ChatGroup, ConversationSummary } from '@shared/chatDb'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'
import ChatGroupHeader from '../ChatGroupHeader.vue'
import ChatSidebar from '../ChatSidebar.vue'
import Chat from '@renderer/components/panels/chat/Chat.vue'

function makeGroup(overrides: Partial<ChatGroup> = {}): ChatGroup {
  return {
    id: 'grp-1',
    name: 'Auth',
    iconKind: 'tabler',
    iconValue: 'i-tabler-shield',
    color: 'primary',
    sortOrder: 0,
    collapsed: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides
  }
}

function makeConv(overrides: Partial<ConversationSummary> & { id: string }): ConversationSummary {
  return {
    title: overrides.id,
    agentIcon: 'i-tabler-robot',
    messageCount: 1,
    lastMessagePreview: 'Hello',
    titleManuallySet: false,
    origin: null,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    pinned: false,
    groupId: null,
    ...overrides
  }
}

let wrapper: VueWrapper | null = null

beforeEach(() => {
  stubWindowApi({
    spacesList: async () => [],
    squadStatus: async () => [],
    squadAsks: async () => [],
    chatGetMessages: async () => ({ messages: [], hasMore: false }),
    chatGetConversation: async () => null,
    chatListSubagentRuns: async () => [],
    chatListConversations: async () => [],
    chatListConversationSummaries: async () => [],
    chatListGroups: async () => [],
    listSlashCommands: async () => []
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('ChatSidebar (Spaces & Hub parity)', () => {
  it('renders search, + New chat, + Group, Groups before Recent with pin sorting, and auto-closes on select / + New chat', async () => {
    const spaceGroups = [
      makeGroup({ id: 'grp-a', name: 'Frontend', iconKind: 'emoji', iconValue: '🚀', sortOrder: 0 })
    ]
    const spaceConvs = [
      makeConv({
        id: 'c-g1',
        title: 'Grouped New',
        groupId: 'grp-a',
        lastMessagePreview: '### Summary: **Fixed** `auth.ts` and *tested*',
        updatedAt: 300
      }),
      makeConv({
        id: 'c-g2',
        title: 'Grouped Pinned',
        groupId: 'grp-a',
        pinned: true,
        updatedAt: 100
      }),
      makeConv({ id: 'c-r1', title: 'Recent New', groupId: null, updatedAt: 400 }),
      makeConv({
        id: 'c-r2',
        title: 'Recent Pinned',
        groupId: null,
        pinned: true,
        updatedAt: 200
      })
    ]

    stubWindowApi({
      chatListConversationSummaries: async (scope?: string) => (scope === 'hub' ? [] : spaceConvs),
      chatListGroups: async (scope?: string) => (scope === 'hub' ? [] : spaceGroups)
    })

    const onSelect = vi.fn()
    const onNewChat = vi.fn()
    let piniaRef!: ReturnType<typeof mountInApp>['pinia']

    ;({ wrapper, pinia: piniaRef } = mountInApp(ChatSidebar, {
      props: { onSelect, onNewChat }
    }))
    await settle()
    const chatStore = useChatStore(piniaRef)
    chatStore.setSidebarOpen(true)
    chatStore.conversations = spaceConvs
    chatStore.chatGroups = spaceGroups
    await settle()

    expect(wrapper.find('input[data-chat-sidebar-search]').exists()).toBe(true)
    expect(wrapper.find('[data-chat-sidebar-new-chat]').exists()).toBe(true)
    expect(wrapper.find('[data-chat-sidebar-new-group]').exists()).toBe(true)
    expect(wrapper.find('[data-chat-sidebar-close]').exists()).toBe(true)

    const sections = wrapper
      .findAll('[data-chat-sidebar-section]')
      .map((el) => el.attributes('data-chat-sidebar-section'))
    expect(sections).toEqual(['groups', 'recent'])

    const header = wrapper.find('[data-chat-group-header][data-chat-group-id="grp-a"]')
    expect(header.exists()).toBe(true)
    expect(header.text()).toContain('🚀')
    expect(header.text()).toContain('Frontend')

    const groupRowIds = wrapper
      .find('[data-chat-sidebar-group-body][data-chat-group-id="grp-a"]')
      .findAll('[data-chat-sidebar-row]')
      .map((el) => el.attributes('data-conversation-id'))
    expect(groupRowIds).toEqual(['c-g2', 'c-g1'])

    const formattedRow = wrapper.find('[data-chat-sidebar-row][data-conversation-id="c-g1"]')
    expect(formattedRow.find('strong').text()).toBe('Fixed')
    expect(formattedRow.find('code').text()).toBe('auth.ts')
    expect(formattedRow.find('em').text()).toBe('tested')
    expect(formattedRow.text()).not.toContain('###')
    expect(formattedRow.text()).not.toContain('**')

    const recentRowIds = wrapper
      .find('[data-chat-sidebar-section="recent"]')
      .findAll('[data-chat-sidebar-row]')
      .map((el) => el.attributes('data-conversation-id'))
    expect(recentRowIds).toEqual(['c-r2', 'c-r1'])

    // Active selection uses subtle surface/ring styling, never a left border bar
    chatStore.currentConversationId = 'c-g2'
    await settle()
    const activeRow = wrapper.find('[data-chat-sidebar-row][data-conversation-id="c-g2"]')
    expect(activeRow.classes()).not.toContain('border-l-2')
    expect(activeRow.classes()).toContain('bg-elevated')

    await activeRow.find('button').trigger('click')
    expect(onSelect).toHaveBeenCalledWith('c-g2')
    expect(chatStore.sidebarOpen).toBe(false)

    chatStore.setSidebarOpen(true)
    await wrapper.find('[data-chat-sidebar-new-chat]').trigger('click')
    expect(onNewChat).toHaveBeenCalledTimes(1)
    expect(chatStore.sidebarOpen).toBe(false)
  })

  it('maintains Hub parity: reads hubChatGroups & hubConversations and auto-closes identically', async () => {
    const hubGroups = [makeGroup({ id: 'hub-g1', name: 'Hub Ideas', sortOrder: 0 })]
    const hubConvs = [
      makeConv({ id: 'h-1', title: 'Hub Grouped', groupId: 'hub-g1', updatedAt: 200 }),
      makeConv({ id: 'h-2', title: 'Hub Recent', groupId: null, updatedAt: 100 })
    ]

    stubWindowApi({
      chatListConversationSummaries: async (scope?: string) => (scope === 'hub' ? hubConvs : []),
      chatListGroups: async (scope?: string) => (scope === 'hub' ? hubGroups : [])
    })

    const onSelect = vi.fn()
    const HubHost = defineComponent({
      setup() {
        provideChatEmbed({ embedded: true })
        return () => h(ChatSidebar, { onSelect })
      }
    })

    let piniaRef!: ReturnType<typeof mountInApp>['pinia']
    ;({ wrapper, pinia: piniaRef } = mountInApp(HubHost))
    await settle()
    const chatStore = useChatStore(piniaRef)
    chatStore.setSidebarOpen(true)
    chatStore.hubConversations = hubConvs
    chatStore.hubChatGroups = hubGroups
    await settle()

    expect(wrapper.find('[data-chat-sidebar]').attributes('data-chat-sidebar-scope')).toBe('hub')
    expect(wrapper.find('[data-chat-group-header][data-chat-group-id="hub-g1"]').text()).toContain(
      'Hub Ideas'
    )

    await wrapper
      .find('[data-chat-sidebar-row][data-conversation-id="h-1"] button')
      .trigger('click')
    expect(onSelect).toHaveBeenCalledWith('h-1')
    expect(chatStore.sidebarOpen).toBe(false)
  })

  it('creates a new chat in a Hub group in the Hub, already in that group', async () => {
    const hubGroups = [makeGroup({ id: 'hub-g1', name: 'Hub Ideas' })]
    const chatCreateConversation = vi.fn(async () => undefined)
    stubWindowApi({
      chatListConversationSummaries: async () => [],
      chatListGroups: async (scope?: string) => (scope === 'hub' ? hubGroups : []),
      chatCreateConversation
    })
    const HubHost = defineComponent({
      setup() {
        provideChatEmbed({ embedded: true })
        return () => h(ChatSidebar)
      }
    })

    let piniaRef!: ReturnType<typeof mountInApp>['pinia']
    ;({ wrapper, pinia: piniaRef } = mountInApp(HubHost))
    await settle()
    useChatStore(piniaRef).hubChatGroups = hubGroups
    await settle()

    wrapper.findComponent(ChatGroupHeader).vm.$emit('new-chat')
    await settle()

    expect(chatCreateConversation).toHaveBeenCalledWith(
      expect.objectContaining({ groupId: 'hub-g1', cwd: null }),
      'hub'
    )
  })
})

describe('Chat overlay drawer (zero reflow, auto-close, keyboard a11y)', () => {
  it('mounts floating upper-left Chats trigger with live/needs-input chip, opens scoped overlay without reflow, traps focus, and returns focus', async () => {
    let piniaRef!: ReturnType<typeof mountInApp>['pinia']
    ;({ wrapper, pinia: piniaRef } = mountInApp(Chat, {
      props: { conversationId: 'conv-1', showSidebar: true },
      global: {
        stubs: {
          ChatMessageList: true,
          AgentSelectorBar: {
            template: '<div><slot name="leading" /><slot name="actions" /></div>'
          },
          AttachPicker: true,
          ChatUsageHUD: true,
          ChatChangesCard: true,
          HubChatWelcome: true
        }
      }
    }))
    await settle(5)

    const chatStore = useChatStore(piniaRef)
    const layoutStore = useLayoutStore(piniaRef)
    expect(layoutStore).toBeTruthy()

    // Seed a conversation needing input to verify the floating trigger's chip & accessible label
    chatStore.conversations = [makeConv({ id: 'conv-1', title: 'Blocked chat' })]
    chatStore.conversationsNeedingInput.push('conv-1')
    await settle()

    // Focus and click the real floating upper-right Chats trigger button
    const toggleBtn = document.querySelector<HTMLButtonElement>('[data-chat-sidebar-trigger]')!
    expect(toggleBtn).not.toBeNull()
    expect(toggleBtn.getAttribute('aria-label')).toContain('1 needs input')
    toggleBtn.focus()
    expect(document.activeElement).toBe(toggleBtn)

    toggleBtn.click()
    await settle(4)

    const drawer = document.querySelector<HTMLElement>('[data-chat-sidebar-drawer]')!
    const backdrop = document.querySelector<HTMLElement>('[data-chat-sidebar-backdrop]')!
    expect(drawer).not.toBeNull()
    expect(backdrop).not.toBeNull()

    // Zero reflow: overlay uses absolute positioning inside relative overflow-hidden parent
    expect(drawer.className).toContain('absolute')
    expect(backdrop.className).toContain('absolute')
    expect(drawer.closest('.relative.overflow-hidden')).not.toBeNull()

    expect(drawer.getAttribute('role')).toBe('dialog')
    expect(drawer.getAttribute('aria-modal')).toBe('true')
    expect(drawer.getAttribute('aria-label')).toBe('Conversations')

    const searchInput = drawer.querySelector<HTMLInputElement>('input[data-chat-sidebar-search]')!
    expect(document.activeElement).toBe(searchInput)

    const focusables = Array.from(
      drawer.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    )
    expect(focusables.length).toBeGreaterThan(1)
    focusables[0].focus()
    press('Tab', { shiftKey: true }, focusables[0])
    expect(document.activeElement).toBe(focusables[focusables.length - 1])

    press('Tab', { shiftKey: false }, focusables[focusables.length - 1])
    expect(document.activeElement).toBe(focusables[0])

    press('Escape', {}, drawer)
    await settle(4)
    expect(chatStore.sidebarOpen).toBe(false)
    expect(document.querySelector('[data-chat-sidebar-drawer]')).toBeNull()
    expect(document.activeElement).toBe(toggleBtn)

    chatStore.setSidebarOpen(true)
    await settle(4)
    const backdrop2 = document.querySelector<HTMLElement>('[data-chat-sidebar-backdrop]')!
    backdrop2.click()
    await settle(4)
    expect(chatStore.sidebarOpen).toBe(false)
    expect(document.activeElement).toBe(toggleBtn)
  })
})
