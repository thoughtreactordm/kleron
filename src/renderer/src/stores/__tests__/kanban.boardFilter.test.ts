import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { UNASSIGNED_WORKSTREAM, useKanbanStore } from '../kanban'
import { KANBAN_FILTER_UNSET, type KanbanBoardSnapshot, type KanbanCard } from '@shared/kanban'

// ---------------------------------------------------------------------------
// Board filter: text terms AND together over a prepared index (id, workstream
// id, title, labels, agent, body); facet values OR within a facet, facets AND.
// ---------------------------------------------------------------------------

function card(taskId: string, extra: Partial<KanbanCard>): KanbanCard {
  return {
    taskId,
    title: taskId,
    status: 'todo',
    priority: 'none',
    labels: [],
    order: 0,
    body: '',
    created: '',
    updated: '',
    extra: {},
    ...extra
  }
}

const cards = [
  card('01A', {
    title: 'Login flow',
    priority: 'high',
    workstream: 'WS31',
    workstreamId: 'WS31-4',
    labels: ['auth']
  }),
  card('01B', { title: 'Logout button', priority: 'urgent', agent: 'claude-opus', labels: ['ui'] }),
  card('01C', { title: 'Docs', priority: 'low', body: 'Explain the login screen' })
]
const snapshot = {
  board: { columns: [{ id: 'todo', title: 'To Do' }] },
  cards
} as unknown as KanbanBoardSnapshot

let mock: ApiMock

beforeEach(() => {
  mock = setupHarness()
  // The Work facet reads the worktree stores, which toast via Nuxt's auto-import.
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
  Object.assign(mock.api, {
    kanbanGetBoard: vi.fn(async () => snapshot),
    workstreamGetSnapshot: vi.fn(async () => null),
    onKanbanChanged: vi.fn(() => vi.fn()),
    onWorkstreamsChanged: vi.fn(() => vi.fn())
  })
})

async function loaded(): Promise<ReturnType<typeof useKanbanStore>> {
  const kanban = useKanbanStore()
  await kanban.ensureLoaded()
  return kanban
}

const ids = (list: KanbanCard[]): string[] => list.map((c) => c.taskId)

describe('kanban board filter', () => {
  it('passes the same list through when nothing filters', async () => {
    const kanban = await loaded()
    expect(kanban.boardFilterActive).toBe(false)
    expect(kanban.filterBoardCards(cards)).toBe(cards)
  })

  it('matches every text term across title, body, ids and workstream ids', async () => {
    const kanban = await loaded()
    kanban.setBoardFilter({ text: 'login' })
    expect(ids(kanban.filterBoardCards(cards))).toEqual(['01A', '01C'])
    kanban.setBoardFilter({ text: 'ws31-4' })
    expect(ids(kanban.filterBoardCards(cards))).toEqual(['01A'])
    kanban.setBoardFilter({ text: 'login screen' })
    expect(ids(kanban.filterBoardCards(cards))).toEqual(['01C'])
  })

  it('matches free-text terms across wave, repo, branch, and ticketKey', async () => {
    const kanban = await loaded()
    const phase1Cards = [
      card('P1', {
        title: 'API pagination',
        wave: 'Wave Alpha',
        repo: 'backend-api',
        branch: 'feat/PROJ-124-pagination',
        ticketKey: 'PROJ-124'
      }),
      card('P2', {
        title: 'Web table',
        wave: 'Wave Beta',
        repo: 'frontend-web',
        branch: 'feat/PROJ-125-table',
        ticketKey: 'PROJ-125'
      })
    ]
    kanban.snapshot = { ...snapshot, cards: phase1Cards }

    kanban.setBoardFilter({ text: 'alpha' })
    expect(ids(kanban.filterBoardCards(phase1Cards))).toEqual(['P1'])

    kanban.setBoardFilter({ text: 'wave beta' })
    expect(ids(kanban.filterBoardCards(phase1Cards))).toEqual(['P2'])

    kanban.setBoardFilter({ text: 'frontend-web' })
    expect(ids(kanban.filterBoardCards(phase1Cards))).toEqual(['P2'])

    kanban.setBoardFilter({ text: 'pagination' })
    expect(ids(kanban.filterBoardCards(phase1Cards))).toEqual(['P1'])

    kanban.setBoardFilter({ text: 'proj-125' })
    expect(ids(kanban.filterBoardCards(phase1Cards))).toEqual(['P2'])

    kanban.setBoardFilter({ text: 'backend-api proj-124' })
    expect(ids(kanban.filterBoardCards(phase1Cards))).toEqual(['P1'])

    kanban.setBoardFilter({ text: 'backend-api proj-125' })
    expect(ids(kanban.filterBoardCards(phase1Cards))).toEqual([])
  })

  it('fuzzy-matches shorthand and separator-variant queries like w52 and w5/2 without matching unrelated ULIDs', async () => {
    const kanban = await loaded()
    const fuzzyCards = [
      card('01ZZZZZZZZZZZZZZZZZZZZZZZZ', {
        title: 'Polish scope deck',
        workstream: 'WS52',
        workstreamId: 'WS52-3'
      }),
      card('01WAAA5AAA2AAAAAAAAAAAAAAA', {
        title: 'Unrelated billing card',
        workstream: 'WS10',
        workstreamId: 'WS10-1'
      })
    ]
    kanban.snapshot = { ...snapshot, cards: fuzzyCards }

    kanban.setBoardFilter({ text: 'w52' })
    expect(ids(kanban.filterBoardCards(fuzzyCards))).toEqual(['01ZZZZZZZZZZZZZZZZZZZZZZZZ'])

    kanban.setBoardFilter({ text: 'w5/2' })
    expect(ids(kanban.filterBoardCards(fuzzyCards))).toEqual(['01ZZZZZZZZZZZZZZZZZZZZZZZZ'])

    kanban.setBoardFilter({ text: 'ws52' })
    expect(ids(kanban.filterBoardCards(fuzzyCards))).toEqual(['01ZZZZZZZZZZZZZZZZZZZZZZZZ'])
  })

  it('ORs values within a facet and ANDs facets together', async () => {
    const kanban = await loaded()
    kanban.setBoardFilter({ priorities: ['high', 'urgent'] })
    expect(ids(kanban.filterBoardCards(cards))).toEqual(['01A', '01B'])
    kanban.setBoardFilter({ labels: ['ui'] })
    expect(ids(kanban.filterBoardCards(cards))).toEqual(['01B'])
    expect(kanban.boardFacetCount).toBe(3)
  })

  it('matches unset fields through the None choice', async () => {
    const kanban = await loaded()
    kanban.setBoardFilter({ agents: [KANBAN_FILTER_UNSET] })
    expect(ids(kanban.filterBoardCards(cards))).toEqual(['01A', '01C'])
    kanban.setBoardFilter({ agents: [KANBAN_FILTER_UNSET, 'claude-opus'] })
    expect(ids(kanban.filterBoardCards(cards))).toEqual(['01A', '01B', '01C'])
  })

  it('splits cards into ready and blocked by their open dependencies', async () => {
    const kanban = await loaded()
    const deps = [
      card('D1', { status: 'done' }),
      card('D2', { status: 'todo' }),
      card('R1', { dependsOn: ['D1', 'deleted-card'] }),
      card('B1', { dependsOn: ['D1', 'D2'] })
    ]
    kanban.snapshot = { ...snapshot, cards: deps }
    kanban.setBoardFilter({ readiness: ['ready'] })
    // D1 is done (neither), D2 and R1 have nothing open.
    expect(ids(kanban.filterBoardCards(deps))).toEqual(['D2', 'R1'])
    kanban.setBoardFilter({ readiness: ['blocked'] })
    expect(ids(kanban.filterBoardCards(deps))).toEqual(['B1'])
  })

  it('buckets cards by when they were last updated', async () => {
    const kanban = await loaded()
    const ago = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString()
    const aged = [
      card('NOW', { updated: new Date().toISOString() }),
      card('WEEK', { updated: ago(3) }),
      card('OLD', { updated: ago(45) }),
      card('BAD', { updated: 'not a date' })
    ]
    kanban.setBoardFilter({ updated: ['week'] })
    expect(ids(kanban.filterBoardCards(aged))).toEqual(['NOW', 'WEEK'])
    kanban.setBoardFilter({ updated: ['today', 'stale'] })
    expect(ids(kanban.filterBoardCards(aged))).toEqual(['NOW', 'OLD'])
  })

  it('treats cards with no binding as not started', async () => {
    const kanban = await loaded()
    kanban.setBoardFilter({ workStates: ['unbound'] })
    expect(ids(kanban.filterBoardCards(cards))).toEqual(['01A', '01B', '01C'])
    kanban.setBoardFilter({ workStates: ['running'] })
    expect(kanban.filterBoardCards(cards)).toEqual([])
  })

  it('reports hidden cards so their exit skips the animation', async () => {
    const kanban = await loaded()
    kanban.setBoardFilter({ agents: ['claude-opus'] })
    expect(kanban.isHiddenByFilter('01A')).toBe(true)
    expect(kanban.isHiddenByFilter('01B')).toBe(false)
    expect(kanban.isHiddenByFilter('gone')).toBe(false)
    kanban.clearBoardFilter()
    expect(kanban.isHiddenByFilter('01A')).toBe(false)
  })
})

describe('kanban filter-safe selection & scope helpers (WS51-1)', () => {
  const orderedCards = [
    card('C1', { title: 'Alpha auth', order: 0, priority: 'high', workstream: 'WS1' }),
    card('C2', { title: 'Hidden middle', order: 1, priority: 'low', workstream: 'WS2' }),
    card('C3', { title: 'Beta auth', order: 2, priority: 'high', workstream: 'WS1' }),
    card('C4', { title: 'Gamma unassigned', order: 3, priority: 'high' })
  ]

  async function loadedOrdered(): Promise<ReturnType<typeof useKanbanStore>> {
    const kanban = await loaded()
    kanban.snapshot = {
      board: { version: 5, columns: [{ id: 'todo', title: 'To Do', order: 0 }] },
      cards: orderedCards,
      checks: { status: 'missing' }
    }
    return kanban
  }

  it('Shift-range select only includes visible cards when a board filter is active', async () => {
    const kanban = await loadedOrdered()
    kanban.setBoardFilter({ priorities: ['high'] })

    kanban.selectCard('C1', 'replace')
    kanban.selectCard('C3', 'range')

    expect([...kanban.selectedCardIds]).toEqual(['C1', 'C3'])
    expect(kanban.selectedCardIds.has('C2')).toBe(false)
  })

  it('selectAllInColumn only selects visible cards under active filter and scope', async () => {
    const kanban = await loadedOrdered()
    kanban.setBoardFilter({ priorities: ['high'] })

    kanban.selectAllInColumn('todo')
    expect([...kanban.selectedCardIds]).toEqual(['C1', 'C3', 'C4'])
    expect(kanban.selectedCardIds.has('C2')).toBe(false)

    // Scoping to WS1 further narrows Select All to visible WS1 cards only.
    kanban.setActiveScope('WS1')
    kanban.selectAllInColumn('todo')
    // Already all selected (C1, C3 were kept after prune) → toggles off, then selects [C1, C3].
    expect([...kanban.selectedCardIds]).toEqual([])
    kanban.selectAllInColumn('todo')
    expect([...kanban.selectedCardIds]).toEqual(['C1', 'C3'])
  })

  it('prunes newly hidden cards and clears stale anchor when filter or scope changes', async () => {
    const kanban = await loadedOrdered()
    kanban.selectAllInColumn('todo')
    expect([...kanban.selectedCardIds]).toEqual(['C1', 'C2', 'C3', 'C4'])
    expect(kanban.selectionAnchor).toBe('C4')

    // Narrow filter to low priority: only C2 survives; anchor C4 is hidden and cleared.
    kanban.setBoardFilter({ priorities: ['low'] })
    expect([...kanban.selectedCardIds]).toEqual(['C2'])
    expect(kanban.selectionAnchor).toBeNull()

    // Switch scope to WS1: C2 (in WS2) is pruned too.
    kanban.clearBoardFilter()
    kanban.selectCard('C2', 'replace')
    expect(kanban.selectionAnchor).toBe('C2')
    kanban.setActiveScope('WS1')
    expect([...kanban.selectedCardIds]).toEqual([])
    expect(kanban.selectionAnchor).toBeNull()
  })

  it('ignores direct selection attempts on hidden cards', async () => {
    const kanban = await loadedOrdered()
    kanban.setBoardFilter({ priorities: ['high'] })
    kanban.selectCard('C2', 'replace')
    expect(kanban.selectedCardIds.size).toBe(0)
  })

  it('groups visible cards by workstream and selects only visible cards in a group', async () => {
    const kanban = await loadedOrdered()
    kanban.setBoardFilter({ priorities: ['high'] })

    const groups = kanban.visibleGroupsByColumn['todo']
    expect(groups.map((g) => g.key)).toEqual(['WS1', UNASSIGNED_WORKSTREAM])
    expect(ids(groups[0].cards)).toEqual(['C1', 'C3'])
    expect(ids(groups[1].cards)).toEqual(['C4'])

    kanban.selectGroupInColumn('todo', 'WS1')
    expect([...kanban.selectedCardIds]).toEqual(['C1', 'C3'])
    // Calling again toggles the group selection off.
    kanban.selectGroupInColumn('todo', 'WS1')
    expect([...kanban.selectedCardIds]).toEqual([])
  })
})
