import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useAppStore } from '../app'
import { useKanbanStore } from '../kanban'
import { useSettingsStore } from '../settings'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { KanbanBoardSnapshot, KanbanCard, WorkstreamSnapshot } from '@shared/kanban'
import { DEFAULT_WORKSTREAM_CONFIG } from '@shared/kanban'

// ---------------------------------------------------------------------------
// Kanban view state (activeScope, boardFilter, columnSort, selection,
// lastUsedWorkstream, and open card inspector) stays warm per live space across
// space switches and drops cleanly when a space closes.
// ---------------------------------------------------------------------------

const A = { path: '/projects/alpha', name: 'alpha' }
const B = { path: '/projects/beta', name: 'beta' }
const ID_A = `space:${A.path}`
const ID_B = `space:${B.path}`

function makeCard(taskId: string, extra: Partial<KanbanCard> = {}): KanbanCard {
  return {
    taskId,
    title: taskId,
    status: 'todo',
    priority: 'none',
    labels: [],
    order: 0,
    body: '',
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    extra: {},
    ...extra
  }
}

const boardA = {
  board: { columns: [{ id: 'todo', title: 'To Do', order: 0 }] },
  cards: [
    makeCard('card-a1', { title: 'Auth login', workstream: 'WS1', workstreamId: 'WS1-1' }),
    makeCard('card-a2', { title: 'Other task', workstream: 'WS2', workstreamId: 'WS2-1' })
  ]
} as unknown as KanbanBoardSnapshot

const boardB = {
  board: { columns: [{ id: 'todo', title: 'To Do', order: 0 }] },
  cards: [makeCard('card-b1', { title: 'Billing setup', workstream: 'WS9', workstreamId: 'WS9-1' })]
} as unknown as KanbanBoardSnapshot

const wsA: WorkstreamSnapshot = {
  version: 1,
  projectOverrideActive: false,
  workstreams: [
    { tag: 'WS1', name: 'Auth', order: 0, cardCounter: 1 },
    { tag: 'WS2', name: 'Other', order: 1, cardCounter: 1 }
  ],
  config: DEFAULT_WORKSTREAM_CONFIG
}

const wsB: WorkstreamSnapshot = {
  version: 1,
  projectOverrideActive: false,
  workstreams: [{ tag: 'WS9', name: 'Billing', order: 0, cardCounter: 1 }],
  config: DEFAULT_WORKSTREAM_CONFIG
}

describe('kanban per-space view state', () => {
  let h: ApiMock
  let app: ReturnType<typeof useAppStore>
  let kanban: ReturnType<typeof useKanbanStore>
  let visible: string | null

  beforeEach(async () => {
    h = setupHarness()
    visible = null
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k)
    })
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    ;(h.api.settingsGetAll as Mock).mockResolvedValue({ 'experience.mode': 'advanced' })
    await useSettingsStore().hydrate()
    ;(h.api.spaceShow as Mock).mockImplementation(async (id: string) => {
      visible = id
      return { ok: true }
    })
    Object.assign(h.api, {
      kanbanGetBoard: vi.fn(async () => (visible === ID_A ? boardA : boardB)),
      workstreamGetSnapshot: vi.fn(async () => (visible === ID_A ? wsA : wsB)),
      onKanbanChanged: vi.fn(() => vi.fn()),
      onWorkstreamsChanged: vi.fn(() => vi.fn())
    })
    app = useAppStore()
    kanban = useKanbanStore()
  })

  afterEach(() => {
    useKanbanSidePanel().close()
    vi.unstubAllGlobals()
  })

  it('keeps activeScope, filter, columnSort, selection, lastUsedWorkstream and inspector warm across space switches', async () => {
    const sidePanel = useKanbanSidePanel()

    await app.openProject(A)
    await kanban.init()

    kanban.setActiveScope('WS1')
    kanban.setBoardFilter({ text: 'auth' })
    kanban.setColumnSort('todo', { key: 'priority', dir: 'desc' })
    kanban.selectCard('card-a1', 'replace')
    kanban.setLastUsedWorkstream('WS1')
    sidePanel.openCard('card-a1')

    expect(kanban.activeScope).toBe('WS1')
    expect(sidePanel.editingCard.value?.taskId).toBe('card-a1')

    // Switch to Space B: B starts fresh at All Work with no filter/sort/selection/inspector.
    await app.openProject(B)
    await vi.waitFor(() => expect(kanban.hasLoaded).toBe(true))

    expect(shownSpaceId.value).toBe(ID_B)
    expect(kanban.activeScope).toBe('all')
    expect(kanban.boardFilter.text).toBe('')
    expect(kanban.columnSortFor('todo')).toEqual({ key: 'order', dir: 'asc' })
    expect(kanban.selectedCardIds.size).toBe(0)
    expect(kanban.lastUsedWorkstream).toBeNull()
    expect(sidePanel.activePanel.value).toBeNull()
    expect(sidePanel.editingCard.value).toBeNull()

    // Give Space B its own scope & sort.
    kanban.setActiveScope('WS9')
    kanban.setColumnSort('todo', { key: 'title', dir: 'asc' })

    // Switch back to Space A: A's full view state is restored.
    await app.openProject(A)
    await vi.waitFor(() => expect(kanban.hasLoaded).toBe(true))

    expect(shownSpaceId.value).toBe(ID_A)
    expect(kanban.activeScope).toBe('WS1')
    expect(kanban.boardFilter.text).toBe('auth')
    expect(kanban.columnSortFor('todo')).toEqual({ key: 'priority', dir: 'desc' })
    expect([...kanban.selectedCardIds]).toEqual(['card-a1'])
    expect(kanban.selectedColumnId).toBe('todo')
    expect(kanban.lastUsedWorkstream).toBe('WS1')
    expect(sidePanel.activePanel.value).toBe('card')
    expect(sidePanel.editingCard.value?.taskId).toBe('card-a1')

    // Switch back to Space B: B's view state is also intact.
    await app.openProject(B)
    await vi.waitFor(() => expect(kanban.hasLoaded).toBe(true))

    expect(kanban.activeScope).toBe('WS9')
    expect(kanban.columnSortFor('todo')).toEqual({ key: 'title', dir: 'asc' })
    expect(sidePanel.activePanel.value).toBeNull()
  })

  it('drops a closed space view state so reopening it starts cold at All Work', async () => {
    const sidePanel = useKanbanSidePanel()

    await app.openProject(A)
    await kanban.init()
    kanban.setActiveScope('WS1')
    kanban.setBoardFilter({ text: 'auth' })
    sidePanel.openCard('card-a1')

    await app.openProject(B)
    await app.closeSpace(ID_A)

    // Reopening A starts fresh.
    await app.openProject(A)
    await vi.waitFor(() => expect(kanban.hasLoaded).toBe(true))

    expect(kanban.activeScope).toBe('all')
    expect(kanban.boardFilter.text).toBe('')
    expect(sidePanel.activePanel.value).toBeNull()
  })

  it('ignores stale IPC responses from the previous space after a switch', async () => {
    let resolveStaleBoard!: (snap: KanbanBoardSnapshot) => void
    const staleBoardPromise = new Promise<KanbanBoardSnapshot>((r) => {
      resolveStaleBoard = r
    })

    await app.openProject(A)
    ;(h.api.kanbanGetBoard as Mock).mockImplementationOnce(() => staleBoardPromise)
    const staleLoad = kanban.load()

    // Switch to B before A's load resolves.
    await app.openProject(B)
    await kanban.load()
    expect(kanban.allCards.map((c) => c.taskId)).toEqual(['card-b1'])

    // Now A's stale response resolves — must not overwrite B's snapshot.
    resolveStaleBoard(boardA)
    await staleLoad
    expect(kanban.allCards.map((c) => c.taskId)).toEqual(['card-b1'])
  })

  it('drops a ticket reply that arrives after another space is shown', async () => {
    // Both spaces bind the same tag.
    const ticket = { provider: 'jira', key: 'PROJ-1', url: 'https://x.test/PROJ-1' }
    const bound = { ...wsA, workstreams: [{ ...wsA.workstreams[0], ticket }] }
    const replies: Array<(value: unknown) => void> = []
    const pending = vi.fn(() => new Promise((resolve) => replies.push(resolve)))
    Object.assign(h.api, {
      workstreamGetSnapshot: vi.fn(async () => bound),
      trackerListSnapshots: vi.fn(async () => []),
      trackerGetSnapshot: pending,
      trackerRefreshWorkstream: pending
    })
    await app.openProject(A)
    await kanban.init()
    const late = [kanban.refreshWorkstreamTicket('WS1'), kanban.loadTicketSnapshot('WS1')]

    await app.openProject(B)
    await vi.waitFor(() => expect(kanban.workstreams).toHaveLength(1))
    const current = kanban.refreshWorkstreamTicket('WS1')
    replies[0]({ snapshot: { workstreamTag: 'WS1', ticketKey: 'from A' } })
    replies[1]({ workstreamTag: 'WS1', ticketKey: 'from A' })
    await Promise.all(late)

    expect(kanban.ticketSnapshotFor('WS1')).toBeUndefined()
    expect(kanban.isTicketRefreshing('WS1')).toBe(true)
    replies[2]({ snapshot: { workstreamTag: 'WS1', ticketKey: 'from B' } })
    await current
    expect(kanban.ticketSnapshotFor('WS1')?.ticketKey).toBe('from B')
    expect(kanban.isTicketRefreshing('WS1')).toBe(false)
  })

  it('loads the next space when the first board load for a chat widget was still running', async () => {
    let finishA!: (board: KanbanBoardSnapshot) => void
    ;(h.api.kanbanGetBoard as Mock).mockReturnValueOnce(
      new Promise<KanbanBoardSnapshot>((resolve) => (finishA = resolve))
    )
    await app.openProject(A)
    const loadingA = kanban.ensureLoaded()

    await app.openProject(B)
    finishA(boardA)
    await loadingA
    await kanban.ensureLoaded()

    await vi.waitFor(() => expect(kanban.cardByTaskId('card-b1')).toBeDefined())
    expect(kanban.cardByTaskId('card-a1')).toBeUndefined()
  })
})
