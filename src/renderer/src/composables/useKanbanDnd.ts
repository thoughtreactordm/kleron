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

import { ref } from 'vue'
import { KANBAN_CARD_MIME } from '@shared/kanban'
import type { KanbanCard, KanbanCardDragPayload } from '@shared/kanban'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import type { ContextCard } from '@shared/contextCards'
import { useKanbanStore } from '../stores/kanban'

/** The card currently being dragged, shared across card/column instances. */
const activeDrag = ref<KanbanCardDragPayload | null>(null)

/**
 * Build a themed "N cards" pill to use as the multi-drag image, so dragging a
 * selection shows the group up front instead of a single-card ghost. Lives
 * off-screen in the DOM just long enough for the browser to snapshot it.
 */
function buildMultiDragImage(count: number): HTMLElement {
  const el = document.createElement('div')
  el.textContent = `${count} cards`
  Object.assign(el.style, {
    position: 'fixed',
    top: '-9999px',
    left: '-9999px',
    padding: '6px 12px',
    borderRadius: 'var(--ui-radius, 6px)',
    fontSize: '12px',
    fontWeight: '600',
    lineHeight: '1',
    color: 'var(--ui-text-inverted, #ffffff)',
    background: 'var(--ui-primary, #6366f1)',
    boxShadow: '0 6px 16px rgba(0, 0, 0, 0.35)',
    pointerEvents: 'none',
    whiteSpace: 'nowrap',
    zIndex: '9999'
  } satisfies Partial<CSSStyleDeclaration>)
  return el
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useKanbanDnd() {
  const kanban = useKanbanStore()
  const toast = useToast()

  /** Insertion index highlighted in *this* column while a card hovers over it. */
  const dropIndex = ref<number | null>(null)

  // ── drag source (card) ──────────────────────────────────────────────────────

  function buildContextCard(c: KanbanCard): ContextCard {
    const col = kanban.columns.find((x) => x.id === c.status)
    return {
      id: `kanban-${c.taskId}`,
      type: 'kanban-card',
      title: c.title,
      summary: `${col?.title ?? c.status} · ${c.priority}`,
      content: c.body,
      preview: [
        `**${c.title}**`,
        `Status: ${col?.title ?? c.status}`,
        `Priority: ${c.priority}`,
        c.labels.length ? `Labels: ${c.labels.join(', ')}` : '',
        c.body ? `\n${c.body.slice(0, 400)}` : ''
      ]
        .filter(Boolean)
        .join('\n'),
      source: { panelId: 'kanban', metadata: { taskId: c.taskId } },
      pinned: true,
      createdAt: Date.now()
    }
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
      if (isGroup) {
        const ghost = buildMultiDragImage(taskIds.length)
        document.body.appendChild(ghost)
        e.dataTransfer.setDragImage(ghost, 14, 14)
        window.setTimeout(() => ghost.remove(), 0)
      }
    }
  }

  function onCardDragEnd(): void {
    activeDrag.value = null
  }

  // ── drop target (column) ─────────────────────────────────────────────────────
  function onColumnDragOver(e: DragEvent): void {
    if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    dropIndex.value = computeDropIndex(e)
  }

  function onColumnDragLeave(e: DragEvent): void {
    const related = e.relatedTarget as Node | null
    if (!related || !(e.currentTarget as HTMLElement).contains(related)) {
      dropIndex.value = null
    }
  }

  /** DOM drop handler: decode the payload, compute the index, delegate to onDrop. */
  function onColumnDrop(e: DragEvent, targetStatus: string): void {
    e.preventDefault()
    const index = dropIndex.value ?? computeDropIndex(e)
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
      toast.add({
        title: 'Could not move card',
        description: err instanceof Error ? err.message : String(err),
        color: 'error',
        icon: 'i-lucide-alert-circle'
      })
    }
  }

  /** The index a drop at the current pointer position would insert at. */
  function computeDropIndex(e: DragEvent): number {
    const body = e.currentTarget as HTMLElement
    const cardEls = Array.from(body.querySelectorAll<HTMLElement>('[draggable="true"]'))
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
    onCardDragEnd,
    onColumnDragOver,
    onColumnDragLeave,
    onColumnDrop,
    onDrop
  }
}
