import { useCommandRegistry } from './useCommandRegistry'
import { useAppStore } from '@renderer/stores/app'

/**
 * Kanban command palette wiring (0.9 — `.kleron/` data layer).
 *
 * Feedback is via toast: there is no board panel in this phase, so these are
 * headless actions against the main-process KanbanService. `new-card` creates a
 * default card in the first column — a richer inline editor lands with the
 * board panel; the entry is bindable (unbound by default) so the binding
 * survives that upgrade.
 */
function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function useKanbanCommands(): void {
  const appStore = useAppStore()
  const toast = useToast()
  const { registerAction } = useCommandRegistry()

  /** True (and warns) when no project is open — callers should bail. */
  function noProject(): boolean {
    if (appStore.currentProject) return false
    toast.add({ title: 'No project open', color: 'warning', icon: 'i-lucide-alert-triangle' })
    return true
  }

  registerAction('kanban:init-board', async () => {
    if (noProject()) return
    try {
      await window.api.kanbanInit()
      toast.add({
        title: 'Kanban board initialized',
        description: 'Created .kleron/board.json with default columns',
        icon: 'i-lucide-kanban-square',
        color: 'success'
      })
    } catch (e) {
      toast.add({
        title: 'Could not initialize board',
        description: errorMessage(e),
        color: 'error',
        icon: 'i-lucide-alert-circle'
      })
    }
  })

  registerAction('kanban:new-card', async () => {
    if (noProject()) return
    try {
      const card = await window.api.kanbanCreateCard({ title: 'New card' })
      toast.add({
        title: 'Card created',
        description: `"${card.title}" added to ${card.status}`,
        icon: 'i-lucide-plus',
        color: 'success'
      })
    } catch (e) {
      toast.add({
        title: 'Could not create card',
        description: errorMessage(e),
        color: 'error',
        icon: 'i-lucide-alert-circle'
      })
    }
  })

  registerAction('kanban:open-board-folder', async () => {
    if (noProject()) return
    try {
      await window.api.kanbanOpenBoardFolder()
    } catch (e) {
      toast.add({
        title: 'Could not open board folder',
        description: errorMessage(e),
        color: 'error',
        icon: 'i-lucide-alert-circle'
      })
    }
  })
}
