// ---------------------------------------------------------------------------
// Hand to Familiar… (spec-familiar-sidekick §4.2): every entry point (a kanban
// card's menus, the file tree, editor and terminal selections, chat messages,
// a drop on the avatar, the palette) builds the context card pinning would and
// opens one composer with it pinned. Sending opens a request with
// `source: 'ui'`.
// ---------------------------------------------------------------------------

import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import { CONTEXT_CARD_MIME, type ContextCard } from '@shared/contextCards'
import FamiliarHandModal from '@renderer/components/panels/familiar/FamiliarHandModal.vue'
import { FAMILIAR_HAND_TRAY, useContextCardsStore } from '@renderer/stores/contextCards'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { openSettingsAt } from './usePanelCommands'

/** What a drop target binds: a highlight flag and the four drag handlers. */
export interface HandDropTarget {
  isOver: Ref<boolean>
  onDragenter: (e: DragEvent) => void
  onDragover: (e: DragEvent) => void
  onDragleave: () => void
  onDrop: (e: DragEvent) => void
}

/** The match-rule facts a handed-over kanban card carries (§4.4). */
function kanbanFacts(cards: ContextCard[]): { labels?: string[]; workstream?: string } {
  const card = cards.find((c) => c.type === 'kanban-card')
  const taskId = card?.source.metadata.taskId
  if (typeof taskId !== 'string') return {}
  const board = useKanbanStore().cardByTaskId(taskId)
  const labels = board?.labels ?? (card!.source.metadata.labels as string[] | undefined)
  return {
    ...(labels?.length && { labels }),
    ...(board?.workstream && { workstream: board.workstream })
  }
}

export function useHandToFamiliar(): {
  available: ComputedRef<boolean>
  handToFamiliar: (cards: ContextCard | ContextCard[]) => Promise<boolean>
  handSelection: () => Promise<boolean>
  menuItem: (cards: () => ContextCard | ContextCard[] | null) => ContextMenuItem[]
  dropTarget: () => HandDropTarget
} {
  const settings = useSettingsStore()
  const familiar = useFamiliarStore()
  const contextCards = useContextCardsStore()
  const overlay = useOverlay()

  /** The entry points show only while Familiar is enabled. */
  const available = computed(() => !!settings.get('familiar.enabled'))

  /** Open the composer with `cards` pinned. True once a request went out. */
  async function handToFamiliar(cards: ContextCard | ContextCard[]): Promise<boolean> {
    const list = Array.isArray(cards) ? cards : [cards]
    if (!list.length) return false
    if (!familiar.running) {
      notifyError({
        title: `Can't hand this to ${familiar.name}`,
        description: familiar.status?.error
          ? `${familiar.name} failed to start: ${familiar.status.error}. Turn it off and on again in Settings.`
          : `${familiar.name} is off. Turn it on in Settings, then hand it over again.`,
        icon: 'i-lucide-cat',
        actions: [
          {
            label: 'Open Settings',
            icon: 'i-lucide-settings',
            onClick: () => openSettingsAt({ section: 'familiar' })
          }
        ]
      })
      return false
    }
    // One handover at a time: the composer shows exactly what was handed over.
    contextCards.clearAll(FAMILIAR_HAND_TRAY)
    for (const card of list) contextCards.add(card, FAMILIAR_HAND_TRAY)
    const sent = await overlay
      .create(FamiliarHandModal, { destroyOnClose: true, props: kanbanFacts(list) })
      .open()
    return sent === true
  }

  /** The palette and shortcut: the focused editor's or terminal's selection. */
  async function handSelection(): Promise<boolean> {
    const card = contextCards.currentSelectionCard()
    if (!card) {
      notifyError({
        title: `Nothing to hand to ${familiar.name}`,
        description: 'Select code in the editor or output in a terminal, then try again.',
        icon: 'i-lucide-text-select'
      })
      return false
    }
    return handToFamiliar(card)
  }

  /** The "Hand to Familiar…" entry for a context menu; empty while Familiar is disabled. */
  function menuItem(cards: () => ContextCard | ContextCard[] | null): ContextMenuItem[] {
    if (!available.value) return []
    return [
      {
        label: `Hand to ${familiar.name}…`,
        icon: 'i-lucide-cat',
        onSelect: () => {
          const picked = cards()
          if (picked) void handToFamiliar(picked)
        }
      }
    ]
  }

  /** A drop target (the avatar) that takes dragged context cards into the composer. */
  function dropTarget(): HandDropTarget {
    const isOver = ref(false)
    let depth = 0
    const carries = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes(CONTEXT_CARD_MIME)
    return {
      isOver,
      onDragenter: (e) => {
        if (!carries(e)) return
        e.preventDefault()
        depth++
        isOver.value = true
      },
      onDragover: (e) => {
        if (!carries(e)) return
        e.preventDefault()
        e.dataTransfer!.dropEffect = 'copy'
      },
      onDragleave: () => {
        depth = Math.max(0, depth - 1)
        if (!depth) isOver.value = false
      },
      onDrop: (e) => {
        depth = 0
        isOver.value = false
        const raw = e.dataTransfer?.getData(CONTEXT_CARD_MIME)
        if (!raw) return
        e.preventDefault()
        try {
          const parsed = JSON.parse(raw) as ContextCard | ContextCard[]
          void handToFamiliar(parsed)
        } catch (error) {
          notifyError({
            title: `Couldn't hand that to ${familiar.name}`,
            error,
            description: 'The dragged item was unreadable. Use Hand to Familiar… from its menu.'
          })
        }
      }
    }
  }

  return { available, handToFamiliar, handSelection, menuItem, dropTarget }
}
