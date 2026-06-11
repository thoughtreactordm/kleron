import { useCommandRegistry } from './useCommandRegistry'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function useKanbanCommands(): void {
  const appStore = useAppStore()
  const layoutStore = useLayoutStore()
  const toast = useToast()
  const { registerAction } = useCommandRegistry()

  /** True (and warns) when no project is open — callers should bail. */
  function noProject(): boolean {
    if (appStore.currentProject) return false
    toast.add({ title: 'No project open', color: 'warning', icon: 'i-lucide-alert-triangle' })
    return true
  }

  registerAction('kanban:open-board', () => {
    if (noProject()) return
    const api = dockviewApi.value
    if (!api) return
    if (!api.getPanel('kanban')) {
      layoutStore.togglePanel('kanban')
    } else {
      api.getPanel('kanban')?.focus()
    }
  })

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
