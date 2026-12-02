import { nextTick } from 'vue'
import type { KanbanCard, KanbanColumn } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { planKanbanMove, type KanbanMoveDirection } from '@renderer/utils/kanbanMove'

export type { KanbanMoveDirection } from '@renderer/utils/kanbanMove'

/**
 * Focus a card on the board. Each warm space keeps its board mounted, so pick
 * the copy that is actually rendered (a hidden grid's has no layout box).
 */
export function focusKanbanCard(card: KanbanCard, root: ParentNode): void {
  const column = root.querySelector(`[data-column-id="${CSS.escape(card.status)}"]`)
  const els = column?.querySelectorAll<HTMLElement>(
    `[data-kanban-card="${CSS.escape(card.taskId)}"]`
  )
  const el = Array.from(els ?? []).find((e) => e.getClientRects().length > 0)
  el?.focus()
}

/**
 * Keyboard card moves for the board and the palette: plan the move, write it
 * through the store's optimistic `moveCard`, and announce the result in the
 * board's live region. Focus follows the card to where it landed, looked up
 * under `root` (the board) or, from the palette, the whole document.
 */
export function useKanbanCardMoves(): {
  moveCardBy: (
    card: KanbanCard,
    direction: KanbanMoveDirection,
    root?: ParentNode | null
  ) => Promise<void>
} {
  const kanban = useKanbanStore()
  const settings = useSettingsStore()

  function visibleColumns(): KanbanColumn[] {
    const hidden = new Set(settings.get('kanban.hiddenColumns') as string[])
    return kanban.columns.filter((c) => !hidden.has(c.id))
  }

  async function moveCardBy(
    card: KanbanCard,
    direction: KanbanMoveDirection,
    root?: ParentNode | null
  ): Promise<void> {
    const columnCards = kanban.cardsByColumn[card.status] ?? []
    const plan = planKanbanMove({
      card,
      direction,
      columns: visibleColumns(),
      columnCards,
      shownCards: kanban.filterBoardCards(columnCards),
      sorted: kanban.isColumnSorted(card.status)
    })
    if (plan.kind === 'blocked') {
      kanban.announce(plan.message)
      return
    }

    // `moveCard` applies its optimistic copy before it awaits the write, so the
    // card has re-rendered in place by the next tick.
    const writes =
      plan.kind === 'column'
        ? [kanban.moveCard(card.taskId, plan.column.id)]
        : plan.orders.map((o) => kanban.moveCard(o.taskId, card.status, o.order))
    if (plan.kind === 'column') kanban.selectCard(card.taskId)
    await nextTick()
    const moved = kanban.cardByTaskId(card.taskId)
    if (moved) focusKanbanCard(moved, root ?? document)
    kanban.announce(
      plan.kind === 'column'
        ? `Moved “${card.title}” to ${plan.column.title}.`
        : `Moved “${card.title}” to position ${plan.position} of ${plan.total}.`
    )

    try {
      await Promise.all(writes)
    } catch (error) {
      kanban.announce(`Couldn't move “${card.title}”.`)
      notifyError({ title: `Couldn't move “${card.title}”`, error })
    }
  }

  return { moveCardBy }
}
