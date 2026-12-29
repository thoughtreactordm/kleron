import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import {
  DEFAULT_WORKSTREAM_CONFIG,
  type KanbanCard,
  type KanbanColumn,
  type KanbanListGroupBy,
  type Workstream
} from '@shared/kanban'
import KanbanListView from '@renderer/components/panels/kanban/KanbanListView.vue'
import KanbanPanel from '@renderer/components/panels/kanban/KanbanPanel.vue'
import { KANBAN_CARD_MENU, type KanbanCardMenu } from '@renderer/composables/useKanbanCardMenu'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useAppStore } from '@renderer/stores/app'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

const COLUMNS: KanbanColumn[] = [
  { id: 'todo', title: 'To Do', order: 0 },
  { id: 'in-progress', title: 'In Progress', order: 1 },
  { id: 'done', title: 'Done', order: 2 }
]

const WORKSTREAMS: Workstream[] = [
  {
    tag: 'WS1',
    name: 'Auth Overhaul',
    color: 'blue',
    order: 0,
    cardCounter: 2,
    ticketKey: 'PROJ-101',
    ticket: {
      provider: 'jira',
      key: 'PROJ-101',
      url: 'https://example.atlassian.net/browse/PROJ-101',
      hasDrift: true,
      lastFetchedAt: '2026-12-01T00:00:00.000Z'
    }
  },
  {
    tag: 'WS2',
    name: 'Billing',
    color: 'emerald',
    order: 1,
    cardCounter: 1
  },
  {
    tag: 'WS3',
    name: 'Empty Stream',
    color: 'amber',
    order: 2,
    cardCounter: 0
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
    labels: [],
    created: '2026-12-01T00:00:00.000Z',
    updated: '2026-12-05T12:00:00.000Z',
    order,
    body: '',
    extra: {},
    ...extra
  }
}

function makeFakeCardMenu(): KanbanCardMenu {
  return {
    preloadAgents: vi.fn(),
    buildCardMenuItems: vi.fn(() => [[{ label: 'Edit', onSelect: vi.fn() }]]),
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

describe('WS51-5 Fluid Grouped List View', () => {
  let wrapper: VueWrapper
  let cardMenu: KanbanCardMenu
  let api: Record<string, unknown>

  beforeEach(() => {
    cardMenu = makeFakeCardMenu()
    api = stubWindowApi({
      kanbanMoveCard: vi.fn(async (taskId: string, status: string, order?: number) =>
        makeCard(taskId, status, order ?? 0)
      ),
      kanbanUpdateCard: vi.fn(async (taskId: string, patch: Partial<KanbanCard>) =>
        makeCard(taskId, patch.status ?? 'todo', patch.order ?? 0, patch)
      ),
      kanbanGetBoard: vi.fn(async () => ({
        board: { version: 1, columns: COLUMNS },
        cards: [
          makeCard('c1', 'todo', 0, {
            workstream: 'WS1',
            workstreamId: 'WS1-1',
            blocked: true,
            blockedReason: 'Waiting on API',
            prUrl: 'https://github.com/acme/repo/pull/42'
          }),
          makeCard('c2', 'done', 0, { workstream: 'WS1', workstreamId: 'WS1-2' }),
          makeCard('c3', 'in-progress', 0, { workstream: 'WS2', workstreamId: 'WS2-1' })
        ],
        checks: { status: 'missing' }
      })),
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
      trackerListSnapshots: vi.fn(async () => []),
      trackerGetSnapshot: vi.fn(async () => null),
      onKanbanChanged: vi.fn(() => () => {}),
      onWorkstreamsChanged: vi.fn(() => () => {}),
      wikiGetIndex: vi.fn(async () => [])
    })
  })

  afterEach(() => {
    useKanbanSidePanel().close()
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountList(opts?: {
    cards?: KanbanCard[]
    listGroupBy?: KanbanListGroupBy
    workstreamsEnabled?: boolean
    filterEmpty?: boolean
  }): Promise<{
    kanban: ReturnType<typeof useKanbanStore>
    settings: ReturnType<typeof useSettingsStore>
  }> {
    const cards = opts?.cards ?? [
      makeCard('c1', 'todo', 0, {
        workstream: 'WS1',
        workstreamId: 'WS1-1',
        blocked: true,
        blockedReason: 'Waiting on API',
        prUrl: 'https://github.com/acme/repo/pull/42'
      }),
      makeCard('c2', 'done', 0, { workstream: 'WS1', workstreamId: 'WS1-2' }),
      makeCard('c3', 'in-progress', 0, { workstream: 'WS2', workstreamId: 'WS2-1' })
    ]
    const mounted = mountInApp(KanbanListView, {
      props: {
        workstreams: WORKSTREAMS,
        cards,
        columns: COLUMNS,
        listGroupBy: opts?.listGroupBy ?? 'status',
        workstreamsEnabled: opts?.workstreamsEnabled ?? true,
        filterEmpty: opts?.filterEmpty ?? false
      },
      global: {
        provide: {
          [KANBAN_CARD_MENU as symbol]: cardMenu
        }
      }
    })
    wrapper = mounted.wrapper
    const kanban = useKanbanStore()
    const settings = useSettingsStore()
    settings.set('workstreams.enabled', opts?.workstreamsEnabled ?? true)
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
    await settle()
    return { kanban, settings }
  }

  const rowEl = (id: string): HTMLElement =>
    document.querySelector<HTMLElement>(`[data-kanban-list-row="${id}"]`)!

  it('renders a single fluid scroll container grouped by Status with live signals and PR button', async () => {
    await mountList({ listGroupBy: 'status' })

    expect(document.querySelector('[data-kanban-list-scroll]')).not.toBeNull()
    expect(document.querySelector('table')).toBeNull()
    expect(document.querySelector('[data-list-group-header="todo"]')).not.toBeNull()
    expect(document.querySelector('[data-list-group-header="in-progress"]')).not.toBeNull()
    expect(document.querySelector('[data-list-group-header="done"]')).not.toBeNull()

    const c1 = rowEl('c1')
    expect(c1).not.toBeNull()
    expect(c1.querySelector('[data-list-row-priority]')).not.toBeNull()
    expect(c1.querySelector('[data-list-row-id]')?.textContent?.trim()).toBe('WS1-1')
    expect(c1.querySelector('[data-list-signal-blocked]')).not.toBeNull()
    expect(c1.querySelector('[data-list-row-pr]')?.textContent).toContain('#42')
    expect(c1.querySelector('[data-list-row-workstream]')?.textContent).toContain('WS1')
    expect(document.querySelector('[role="status"]')).not.toBeNull()
  })

  it('renders Workstream headers with progress, ticket, drift badge, copy summary, and auto-hides empty streams when filtered', async () => {
    const { kanban } = await mountList({ listGroupBy: 'workstream', filterEmpty: false })

    const ws1Header = document.querySelector<HTMLElement>('[data-list-group-header="WS1"]')!
    expect(ws1Header).not.toBeNull()
    expect(ws1Header.textContent).toContain('WS1')
    expect(ws1Header.textContent).toContain('Auth Overhaul')
    expect(ws1Header.querySelector('[data-list-group-progress]')?.textContent).toContain('1/2')
    expect(ws1Header.querySelector('[data-list-group-ticket]')?.textContent).toContain('PROJ-101')
    expect(ws1Header.querySelector('[data-testid="stream-copy-summary-btn"]')).not.toBeNull()

    // Drift badge opens the drift modal
    const driftBtn = ws1Header.querySelector<HTMLButtonElement>('[data-list-group-drift]')!
    expect(driftBtn).not.toBeNull()
    driftBtn.click()
    expect(kanban.driftModalTag).toBe('WS1')

    // Empty stream WS3 shows when unfiltered
    expect(document.querySelector('[data-list-group-header="WS3"]')).not.toBeNull()

    // Status indicator renders on rows when grouped by Workstream
    expect(rowEl('c1').querySelector('[data-list-row-status]')?.textContent).toContain('To Do')

    // Re-mount filtered: empty WS3 is auto-hidden
    wrapper.unmount()
    await mountList({ listGroupBy: 'workstream', filterEmpty: true })
    expect(document.querySelector('[data-list-group-header="WS1"]')).not.toBeNull()
    expect(document.querySelector('[data-list-group-header="WS3"]')).toBeNull()
  })

  it('supports plain click open, Cmd+Click multi-select with Bulk Bar, Shift+Click cross-group range, and context menu', async () => {
    const { kanban } = await mountList({ listGroupBy: 'status' })
    const inner = wrapper.findComponent(KanbanListView)

    // Plain click selects and emits edit
    rowEl('c1').click()
    await settle()
    expect([...kanban.selectedCardIds]).toEqual(['c1'])
    expect(inner.emitted('edit')?.[0]?.[0]).toMatchObject({ taskId: 'c1' })

    // Cmd+Click toggles c3 into selection without emitting a second edit, surfacing Bulk Bar
    rowEl('c3').dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))
    await settle()
    expect([...kanban.selectedCardIds].sort()).toEqual(['c1', 'c3'])
    expect(inner.emitted('edit')).toHaveLength(1)
    expect(document.querySelector('[data-kanban-bulk-bar]')?.textContent).toContain('2 selected')

    // Shift+Click from c1 to c2 selects the entire rendered list range (c1 -> c3 -> c2)
    rowEl('c1').click()
    await settle()
    rowEl('c2').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    await settle()
    expect([...kanban.selectedCardIds].sort()).toEqual(['c1', 'c2', 'c3'])

    // Right-click builds the shared KANBAN_CARD_MENU for that row
    rowEl('c3').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await settle()
    expect(cardMenu.buildCardMenuItems).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: 'c3' })
    )
  })

  it('supports keyboard navigation (ArrowDown/Up, Enter, Space, Escape) across rows', async () => {
    const { kanban } = await mountList({ listGroupBy: 'status' })
    const inner = wrapper.findComponent(KanbanListView)

    rowEl('c1').focus()
    expect(document.activeElement).toBe(rowEl('c1'))

    press('ArrowDown')
    await settle()
    expect(document.activeElement).toBe(rowEl('c3'))

    press(' ')
    await settle()
    expect([...kanban.selectedCardIds]).toEqual(['c3'])

    press('Enter')
    await settle()
    expect(inner.emitted('edit')?.[0]?.[0]).toMatchObject({ taskId: 'c3' })

    press('Escape')
    await settle()
    expect(kanban.selectedCardIds.size).toBe(0)
  })

  it('leaves Enter and Space to the buttons inside a row', async () => {
    const { kanban } = await mountList({ listGroupBy: 'status' })
    const pr = rowEl('c1').querySelector<HTMLElement>('button[data-list-row-pr]')!

    for (const key of ['Enter', ' ']) {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      pr.dispatchEvent(e)
      // A prevented keydown is what stops the browser from pressing the button.
      expect(e.defaultPrevented).toBe(false)
    }
    await settle()
    expect(wrapper.findComponent(KanbanListView).emitted('edit')).toBeUndefined()
    expect(kanban.selectedCardIds.size).toBe(0)
  })

  it('handles kanban.focusedStream jump by switching to workstream grouping and expanding the target stream', async () => {
    const { kanban, settings } = await mountList({ listGroupBy: 'status' })
    const inner = wrapper.findComponent(KanbanListView)
    settings.set('workstreams.streamsCollapsed', ['WS1', 'WS2'])

    kanban.focusedStream = 'WS2'
    await settle()
    expect(inner.emitted('update:list-group-by')?.[0]).toEqual(['workstream'])

    // Now mount directly in workstream mode with WS2 collapsed and jump to WS2
    wrapper.unmount()
    const ctx = await mountList({ listGroupBy: 'workstream' })
    ctx.settings.set('workstreams.streamsCollapsed', ['WS1', 'WS2'])
    ctx.kanban.focusedStream = 'WS2'
    await settle()
    expect(ctx.kanban.focusedStream).toBeNull()
    expect(ctx.settings.get('workstreams.streamsCollapsed')).not.toContain('WS2')
    expect(document.querySelector('[data-kanban-list-row="c3"]')).not.toBeNull()
  })

  it('integrates cleanly in KanbanPanel: switches to List tab and opens clicked row in Bottom Split inspector', async () => {
    const mounted = mountInApp(KanbanPanel)
    wrapper = mounted.wrapper
    const app = useAppStore()
    const settings = useSettingsStore()
    app.currentProject = { path: '/tmp/project', name: 'project' }
    settings.set('workstreams.enabled', true)
    settings.set('kanban.viewMode', 'list')
    settings.set('kanban.inspectorMode', 'bottom')
    await settle()
    await settle()

    expect(document.querySelector('[data-kanban-list-view]')).not.toBeNull()
    expect(document.querySelector('[data-kanban-view-tabs]')).not.toBeNull()

    rowEl('c1').click()
    await settle()

    expect(document.querySelector('[data-kanban-vertical-splitter]')).not.toBeNull()
    expect(document.querySelector('[data-kanban-card-inspector]')).not.toBeNull()
    expect(useKanbanSidePanel().editingCard.value?.taskId).toBe('c1')
  })

  it('drags list items between status groups in By Status view and assigns unassigned cards in By Workstream view', async () => {
    const makeDataTransfer = (): DataTransfer => {
      const store = new Map<string, string>()
      return {
        dropEffect: 'move',
        effectAllowed: 'copyMove',
        get types() {
          return [...store.keys()]
        },
        setData(type: string, data: string) {
          store.set(type, data)
        },
        getData(type: string) {
          return store.get(type) ?? ''
        },
        setDragImage: vi.fn()
      } as unknown as DataTransfer
    }

    // 1. By Status: drag c1 (todo) onto the "in-progress" group header
    await mountList({ listGroupBy: 'status' })
    const dt1 = makeDataTransfer()
    const dragStart1 = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(dragStart1, 'dataTransfer', { value: dt1 })
    rowEl('c1').dispatchEvent(dragStart1)

    const inProgressHeader = document.querySelector<HTMLElement>(
      '[data-list-group-header="in-progress"]'
    )!
    const drop1 = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop1, 'dataTransfer', { value: dt1 })
    inProgressHeader.dispatchEvent(drop1)
    await settle()

    expect(api.kanbanMoveCard).toHaveBeenCalledWith('c1', 'in-progress', 0)
    expect(api.kanbanMoveCard).toHaveBeenCalledWith('c3', 'in-progress', 1)

    // 2. By Workstream: drag an unassigned card onto WS2 header
    wrapper.unmount()
    await mountList({
      listGroupBy: 'workstream',
      cards: [
        makeCard('c1', 'todo', 0, { workstream: 'WS1', workstreamId: 'WS1-1' }),
        makeCard('u1', 'todo', 1)
      ]
    })
    const dt2 = makeDataTransfer()
    const dragStart2 = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(dragStart2, 'dataTransfer', { value: dt2 })
    rowEl('u1').dispatchEvent(dragStart2)

    const ws2Header = document.querySelector<HTMLElement>('[data-list-group-header="WS2"]')!
    const drop2 = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop2, 'dataTransfer', { value: dt2 })
    ws2Header.dispatchEvent(drop2)
    await settle()

    expect(api.kanbanUpdateCard).toHaveBeenCalledWith('u1', { workstream: 'WS2' })
  })
})
