import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import type { KanbanCard, KanbanColumn } from '@shared/kanban'
import KanbanBoard from '@renderer/components/panels/kanban/KanbanBoard.vue'
import { useKanbanStore } from '@renderer/stores/kanban'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

// The keyboard-operable board (WS49-4): cards take focus, arrows walk between
// them, Enter opens, Space selects, Alt+Arrow moves and the move is announced.

const COLUMNS: KanbanColumn[] = [
  { id: 'todo', title: 'To Do', order: 0 },
  { id: 'doing', title: 'In Progress', order: 1 }
]

function card(taskId: string, status: string, order: number): KanbanCard {
  return {
    taskId,
    title: `Card ${taskId}`,
    status,
    priority: 'medium',
    labels: [],
    created: '2026-12-01T00:00:00.000Z',
    updated: '2026-12-01T00:00:00.000Z',
    order,
    body: '',
    extra: {}
  }
}

describe('KanbanBoard', () => {
  let wrapper: VueWrapper
  let api: Record<string, unknown>

  beforeEach(() => {
    api = stubWindowApi({
      kanbanMoveCard: vi.fn(async (taskId: string, status: string, order?: number) => ({
        ...card(taskId, status, order ?? 0)
      }))
    })
  })
  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountBoard(): Promise<ReturnType<typeof useKanbanStore>> {
    const cards = [card('a', 'todo', 0), card('b', 'todo', 1), card('c', 'doing', 0)]
    const mounted = mountInApp(KanbanBoard, {
      props: { columns: COLUMNS, cards, density: 'comfortable' }
    })
    wrapper = mounted.wrapper
    const kanban = useKanbanStore()
    kanban.snapshot = {
      board: { version: 1, columns: COLUMNS },
      cards,
      checks: { status: 'missing' }
    }
    await settle()
    return kanban
  }

  const cardEl = (id: string): HTMLElement =>
    document.querySelector<HTMLElement>(`[data-kanban-card="${id}"]`)!

  it('renders every column and card, with a polite status region', async () => {
    await mountBoard()
    expect(document.querySelectorAll('[data-column-id]')).toHaveLength(2)
    for (const id of ['a', 'b', 'c']) expect(cardEl(id)).not.toBeNull()
    expect(document.querySelector('[role="status"]')).not.toBeNull()
  })

  it('makes cards focusable and walks them with the arrow keys', async () => {
    await mountBoard()
    const a = cardEl('a')
    expect(a.tabIndex).toBe(0)
    a.focus()
    press('ArrowDown')
    expect(document.activeElement).toBe(cardEl('b'))
    press('ArrowRight')
    expect(document.activeElement).toBe(cardEl('c'))
    press('ArrowLeft')
    expect(document.activeElement?.getAttribute('data-kanban-card')).toMatch(/^[ab]$/)
  })

  it('opens the focused card on Enter', async () => {
    await mountBoard()
    cardEl('b').focus()
    press('Enter')
    const inner = wrapper.findComponent(KanbanBoard)
    expect(inner.emitted('edit')?.[0]?.[0]).toMatchObject({ taskId: 'b' })
  })

  it('selects the focused card on Space and clears on Escape', async () => {
    const kanban = await mountBoard()
    cardEl('a').focus()
    press(' ')
    expect([...kanban.selectedCardIds]).toEqual(['a'])
    press('Escape')
    expect(kanban.selectedCardIds.size).toBe(0)
  })

  it('moves the focused card a column with Alt+ArrowRight and announces it', async () => {
    const kanban = await mountBoard()
    cardEl('a').focus()
    press('ArrowRight', { altKey: true })
    await settle()
    expect(api.kanbanMoveCard).toHaveBeenCalledWith('a', 'doing', undefined)
    expect(kanban.cardByTaskId('a')?.status).toBe('doing')
    await settle()
    expect(document.querySelector('[role="status"]')?.textContent).toMatch(/In Progress/)
  })
})
