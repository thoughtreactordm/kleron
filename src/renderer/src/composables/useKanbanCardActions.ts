import type { KanbanCard } from '@shared/kanban'
import { buildKanbanContextCard } from '@renderer/utils/kanbanContextCard'
import { UNASSIGNED_WORKSTREAM, useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useLayoutStore } from '@renderer/stores/layout'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import KanbanDeleteCardModal from '@renderer/components/panels/kanban/KanbanDeleteCardModal.vue'

/**
 * Per-card actions shared by every surface that renders a `KanbanCard` — the
 * board, the streams view and chat widgets — so pin and delete behave the same
 * wherever the ⋯ menu is opened. Also the board's entry points from outside it.
 */
export function useKanbanCardActions(): {
  pinToChat: (card: KanbanCard) => void
  requestDelete: (card: KanbanCard) => Promise<void>
  openInBoard: (taskId: string) => void
  openWorkstream: (tag: string) => void
} {
  const kanban = useKanbanStore()
  const settingsStore = useSettingsStore()
  const contextCardsStore = useContextCardsStore()
  const overlay = useOverlay()
  const toast = useToast()
  const layoutStore = useLayoutStore()
  const kanbanSidePanel = useKanbanSidePanel()

  /** Open the card's editor from outside the board, mounting the Kanban panel if needed. */
  function openInBoard(taskId: string): void {
    layoutStore.ensurePanel('kanban')
    kanbanSidePanel.openCard(taskId)
  }

  /** Show one workstream from outside the board: Streams view, only its group open. */
  function openWorkstream(tag: string): void {
    layoutStore.ensurePanel('kanban')
    settingsStore.set('kanban.viewMode', 'streams')
    const keys = [...kanban.workstreams.map((w) => w.tag), UNASSIGNED_WORKSTREAM]
    settingsStore.set(
      'workstreams.streamsCollapsed',
      keys.filter((k) => k !== tag)
    )
    kanban.focusedStream = tag
  }

  function pinToChat(card: KanbanCard): void {
    const col = kanban.columns.find((c) => c.id === card.status)
    contextCardsStore.add(buildKanbanContextCard(card, col?.title))
    toast.add({
      title: 'Pinned to chat',
      description: card.title,
      icon: 'i-lucide-pin',
      color: 'success'
    })
  }

  /** Delete after the confirm modal, unless `kanban.confirmCardDelete` is off. */
  async function requestDelete(card: KanbanCard): Promise<void> {
    if (settingsStore.get('kanban.confirmCardDelete')) {
      const confirmed = await overlay
        .create(KanbanDeleteCardModal, { destroyOnClose: true, props: { title: card.title } })
        .open()
      if (confirmed !== true) return
    }
    try {
      await kanban.deleteCard(card.taskId)
      toast.add({
        title: 'Card deleted',
        description: card.title,
        icon: 'i-lucide-trash-2',
        color: 'neutral'
      })
    } catch (e) {
      toast.add({
        title: 'Could not delete card',
        description: e instanceof Error ? e.message : String(e),
        color: 'error',
        icon: 'i-lucide-alert-circle'
      })
    }
  }

  return { pinToChat, requestDelete, openInBoard, openWorkstream }
}
