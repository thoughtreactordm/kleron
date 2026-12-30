// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness } from '@renderer/stores/__tests__/_harness'
import { useKanbanStore } from '@renderer/stores/kanban'
import { KANBAN_CARD_MIME, type KanbanBoardSnapshot } from '@shared/kanban'
import { useKanbanDnd } from '../useKanbanDnd'

// Manual order a1, b1, a2, b2; grouped by workstream it shows a1, a2, b1, b2.
const ORDER = ['a1', 'b1', 'a2', 'b2']

let kanban: ReturnType<typeof useKanbanStore>

beforeEach(() => {
  const mock = setupHarness()
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
  kanban = useKanbanStore()
  const card = (taskId: string, status: string, order: number): object => ({
    taskId,
    title: taskId,
    status,
    order,
    workstream: taskId[0],
    labels: [],
    created: '',
    updated: ''
  })
  kanban.snapshot = {
    board: { version: 1, columns: [{ id: 'todo' }, { id: 'doing' }] },
    cards: [...ORDER.map((id, i) => card(id, 'todo', i)), card('a3', 'doing', 0)]
  } as unknown as KanbanBoardSnapshot
  mock.api.kanbanMoveCard = vi.fn(async (taskId: string, status: string, order?: number) => ({
    ...kanban.cardByTaskId(taskId)!,
    status,
    ...(order !== undefined && { order })
  }))
})

async function drop(
  taskId: string,
  index: number,
  shown: string[][],
  grouped: boolean
): Promise<void> {
  const body = document.createElement('div')
  body.innerHTML = shown
    .map((ids) => {
      const cards = ids.map((id) => `<div data-kanban-card="${id}"></div>`).join('')
      return grouped ? `<div data-workstream-group="${ids[0][0]}">${cards}</div>` : cards
    })
    .join('')
  const event = {
    preventDefault: () => {},
    currentTarget: body,
    dataTransfer: {
      getData: (type: string) => (type === KANBAN_CARD_MIME ? JSON.stringify({ taskId }) : '')
    }
  } as unknown as DragEvent
  useKanbanDnd().onColumnDrop(event, 'todo', index)
  await new Promise((r) => setTimeout(r))
}

const todo = (): string[] => kanban.cardsByColumn.todo.map((c) => c.taskId)

describe('dropping a card on a column', () => {
  it('places it after the last card of its own group, not ahead of the next group', async () => {
    await drop(
      'a1',
      2,
      [
        ['a1', 'a2'],
        ['b1', 'b2']
      ],
      true
    )
    expect(todo().filter((id) => id.startsWith('a'))).toEqual(['a2', 'a1'])
  })

  it('places it ahead of the first card of its own group', async () => {
    await drop(
      'b2',
      2,
      [
        ['a1', 'a2'],
        ['b1', 'b2']
      ],
      true
    )
    expect(todo().filter((id) => id.startsWith('b'))).toEqual(['b2', 'b1'])
  })

  it('leaves the manual order alone in a column with another sort', async () => {
    kanban.setColumnSort('todo', { key: 'title', dir: 'asc' })
    await drop('b2', 0, [['a1', 'a2', 'b1', 'b2']], false)
    expect(todo()).toEqual(ORDER)
    await drop('a3', 0, [['a1', 'a2', 'b1', 'b2']], false)
    expect(todo()).toEqual([...ORDER, 'a3'])
  })
})
