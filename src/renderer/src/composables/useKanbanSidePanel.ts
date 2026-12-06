import { computed, ref, type Ref, type ComputedRef } from 'vue'
import type { KanbanCard } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'

export type SidePanelKind = 'card' | null

export interface UseKanbanSidePanelResult {
  activePanel: Ref<SidePanelKind>
  editingCard: ComputedRef<KanbanCard | null>
  confirmDiscardOpen: Ref<boolean>
  openCard: (taskId: string) => void
  close: () => void
  /**
   * Run `action` now when the open inspector has no unsaved changes; otherwise
   * confirm discard first. Used for close, card switches, and leaving Edit.
   */
  guardDirty: (action: () => void) => void
  resolveDiscard: (confirmed: boolean) => void
  registerDirty: (isDirty: Ref<boolean>) => void
}

const activePanel = ref<SidePanelKind>(null)
const cardId = ref<string | null>(null)
const confirmDiscardOpen = ref(false)
let _dirtyRef: Ref<boolean> | null = null
let _pendingAction: (() => void) | null = null

// Runs `action` immediately when the open panel has no unsaved changes;
// otherwise stashes it and opens the discard-confirm modal, replaying it only
// if the user confirms. We deliberately avoid window.confirm() here: the native
// dialog blocks the Electron renderer's JS thread and can render invisibly,
// freezing the whole app (no console reachable) until it's dismissed.
function guardDirty(action: () => void): void {
  if (!_dirtyRef?.value) {
    action()
    return
  }
  _pendingAction = action
  confirmDiscardOpen.value = true
}

function resolveDiscard(confirmed: boolean): void {
  confirmDiscardOpen.value = false
  const action = _pendingAction
  _pendingAction = null
  // Closing unmounts the editor and switching cards re-inits its form, so the
  // dirty ref resets on its own — no need to mutate it here (it's a readonly
  // computed in the editor anyway).
  if (confirmed) action?.()
}

export function useKanbanSidePanel(): UseKanbanSidePanelResult {
  const kanban = useKanbanStore()

  const editingCard = computed<KanbanCard | null>(() => {
    if (activePanel.value !== 'card' || !cardId.value) return null
    return kanban.allCards.find((c) => c.taskId === cardId.value) ?? null
  })

  function openCard(taskId: string): void {
    if (activePanel.value === 'card' && cardId.value === taskId) return
    guardDirty(() => {
      cardId.value = taskId
      activePanel.value = 'card'
    })
  }

  function close(): void {
    if (activePanel.value === null) return
    guardDirty(() => {
      activePanel.value = null
      cardId.value = null
    })
  }

  function registerDirty(isDirty: Ref<boolean>): void {
    _dirtyRef = isDirty
  }

  return {
    activePanel,
    editingCard,
    confirmDiscardOpen,
    openCard,
    close,
    guardDirty,
    resolveDiscard,
    registerDirty
  }
}
