import { useCommandRegistry } from './useCommandRegistry'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChatStore } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useKickoff } from './useKickoff'
import { useSwarmDispatch } from './useSwarmDispatch'
import { useWorkstreamManager } from './useWorkstreamManager'

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function useKanbanCommands(): void {
  const appStore = useAppStore()
  const layoutStore = useLayoutStore()
  const kanbanStore = useKanbanStore()
  const settingsStore = useSettingsStore()
  const chatStore = useChatStore()
  const contextCardsStore = useContextCardsStore()
  const { kickoffCard } = useKickoff()
  const swarm = useSwarmDispatch()
  const workstreamManager = useWorkstreamManager()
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

  registerAction('kanban:fire-todo', () => {
    if (noProject()) return
    const api = dockviewApi.value
    if (!api) return
    if (!api.getPanel('kanban')) {
      layoutStore.togglePanel('kanban')
    } else {
      api.getPanel('kanban')?.focus()
    }
    swarm.openDialog()
  })

  // Kick off the kanban card currently pinned to chat context, using the agent
  // (and effort) selected in chat. The board has no global card selection, so a
  // pinned context card is the palette's card reference; the card popover is the
  // in-board entry point with full agent/effort controls.
  registerAction('kanban:kickoff-card', async () => {
    if (noProject()) return
    const pinned = contextCardsStore.cards.find(
      (c) => c.type === 'kanban-card' && typeof c.source?.metadata?.taskId === 'string'
    )
    const taskId = pinned?.source?.metadata?.taskId as string | undefined
    const card = taskId ? kanbanStore.cardByTaskId(taskId) : undefined
    if (!card) {
      toast.add({
        title: 'No kanban card pinned',
        description: 'Pin a card to chat (its ⋯ menu → Pin to Chat) first.',
        color: 'warning',
        icon: 'i-lucide-pin'
      })
      return
    }
    const agent = chatStore.selectedAgent
    if (!agent) {
      toast.add({
        title: 'No agent selected',
        description: 'Choose an agent in the chat bar first.',
        color: 'warning',
        icon: 'i-lucide-bot'
      })
      return
    }
    const result = await kickoffCard({ card, agent, effort: chatStore.selectedEffort })
    if (result.status === 'orphan-confirm-needed') {
      toast.add({
        title: 'Card already bound',
        description: 'Re-run it from the card’s ⋯ menu to confirm orphaning its worktree.',
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
    } else if (result.status === 'started') {
      toast.add({
        title: 'Kicked off',
        description: card.title,
        color: 'success',
        icon: 'i-lucide-rocket'
      })
    }
  })

  // Flip the board ⇄ streams layout. The Streams view only exists when
  // workstreams are enabled, so warn (and stay on the board) otherwise. Focuses
  // the panel first so the result is visible even when triggered from elsewhere.
  registerAction('kanban:toggle-streams-view', () => {
    if (noProject()) return
    if (!settingsStore.get('workstreams.enabled')) {
      toast.add({
        title: 'Workstreams are off',
        description: 'Enable workstreams in settings to use the Streams view.',
        color: 'warning',
        icon: 'i-lucide-layers'
      })
      return
    }
    const api = dockviewApi.value
    if (!api) return
    if (!api.getPanel('kanban')) layoutStore.togglePanel('kanban')
    else api.getPanel('kanban')?.focus()
    const next = settingsStore.get('kanban.viewMode') === 'streams' ? 'board' : 'streams'
    settingsStore.set('kanban.viewMode', next)
  })

  // Open the workstream manager (CRUD + per-project config). Like the Streams
  // view, workstreams must be enabled; warn and bail otherwise. Focuses the board
  // panel first so the modal appears over a visible board. `create` jumps straight
  // to the new-workstream form.
  function openManager(create: boolean): void {
    if (noProject()) return
    if (!settingsStore.get('workstreams.enabled')) {
      toast.add({
        title: 'Workstreams are off',
        description: 'Enable workstreams in settings to manage them.',
        color: 'warning',
        icon: 'i-lucide-layers'
      })
      return
    }
    const api = dockviewApi.value
    if (api) {
      if (!api.getPanel('kanban')) layoutStore.togglePanel('kanban')
      else api.getPanel('kanban')?.focus()
    }
    workstreamManager.openManager({ create })
  }

  registerAction('kanban:manage-workstreams', () => openManager(false))
  registerAction('kanban:new-workstream', () => openManager(true))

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
