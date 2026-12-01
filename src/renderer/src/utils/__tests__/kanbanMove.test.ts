import { describe, it, expect } from 'vitest'
import type { KanbanCard, KanbanColumn } from '@shared/kanban'
import { planKanbanMove, type KanbanMoveInput } from '../kanbanMove'
import { separatorKeyValue } from '../separatorKeys'

const columns = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'doing', title: 'Doing' },
  { id: 'done', title: 'Done' }
] as KanbanColumn[]

function card(taskId: string, order: number, status = 'backlog'): KanbanCard {
  return { taskId, title: taskId.toUpperCase(), status, order } as KanbanCard
}

function input(over: Partial<KanbanMoveInput> & Pick<KanbanMoveInput, 'card'>): KanbanMoveInput {
  const cards = over.columnCards ?? [over.card]
  return {
    direction: 'up',
    columns,
    columnCards: cards,
    shownCards: cards,
    sorted: false,
    ...over
  }
}

describe('planKanbanMove', () => {
  const a = card('a', 0)
  const b = card('b', 1)
  const c = card('c', 2)

  it('swaps a card with the one above and writes only the changed orders', () => {
    const plan = planKanbanMove(input({ card: b, columnCards: [a, b, c] }))
    expect(plan).toEqual({
      kind: 'reorder',
      orders: [
        { taskId: 'b', order: 0 },
        { taskId: 'a', order: 1 }
      ],
      position: 1,
      total: 3
    })
  })

  it('renumbers tied orders left by drag drops', () => {
    const tied = [card('a', 0), card('b', 0), card('c', 0)]
    const plan = planKanbanMove(input({ card: tied[0], direction: 'down', columnCards: tied }))
    expect(plan).toMatchObject({
      kind: 'reorder',
      // b already holds 0, so only a and c are written.
      orders: [
        { taskId: 'a', order: 1 },
        { taskId: 'c', order: 2 }
      ],
      position: 2
    })
  })

  it('steps past a card the filter hides', () => {
    const plan = planKanbanMove(input({ card: c, columnCards: [a, b, c], shownCards: [a, c] }))
    expect(plan).toMatchObject({
      kind: 'reorder',
      orders: [
        { taskId: 'c', order: 0 },
        { taskId: 'a', order: 1 },
        { taskId: 'b', order: 2 }
      ],
      position: 1,
      total: 2
    })
  })

  it('stops at the top and bottom of the column', () => {
    expect(planKanbanMove(input({ card: a, columnCards: [a, b] }))).toEqual({
      kind: 'blocked',
      message: '“A” is already at the top of Backlog.'
    })
    expect(
      planKanbanMove(input({ card: b, direction: 'down', columnCards: [a, b] }))
    ).toMatchObject({ kind: 'blocked' })
  })

  it('refuses to reorder a sorted column', () => {
    const plan = planKanbanMove(input({ card: b, columnCards: [a, b], sorted: true }))
    expect(plan).toMatchObject({ kind: 'blocked', message: expect.stringContaining('Manual') })
  })

  it('moves to the neighbouring visible column', () => {
    const doing = card('d', 0, 'doing')
    expect(planKanbanMove(input({ card: doing, direction: 'right' }))).toEqual({
      kind: 'column',
      column: columns[2]
    })
    expect(planKanbanMove(input({ card: doing, direction: 'left' }))).toEqual({
      kind: 'column',
      column: columns[0]
    })
    expect(
      planKanbanMove(input({ card: doing, direction: 'right', columns: columns.slice(0, 2) }))
    ).toEqual({ kind: 'blocked', message: '“D” is already in the last column.' })
  })
})

describe('separatorKeyValue', () => {
  const bounds = { min: 180, max: 360, step: 16 }
  const key = (k: string, shiftKey = false): KeyboardEvent =>
    ({ key: k, shiftKey }) as KeyboardEvent

  it('steps with the arrows, further with Shift, and clamps', () => {
    expect(separatorKeyValue(key('ArrowRight'), 256, bounds)).toBe(272)
    expect(separatorKeyValue(key('ArrowLeft', true), 256, bounds)).toBe(192)
    expect(separatorKeyValue(key('ArrowLeft', true), 190, bounds)).toBe(180)
  })

  it('jumps to the bounds on Home and End, and ignores other keys', () => {
    expect(separatorKeyValue(key('Home'), 256, bounds)).toBe(180)
    expect(separatorKeyValue(key('End'), 256, bounds)).toBe(360)
    expect(separatorKeyValue(key('a'), 256, bounds)).toBeNull()
  })
})
