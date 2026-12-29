import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useKanbanStore } from '../kanban'
import type { KanbanBoardSnapshot, KanbanCard } from '@shared/kanban'

function card(taskId: string, status: string, order: number, created: string): KanbanCard {
  return {
    taskId,
    title: taskId,
    status,
    priority: 'none',
    labels: [],
    order,
    body: '',
    created,
    updated: created,
    extra: {}
  }
}

describe('kanban moveCards', () => {
  let mock: ApiMock
  let kanban: ReturnType<typeof useKanbanStore>

  beforeEach(() => {
    mock = setupHarness()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    kanban = useKanbanStore()
    const cards = [
      card('a', 'todo', 0, '2026-01-01'),
      card('b', 'todo', 5, '2026-01-02'),
      card('c', 'todo', 9, '2026-01-03'),
      card('x', 'doing', 0, '2026-01-04'),
      card('y', 'doing', 1, '2026-01-05')
    ]
    kanban.snapshot = {
      board: { version: 1, columns: [{ id: 'todo' }, { id: 'doing' }] },
      cards
    } as unknown as KanbanBoardSnapshot
    mock.api.kanbanMoveCard = vi.fn(async (taskId: string, status: string, order?: number) => ({
      ...kanban.cardByTaskId(taskId)!,
      status,
      ...(order !== undefined && { order })
    }))
  })

  const todo = (): string[] => kanban.cardsByColumn.todo.map((c) => c.taskId)

  it('places the cards ahead of the given one, in their own order', async () => {
    await kanban.moveCards(['y', 'x'], 'todo', 'b')
    expect(todo()).toEqual(['a', 'x', 'y', 'b', 'c'])
  })

  it('reorders within a column, and leaves a card dropped on itself in place', async () => {
    await kanban.moveCards(['a'], 'todo', 'c')
    expect(todo()).toEqual(['b', 'a', 'c'])
    await kanban.moveCards(['a'], 'todo', 'a')
    expect(todo()).toEqual(['b', 'a', 'c'])
  })

  it('appends after the last card when orders have gaps, without touching the others', async () => {
    await kanban.moveCards(['x', 'y'], 'todo')
    expect(todo()).toEqual(['a', 'b', 'c', 'x', 'y'])
    expect(mock.api.kanbanMoveCard).toHaveBeenCalledTimes(2)
  })

  it('puts every card back when one of them cannot be moved', async () => {
    const orders = (): number[] => kanban.cardsByColumn.todo.map((c) => c.order)
    const move = mock.api.kanbanMoveCard as unknown as (
      ...args: [string, string, number?]
    ) => Promise<unknown>
    mock.api.kanbanMoveCard = vi.fn((taskId: string, status: string, order?: number) =>
      taskId === 'b' ? Promise.reject(new Error('locked')) : move(taskId, status, order)
    )
    await expect(kanban.moveCards(['x'], 'todo', 'b')).rejects.toThrow('locked')
    expect(todo()).toEqual(['a', 'b', 'c'])
    expect(orders()).toEqual([0, 5, 9])
    expect(kanban.cardByTaskId('x')!.status).toBe('doing')
  })
})
