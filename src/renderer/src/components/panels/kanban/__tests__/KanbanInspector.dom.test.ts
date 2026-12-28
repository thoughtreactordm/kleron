import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import {
  DEFAULT_WORKSTREAM_CONFIG,
  type KanbanCard,
  type KanbanColumn,
  type Workstream
} from '@shared/kanban'
import KanbanBoard from '@renderer/components/panels/kanban/KanbanBoard.vue'
import KanbanCardInspector from '@renderer/components/panels/kanban/KanbanCardInspector.vue'
import KanbanCardPopover from '@renderer/components/panels/kanban/KanbanCardPopover.vue'
import KanbanWorkstreamPeek from '@renderer/components/panels/kanban/KanbanWorkstreamPeek.vue'
import KanbanCardPanel from '@renderer/components/panels/kanban/KanbanCardPanel.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'
import KanbanPanel from '@renderer/components/panels/kanban/KanbanPanel.vue'
import { KANBAN_CARD_MENU, type KanbanCardMenu } from '@renderer/composables/useKanbanCardMenu'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useAppStore } from '@renderer/stores/app'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { dockviewApi } from '@renderer/stores/layout'
import type { AgentConfig } from '@renderer/types'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { computed, ref, shallowReactive } from 'vue'

const COLUMNS: KanbanColumn[] = [
  { id: 'todo', title: 'To Do', order: 0 },
  { id: 'in-progress', title: 'In Progress', order: 1 },
  { id: 'done', title: 'Done', order: 2 }
]

const WORKSTREAMS: Workstream[] = [
  {
    tag: 'WS51',
    name: 'Kanban UX Overhaul',
    color: 'blue',
    order: 0,
    cardCounter: 4,
    description: 'Replace side drawer with unified USplitter card inspector.',
    spec: 'spec-kanban-ux-overhaul',
    integrationBranch: '0-29-0/integration',
    ticketKey: 'PROJ-510',
    ticket: {
      provider: 'jira',
      key: 'PROJ-510',
      url: 'https://example.atlassian.net/browse/PROJ-510',
      hasDrift: false,
      lastFetchedAt: '2026-12-01T00:00:00.000Z'
    }
  }
]

function makeCard(
  taskId: string,
  status: string,
  order: number,
  extra?: Partial<KanbanCard>
): KanbanCard {
  return {
    taskId,
    title: `Card ${taskId}`,
    status,
    priority: 'high',
    labels: ['ui', 'ux'],
    workstream: 'WS51',
    workstreamId: `WS51-${order + 1}`,
    created: '2026-12-01T00:00:00.000Z',
    updated: '2026-12-02T00:00:00.000Z',
    order,
    body: 'Initial **markdown** description.',
    extra: {},
    ...extra
  }
}

function makeFakeCardMenu(): KanbanCardMenu {
  return {
    preloadAgents: vi.fn(),
    buildCardMenuItems: vi.fn(() => []),
    statusMenuItems: vi.fn(() => []),
    priorityMenuItems: vi.fn(() => []),
    gitMenuItems: vi.fn(() => []),
    agentMenuItems: vi.fn(() => []),
    agentPickerItems: vi.fn(() => []),
    effortPickerItems: vi.fn(() => []),
    effortOptionsFor: vi.fn(() => []),
    effortLabelFor: vi.fn(() => 'Default'),
    workstreamMenuItems: vi.fn(() => []),
    pickerState: ref(null),
    openCardPicker: vi.fn(),
    closeCardPicker: vi.fn(),
    setCardAgent: vi.fn(),
    setCardWorkstream: vi.fn(),
    resolveKickoffAgent: vi.fn(() => undefined),
    workstreamsEnabled: computed(() => true),
    edit: vi.fn(),
    pinToChat: vi.fn(),
    deleteCard: vi.fn(),
    createBranch: vi.fn(async () => true),
    copyBranchName: vi.fn(async () => true),
    copyPrMeta: vi.fn(async () => true),
    openInWiki: vi.fn(async () => true),
    assignToChat: vi.fn(async () => true),
    unassign: vi.fn(async () => true),
    preview: vi.fn(async () => undefined),
    merge: vi.fn(),
    deleteWorktree: vi.fn(),
    focusChat: vi.fn(),
    kickoff: vi.fn(async () => undefined),
    orphanOpen: ref(false),
    orphanTitle: computed(() => ''),
    kicking: ref(false),
    dismissOrphan: vi.fn(),
    confirmOrphan: vi.fn(),
    discardDialogOpen: ref(false),
    discardTarget: ref(null),
    confirmDiscard: vi.fn(),
    cancelDiscard: vi.fn(),
    setDiscardOpen: vi.fn()
  }
}

describe('WS51-4 Unified USplitter Card Inspector, Workstream Peek & Dockview tab', () => {
  let wrapper: VueWrapper
  let updateCardMock: ReturnType<typeof vi.fn>
  let openExternalMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    updateCardMock = vi.fn(async (taskId: string, patch: Record<string, unknown>) => ({
      ...makeCard(taskId, 'todo', 0),
      ...patch,
      updated: new Date().toISOString()
    }))
    openExternalMock = vi.fn(async () => undefined)
    dockviewApi.value = null

    stubWindowApi({
      kanbanGetBoard: vi.fn(async () => ({
        board: { version: 1, columns: COLUMNS },
        cards: [makeCard('c1', 'todo', 0), makeCard('c2', 'in-progress', 1)],
        checks: { status: 'missing' }
      })),
      kanbanUpdateCard: updateCardMock,
      kanbanMoveCard: vi.fn(async (taskId: string, status: string) => makeCard(taskId, status, 0)),
      kanbanGetCardPath: vi.fn(async () => '/tmp/c1.md'),
      kanbanGetStorageStatus: vi.fn(async () => ({
        inGitRepo: false,
        trackedFiles: [],
        excludeMode: 'none'
      })),
      gitStatus: vi.fn(async () => ({
        ok: true,
        isRepo: false,
        branch: '',
        ahead: 0,
        behind: 0,
        staged: [],
        unstaged: [],
        untracked: []
      })),
      workstreamGetSnapshot: vi.fn(async () => ({
        version: 1,
        workstreams: WORKSTREAMS,
        config: { ...DEFAULT_WORKSTREAM_CONFIG },
        projectOverrideActive: false
      })),
      trackerGetSnapshot: vi.fn(async () => null),
      trackerListSnapshots: vi.fn(async () => []),
      wikiGetIndex: vi.fn(async () => []),
      openExternal: openExternalMock
    })
  })

  afterEach(() => {
    const sidePanel = useKanbanSidePanel()
    sidePanel.registerDirty(ref(false))
    sidePanel.close()
    wrapper?.unmount()
    document.body.innerHTML = ''
    dockviewApi.value = null
  })

  function seedStores(cards: KanbanCard[]): {
    kanban: ReturnType<typeof useKanbanStore>
    settings: ReturnType<typeof useSettingsStore>
    app: ReturnType<typeof useAppStore>
  } {
    const app = useAppStore()
    app.currentProject = { path: '/tmp/demo', name: 'demo' }
    const settings = useSettingsStore()
    settings.set('workstreams.enabled', true)
    settings.set('trackers.enabled', true)
    settings.set('kanban.inspectorMode', 'bottom')
    const kanban = useKanbanStore()
    kanban.workstreamSnapshot = {
      version: 1,
      workstreams: WORKSTREAMS,
      config: { ...DEFAULT_WORKSTREAM_CONFIG },
      projectOverrideActive: false
    }
    kanban.snapshot = {
      board: { version: 1, columns: COLUMNS },
      cards,
      checks: { status: 'missing' }
    }
    const normalizedTicket = {
      provider: 'jira' as const,
      key: 'PROJ-510',
      url: 'https://example.atlassian.net/browse/PROJ-510',
      title: 'Epic: Kanban UX Overhaul',
      description: '',
      statusName: 'In Progress',
      statusCategory: 'in-progress' as const,
      labels: [],
      subtasks: [],
      updatedAt: '2026-12-01T00:00:00.000Z',
      fetchedAt: '2026-12-01T00:00:00.000Z'
    }
    const fetchedMs = Date.parse('2026-12-01T00:00:00.000Z')
    kanban.setTicketSnapshot('WS51', {
      workstreamTag: 'WS51',
      provider: 'jira',
      ticketKey: 'PROJ-510',
      url: 'https://example.atlassian.net/browse/PROJ-510',
      fetchedAt: fetchedMs,
      reviewedAt: fetchedMs,
      current: normalizedTicket,
      baseline: normalizedTicket,
      drift: { hasDrift: false, changes: {} }
    })
    return { kanban, settings, app }
  }

  it('KanbanCardInspector renders 2-column USplitter with zero native <select> elements and wired #parent-ticket strip', async () => {
    const card1 = makeCard('c1', 'todo', 0, { dependsOn: ['c2'] })
    const card2 = makeCard('c2', 'in-progress', 1, { title: 'Dependency Card' })
    const onOpenCard = vi.fn()
    const onDockTab = vi.fn()
    const mounted = mountInApp(KanbanCardInspector, {
      props: {
        card: card1,
        columns: COLUMNS,
        mode: 'bottom',
        cardIndex: 0,
        cardTotal: 2,
        onOpenCard,
        onDockTab
      },
      global: {
        provide: { [KANBAN_CARD_MENU as symbol]: makeFakeCardMenu() }
      }
    })
    wrapper = mounted.wrapper
    seedStores([card1, card2])
    await settle()

    // Zero native <select> elements
    expect(wrapper.findAll('select')).toHaveLength(0)

    // Editorial and properties panes both present
    expect(wrapper.find('[data-kanban-inspector-editorial]').exists()).toBe(true)
    expect(wrapper.find('[data-kanban-inspector-properties]').exists()).toBe(true)

    // Wired #parent-ticket strip displays the bound workstream's ticket
    const parentStrip = wrapper.find('[data-kanban-parent-ticket]')
    expect(parentStrip.exists()).toBe(true)
    expect(parentStrip.text()).toContain('PROJ-510')
    expect(parentStrip.text()).toContain('Epic: Kanban UX Overhaul')

    // Dependency chip is clickable and emits open-card
    const depBtn = wrapper.find('[data-kanban-dep-link]')
    expect(depBtn.exists()).toBe(true)
    await depBtn.trigger('click')
    expect(onOpenCard).toHaveBeenCalledWith('c2')

    // Dock tab button emits dock-tab
    await wrapper.find('[data-kanban-inspector-dock-tab]').trigger('click')
    expect(onDockTab).toHaveBeenCalledWith(expect.objectContaining({ taskId: 'c1' }))

    // Inline title edit commits on Enter
    const titleInput = wrapper.find<HTMLInputElement>('input[data-kanban-inspector-title]')
    expect(titleInput.exists()).toBe(true)
    await titleInput.setValue('Updated Inline Title')
    await titleInput.trigger('keydown', { key: 'Enter' })
    await settle()
    expect(updateCardMock).toHaveBeenCalledWith('c1', { title: 'Updated Inline Title' })
  })

  it('KanbanCardInspector toggles description edit, inserts template, and guards dirty edits via confirmDiscardOpen', async () => {
    const card1 = makeCard('c1', 'todo', 0, { body: 'Original body' })
    const mounted = mountInApp(KanbanCardInspector, {
      props: { card: card1, columns: COLUMNS, mode: 'bottom' },
      global: {
        provide: { [KANBAN_CARD_MENU as symbol]: makeFakeCardMenu() }
      }
    })
    wrapper = mounted.wrapper
    seedStores([card1])
    await settle()

    const sidePanel = useKanbanSidePanel()
    expect(sidePanel.confirmDiscardOpen.value).toBe(false)

    // Enter body edit mode and insert template -> becomes dirty
    await wrapper.find('[data-kanban-inspector-body-edit]').trigger('click')
    await settle()
    await wrapper.find('[data-testid="insert-body-template-btn"]').trigger('click')
    await settle()

    expect(wrapper.find('[data-kanban-inspector-dirty-badge]').exists()).toBe(true)

    // Attempting to cancel while dirty opens confirmDiscardOpen
    await wrapper.find('[data-kanban-inspector-body-cancel]').trigger('click')
    await settle()
    expect(sidePanel.confirmDiscardOpen.value).toBe(true)

    // Confirming discard resets dirty state and exits edit mode
    sidePanel.resolveDiscard(true)
    await settle()
    expect(sidePanel.confirmDiscardOpen.value).toBe(false)
    expect(wrapper.find('[data-kanban-inspector-dirty-badge]').exists()).toBe(false)
  })

  it('keeps the picked kickoff agent when a board refresh replaces the card object', async () => {
    const card1 = makeCard('c1', 'todo', 0, { agent: 'agent-a' })
    const menu = makeFakeCardMenu()
    menu.resolveKickoffAgent = vi.fn((id: string | null) =>
      id ? ({ id, label: id } as AgentConfig) : undefined
    )
    const props = shallowReactive({ card: card1, columns: COLUMNS, mode: 'bottom' })
    const mounted = mountInApp(KanbanCardInspector, {
      props,
      global: { provide: { [KANBAN_CARD_MENU as symbol]: menu } }
    })
    wrapper = mounted.wrapper
    seedStores([card1])
    await settle()

    const picker = wrapper.findComponent(AgentSelector)
    picker.vm.$emit('select', 'agent-b')
    await settle()
    expect(picker.props('selectedId')).toBe('agent-b')

    props.card = { ...card1, updated: '2026-12-03T00:00:00.000Z' }
    await settle()
    expect(picker.props('selectedId')).toBe('agent-b')

    props.card = { ...card1, agent: 'agent-c' }
    await settle()
    expect(picker.props('selectedId')).toBe('agent-c')
  })

  it('keeps text typed in a property field through a board refresh, and resets it for another card', async () => {
    const card1 = makeCard('c1', 'todo', 0)
    const props = shallowReactive({ card: card1, columns: COLUMNS, mode: 'bottom' })
    const mounted = mountInApp(KanbanCardInspector, {
      props,
      global: { provide: { [KANBAN_CARD_MENU as symbol]: makeFakeCardMenu() } }
    })
    wrapper = mounted.wrapper
    seedStores([card1])
    await settle()

    const field = (name: string): HTMLInputElement =>
      wrapper.find<HTMLInputElement>(`input[data-kanban-prop-${name}]`).element
    await wrapper.find('input[data-kanban-prop-wave]').setValue('Wave 2')

    props.card = { ...card1, branch: 'feat/login' }
    await settle()
    expect(field('wave').value).toBe('Wave 2')
    expect(field('branch').value).toBe('feat/login')

    props.card = makeCard('c2', 'todo', 1)
    await settle()
    expect(field('wave').value).toBe('')
    expect(field('branch').value).toBe('')
  })

  it('kicks off with the new agent after the card changes under a mounted KanbanCardPopover', async () => {
    const card1 = makeCard('c1', 'todo', 0, { agent: 'agent-a' })
    const menu = makeFakeCardMenu()
    menu.resolveKickoffAgent = vi.fn((id: string | null) =>
      id ? ({ id, label: id } as AgentConfig) : undefined
    )
    const props = shallowReactive({ card: card1, actions: menu, alwaysShowTrigger: true })
    wrapper = mountInApp(KanbanCardPopover, { props }).wrapper
    seedStores([card1])
    await settle()

    props.card = { ...card1, agent: 'agent-b' }
    await settle()
    wrapper.find('button').element.click()
    await settle()
    const kickoffBtn = [...document.querySelectorAll('button')].filter(
      (b) => b.textContent?.trim() === 'Kick off'
    )
    expect(kickoffBtn).toHaveLength(1)
    kickoffBtn[0].click()
    await settle()

    expect(menu.kickoff).toHaveBeenCalledWith(
      props.card,
      expect.objectContaining({ agent: expect.objectContaining({ id: 'agent-b' }) })
    )
  })

  it('KanbanWorkstreamPeek opens UPopover with progress, metadata rows, and scope/edit actions', async () => {
    const mounted = mountInApp(KanbanWorkstreamPeek, {
      props: { workstream: WORKSTREAMS[0] }
    })
    wrapper = mounted.wrapper
    const { kanban } = seedStores([makeCard('c1', 'done', 0), makeCard('c2', 'todo', 1)])
    await settle()

    await wrapper.find('[data-kanban-workstream-peek-trigger]').trigger('click')
    await settle()

    const peek = document.body.querySelector('[data-kanban-workstream-peek-content]')
    expect(peek).toBeTruthy()
    expect(peek?.textContent).toContain('WS51 · Kanban UX Overhaul')
    expect(peek?.textContent).toContain('1/2')
    expect(peek?.textContent).toContain('50%')
    expect(peek?.textContent).toContain('spec-kanban-ux-overhaul')
    expect(peek?.textContent).toContain('0-29-0/integration')
    expect(peek?.textContent).toContain('PROJ-510')

    // Scope board to WS51
    const scopeBtn = document.body.querySelector<HTMLButtonElement>('[data-kanban-peek-scope]')
    expect(scopeBtn?.textContent).toContain('Scope board to WS51')
    scopeBtn?.click()
    await settle()
    expect(kanban.activeScope).toBe('WS51')

    // Reopen peek: button now reads "Clear scope"; clicking edit opens Workstreams Manager
    await wrapper.find('[data-kanban-workstream-peek-trigger]').trigger('click')
    await settle()
    expect(document.body.querySelector('[data-kanban-peek-scope]')?.textContent).toContain(
      'Clear scope'
    )
    document.body.querySelector<HTMLButtonElement>('[data-kanban-peek-edit]')?.click()
    await settle()
    expect(kanban.activeScope).toBe('workstreams')
    expect(kanban.workstreamEditRequestedTag).toBe('WS51')
  })

  it('KanbanPanel switches between Bottom Split and Canvas Push, live-syncs single click, and steps with [ / ]', async () => {
    const cards = [
      makeCard('c1', 'todo', 0, { title: 'First Card' }),
      makeCard('c2', 'in-progress', 1, { title: 'Second Card' })
    ]
    const mounted = mountInApp(KanbanPanel)
    wrapper = mounted.wrapper
    const { kanban, settings } = seedStores(cards)
    await settle()

    const sidePanel = useKanbanSidePanel()
    sidePanel.openCard('c1')
    await settle()

    // Bottom Split is active with vertical USplitter
    expect(wrapper.find('[data-kanban-vertical-splitter]').exists()).toBe(true)
    expect(wrapper.find('[data-kanban-card-inspector]').attributes('data-inspector-mode')).toBe(
      'bottom'
    )

    // Single-clicking another card ('replace') live-syncs the Bottom Split inspector
    kanban.selectCard('c2', 'replace')
    await settle()
    expect(sidePanel.editingCard.value?.taskId).toBe('c2')

    // Cmd/Ctrl-clicking ('toggle') multi-selects without switching the inspector
    kanban.selectCard('c1', 'toggle')
    await settle()
    expect(kanban.selectedCount).toBe(2)
    expect(sidePanel.editingCard.value?.taskId).toBe('c2')

    // Toggle to Canvas Push
    await wrapper.find('[data-kanban-inspector-toggle-mode]').trigger('click')
    await settle()
    expect(settings.get('kanban.inspectorMode')).toBe('push')
    expect(wrapper.find('[data-kanban-vertical-splitter]').exists()).toBe(false)
    expect(wrapper.find('[data-kanban-card-inspector]').attributes('data-inspector-mode')).toBe(
      'push'
    )
    expect(wrapper.find('[data-kanban-inspector-back]').exists()).toBe(true)

    // Stepping with `]` advances to next visible card
    await wrapper.find('[data-tour-id="kanban"]').trigger('keydown', { key: ']' })
    await settle()
    expect(sidePanel.editingCard.value?.taskId).toBe('c1')

    // Stepping with `[` moves back
    await wrapper.find('[data-tour-id="kanban"]').trigger('keydown', { key: '[' })
    await settle()
    expect(sidePanel.editingCard.value?.taskId).toBe('c2')

    // Escape closes inspector
    await wrapper.find('[data-tour-id="kanban"]').trigger('keydown', { key: 'Escape' })
    await settle()
    expect(sidePanel.activePanel.value).toBeNull()
  })

  it('KanbanCardPanel loads card by kanbanCard:<taskId> and updates Dockview tab title', async () => {
    const setTitle = vi.fn()
    const card = makeCard('c1', 'todo', 0, { title: 'Docked Card Title', workstreamId: 'WS51-4' })
    const mounted = mountInApp(KanbanCardPanel, {
      props: {
        params: {
          api: { id: 'kanbanCard:c1', title: 'Card', setTitle },
          params: { taskId: 'c1' }
        }
      }
    })
    wrapper = mounted.wrapper
    seedStores([card])
    await settle()

    expect(wrapper.find('[data-kanban-card-panel]').exists()).toBe(true)
    expect(wrapper.find('[data-kanban-card-inspector]').attributes('data-inspector-mode')).toBe(
      'docked'
    )
    expect(setTitle).toHaveBeenCalledWith('WS51-4 · Docked Card Title')
  })

  it('layers Escape: ignores foreign document overlays, respects panel overlays, reverts & blurs inline edits, and clears selection before closing split', async () => {
    const mounted = mountInApp(KanbanPanel)
    wrapper = mounted.wrapper
    const { kanban, settings } = seedStores([makeCard('c1', 'todo', 0), makeCard('c2', 'todo', 1)])
    settings.set('kanban.inspectorMode', 'bottom')
    await settle()

    const sidePanel = useKanbanSidePanel()
    sidePanel.openCard('c1')
    await settle()
    expect(sidePanel.activePanel.value).toBe('card')

    // 1. A foreign dialog outside the Kanban panel does NOT block Escape from closing the split
    const foreignDialog = document.createElement('div')
    foreignDialog.setAttribute('role', 'dialog')
    document.body.appendChild(foreignDialog)
    try {
      await wrapper.find('[data-tour-id="kanban"]').trigger('keydown', { key: 'Escape' })
      await settle()
      expect(sidePanel.activePanel.value).toBeNull()
    } finally {
      foreignDialog.remove()
    }

    // Re-open split for remaining layering checks
    sidePanel.openCard('c1')
    await settle()

    // 2. A panel-owned overlay (trigger inside Kanban with aria-expanded="true" & aria-haspopup) blocks Escape
    const panelTrigger = document.createElement('button')
    panelTrigger.setAttribute('aria-haspopup', 'menu')
    panelTrigger.setAttribute('aria-expanded', 'true')
    wrapper.find('[data-tour-id="kanban"]').element.appendChild(panelTrigger)
    try {
      await wrapper.find('[data-tour-id="kanban"]').trigger('keydown', { key: 'Escape' })
      await settle()
      expect(sidePanel.activePanel.value).toBe('card')
    } finally {
      panelTrigger.remove()
    }

    // 3. Inline edit in KanbanCardInspector reverts & blurs to inspector root on first Escape,
    //    keeping split open; second Escape closes the split.
    const branchWrapper = wrapper.find('[data-kanban-prop-branch]')
    const branchInput = (
      branchWrapper.element.tagName === 'INPUT'
        ? branchWrapper.element
        : branchWrapper.find('input').element
    ) as HTMLInputElement
    branchInput.focus()
    await branchWrapper.setValue('feat/unsaved-branch')
    await branchWrapper.trigger('keydown', { key: 'Escape' })
    await settle()
    expect(branchInput.value).toBe('')
    expect(document.activeElement).toBe(wrapper.find('[data-kanban-card-inspector]').element)
    expect(sidePanel.activePanel.value).toBe('card')

    // Second Escape from inspector root closes the split
    await wrapper.find('[data-kanban-card-inspector]').trigger('keydown', { key: 'Escape' })
    await settle()
    expect(sidePanel.activePanel.value).toBeNull()

    // 4. Multi-card selection in board: first Escape clears selection without closing split;
    //    second Escape closes the split.
    sidePanel.openCard('c1')
    await settle()
    kanban.selectCard('c1', 'replace')
    kanban.selectCard('c2', 'toggle')
    await settle()
    expect(kanban.selectedCount).toBe(2)

    const boardEl = wrapper.findComponent(KanbanBoard).find('[tabindex="0"]').element as HTMLElement
    boardEl.focus()
    boardEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    await settle()
    expect(kanban.selectedCount).toBe(0)
    expect(sidePanel.activePanel.value).toBe('card')

    // Second Escape now closes the split
    boardEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    await settle()
    expect(sidePanel.activePanel.value).toBeNull()
  })
})
