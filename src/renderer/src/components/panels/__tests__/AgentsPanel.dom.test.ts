import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, reactive, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import type { AgentRun, ConversationRunGroup } from '@shared/agents/run'
import type { ChatGroup, ConversationSummary } from '@shared/chatDb'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const needsInputGroups = ref<ConversationRunGroup[]>([])
const runningGroups = ref<ConversationRunGroup[]>([])
const idleGroups = ref<ConversationRunGroup[]>([])
const historyGroups = ref<ConversationRunGroup[]>([])
const conversationGroups = computed(() => [
  ...needsInputGroups.value,
  ...runningGroups.value,
  ...idleGroups.value,
  ...historyGroups.value
])

const conversations = ref<ConversationSummary[]>([])
const chatGroups = ref<ChatGroup[]>([])
const conversationsNeedingInput = ref<string[]>([])

const setConversationGroup = vi.fn(async (convId: string, groupId: string | null) => {
  conversations.value = conversations.value.map((c) => (c.id === convId ? { ...c, groupId } : c))
})
const reorderGroups = vi.fn(async (orderedIds: string[]) => {
  const byId = new Map(chatGroups.value.map((g) => [g.id, g]))
  chatGroups.value = orderedIds
    .map((id, i) => {
      const g = byId.get(id)
      return g ? { ...g, sortOrder: i } : null
    })
    .filter((g): g is ChatGroup => g !== null)
})
const toggleGroupCollapsed = vi.fn(async (groupId: string) => {
  chatGroups.value = chatGroups.value.map((g) =>
    g.id === groupId ? { ...g, collapsed: !g.collapsed } : g
  )
})
const createGroup = vi.fn(async () => null)
const updateGroup = vi.fn(async () => null)
const deleteGroup = vi.fn(async () => {})
const createConversation = vi.fn(async () => 'conv-new')
const renameConversation = vi.fn(async (convId: string, title: string) => {
  conversations.value = conversations.value.map((c) =>
    c.id === convId ? { ...c, title, titleManuallySet: true } : c
  )
})

const openConversationInGroup = vi.fn(async () => 'chat-panel')
const openChatGroup = vi.fn(async () => [])
const showConversationPanel = vi.fn(async () => {})

const settingsValues = ref<Record<string, unknown>>({
  'chat.allowMultipleChats': true,
  'agents.showBackgroundTasks': false,
  'agents.tableColumns': {}
})

const mockAgentRunsStore = reactive({
  runs: [] as AgentRun[],
  conversationGroups,
  needsInputGroups,
  runningGroups,
  idleGroups,
  historyGroups,
  deleteConversationRuns: vi.fn(),
  clearHistory: vi.fn()
})

vi.mock('@renderer/stores/agentRuns', () => ({
  useAgentRunsStore: () => mockAgentRunsStore
}))

vi.mock('@renderer/stores/chat', () => ({
  useChatStore: () => ({
    get conversations() {
      return conversations.value
    },
    get chatGroups() {
      return chatGroups.value
    },
    get conversationsNeedingInput() {
      return conversationsNeedingInput.value
    },
    summaryOf: (id: string) => conversations.value.find((c) => c.id === id),
    isHydratingFor: () => false,
    setConversationGroup,
    reorderGroups,
    toggleGroupCollapsed,
    createGroup,
    updateGroup,
    deleteGroup,
    createConversation,
    renameConversation
  })
}))

vi.mock('@renderer/stores/layout', () => ({
  useLayoutStore: () => ({
    openConversationInGroup,
    openChatGroup,
    showConversationPanel
  })
}))

vi.mock('@renderer/stores/settings', () => ({
  useSettingsStore: () => ({
    get: (key: string) => settingsValues.value[key],
    set: (key: string, val: unknown) => {
      settingsValues.value = { ...settingsValues.value, [key]: val }
    }
  })
}))

vi.mock('@renderer/stores/backgroundTasks', () => ({
  useBackgroundTasksStore: () => ({
    loadPersistedCounts: vi.fn(async () => {}),
    detachedSubagents: () => [],
    tasksForConversation: () => [],
    persistedCountFor: () => 0,
    isLoadedFor: () => true,
    subagentTask: () => undefined,
    subagentSteps: () => []
  })
}))

vi.mock('@renderer/stores/worktrees', () => ({
  useWorktreesStore: () => ({
    byConversationId: () => []
  })
}))

// Import components after mocks are registered.
import AgentsPanel from '../AgentsPanel.vue'
import AgentRunTable from '@renderer/components/agents/AgentRunTable.vue'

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
    agentIcon: 'claude',
    messageCount: 1,
    lastMessagePreview: null,
    titleManuallySet: false,
    origin: null,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    pinned: false,
    groupId: null,
    ...overrides
  }
}

function makeRunGroup(
  overrides: Partial<ConversationRunGroup> & { conversationId: string; title: string }
): ConversationRunGroup {
  return {
    status: 'done',
    agentLabel: 'Claude',
    agentIcon: 'claude',
    models: ['claude-sonnet'],
    costUsd: 0,
    startedAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:05:00.000Z',
    runs: [],
    ...overrides
  }
}

function makeDragEvent(type: string): Event {
  const evt = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(evt, 'dataTransfer', {
    value: {
      effectAllowed: 'move',
      dropEffect: 'move',
      setData: vi.fn(),
      getData: vi.fn(() => '')
    }
  })
  return evt
}

let wrapper: VueWrapper | null = null

beforeEach(() => {
  stubWindowApi()
  mockAgentRunsStore.runs = []
  needsInputGroups.value = []
  runningGroups.value = []
  idleGroups.value = []
  historyGroups.value = []
  conversations.value = []
  chatGroups.value = []
  conversationsNeedingInput.value = []
  settingsValues.value = {
    'chat.allowMultipleChats': true,
    'agents.showBackgroundTasks': false,
    'agents.tableColumns': {}
  }
  vi.clearAllMocks()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('AgentsPanel 3.0', () => {
  it('renders + Group button beside search and orders Needs input -> Groups -> Ungrouped with pin sorting', async () => {
    const gAuth = makeGroup({ id: 'grp-auth', name: 'Auth', sortOrder: 0, collapsed: false })
    chatGroups.value = [gAuth]

    conversations.value = [
      makeConv({ id: 'c-blocked', title: 'Blocked Auth', groupId: 'grp-auth' }),
      makeConv({ id: 'c-grp-old', title: 'Auth Older', groupId: 'grp-auth', pinned: true }),
      makeConv({ id: 'c-grp-new', title: 'Auth Newer', groupId: 'grp-auth', pinned: false }),
      makeConv({ id: 'c-ung-pin', title: 'Ungrouped Pinned', groupId: null, pinned: true }),
      makeConv({ id: 'c-ung-new', title: 'Ungrouped Newer', groupId: null, pinned: false })
    ]
    conversationsNeedingInput.value = ['c-blocked']

    needsInputGroups.value = [
      makeRunGroup({ conversationId: 'c-blocked', title: 'Blocked Auth', status: 'running' })
    ]
    runningGroups.value = [
      makeRunGroup({
        conversationId: 'c-grp-new',
        title: 'Auth Newer',
        status: 'running',
        updatedAt: '2026-12-15T12:00:00.000Z'
      }),
      makeRunGroup({
        conversationId: 'c-grp-old',
        title: 'Auth Older',
        status: 'running',
        updatedAt: '2026-12-15T11:00:00.000Z'
      }),
      makeRunGroup({
        conversationId: 'c-ung-new',
        title: 'Ungrouped Newer',
        status: 'running',
        updatedAt: '2026-12-15T12:00:00.000Z'
      }),
      makeRunGroup({
        conversationId: 'c-ung-pin',
        title: 'Ungrouped Pinned',
        status: 'running',
        updatedAt: '2026-12-15T11:00:00.000Z'
      })
    ]

    ;({ wrapper } = mountInApp(AgentsPanel))
    await settle()

    const newGroupBtn = wrapper.find('[data-agents-new-group]')
    expect(newGroupBtn.exists()).toBe(true)
    expect(newGroupBtn.attributes('aria-label')).toBe('New group')

    const sectionKeys = wrapper
      .findAll('[data-agents-section]')
      .map((el) => el.attributes('data-agents-section'))
    expect(sectionKeys).toEqual(['needs-input', 'groups', 'ungrouped'])

    const needsInputSection = wrapper.find('[data-agents-section="needs-input"]')
    const needsInputRows = needsInputSection.findAll('[data-agent-run-row]')
    expect(needsInputRows.map((r) => r.attributes('data-conversation-id'))).toEqual(['c-blocked'])
    const pill = needsInputSection.find('[data-chat-group-pill]')
    expect(pill.exists()).toBe(true)
    expect(pill.text()).toContain('Auth')

    const groupBody = wrapper.find('[data-agents-group-body][data-chat-group-id="grp-auth"]')
    const groupRowIds = groupBody
      .findAll('[data-agent-run-row]')
      .map((r) => r.attributes('data-conversation-id'))
    expect(groupRowIds).toEqual(['c-grp-old', 'c-grp-new'])

    const ungroupedSection = wrapper.find('[data-agents-section="ungrouped"]')
    const ungroupedRowIds = ungroupedSection
      .findAll('[data-agent-run-row]')
      .map((r) => r.attributes('data-conversation-id'))
    expect(ungroupedRowIds).toEqual(['c-ung-pin', 'c-ung-new'])
  })

  it('keeps collapsed groups collapsed and displays live pulsing N running pill on header', async () => {
    chatGroups.value = [makeGroup({ id: 'grp-col', name: 'Backend', collapsed: true })]
    conversations.value = [
      makeConv({ id: 'c-1', title: 'Run 1', groupId: 'grp-col' }),
      makeConv({ id: 'c-2', title: 'Run 2', groupId: 'grp-col' })
    ]
    runningGroups.value = [
      makeRunGroup({ conversationId: 'c-1', title: 'Run 1', status: 'running' }),
      makeRunGroup({ conversationId: 'c-2', title: 'Run 2', status: 'running' })
    ]

    ;({ wrapper } = mountInApp(AgentsPanel))
    await settle()

    expect(wrapper.find('[data-agents-group-body][data-chat-group-id="grp-col"]').exists()).toBe(
      false
    )
    expect(wrapper.findAll('[data-agent-run-row]')).toHaveLength(0)

    const runningPill = wrapper.find('[data-chat-group-running-pill]')
    expect(runningPill.exists()).toBe(true)
    expect(runningPill.text()).toContain('2 running')
    expect(runningPill.classes()).toContain('animate-pulse')
  })

  it('finds an empty group by its name', async () => {
    chatGroups.value = [makeGroup({ id: 'grp-empty', name: 'Backend' })]
    ;({ wrapper } = mountInApp(AgentsPanel))
    await settle()

    await wrapper.find('input').setValue('backend')
    await settle()

    expect(wrapper.find('[data-chat-group-id="grp-empty"]').exists()).toBe(true)
  })

  it('invokes openConversationInGroup for grouped chats and showConversationPanel for ungrouped', async () => {
    chatGroups.value = [makeGroup({ id: 'grp-1', name: 'UI', collapsed: false })]
    conversations.value = [
      makeConv({ id: 'c-grouped', title: 'Grouped Chat', groupId: 'grp-1' }),
      makeConv({ id: 'c-free', title: 'Free Chat', groupId: null })
    ]
    runningGroups.value = [
      makeRunGroup({ conversationId: 'c-grouped', title: 'Grouped Chat', status: 'running' }),
      makeRunGroup({ conversationId: 'c-free', title: 'Free Chat', status: 'running' })
    ]

    ;({ wrapper } = mountInApp(AgentsPanel))
    await settle()

    const groupedBtn = wrapper.find('[data-agent-run-row][data-conversation-id="c-grouped"] button')
    await groupedBtn.trigger('click')
    expect(openConversationInGroup).toHaveBeenCalledWith('c-grouped', 'grp-1')
    expect(showConversationPanel).not.toHaveBeenCalled()

    const freeBtn = wrapper.find('[data-agent-run-row][data-conversation-id="c-free"] button')
    await freeBtn.trigger('click')
    expect(showConversationPanel).toHaveBeenCalledWith('c-free')
  })

  it('assigns chats via drag onto group header/body, clears groupId on Ungrouped drop, and reorders groups', async () => {
    chatGroups.value = [
      makeGroup({ id: 'grp-a', name: 'Alpha', sortOrder: 0, collapsed: false }),
      makeGroup({ id: 'grp-b', name: 'Beta', sortOrder: 1, collapsed: false })
    ]
    conversations.value = [
      makeConv({ id: 'c-ung', title: 'Ungrouped', groupId: null }),
      makeConv({ id: 'c-in-a', title: 'In Alpha', groupId: 'grp-a' })
    ]
    runningGroups.value = [
      makeRunGroup({ conversationId: 'c-ung', title: 'Ungrouped', status: 'running' }),
      makeRunGroup({ conversationId: 'c-in-a', title: 'In Alpha', status: 'running' })
    ]

    ;({ wrapper } = mountInApp(AgentsPanel))
    await settle()

    const ungroupedRow = wrapper.find('[data-agent-run-row][data-conversation-id="c-ung"]')
    const headerA = wrapper.find('[data-chat-group-header][data-chat-group-id="grp-a"]')
    ungroupedRow.element.dispatchEvent(makeDragEvent('dragstart'))
    headerA.element.dispatchEvent(makeDragEvent('dragover'))
    headerA.element.dispatchEvent(makeDragEvent('drop'))
    await settle()
    expect(setConversationGroup).toHaveBeenCalledWith('c-ung', 'grp-a')

    setConversationGroup.mockClear()
    const rowAfterMove = wrapper.find('[data-agent-run-row][data-conversation-id="c-ung"]')
    const bodyB = wrapper.find('[data-agents-group-body][data-chat-group-id="grp-b"]')
    rowAfterMove.element.dispatchEvent(makeDragEvent('dragstart'))
    bodyB.element.dispatchEvent(makeDragEvent('dragover'))
    bodyB.element.dispatchEvent(makeDragEvent('drop'))
    await settle()
    expect(setConversationGroup).toHaveBeenCalledWith('c-ung', 'grp-b')

    setConversationGroup.mockClear()
    const groupedRow = wrapper.find('[data-agent-run-row][data-conversation-id="c-in-a"]')
    groupedRow.element.dispatchEvent(makeDragEvent('dragstart'))
    await settle()
    const ungroupedZone = wrapper.find('[data-agents-section="ungrouped"]')
    expect(ungroupedZone.exists()).toBe(true)
    ungroupedZone.element.dispatchEvent(makeDragEvent('dragover'))
    ungroupedZone.element.dispatchEvent(makeDragEvent('drop'))
    await settle()
    expect(setConversationGroup).toHaveBeenCalledWith('c-in-a', null)

    // 4. Drag grp-b header before grp-a header to reorder groups
    const headerB = wrapper.find('[data-chat-group-header][data-chat-group-id="grp-b"]')
    const headerA2 = wrapper.find('[data-chat-group-header][data-chat-group-id="grp-a"]')
    headerB.element.dispatchEvent(makeDragEvent('dragstart'))
    headerA2.element.dispatchEvent(makeDragEvent('dragover'))
    headerA2.element.dispatchEvent(makeDragEvent('drop'))
    await settle()
    expect(reorderGroups).toHaveBeenCalledWith(['grp-b', 'grp-a'], 'space')
  })

  it('renames a chat inline from the row action menu via renameConversation', async () => {
    conversations.value = [makeConv({ id: 'c-ren', title: 'Old title', groupId: null })]
    runningGroups.value = [
      makeRunGroup({ conversationId: 'c-ren', title: 'Old title', status: 'running' })
    ]

    ;({ wrapper } = mountInApp(AgentsPanel))
    await settle()

    const menuTrigger = wrapper.find('button[aria-label="Run actions"]')
    await menuTrigger.trigger('click')
    await settle()
    const renameItem = Array.from(document.body.querySelectorAll('[role="menuitem"]')).find((el) =>
      el.textContent?.includes('Rename')
    ) as HTMLElement | undefined
    expect(renameItem).toBeDefined()
    renameItem!.click()
    await settle()

    const input = wrapper.find('input[data-agent-run-rename-input]')
    expect(input.exists()).toBe(true)
    await input.setValue('My custom chat')
    await input.trigger('keydown.enter')
    await settle()

    expect(renameConversation).toHaveBeenCalledWith('c-ren', 'My custom chat')
  })

  it('opens the chat options menu on right-click and supports Rename from the context menu', async () => {
    chatGroups.value = [makeGroup({ id: 'grp-1', name: 'UI', collapsed: false })]
    conversations.value = [makeConv({ id: 'c-ctx', title: 'Context Chat', groupId: null })]
    runningGroups.value = [
      makeRunGroup({ conversationId: 'c-ctx', title: 'Context Chat', status: 'running' })
    ]

    ;({ wrapper } = mountInApp(AgentsPanel))
    await settle()

    const row = wrapper.find('[data-agent-run-row][data-conversation-id="c-ctx"]')
    await row.trigger('contextmenu')
    await settle()

    const items = Array.from(document.body.querySelectorAll('[role="menuitem"]'))
    const labels = items.map((el) => el.textContent?.trim() ?? '')
    expect(labels.some((l) => l.includes('Open chat'))).toBe(true)
    expect(labels.some((l) => l.includes('Rename'))).toBe(true)
    expect(labels.some((l) => l.includes('Move to group'))).toBe(true)

    const renameItem = items.find((el) => el.textContent?.includes('Rename')) as
      HTMLElement | undefined
    expect(renameItem).toBeDefined()
    renameItem!.click()
    await settle()

    const input = wrapper.find('input[data-agent-run-rename-input]')
    expect(input.exists()).toBe(true)
    await input.setValue('Renamed via right click')
    await input.trigger('keydown.enter')
    await settle()

    expect(renameConversation).toHaveBeenCalledWith('c-ctx', 'Renamed via right click')
  })
})

describe('AgentRunTable grouped table', () => {
  it('renders collapsible ChatGroupHeader and Ungrouped rows, preserves 6-stat strip, and calls openConversationInGroup', async () => {
    chatGroups.value = [
      makeGroup({ id: 'grp-emoji', name: 'Launch', iconKind: 'emoji', iconValue: '🚀' }),
      makeGroup({
        id: 'grp-icon',
        name: 'Auth',
        iconKind: 'tabler',
        iconValue: 'i-tabler-shield'
      })
    ]
    conversations.value = [
      makeConv({ id: 'c-1', title: 'Launch task', groupId: 'grp-emoji' }),
      makeConv({ id: 'c-2', title: 'Auth task', groupId: 'grp-icon' }),
      makeConv({ id: 'c-3', title: 'Solo task', groupId: null })
    ]
    runningGroups.value = [
      makeRunGroup({ conversationId: 'c-1', title: 'Launch task', status: 'running' }),
      makeRunGroup({ conversationId: 'c-2', title: 'Auth task', status: 'running' }),
      makeRunGroup({ conversationId: 'c-3', title: 'Solo task', status: 'running' })
    ]

    ;({ wrapper } = mountInApp(AgentRunTable, {
      props: { relativeNow: Date.now() }
    }))
    await settle()

    expect(wrapper.findAll('dl > div')).toHaveLength(6)

    const headers = wrapper.findAll('th')
    expect(headers.find((h) => h.text().trim() === 'Group')).toBeUndefined()

    const groupHeaders = wrapper.findAll('[data-chat-group-header]')
    expect(groupHeaders).toHaveLength(2)
    expect(groupHeaders[0].text()).toContain('🚀')
    expect(groupHeaders[0].text()).toContain('Launch')
    expect(groupHeaders[1].text()).toContain('Auth')
    expect(wrapper.find('[data-agents-ungrouped-header]').text()).toContain('Ungrouped')

    expect(wrapper.find('[data-agents-group-filter]').exists()).toBe(true)

    const launchRow = wrapper.find('[data-agent-run-row][data-conversation-id="c-1"]')
    expect(launchRow.exists()).toBe(true)
    await launchRow.trigger('click')
    expect(openConversationInGroup).toHaveBeenCalledWith('c-1', 'grp-emoji')

    const soloRow = wrapper.find('[data-agent-run-row][data-conversation-id="c-3"]')
    expect(soloRow.exists()).toBe(true)
    await soloRow.trigger('click')
    expect(showConversationPanel).toHaveBeenCalledWith('c-3')
  })

  it('collapses and expands chat groups via toggleGroupCollapsed and Ungrouped locally', async () => {
    chatGroups.value = [
      makeGroup({ id: 'grp-open', name: 'Open Group', collapsed: false }),
      makeGroup({ id: 'grp-shut', name: 'Shut Group', collapsed: true })
    ]
    conversations.value = [
      makeConv({ id: 'c-open', title: 'Visible task', groupId: 'grp-open' }),
      makeConv({ id: 'c-shut', title: 'Hidden task', groupId: 'grp-shut' }),
      makeConv({ id: 'c-solo', title: 'Solo task', groupId: null })
    ]
    runningGroups.value = [
      makeRunGroup({ conversationId: 'c-open', title: 'Visible task', status: 'running' }),
      makeRunGroup({ conversationId: 'c-shut', title: 'Hidden task', status: 'running' }),
      makeRunGroup({ conversationId: 'c-solo', title: 'Solo task', status: 'running' })
    ]

    ;({ wrapper } = mountInApp(AgentRunTable, {
      props: { relativeNow: Date.now() }
    }))
    await settle()

    expect(wrapper.find('[data-agent-run-row][data-conversation-id="c-open"]').exists()).toBe(true)
    expect(wrapper.find('[data-agent-run-row][data-conversation-id="c-shut"]').exists()).toBe(false)
    const shutHeader = wrapper.find('[data-chat-group-header][data-chat-group-id="grp-shut"]')
    expect(shutHeader.attributes('data-chat-group-collapsed')).toBe('true')
    expect(shutHeader.find('[data-chat-group-running-pill]').text()).toContain('1 running')

    const openToggle = wrapper.find(
      '[data-chat-group-header][data-chat-group-id="grp-open"] [data-chat-group-toggle]'
    )
    // A real click can swap the icon before the row's own handler runs, which then takes it for
    // a row click, so chevron clicks must not reach the row.
    const reachedRow = vi.fn()
    wrapper.element.addEventListener('click', reachedRow)
    await openToggle.trigger('click')
    expect(toggleGroupCollapsed).toHaveBeenCalledWith('grp-open', 'space')

    expect(wrapper.find('[data-agent-run-row][data-conversation-id="c-solo"]').exists()).toBe(true)
    const ungroupedToggle = wrapper.find('[data-agents-ungrouped-header] [data-chat-group-toggle]')
    await ungroupedToggle.trigger('click')
    expect(reachedRow).not.toHaveBeenCalled()
    await settle()
    expect(wrapper.find('[data-agent-run-row][data-conversation-id="c-solo"]').exists()).toBe(false)
    expect(
      wrapper.find('[data-agents-ungrouped-header] [data-chat-group-running-pill]').text()
    ).toContain('1 running')

    await ungroupedToggle.trigger('click')
    await settle()
    expect(wrapper.find('[data-agent-run-row][data-conversation-id="c-solo"]').exists()).toBe(true)
  })

  it('adds the estimate to a group total that also has reported cost', async () => {
    const run = (conversationId: string, extra: Partial<AgentRun>): AgentRun =>
      ({ conversationId, model: 'gpt-5.4', costUsd: 0, ...extra }) as AgentRun
    const claude = run('c-1', { model: 'claude-sonnet', costUsd: 1 })
    const codex = run('c-2', { usageSource: 'codex', inputTokens: 1_000_000, outputTokens: 0 })
    stubWindowApi({
      httpAgenticRunPricing: async () => ({
        'codex|gpt-5.4': {
          catalogId: 'openai/gpt-5.4',
          pricing: { promptPerM: 5, completionPerM: 10 }
        }
      })
    })
    chatGroups.value = [makeGroup({ id: 'grp-mixed', name: 'Mixed', collapsed: true })]
    conversations.value = [
      makeConv({ id: 'c-1', groupId: 'grp-mixed' }),
      makeConv({ id: 'c-2', groupId: 'grp-mixed' })
    ]
    mockAgentRunsStore.runs = [claude, codex]
    idleGroups.value = [
      makeRunGroup({ conversationId: 'c-1', title: 'Claude chat', runs: [claude] }),
      makeRunGroup({ conversationId: 'c-2', title: 'Codex chat', runs: [codex] })
    ]

    ;({ wrapper } = mountInApp(AgentRunTable, { props: { relativeNow: Date.now() } }))
    await settle(5)

    const groupRow = wrapper.findAll('tbody tr').find((r) => r.text().includes('Mixed'))!
    expect(groupRow.text()).toContain('$1.00 + ~$5.00 est.')
  })

  it('filters rows by group via the Group filter dropdown and sorts by Group', async () => {
    chatGroups.value = [
      makeGroup({
        id: 'grp-z',
        name: 'Zeta',
        iconKind: 'tabler',
        iconValue: 'i-tabler-folder'
      }),
      makeGroup({
        id: 'grp-a',
        name: 'Alpha',
        iconKind: 'tabler',
        iconValue: 'i-tabler-folder'
      })
    ]
    conversations.value = [
      makeConv({ id: 'c-z', title: 'Zeta task', groupId: 'grp-z' }),
      makeConv({ id: 'c-a', title: 'Alpha task', groupId: 'grp-a' }),
      makeConv({ id: 'c-u', title: 'Ungrouped task', groupId: null })
    ]
    runningGroups.value = [
      makeRunGroup({
        conversationId: 'c-z',
        title: 'Zeta task',
        status: 'running',
        updatedAt: '2026-12-15T12:00:00.000Z'
      }),
      makeRunGroup({
        conversationId: 'c-a',
        title: 'Alpha task',
        status: 'running',
        updatedAt: '2026-12-15T11:00:00.000Z'
      }),
      makeRunGroup({
        conversationId: 'c-u',
        title: 'Ungrouped task',
        status: 'running',
        updatedAt: '2026-12-15T10:00:00.000Z'
      })
    ]

    ;({ wrapper } = mountInApp(AgentRunTable, {
      props: { relativeNow: Date.now() }
    }))
    await settle()

    expect(wrapper.findAll('[data-agent-run-row]')).toHaveLength(3)

    await wrapper.find('[data-agents-group-filter]').trigger('click')
    await settle()
    const zetaItem = Array.from(document.body.querySelectorAll('[role="menuitemcheckbox"]')).find(
      (el) => el.textContent?.includes('Zeta')
    ) as HTMLElement | undefined
    expect(zetaItem).toBeDefined()
    zetaItem!.click()
    await settle()
    expect(wrapper.findAll('[data-agent-run-row]')).toHaveLength(1)
    expect(wrapper.find('[data-agent-run-row]').text()).toContain('Zeta task')

    await wrapper.find('[data-agents-group-filter]').trigger('click')
    await settle()
    const allItem = Array.from(document.body.querySelectorAll('[role="menuitemcheckbox"]')).find(
      (el) => el.textContent?.includes('All groups')
    ) as HTMLElement | undefined
    expect(allItem).toBeDefined()
    allItem!.click()
    await settle()
    expect(wrapper.findAll('[data-agent-run-row]')).toHaveLength(3)

    // Sort by Group (Ascending -> Alpha, Zeta, Ungrouped)
    const sortBtn = wrapper.findAll('button').find((b) => b.text().includes('Last activity'))
    expect(sortBtn).toBeDefined()
    await sortBtn!.trigger('click')
    await settle()
    const groupSortItem = Array.from(
      document.body.querySelectorAll('[role="menuitemcheckbox"]')
    ).find((el) => el.textContent?.trim() === 'Group') as HTMLElement | undefined
    const ascItem = Array.from(document.body.querySelectorAll('[role="menuitemcheckbox"]')).find(
      (el) => el.textContent?.includes('Ascending')
    ) as HTMLElement | undefined
    expect(groupSortItem).toBeDefined()
    expect(ascItem).toBeDefined()
    groupSortItem!.click()
    ascItem!.click()
    await settle()

    const sortedTitles = wrapper.findAll('[data-agent-run-row]').map((r) => r.text())
    expect(sortedTitles[0]).toContain('Alpha task')
    expect(sortedTitles[1]).toContain('Zeta task')
    expect(sortedTitles[2]).toContain('Ungrouped task')
  })

  it('renders flat without group headers when no chat groups exist', async () => {
    chatGroups.value = []
    conversations.value = [makeConv({ id: 'c-1', title: 'Solo task', groupId: null })]
    runningGroups.value = [
      makeRunGroup({ conversationId: 'c-1', title: 'Solo task', status: 'running' })
    ]

    ;({ wrapper } = mountInApp(AgentRunTable, {
      props: { relativeNow: Date.now() }
    }))
    await settle()

    expect(wrapper.findAll('[data-chat-group-header]')).toHaveLength(0)
    expect(wrapper.findAll('[data-agents-ungrouped-header]')).toHaveLength(0)
    expect(wrapper.findAll('[data-agent-run-row]')).toHaveLength(1)
  })
})
