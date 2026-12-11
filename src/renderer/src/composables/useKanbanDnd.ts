// ---------------------------------------------------------------------------
// Kanban drag-and-drop (C3)
// ---------------------------------------------------------------------------
// Native HTML5 DnD for moving cards between columns, following the lightweight
// `src/shared/terminalDnd.ts` pattern (a custom MIME on the dataTransfer, no new
// dependency). The drag *source* (a card) and the drop *target* (a column) live
// in different component instances, so the active payload is held at module scope
// and shared across every `useKanbanDnd()` call; per-column drop-indicator state
// stays local to the instance.
//
// Human drags may target any column — including `done` — freely. The kickoff /
// agent path (D3) gates `done` separately; the human DnD path does not.
// ---------------------------------------------------------------------------

import { notifyError } from '@renderer/utils/notifyError'
import { ref } from 'vue'
import { KANBAN_CARD_MIME } from '@shared/kanban'
import type { KanbanCard, KanbanCardDragPayload, KanbanCardUpdate } from '@shared/kanban'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import type { ContextCard } from '@shared/contextCards'
import { buildKanbanContextCard } from '@renderer/utils/kanbanContextCard'
import { setPillDragImage } from '@renderer/utils/dragImage'
import { useKanbanStore } from '../stores/kanban'

/** The card currently being dragged, shared across card/column instances. */
const activeDrag = ref<KanbanCardDragPayload | null>(null)

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useKanbanDnd() {
  const kanban = useKanbanStore()

  /** Insertion index highlighted in *this* column while a card hovers over it. */
  const dropIndex = ref<number | null>(null)

  // ── drag source (card) ──────────────────────────────────────────────────────

  function buildContextCard(c: KanbanCard): ContextCard {
    const col = kanban.columns.find((x) => x.id === c.status)
    return buildKanbanContextCard(c, col?.title)
  }

  function onCardDragStart(e: DragEvent, card: KanbanCard): void {
    // Dragging an unselected card selects just it; dragging a selected card moves
    // the whole current selection.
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
      // Show a "N cards" pill rather than a single-card ghost for group drags.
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

  /** Extract a drag payload from `dataTransfer`, falling back to `activeDrag`. */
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
    opts?: { targetStatus?: string; index?: number; payload?: KanbanCardDragPayload | null }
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
    let nextIndex = opts?.index
    let assignedAny = false
    try {
      for (const id of ordered) {
        const card = kanban.cardByTaskId(id)
        if (!card) continue
        if (!card.workstream) {
          const patch: KanbanCardUpdate = { workstream: targetWorkstream }
          if (opts?.targetStatus !== undefined) patch.status = opts.targetStatus
          if (nextIndex !== undefined) patch.order = nextIndex++
          await kanban.updateCard(id, patch)
          assignedAny = true
        } else if (opts?.targetStatus !== undefined) {
          await kanban.moveCard(id, opts.targetStatus, nextIndex)
          if (nextIndex !== undefined) nextIndex++
        }
      }
      if (assignedAny) kanban.setLastUsedWorkstream(targetWorkstream)
    } catch (err) {
      notifyError({ title: 'Could not move card', error: err })
    }
  }

  // ── drop target (column) ─────────────────────────────────────────────────────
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

  /** DOM drop handler: decode the payload, compute the index, delegate to onDrop. */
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
    void onDrop(targetStatus, index)
  }

  /**
   * Move the active drag card to `targetStatus` at insertion index `index`. The
   * index doubles as the persisted order (see `KanbanService.moveCard`). Toasts
   * on failure; the store has already rolled the optimistic move back.
   */
  async function onDrop(targetStatus: string, index: number): Promise<void> {
    const payload = activeDrag.value
    activeDrag.value = null
    if (!payload) return
    try {
      if (payload.taskIds && payload.taskIds.length > 1) {
        await kanban.moveCards(payload.taskIds, targetStatus, index)
      } else {
        await kanban.moveCard(payload.taskId, targetStatus, index)
      }
    } catch (err) {
      notifyError({ title: 'Could not move card', error: err })
    }
  }

  /** The index a drop at the current pointer position would insert at. */
  function computeDropIndex(e: DragEvent): number {
    const body = e.currentTarget as HTMLElement
    const cardEls = Array.from(body.querySelectorAll<HTMLElement>('[data-kanban-card]'))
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
