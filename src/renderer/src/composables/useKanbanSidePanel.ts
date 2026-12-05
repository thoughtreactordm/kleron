import { computed, ref, type Ref, type ComputedRef } from 'vue'
import type { KanbanCard } from '@shared/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKanbanStore } from '@renderer/stores/kanban'

export type SidePanelKind = 'card' | 'workstreams' | null

export interface UseKanbanSidePanelResult {
  activePanel: Ref<SidePanelKind>
  editingCard: ComputedRef<KanbanCard | null>
  activeWorkstreamTag: Ref<string | null>
  width: ComputedRef<number>
  workstreamCreateOnOpen: Ref<boolean>
  confirmDiscardOpen: Ref<boolean>
  openCard: (taskId: string) => void
  openWorkstreams: (opts?: { create?: boolean }) => void
  setActiveWorkstreamTag: (tag: string | null) => void
  close: () => void
  /**
   * Run `action` now when the open editor has no unsaved changes; otherwise
   * confirm discard first. Used for close, card switches, and leaving Edit.
   */
  guardDirty: (action: () => void) => void
  resolveDiscard: (confirmed: boolean) => void
  setWidth: (px: number) => void
  registerDirty: (isDirty: Ref<boolean>) => void
}

export const MIN_WIDTH = 360
export const MAX_WIDTH_ABS = 1200
export const MIN_BOARD_WIDTH = 480

const activePanel = ref<SidePanelKind>(null)
const cardId = ref<string | null>(null)
const activeWorkstreamTag = ref<string | null>(null)
const workstreamCreateOnOpen = ref(false)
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
  const settingsStore = useSettingsStore()
  const kanban = useKanbanStore()

  const width = computed<number>({
    get: () => settingsStore.get('kanban.sidePanelWidth'),
    set: (v: number) => settingsStore.set('kanban.sidePanelWidth', v)
  })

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

  function openWorkstreams(opts?: { create?: boolean }): void {
    if (activePanel.value === 'workstreams') {
      if (opts?.create) workstreamCreateOnOpen.value = true
      return
    }
    guardDirty(() => {
      workstreamCreateOnOpen.value = !!opts?.create
      activePanel.value = 'workstreams'
      cardId.value = null
    })
  }

  function setActiveWorkstreamTag(tag: string | null): void {
    activeWorkstreamTag.value = tag
  }

  function close(): void {
    if (activePanel.value === null) return
    guardDirty(() => {
      activePanel.value = null
      cardId.value = null
      activeWorkstreamTag.value = null
    })
  }

  function setWidth(px: number): void {
    const maxW = Math.min(MAX_WIDTH_ABS, window.innerWidth - MIN_BOARD_WIDTH)
    width.value = Math.min(maxW, Math.max(MIN_WIDTH, px))
  }

  function registerDirty(isDirty: Ref<boolean>): void {
    _dirtyRef = isDirty
  }

  return {
    activePanel,
    editingCard,
    activeWorkstreamTag,
    width,
    workstreamCreateOnOpen,
    confirmDiscardOpen,
    openCard,
    openWorkstreams,
    setActiveWorkstreamTag,
    close,
    guardDirty,
    resolveDiscard,
    setWidth,
    registerDirty
  }
}
