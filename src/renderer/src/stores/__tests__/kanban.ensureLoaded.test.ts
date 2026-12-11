import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useKanbanStore } from '../kanban'
import type { KanbanBoardSnapshot, KanbanCard } from '@shared/kanban'

// ---------------------------------------------------------------------------
// Chat widgets resolve cards with the Kanban panel closed. `ensureLoaded` must
// load (never create) the board, share one load across callers, and keep the
// `kanban:changed` listener alive through the panel's unmount teardown.
// ---------------------------------------------------------------------------

const card = { taskId: '01CARD', title: 'A card', status: 'todo', order: 0 } as KanbanCard
const snapshot = {
  board: { columns: [{ id: 'todo', title: 'To Do' }] },
  cards: [card]
} as unknown as KanbanBoardSnapshot

let mock: ApiMock
let unsubscribe: ReturnType<typeof vi.fn>

beforeEach(() => {
  mock = setupHarness()
  unsubscribe = vi.fn()
  Object.assign(mock.api, {
    kanbanInit: vi.fn(),
    kanbanGetBoard: vi.fn(async () => snapshot),
    workstreamGetSnapshot: vi.fn(async () => null),
    onKanbanChanged: vi.fn(() => unsubscribe),
    onWorkstreamsChanged: vi.fn(() => vi.fn())
  })
})

describe('kanban ensureLoaded', () => {
  it('loads the board without creating it', async () => {
    const kanban = useKanbanStore()
    await kanban.ensureLoaded()
    expect(kanban.cardByTaskId('01CARD')).toEqual(card)
    expect(mock.api.kanbanInit).not.toHaveBeenCalled()
    expect(mock.api.onKanbanChanged).toHaveBeenCalledTimes(1)
  })

  it('shares one load across concurrent and repeat callers', async () => {
    const kanban = useKanbanStore()
    await Promise.all([kanban.ensureLoaded(), kanban.ensureLoaded()])
    await kanban.ensureLoaded()
    expect(mock.api.kanbanGetBoard).toHaveBeenCalledTimes(1)
  })

  it('keeps the watcher live after the panel tears down', async () => {
    const kanban = useKanbanStore()
    await kanban.init()
    await kanban.ensureLoaded()
    kanban.teardown()
    expect(unsubscribe).not.toHaveBeenCalled()
  })

  it('retries after a failed load', async () => {
    const kanban = useKanbanStore()
    ;(mock.api.kanbanGetBoard as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('boom'))
    await kanban.ensureLoaded()
    expect(kanban.cardByTaskId('01CARD')).toBeUndefined()
    await kanban.ensureLoaded()
    expect(kanban.cardByTaskId('01CARD')).toEqual(card)
  })

  it('deduplicates init() after boot pre-warm without re-fetching or flashing loading', async () => {
    const kanban = useKanbanStore()
    await Promise.all([kanban.init(), kanban.init()])
    expect(mock.api.kanbanGetBoard).toHaveBeenCalledTimes(1)
    expect(kanban.hasLoaded).toBe(true)

    // Subsequent init() from KanbanPanel.onMounted() reuses the hydrated snapshot.
    await kanban.init()
    expect(mock.api.kanbanGetBoard).toHaveBeenCalledTimes(1)
    expect(kanban.loading).toBe(false)
  })
})
