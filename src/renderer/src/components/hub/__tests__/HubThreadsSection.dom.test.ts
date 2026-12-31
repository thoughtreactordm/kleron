// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useHubNewProject } from '@renderer/composables/useHubNewProject'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import type { NeedsYouItem } from '@renderer/composables/useNeedsYou'
import type { StripSpace } from '@renderer/composables/useSpacesStrip'
import type { ChatGroup, ConversationSummary } from '@shared/chatDb'
import type { MissionWithMilestones } from '@shared/missions'
import type { SpaceEntry } from '@shared/spaces'

const mockNeedsYou = ref<NeedsYouItem[]>([])
const mockMissions = ref<MissionWithMilestones[]>([])
const mockMissionDraftMode = ref(false)
const mockEnsureMissionsLoaded = vi.fn()
const mockCancelMissionDraftMode = vi.fn(() => {
  mockMissionDraftMode.value = false
})

const mockHubConversations = ref<ConversationSummary[]>([])
const mockHubChatGroups = ref<ChatGroup[]>([])
const mockHubConvId = ref<string | null>(null)
const mockConversationsNeedingInput = ref<string[]>([])
const mockStartNewChat = vi.fn(() => {
  mockHubConvId.value = null
})
const mockSwitchConversation = vi.fn(async (id: string) => {
  mockHubConvId.value = id
})
const mockSetSidebarOpen = vi.fn()
const mockTogglePin = vi.fn(async () => {})
const mockDeleteConversation = vi.fn(async () => {})
const mockRenameConversation = vi.fn(async () => {})
const mockCreateConversation = vi.fn(async () => 'conv-created')
const mockLoadConversations = vi.fn(async () => {})
const mockLoadGroups = vi.fn(async () => {})
const mockToggleGroupCollapsed = vi.fn(async () => {})
const mockCreateGroup = vi.fn(async () => null)
const mockUpdateGroup = vi.fn(async () => {})
const mockDeleteGroup = vi.fn(async () => {})
const mockReorderGroups = vi.fn(async () => {})
const mockSetConversationGroup = vi.fn(async () => {})

const mockSpaces = ref<StripSpace[]>([])
const mockEntries = ref<SpaceEntry[]>([])
const mockSettings = reactive<Record<string, unknown>>({
  'familiar.enabled': false,
  'hub.showUsageInStrip': false
})

vi.mock('@renderer/composables/useNeedsYou', () => ({
  useNeedsYou: () => mockNeedsYou
}))

vi.mock('@renderer/stores/missions', () => ({
  useMissionsStore: () => ({
    get missions() {
      return mockMissions.value
    },
    get missionDraftMode() {
      return mockMissionDraftMode.value
    },
    ensureLoaded: mockEnsureMissionsLoaded,
    cancelMissionDraftMode: mockCancelMissionDraftMode
  })
}))

vi.mock('@renderer/stores/agentRuns', () => ({
  useAgentRunsStore: () => ({
    byConversationId: () => undefined,
    dropConversation: vi.fn()
  })
}))

vi.mock('@renderer/stores/chat', () => ({
  useChatStore: () => ({
    get sortedHubConversations() {
      return [...mockHubConversations.value].sort(
        (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt
      )
    },
    get hubChatGroups() {
      return mockHubChatGroups.value
    },
    get hubConversationId() {
      return mockHubConvId.value
    },
    get conversationsNeedingInput() {
      return mockConversationsNeedingInput.value
    },
    summaryOf: (id: string) => mockHubConversations.value.find((c) => c.id === id),
    getSessionStatus: () => null,
    startNewChat: mockStartNewChat,
    switchConversation: mockSwitchConversation,
    setSidebarOpen: mockSetSidebarOpen,
    togglePin: mockTogglePin,
    deleteConversation: mockDeleteConversation,
    renameConversation: mockRenameConversation,
    createConversation: mockCreateConversation,
    loadConversations: mockLoadConversations,
    loadGroups: mockLoadGroups,
    toggleGroupCollapsed: mockToggleGroupCollapsed,
    createGroup: mockCreateGroup,
    updateGroup: mockUpdateGroup,
    deleteGroup: mockDeleteGroup,
    reorderGroups: mockReorderGroups,
    setConversationGroup: mockSetConversationGroup
  })
}))

vi.mock('@renderer/stores/settings', () => ({
  useSettingsStore: () => ({
    get: (key: string) => mockSettings[key],
    set: vi.fn(async (key: string, value: unknown) => {
      mockSettings[key] = value
    })
  })
}))

vi.mock('@renderer/composables/useSpacesStrip', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@renderer/composables/useSpacesStrip')>()
  return {
    ...actual,
    useSpacesStrip: () => ({
      spaces: mockSpaces,
      atHub: ref(true),
      currentId: ref('space-a'),
      open: ref(true),
      registry: {
        entries: mockEntries,
        liveId: ref('space-a'),
        open: vi.fn(async () => true),
        rename: vi.fn(),
        reorderPins: vi.fn()
      },
      goHub: vi.fn(),
      enterSpace: vi.fn(async () => true),
      togglePin: vi.fn(),
      suspend: vi.fn(),
      close: vi.fn()
    })
  }
})

import HubThreadsSection from '../HubThreadsSection.vue'
import HubSpacesColumn from '../HubSpacesColumn.vue'
import type { SquadFamiliarStatus, SquadRosterEntry } from '@shared/familiar/squadThread'

const mockRoster = ref<SquadRosterEntry[]>([])
const mockStatuses = ref<SquadFamiliarStatus[]>([])

vi.mock('@renderer/composables/useSquadThreads', () => ({
  useSquadThreads: () => ({
    roster: mockRoster,
    entry: (id: string) => mockRoster.value.find((f) => f.id === id),
    nameOf: (id: string) => mockRoster.value.find((f) => f.id === id)?.name ?? id,
    ensureThread: vi.fn(async (id: string) => `thread-${id}`),
    openThread: vi.fn(),
    openJobChat: vi.fn()
  })
}))

function makeConv(
  over: Partial<ConversationSummary> & { id: string; title: string }
): ConversationSummary {
  return {
    pinned: false,
    agentIcon: 'i-tabler-robot',
    createdAt: 1000,
    updatedAt: 1000,
    messageCount: 2,
    lastMessagePreview: 'Preview text',
    titleManuallySet: false,
    groupId: null,
    origin: null,
    ...over
  }
}

function makeGroup(over: Partial<ChatGroup> & { id: string; name: string }): ChatGroup {
  return {
    iconKind: 'tabler',
    iconValue: 'i-tabler-folder',
    color: 'primary',
    sortOrder: 0,
    collapsed: false,
    createdAt: 1000,
    updatedAt: 1000,
    ...over
  }
}

function makeMission(
  over: Partial<MissionWithMilestones> & { id: string; conversationId: string; title: string }
): MissionWithMilestones {
  return {
    goal: 'Ship feature',
    status: 'active',
    autoResume: true,
    autoTurnCount: 0,
    pauseReason: null,
    createdAt: 1000,
    updatedAt: 1000,
    milestones: [],
    ...over
  }
}

function makeNeedsYouItem(id: string): NeedsYouItem {
  return {
    id,
    spaceId: 'space-a',
    kind: 'permission',
    inlineKind: 'permission',
    label: 'Allow Bash',
    actionText: 'Allow Bash',
    createdAt: 100,
    context: 'Build chat',
    target: { kind: 'conversation', conversationId: 'conv-1', toolName: 'Bash' },
    actions: ['allow', 'deny']
  }
}

describe('HubThreadsSection (WS73-2 Unified Left Strip)', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    useHubNewProject().close()
    useHubSideChat().close()
    mockNeedsYou.value = []
    mockMissions.value = []
    mockMissionDraftMode.value = false
    mockHubConversations.value = []
    mockHubChatGroups.value = []
    mockHubConvId.value = null
    mockConversationsNeedingInput.value = []
    mockSpaces.value = []
    mockEntries.value = []
    mockRoster.value = []
    mockStatuses.value = []
    stubWindowApi({
      spacesList: vi.fn(async () => []),
      chatListConversationSummaries: vi.fn(async () => []),
      chatListGroups: vi.fn(async () => []),
      missionList: vi.fn(async () => []),
      squadStatus: vi.fn(async () => mockStatuses.value),
      squadAsks: vi.fn(async () => []),
      squadListParked: vi.fn(async () => []),
      squadSummary: vi.fn(async () => null),
      squadList: vi.fn(async () => ({ familiars: [], skipped: [] })),
      squadLibraryList: vi.fn(async () => [])
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubNewProject().close()
    useHubSideChat().close()
    document.body.innerHTML = ''
  })

  it('handles New chat, New project, and Needs you quick actions in HubSpacesColumn while keeping SideChat user-controlled', async () => {
    const newProject = useHubNewProject()
    const sideChat = useHubSideChat()
    mockHubConvId.value = 'conv-1'
    mockMissionDraftMode.value = true
    sideChat.openSpace('space-a')

    ;({ wrapper } = mountInApp(HubSpacesColumn, {
      global: {
        stubs: {
          UsageStrip: true,
          SquadActivateModal: true
        }
      }
    }))
    await settle()

    // Needs you is hidden when empty
    expect(wrapper.find('[data-hub-action="needs-you"]').exists()).toBe(false)

    // Clicking New project opens HubNewProject and highlights the row
    const newProjectBtn = wrapper.find('[data-hub-action="new-project"]')
    await newProjectBtn.trigger('click')
    await settle()
    expect(newProject.isOpen.value).toBe(true)
    expect(newProjectBtn.classes()).toContain('bg-elevated/80')

    // Clicking New chat closes HubNewProject, clears Mission draft mode, starts fresh chat,
    // and leaves HubSideChat untouched.
    await wrapper.find('[data-hub-action="new-chat"]').trigger('click')
    await settle()
    expect(newProject.isOpen.value).toBe(false)
    expect(mockCancelMissionDraftMode).toHaveBeenCalledTimes(1)
    expect(mockStartNewChat).toHaveBeenCalledTimes(1)
    expect(sideChat.target.value).toEqual({ kind: 'space', spaceId: 'space-a' })

    // Needs you appears when count > 0 and opens Queue mode in SideChat
    mockNeedsYou.value = [makeNeedsYouItem('req-1'), makeNeedsYouItem('req-2')]
    await settle()

    const needsYouBtn = wrapper.find('[data-hub-action="needs-you"]')
    expect(needsYouBtn.exists()).toBe(true)
    expect(needsYouBtn.find('[data-hub-needs-you-count]').text()).toBe('2')

    await needsYouBtn.trigger('click')
    await settle()
    expect(sideChat.target.value).toEqual({ kind: 'queue', currentKey: null, skippedKeys: [] })
  })

  it('renders non-completed Missions with warning dots and selects mission conversation on click', async () => {
    const newProject = useHubNewProject()
    newProject.open()

    mockMissions.value = [
      makeMission({
        id: 'm-active',
        conversationId: 'conv-m1',
        title: 'Hub 2.0 & docs site',
        status: 'active',
        milestones: [
          {
            id: 'ms-1',
            missionId: 'm-active',
            ordinal: 0,
            title: 'Review copy',
            status: 'needs-you',
            targetKind: 'space',
            spaceId: 'space-a',
            familiarId: null,
            childChatId: null,
            worktreePath: null,
            branchName: null,
            cardId: null,
            settlementStatus: null,
            summary: null,
            error: null,
            createdAt: 100,
            updatedAt: 100
          }
        ]
      }),
      makeMission({
        id: 'm-paused',
        conversationId: 'conv-m2',
        title: 'Nightly release checks',
        status: 'paused'
      }),
      makeMission({
        id: 'm-quiet',
        conversationId: 'conv-m3',
        title: 'Refactor audio DSP',
        status: 'active'
      }),
      makeMission({
        id: 'm-done',
        conversationId: 'conv-m4',
        title: 'Shipped v0.28',
        status: 'completed'
      })
    ]

    ;({ wrapper } = mountInApp(HubThreadsSection))
    await settle()

    expect(wrapper.find('[data-hub-missions-section]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-mission-row="m-active"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-mission-row="m-paused"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-mission-row="m-quiet"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-mission-row="m-done"]').exists()).toBe(false)

    // Warning dots for needs-you milestone & paused status, absent for quiet active mission
    expect(wrapper.find('[data-hub-mission-warning="m-active"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-mission-warning="m-paused"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-mission-warning="m-quiet"]').exists()).toBe(false)

    // Clicking a mission closes HubNewProject and selects its Hub conversation
    await wrapper.find('[data-hub-mission-row="m-active"]').trigger('click')
    await settle()
    expect(newProject.isOpen.value).toBe(false)
    expect(mockSwitchConversation).toHaveBeenCalledWith('conv-m1')
  })

  it('renders Hub chat groups, caps ungrouped chats at 5 with Show more, filters via query prop, and selects chats', async () => {
    const newProject = useHubNewProject()
    newProject.open()

    mockHubChatGroups.value = [
      makeGroup({ id: 'grp-1', name: 'Release Prep', collapsed: false }),
      makeGroup({ id: 'grp-2', name: 'Research', collapsed: true })
    ]
    mockHubConversations.value = [
      makeConv({ id: 'c-grp-1', title: 'Changelog draft', groupId: 'grp-1', updatedAt: 900 }),
      makeConv({ id: 'c-grp-2', title: 'Audio shader notes', groupId: 'grp-2', updatedAt: 850 }),
      makeConv({ id: 'c-u1', title: 'Pinned architecture', pinned: true, updatedAt: 100 }),
      makeConv({ id: 'c-u2', title: 'Recent chat 2', updatedAt: 700 }),
      makeConv({ id: 'c-u3', title: 'Recent chat 3', updatedAt: 600 }),
      makeConv({ id: 'c-u4', title: 'Recent chat 4', updatedAt: 500 }),
      makeConv({ id: 'c-u5', title: 'Recent chat 5', updatedAt: 400 }),
      makeConv({ id: 'c-u6', title: 'Older shader experiment', updatedAt: 300 })
    ]

    const threadsProps = reactive({ query: '' })
    ;({ wrapper } = mountInApp(HubThreadsSection, { props: threadsProps }))
    await settle()

    // Duplicate local search controls are gone (driven by universal sidebar search)
    expect(wrapper.find('[data-hub-chats-search-toggle]').exists()).toBe(false)
    expect(wrapper.find('[data-hub-chats-search]').exists()).toBe(false)

    // Group 1 expanded, Group 2 collapsed
    expect(wrapper.find('[data-hub-chat-group="grp-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-chat-row="c-grp-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-chat-row="c-grp-2"]').exists()).toBe(false)

    // Ungrouped capped at 5 initially with Show 1 more button
    expect(wrapper.find('[data-hub-chat-row="c-u1"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-chat-row="c-u5"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-chat-row="c-u6"]').exists()).toBe(false)

    const showMore = wrapper.find('[data-hub-chats-show-more]')
    expect(showMore.exists()).toBe(true)
    expect(showMore.text()).toContain('Show 1 more')
    await showMore.trigger('click')
    await settle()
    expect(wrapper.find('[data-hub-chat-row="c-u6"]').exists()).toBe(true)

    await wrapper.find('[data-hub-chats-show-less]').trigger('click')
    await settle()
    expect(wrapper.find('[data-hub-chat-row="c-u6"]').exists()).toBe(false)

    // Passing query prop filters across collapsed groups + beyond ungrouped cap
    threadsProps.query = 'shader'
    await settle()

    expect(wrapper.find('[data-hub-chat-row="c-grp-2"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-chat-row="c-u6"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-chat-row="c-u2"]').exists()).toBe(false)

    // Selecting a chat closes HubNewProject and calls switchConversation
    await wrapper.find('[data-hub-chat-row="c-u6"]').trigger('click')
    await settle()
    expect(newProject.isOpen.value).toBe(false)
    expect(mockSwitchConversation).toHaveBeenCalledWith('c-u6')

    // Hides cleanly when query matches zero missions and zero chats
    threadsProps.query = 'zzzz-no-match'
    await settle()
    expect(wrapper.find('[data-hub-threads-section]').exists()).toBe(false)
  })
})

describe('HubSpacesColumn flattened layout (WS73-2)', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    useHubNewProject().close()
    useHubSideChat().close()
    mockNeedsYou.value = []
    mockMissions.value = []
    mockHubConversations.value = []
    mockHubChatGroups.value = []
    mockHubConvId.value = null
    mockSettings['familiar.enabled'] = false
    mockSettings['hub.showUsageInStrip'] = false

    const now = Date.now()
    mockEntries.value = [
      {
        id: 'space-a',
        kind: 'project',
        name: 'kleron',
        location: { type: 'local', path: '/repos/kleron' },
        pinned: false,
        lastOpened: new Date(now - 60_000).toISOString()
      },
      {
        id: 'space-b',
        kind: 'project',
        name: 'oscine',
        location: { type: 'local', path: '/repos/oscine' },
        pinned: false,
        lastOpened: new Date(now - 120_000).toISOString()
      },
      {
        id: 'space-old',
        kind: 'project',
        name: 'legacy-tool',
        location: { type: 'local', path: '/repos/legacy-tool' },
        pinned: false,
        lastOpened: new Date(now - 86_400_000 * 3).toISOString()
      }
    ]
    mockSpaces.value = [
      {
        id: 'space-a',
        name: 'kleron',
        location: 'Local',
        branch: 'ws73/integration',
        pinned: false,
        live: true,
        suspended: false,
        familiarsSkip: null,
        openedAt: now - 60_000,
        lastOpened: now - 60_000,
        attention: [
          {
            kind: 'permission',
            label: 'Allow vitest run',
            createdAt: now - 10_000,
            conversationId: 'conv-test'
          }
        ],
        agents: [],
        devServers: [],
        board: null,
        path: '/repos/kleron'
      },
      {
        id: 'space-b',
        name: 'oscine',
        location: 'Local',
        branch: 'main',
        pinned: false,
        live: true,
        suspended: false,
        familiarsSkip: null,
        openedAt: now - 120_000,
        lastOpened: now - 120_000,
        attention: [],
        agents: [],
        devServers: [],
        board: null,
        path: '/repos/oscine'
      },
      {
        id: 'space-old',
        name: 'legacy-tool',
        location: 'Local',
        branch: null,
        pinned: false,
        live: false,
        suspended: false,
        familiarsSkip: null,
        openedAt: 0,
        lastOpened: now - 86_400_000 * 3,
        attention: [],
        agents: [],
        devServers: [],
        board: null,
        path: '/repos/legacy-tool'
      }
    ]
    stubWindowApi({
      spacesList: vi.fn(async () => mockEntries.value),
      chatListConversationSummaries: vi.fn(async () => []),
      chatListGroups: vi.fn(async () => []),
      missionList: vi.fn(async () => [])
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubNewProject().close()
    useHubSideChat().close()
    document.body.innerHTML = ''
  })

  it('keeps the column borderless, orders Spaces before Chats before Familiars, and collapses inactive spaces without a duplicate filter', async () => {
    const sideChat = useHubSideChat()
    ;({ wrapper } = mountInApp(HubSpacesColumn, {
      global: {
        stubs: {
          UsageStrip: true,
          SquadActivateModal: true
        }
      }
    }))
    await settle()

    const nav = wrapper.find('[data-hub-spaces-column]')
    expect(nav.classes()).not.toContain('hub-strip-scrim')

    // Spaces -> Chats -> Familiars DOM order inside the unified scrollable area
    const spacesSection = wrapper.find('[data-hub-spaces-section]')
    const threadsSection = wrapper.find('[data-hub-threads-section]')
    const familiarsSection = wrapper.find('[data-hub-familiars-section]')
    expect(spacesSection.exists()).toBe(true)
    expect(threadsSection.exists()).toBe(true)
    expect(familiarsSection.exists()).toBe(true)
    expect(
      spacesSection.element.compareDocumentPosition(threadsSection.element) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      threadsSection.element.compareDocumentPosition(familiarsSection.element) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    const kleronRow = wrapper.find('[data-live-space-card="space-a"]')
    const oscineRow = wrapper.find('[data-live-space-card="space-b"]')
    expect(kleronRow.exists()).toBe(true)
    expect(oscineRow.exists()).toBe(true)
    expect(kleronRow.classes()).toContain('fx-card')
    expect(threadsSection.classes()).toEqual(
      expect.arrayContaining(['fx-card', 'bg-default', 'ring', 'ring-default'])
    )
    const vaultTrigger = wrapper.find('[data-hub-vault-trigger]')
    expect(vaultTrigger.exists()).toBe(true)
    expect(vaultTrigger.classes()).toEqual(
      expect.arrayContaining(['fx-card', 'bg-default', 'ring', 'ring-default'])
    )

    // Contextual subline only when waiting/running/ready; no "Local", "LAST", "Idle", or branch noise
    expect(kleronRow.find('[data-space-subline="space-a"]').text()).toBe('Allow vitest run')
    expect(kleronRow.text()).not.toContain('Local')
    expect(kleronRow.text()).not.toContain('ws73/integration')
    expect(kleronRow.text()).not.toContain('Last')
    expect(oscineRow.find('[data-space-subline="space-b"]').exists()).toBe(false)
    expect(oscineRow.text()).not.toContain('Idle')

    // Clicking live space opens HubSideChat; clicking enter button emits enter
    await kleronRow.trigger('click')
    await settle()
    expect(sideChat.target.value).toEqual({
      kind: 'space',
      spaceId: 'space-a',
      conversationId: null
    })

    await wrapper.find('[data-live-space-enter="space-a"]').trigger('click')
    await settle()
    const colComp = wrapper.findComponent(HubSpacesColumn)
    expect(colComp.emitted('enter')).toEqual([['space-a']])

    // Inactive spaces sit inside the unified fx-card surface, start collapsed, and have NO separate filter input
    const spacesListCard = wrapper.find('[data-hub-spaces-list-card]')
    expect(spacesListCard.exists()).toBe(true)
    expect(spacesListCard.classes()).toEqual(
      expect.arrayContaining(['fx-card', 'bg-default', 'ring', 'ring-default'])
    )
    const inactiveToggle = wrapper.find('[data-hub-inactive-toggle]')
    expect(inactiveToggle.exists()).toBe(true)
    expect(inactiveToggle.text()).toContain('Inactive · 1')
    expect(wrapper.find('[data-hub-inactive-filter]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('legacy-tool')

    await inactiveToggle.trigger('click')
    await settle()
    expect(wrapper.find('[data-hub-inactive-filter]').exists()).toBe(false)
    expect(wrapper.text()).toContain('legacy-tool')
  })

  it('filters live/pinned/inactive spaces, missions, chats, and familiars from one top universal fuzzy search bar', async () => {
    const now = Date.now()
    mockSettings['familiar.enabled'] = true
    mockEntries.value.push({
      id: 'space-pinned',
      kind: 'project',
      name: 'synth-kit',
      location: { type: 'local', path: '/repos/synth-kit' },
      pinned: true,
      lastOpened: new Date(now - 3600_000).toISOString()
    })
    mockSpaces.value.push({
      id: 'space-pinned',
      name: 'synth-kit',
      location: 'Local',
      branch: null,
      pinned: true,
      live: false,
      suspended: false,
      familiarsSkip: null,
      openedAt: 0,
      lastOpened: now - 3600_000,
      attention: [],
      agents: [],
      devServers: [],
      board: null,
      path: '/repos/synth-kit'
    })
    mockMissions.value = [
      makeMission({
        id: 'm-1',
        conversationId: 'conv-m1',
        title: 'Docs migration',
        goal: 'Move wiki to markdown'
      })
    ]
    mockHubChatGroups.value = [makeGroup({ id: 'grp-1', name: 'Shaders', collapsed: true })]
    mockHubConversations.value = [
      makeConv({ id: 'c-1', title: 'Bloom pass tuning', groupId: 'grp-1', updatedAt: 900 }),
      makeConv({ id: 'c-2', title: 'Release notes', updatedAt: 800 })
    ]
    mockRoster.value = [
      {
        id: 'vivi',
        name: 'Vivi',
        avatar: { species: 'cat', color: 'slate' },
        outcome: 'Keep documentation crisp',
        on: true,
        agent: null
      }
    ]
    stubWindowApi({
      spacesList: vi.fn(async () => mockEntries.value),
      chatListConversationSummaries: vi.fn(async () => mockHubConversations.value),
      chatListGroups: vi.fn(async () => mockHubChatGroups.value),
      missionList: vi.fn(async () => mockMissions.value),
      squadStatus: vi.fn(async () => []),
      squadAsks: vi.fn(async () => []),
      squadListParked: vi.fn(async () => []),
      squadSummary: vi.fn(async () => null),
      squadList: vi.fn(async () => ({ familiars: [], skipped: [] })),
      squadLibraryList: vi.fn(async () => [])
    })

    ;({ wrapper } = mountInApp(HubSpacesColumn, {
      global: {
        stubs: {
          FamiliarAvatar: true,
          UsageStrip: true,
          SquadActivateModal: true
        }
      }
    }))
    await settle(4)

    const searchInput = wrapper.find('input[data-hub-sidebar-search]')
    expect(searchInput.exists()).toBe(true)

    // Matches live space by branch
    await searchInput.setValue('ws73')
    await settle()
    expect(wrapper.find('[data-live-space-card="space-a"]').exists()).toBe(true)
    expect(wrapper.find('[data-live-space-card="space-b"]').exists()).toBe(false)
    expect(wrapper.find('[data-hub-threads-section]').exists()).toBe(false)
    expect(wrapper.find('[data-hub-familiars-section]').exists()).toBe(false)

    // Matches inactive space and auto-expands Inactive without manual toggle
    await searchInput.setValue('legacy')
    await settle()
    expect(wrapper.text()).toContain('legacy-tool')
    expect(wrapper.find('[data-live-space-card="space-a"]').exists()).toBe(false)

    // Matches pinned space
    await searchInput.setValue('synth')
    await settle()
    expect(wrapper.find('[data-hub-pinned-spaces]').text()).toContain('synth-kit')

    // Matches mission by goal + familiar by outcome simultaneously
    await searchInput.setValue('doc')
    await settle()
    expect(wrapper.find('[data-hub-mission-row="m-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-familiar-row="vivi"]').exists()).toBe(true)

    // Matches chat inside collapsed group
    await searchInput.setValue('bloom')
    await settle()
    expect(wrapper.find('[data-hub-chat-row="c-1"]').exists()).toBe(true)
    expect(wrapper.find('[data-hub-chat-row="c-2"]').exists()).toBe(false)

    // Shows unified empty search message when nothing matches
    await searchInput.setValue('nonexistent-xyz-999')
    await settle()
    const emptyMsg = wrapper.find('[data-hub-sidebar-empty-search]')
    expect(emptyMsg.exists()).toBe(true)
    expect(emptyMsg.text()).toContain('No matches for “nonexistent-xyz-999”')

    // Escape clears search and restores everything
    await searchInput.trigger('keydown.escape')
    await settle()
    expect(wrapper.find('[data-hub-sidebar-empty-search]').exists()).toBe(false)
    expect(wrapper.find('[data-live-space-card="space-a"]').exists()).toBe(true)
    expect(wrapper.find('[data-familiar-row="vivi"]').exists()).toBe(true)
  })
})
