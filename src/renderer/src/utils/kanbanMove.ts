import type { KanbanCard, KanbanColumn } from '@shared/kanban'

/** Alt+↑/↓ reorder within the column; Alt+←/→ move to the neighbouring column. */
export type KanbanMoveDirection = 'up' | 'down' | 'left' | 'right'

export type KanbanMovePlan =
  | {
      kind: 'reorder'
      /** Every card in the column whose stored order changes, with its new order. */
      orders: { taskId: string; order: number }[]
      /** 1-based position among the cards the board shows, and how many it shows. */
      position: number
      total: number
    }
  | { kind: 'column'; column: KanbanColumn }
  | { kind: 'blocked'; message: string }

export interface KanbanMoveInput {
  card: KanbanCard
  direction: KanbanMoveDirection
  /** The board's visible columns, in display order. */
  columns: KanbanColumn[]
  /** Every card in the card's column, in manual order. */
  columnCards: KanbanCard[]
  /** The cards the board shows in that column (the filter may hide some). */
  shownCards: KanbanCard[]
  /** True when the column has a display sort other than Manual. */
  sorted: boolean
}

/**
 * Work out what a keyboard move does. Reorders step past the neighbour the board
 * shows (a filtered-out card in between doesn't eat the keypress), then renumber
 * the whole column: drag drops write the insertion index as the order, so ties
 * are common and swapping two orders isn't enough.
 */
export function planKanbanMove(input: KanbanMoveInput): KanbanMovePlan {
  const { card, direction, columns } = input
  const here = columns.findIndex((c) => c.id === card.status)
  const columnTitle = columns[here]?.title ?? card.status

  if (direction === 'left' || direction === 'right') {
    if (here === -1) return { kind: 'blocked', message: `${columnTitle} is hidden.` }
    const target = columns[here + (direction === 'left' ? -1 : 1)]
    if (!target) {
      const edge = direction === 'left' ? 'first' : 'last'
      return { kind: 'blocked', message: `“${card.title}” is already in the ${edge} column.` }
    }
    return { kind: 'column', column: target }
  }

  if (input.sorted) {
    return {
      kind: 'blocked',
      message: `${columnTitle} is sorted. Set its sort to Manual to reorder cards.`
    }
  }
  const shown = input.shownCards
  const at = shown.findIndex((c) => c.taskId === card.taskId)
  const neighbour = shown[at + (direction === 'up' ? -1 : 1)]
  if (at === -1 || !neighbour) {
    const edge = direction === 'up' ? 'top' : 'bottom'
    return {
      kind: 'blocked',
      message: `“${card.title}” is already at the ${edge} of ${columnTitle}.`
    }
  }

  const rest = input.columnCards.filter((c) => c.taskId !== card.taskId)
  const n = rest.findIndex((c) => c.taskId === neighbour.taskId)
  rest.splice(direction === 'up' ? n : n + 1, 0, card)
  const orders = rest.flatMap((c, order) =>
    c.order === order ? [] : [{ taskId: c.taskId, order }]
  )
  return {
    kind: 'reorder',
    orders,
    position: at + (direction === 'up' ? 0 : 2),
    total: shown.length
  }
}
