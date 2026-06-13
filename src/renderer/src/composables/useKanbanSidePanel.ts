import { computed, ref, type Ref, type ComputedRef } from 'vue'
import type { KanbanCard } from '@shared/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKanbanStore } from '@renderer/stores/kanban'

export type SidePanelKind = 'card' | 'workstreams' | null

export interface UseKanbanSidePanelResult {
  activePanel: Ref<SidePanelKind>
  editingCard: ComputedRef<KanbanCard | null>
  width: ComputedRef<number>
  openCard: (taskId: string) => boolean
  openWorkstreams: () => boolean
  close: () => boolean
  setWidth: (px: number) => void
  registerDirty: (isDirty: Ref<boolean>) => void
}

export const MIN_WIDTH = 360
export const MAX_WIDTH_ABS = 720
export const MAX_WIDTH_RATIO = 0.7

const activePanel = ref<SidePanelKind>(null)
const cardId = ref<string | null>(null)
let _dirtyRef: Ref<boolean> | null = null

function guardDirty(): boolean {
  if (!_dirtyRef?.value) return true
  const ok = window.confirm('You have unsaved changes. Discard them?')
  if (ok) _dirtyRef.value = false
  return ok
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

  function openCard(taskId: string): boolean {
    if (activePanel.value === 'card' && cardId.value === taskId) return true
    if (activePanel.value !== null && !guardDirty()) return false
    cardId.value = taskId
    activePanel.value = 'card'
    return true
  }

  function openWorkstreams(): boolean {
    if (activePanel.value === 'workstreams') return true
    if (activePanel.value !== null && !guardDirty()) return false
    activePanel.value = 'workstreams'
    cardId.value = null
    return true
  }

  function close(): boolean {
    if (activePanel.value === null) return true
    if (!guardDirty()) return false
    activePanel.value = null
    cardId.value = null
    return true
  }

  function setWidth(px: number): void {
    const clamped = Math.min(
      Math.min(MAX_WIDTH_ABS, window.innerWidth * MAX_WIDTH_RATIO),
      Math.max(MIN_WIDTH, px)
    )
    width.value = clamped
  }

  function registerDirty(isDirty: Ref<boolean>): void {
    _dirtyRef = isDirty
  }

  return {
    activePanel,
    editingCard,
    width,
    openCard,
    openWorkstreams,
    close,
    setWidth,
    registerDirty
  }
}
