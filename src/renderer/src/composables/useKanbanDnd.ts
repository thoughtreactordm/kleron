// The active drag payload lives at module scope because the drag source and drop target are
// different component instances. Human drags may drop on any column, including `done`; only the
// kickoff and agent path gates `done`.

import { notifyError } from '@renderer/utils/notifyError'
import { ref } from 'vue'
import { KANBAN_CARD_MIME } from '@shared/kanban'
import type { KanbanCard, KanbanCardDragPayload, KanbanCardUpdate } from '@shared/kanban'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import type { ContextCard } from '@shared/contextCards'
import { buildKanbanContextCard } from '@renderer/utils/kanbanContextCard'
import { setPillDragImage } from '@renderer/utils/dragImage'
import { useKanbanStore } from '../stores/kanban'

const activeDrag = ref<KanbanCardDragPayload | null>(null)

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useKanbanDnd() {
  const kanban = useKanbanStore()

  /** Insertion index highlighted in *this* column while a card hovers over it. */
  const dropIndex = ref<number | null>(null)

  function buildContextCard(c: KanbanCard): ContextCard {
    const col = kanban.columns.find((x) => x.id === c.status)
    return buildKanbanContextCard(c, col?.title)
  }

  function onCardDragStart(e: DragEvent, card: KanbanCard): void {
    if (!kanban.isCardSelected(card.taskId)) kanban.selectCard(card.taskId, 'replace')
    const taskIds = [...kanban.selectedCardIds]
    const isGroup = taskIds.length > 1
    const payload: KanbanCardDragPayload = {
      taskId: card.taskId,
      fromStatus: card.status,
      taskIds: isGroup ? taskIds : undefined
    }
    activeDrag.value = payload
    if (e.dataTransfer) {
      e.dataTransfer.setData(KANBAN_CARD_MIME, JSON.stringify(payload))

      // Also set the context-card MIME so the chat ContextCardStrip accepts this
      // drag as a pin-to-chat drop target.
      const dragCards = isGroup
        ? taskIds
            .map((id) => kanban.allCards.find((c) => c.taskId === id))
            .filter((c): c is KanbanCard => !!c)
            .map(buildContextCard)
        : [buildContextCard(card)]
      e.dataTransfer.setData(
        CONTEXT_CARD_MIME,
        JSON.stringify(dragCards.length === 1 ? dragCards[0] : dragCards)
      )

      e.dataTransfer.effectAllowed = 'copyMove'
      if (isGroup) setPillDragImage(e.dataTransfer, `${taskIds.length} cards`)
    }
  }

  /**
   * Drag an entire in-column workstream group (all its visible cards) together
   * in one operation, without disturbing the user's card selection.
   */
  function onGroupDragStart(e: DragEvent, cards: KanbanCard[], label: string): void {
    if (!cards.length) return
    const taskIds = cards.map((c) => c.taskId)
    const payload: KanbanCardDragPayload = {
      taskId: cards[0].taskId,
      fromStatus: cards[0].status,
      taskIds
    }
    activeDrag.value = payload
    if (e.dataTransfer) {
      e.dataTransfer.setData(KANBAN_CARD_MIME, JSON.stringify(payload))
      const dragCards = cards.map(buildContextCard)
      e.dataTransfer.setData(
        CONTEXT_CARD_MIME,
        JSON.stringify(dragCards.length === 1 ? dragCards[0] : dragCards)
      )
      e.dataTransfer.effectAllowed = 'copyMove'
      setPillDragImage(
        e.dataTransfer,
        `${label} · ${cards.length} ${cards.length === 1 ? 'card' : 'cards'}`
      )
    }
  }

  function onCardDragEnd(): void {
    activeDrag.value = null
  }

  function readDragPayload(e: DragEvent): KanbanCardDragPayload | null {
    const raw = e.dataTransfer?.getData(KANBAN_CARD_MIME)
    if (raw) {
      try {
        return JSON.parse(raw) as KanbanCardDragPayload
      } catch {
        // Fall back to the module-level payload set on dragstart.
      }
    }
    return activeDrag.value
  }

  /** True when the drag payload includes at least one card with no workstream assigned. */
  function hasUnassignedCardsInDrag(
    payload: KanbanCardDragPayload | null = activeDrag.value
  ): boolean {
    if (!payload) return false
    const ids = payload.taskIds && payload.taskIds.length > 0 ? payload.taskIds : [payload.taskId]
    return ids.some((id) => {
      const card = kanban.cardByTaskId(id)
      return Boolean(card && !card.workstream)
    })
  }

  /**
   * Drop dragged card(s) onto a workstream group: any unassigned card in the
   * drag is assigned to `targetWorkstream` (and moved if `targetStatus` is set);
   * already-assigned cards keep their workstream and only move if `targetStatus` is set.
   */
  async function onDropToWorkstream(
    targetWorkstream: string,
    opts?: { targetStatus?: string; payload?: KanbanCardDragPayload | null }
  ): Promise<void> {
    const payload = opts?.payload ?? activeDrag.value
    activeDrag.value = null
    if (!payload) return
    const rawIds =
      payload.taskIds && payload.taskIds.length > 0 ? payload.taskIds : [payload.taskId]
    const ordered = [...rawIds].sort((a, b) => {
      const ca = kanban.cardByTaskId(a)
      const cb = kanban.cardByTaskId(b)
      return (ca?.order ?? 0) - (cb?.order ?? 0)
    })
    let assignedAny = false
    try {
      for (const id of ordered) {
        const card = kanban.cardByTaskId(id)
        if (!card) continue
        if (!card.workstream) {
          const patch: KanbanCardUpdate = { workstream: targetWorkstream }
          if (opts?.targetStatus !== undefined) {
            patch.status = opts.targetStatus
            patch.order = kanban.nextOrderInColumn(opts.targetStatus)
          }
          await kanban.updateCard(id, patch)
          assignedAny = true
        } else if (opts?.targetStatus !== undefined) {
          await kanban.moveCard(id, opts.targetStatus)
        }
      }
      if (assignedAny) kanban.setLastUsedWorkstream(targetWorkstream)
    } catch (err) {
      notifyError({ title: 'Could not move card', error: err })
    }
  }

  function onColumnDragOver(e: DragEvent): void {
    if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    dropIndex.value = computeDropIndex(e)
  }

  /** Collapsed column rail drop-over: accepts card/group drops at the end of the column. */
  function onRailDragOver(e: DragEvent, appendIndex: number): void {
    if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    dropIndex.value = appendIndex
  }

  function onColumnDragLeave(e: DragEvent): void {
    const related = e.relatedTarget as Node | null
    if (!related || !(e.currentTarget as HTMLElement).contains(related)) {
      dropIndex.value = null
    }
  }

  function onColumnDrop(e: DragEvent, targetStatus: string, fixedIndex?: number): void {
    e.preventDefault()
    const index = fixedIndex ?? dropIndex.value ?? computeDropIndex(e)
    dropIndex.value = null

    const raw = e.dataTransfer?.getData(KANBAN_CARD_MIME)
    if (raw) {
      try {
        activeDrag.value = JSON.parse(raw) as KanbanCardDragPayload
      } catch {
        // Fall back to the module-level payload set on dragstart.
      }
    }
    void onDrop(targetStatus, dropBefore(e, targetStatus, index))
  }

  /**
   * The card to insert ahead of, or undefined for the end. In a column grouped by workstream, the
   * card shown after a group's last one starts another group, so take the last one's own successor.
   */
  function dropBefore(e: DragEvent, status: string, index: number): string | undefined {
    const [last, next] = [index - 1, index].map((i) => columnCardEls(e)[i])
    const grouped = next?.closest('[data-workstream-group]')
    const dragged = activeDrag.value && kanban.cardByTaskId(activeDrag.value.taskId)?.workstream
    const inDraggedGroup = (el?: HTMLElement): boolean =>
      !!el && kanban.cardByTaskId(el.dataset.kanbanCard!)?.workstream === dragged
    if (!grouped || inDraggedGroup(next) || !inDraggedGroup(last)) return next?.dataset.kanbanCard
    const column = kanban.cardsByColumn[status].map((c) => c.taskId)
    return column[column.indexOf(last.dataset.kanbanCard!) + 1]
  }

  /**
   * Move the active drag card(s) to `targetStatus`, ahead of `beforeId` or at the end. Toasts
   * on failure; the store has already rolled the optimistic move back.
   */
  async function onDrop(targetStatus: string, beforeId?: string): Promise<void> {
    const payload = activeDrag.value
    activeDrag.value = null
    if (!payload) return
    const ids = payload.taskIds ?? [payload.taskId]
    try {
      if (kanban.isColumnSorted(targetStatus)) {
        // The sort places the cards, so leave the manual order alone and only change the column.
        const moved = ids.filter((id) => kanban.cardByTaskId(id)?.status !== targetStatus)
        await kanban.moveCards(moved, targetStatus)
      } else await kanban.moveCards(ids, targetStatus, beforeId)
    } catch (err) {
      notifyError({ title: 'Could not move card', error: err })
    }
  }

  function columnCardEls(e: DragEvent): HTMLElement[] {
    const body = e.currentTarget as HTMLElement
    return Array.from(body.querySelectorAll<HTMLElement>('[data-kanban-card]'))
  }

  function computeDropIndex(e: DragEvent): number {
    const cardEls = columnCardEls(e)
    if (!cardEls.length) return 0
    for (let i = 0; i < cardEls.length; i++) {
      const rect = cardEls[i].getBoundingClientRect()
      if (e.clientY < rect.top + rect.height / 2) return i
    }
    return cardEls.length
  }

  return {
    dropIndex,
    activeDrag,
    onCardDragStart,
    onGroupDragStart,
    onCardDragEnd,
    readDragPayload,
    hasUnassignedCardsInDrag,
    onDropToWorkstream,
    onColumnDragOver,
    onRailDragOver,
    onColumnDragLeave,
    onColumnDrop,
    onDrop
  }
}
