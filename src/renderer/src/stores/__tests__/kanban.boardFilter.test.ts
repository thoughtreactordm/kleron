import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useKanbanStore } from '../kanban'
import type { KanbanBoardSnapshot, KanbanCard } from '@shared/kanban'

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

  it('ORs values within a facet and ANDs facets together', async () => {
    const kanban = await loaded()
    kanban.setBoardFilter({ priorities: ['high', 'urgent'] })
    expect(ids(kanban.filterBoardCards(cards))).toEqual(['01A', '01B'])
    kanban.setBoardFilter({ labels: ['ui'] })
    expect(ids(kanban.filterBoardCards(cards))).toEqual(['01B'])
    expect(kanban.boardFacetCount).toBe(3)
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
