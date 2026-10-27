import { useCommandRegistry } from './useCommandRegistry'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChatStore } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useKickoff } from './useKickoff'
import { useKanbanSidePanel } from './useKanbanSidePanel'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useTaskBindingsStore } from '@renderer/stores/taskBindings'
import { notifyError } from '@renderer/utils/notifyError'
import { isFamiliarConversationId } from '@shared/familiar/types'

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
  const sidePanel = useKanbanSidePanel()
  const palette = useCommandPaletteStore()
  const familiarStore = useFamiliarStore()
  const taskBindings = useTaskBindingsStore()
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

  registerAction('palette:kanban', () => {
    palette.open('kanban')
  })

  /** Pick a card and hand it to Familiar, which binds it and queues a goal run (§13 Q5). */
  function pickCardForFamiliar(opts: {
    placeholder: string
    filter: (taskId: string) => boolean
    done: string
  }): void {
    if (noProject()) return
    const blocked = familiarStore.assignBlock
    if (blocked) {
      notifyError({ title: `Can't assign cards to ${familiarStore.name}`, description: blocked })
      return
    }
    palette.pickCard({
      placeholder: opts.placeholder,
      filter: (card) => opts.filter(card.taskId),
      onPick: async (card) => {
        try {
          await familiarStore.assign(card.taskId)
          toast.add({
            title: opts.done,
            description: card.title,
            color: 'success',
            icon: 'i-lucide-cat'
          })
        } catch (err) {
          notifyError({ title: `Couldn't assign the card to ${familiarStore.name}`, error: err })
        }
      }
    })
  }

  // Hand a card to Familiar (WS31-12): pick one no chat or Familiar holds yet.
  registerAction('familiar:assign-card', () => {
    pickCardForFamiliar({
      placeholder: `Assign a card to ${familiarStore.name}…`,
      filter: (taskId) => !taskBindings.bindingForTask(taskId),
      done: `Assigned to ${familiarStore.name}`
    })
  })

  // Run a card now (WS31-13): any card no chat holds, so one Familiar already
  // holds can run again.
  registerAction('familiar:run-now', () => {
    pickCardForFamiliar({
      placeholder: `Run a card with ${familiarStore.name} now…`,
      filter: (taskId) => {
        const held = taskBindings.bindingForTask(taskId)
        return !held || isFamiliarConversationId(held.conversationId)
      },
      done: `${familiarStore.name} queued a run`
    })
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
    const result = await kickoffCard({
      card,
      agent,
      effort: chatStore.effectiveEffortFor(chatStore.currentConversationId)
    })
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

  // Focus the board filter, opening the panel first when it's closed.
  registerAction('kanban:filter', () => {
    if (noProject()) return
    const api = dockviewApi.value
    if (!api) return
    if (!api.getPanel('kanban')) layoutStore.togglePanel('kanban')
    else api.getPanel('kanban')?.focus()
    kanbanStore.requestFilterFocus()
  })

  function openWorkstreams(create: boolean): void {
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
    sidePanel.openWorkstreams({ create })
  }

  registerAction('kanban:manage-workstreams', () => openWorkstreams(false))
  registerAction('kanban:new-workstream', () => openWorkstreams(true))
}
