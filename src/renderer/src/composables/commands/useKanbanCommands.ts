import { notifyError } from '@renderer/utils/notifyError'
import { useCommandRegistry } from '../useCommandRegistry'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore, dockviewApi } from '@renderer/stores/layout'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useChecksStore } from '@renderer/stores/checks'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChatStore } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useKickoff } from '../useKickoff'
import { useChecksSetup } from '../useChecksSetup'
import { useKanbanSidePanel } from '../useKanbanSidePanel'
import { useKanbanCardActions } from '../useKanbanCardActions'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useKanbanCardMoves, type KanbanMoveDirection } from '../useKanbanCardMoves'
import type { KanbanCard, Workstream } from '@shared/kanban'
import KanbanWorkstreamPickerModal from '@renderer/components/panels/kanban/KanbanWorkstreamPickerModal.vue'

export function useKanbanCommands(): void {
  const appStore = useAppStore()
  const layoutStore = useLayoutStore()
  const kanbanStore = useKanbanStore()
  const settingsStore = useSettingsStore()
  const chatStore = useChatStore()
  const contextCardsStore = useContextCardsStore()
  const { kickoffCard } = useKickoff()
  const { generateChecksWithAgent } = useChecksSetup()
  const sidePanel = useKanbanSidePanel()
  const { createCardBranch, copyCardBranchName, copyCardPrMeta, copyWorkstreamStatusSummary } =
    useKanbanCardActions()
  const overlay = useOverlay()
  const palette = useCommandPaletteStore()
  const toast = useToast()
  const { registerAction } = useCommandRegistry()
  const { moveCardBy } = useKanbanCardMoves()

  /** True (and warns) when no project is open — callers should bail. */
  function noProject(): boolean {
    if (appStore.currentProject) return false
    toast.add({
      title: 'No project open',
      color: 'warning',
      icon: 'i-tabler-alert-triangle'
    })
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

  // WS43-11: runAndReport reports its own failures.
  registerAction('checks:run', () => void useChecksStore().runAndReport())

  // generateChecksWithAgent reports its own failures.
  registerAction('checks:generate', () => {
    if (noProject()) return
    void generateChecksWithAgent()
  })

  registerAction('palette:kanban', () => {
    palette.open('kanban')
  })

  registerAction('kanban:init-board', async () => {
    if (noProject()) return
    try {
      await window.api.kanbanInit()
      toast.add({
        title: 'Kanban board initialized',
        description: 'Created .kleron/board.json with default columns',
        icon: 'i-tabler-layout-kanban',
        color: 'success'
      })
    } catch (e) {
      notifyError({ title: 'Could not initialize board', error: e })
    }
  })

  registerAction('kanban:new-card', async () => {
    if (noProject()) return
    try {
      const card = await window.api.kanbanCreateCard({ title: 'New card' })
      toast.add({
        title: 'Card created',
        description: `"${card.title}" added to ${card.status}`,
        icon: 'i-tabler-plus',
        color: 'success'
      })
    } catch (e) {
      notifyError({ title: 'Could not create card', error: e })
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
        icon: 'i-tabler-pin'
      })
      return
    }
    const agent = chatStore.selectedAgent
    if (!agent) {
      toast.add({
        title: 'No agent selected',
        description: 'Choose an agent in the chat bar first.',
        color: 'warning',
        icon: 'i-tabler-robot'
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
        icon: 'i-tabler-alert-triangle'
      })
    } else if (result.status === 'started') {
      toast.add({
        title: 'Kicked off',
        description: card.title,
        color: 'success',
        icon: 'i-tabler-rocket'
      })
    }
  })

  /** Focus or open the Kanban panel so panel-local actions are visible. */
  function focusKanbanPanel(): void {
    const api = dockviewApi.value
    if (!api) return
    if (!api.getPanel('kanban')) layoutStore.togglePanel('kanban')
    else api.getPanel('kanban')?.focus()
  }

  // Open the Scope Deck (G) — focuses the Kanban panel first when triggered from elsewhere.
  registerAction('kanban:open-scope-deck', () => {
    if (noProject()) return
    focusKanbanPanel()
    kanbanStore.requestScopeDeckOpen()
  })

  // Flip the board ⇄ list layout. Focuses the panel first so the result is visible.
  registerAction('kanban:toggle-view-mode', () => {
    if (noProject()) return
    focusKanbanPanel()
    const next = settingsStore.get('kanban.viewMode') === 'list' ? 'board' : 'list'
    void settingsStore.set('kanban.viewMode', next)
  })

  // Toggle in-column workstream grouping on the board.
  registerAction('kanban:toggle-group-by-workstream', () => {
    if (noProject()) return
    focusKanbanPanel()
    const next = settingsStore.get('kanban.boardGroupBy') === 'workstream' ? 'none' : 'workstream'
    void settingsStore.set('kanban.boardGroupBy', next)
  })

  // Toggle Bottom Split ⇄ Canvas Push card inspector mode.
  registerAction('kanban:toggle-inspector-mode', () => {
    if (noProject()) return
    focusKanbanPanel()
    const next = settingsStore.get('kanban.inspectorMode') === 'push' ? 'bottom' : 'push'
    void settingsStore.set('kanban.inspectorMode', next)
  })

  /** Step to the previous or next visible card in the inspector / selection. */
  function stepVisibleCard(delta: -1 | 1): void {
    if (noProject()) return
    const visible = kanbanStore.visibleCards
    if (visible.length === 0) return
    const currentId =
      sidePanel.editingCard.value?.taskId ??
      (kanbanStore.selectedCards.length === 1 ? kanbanStore.selectedCards[0].taskId : null)
    const idx = currentId ? visible.findIndex((c) => c.taskId === currentId) : -1
    const nextIdx =
      idx === -1
        ? delta > 0
          ? 0
          : visible.length - 1
        : (idx + delta + visible.length) % visible.length
    const target = visible[nextIdx]
    if (!target) return
    kanbanStore.selectCard(target.taskId, 'replace')
    if (sidePanel.editingCard.value) {
      sidePanel.openCard(target.taskId)
    }
  }

  registerAction('kanban:prev-card', () => stepVisibleCard(-1))
  registerAction('kanban:next-card', () => stepVisibleCard(1))

  // Focus the board filter, opening the panel first when it's closed.
  registerAction('kanban:filter', () => {
    if (noProject()) return
    focusKanbanPanel()
    kanbanStore.requestFilterFocus()
  })

  function openWorkstreams(create: boolean): void {
    if (noProject()) return
    if (!settingsStore.get('workstreams.enabled')) {
      toast.add({
        title: 'Workstreams are off',
        description: 'Enable workstreams in settings to manage them.',
        color: 'warning',
        icon: 'i-tabler-stack-2'
      })
      return
    }
    focusKanbanPanel()
    if (create) {
      kanbanStore.requestNewWorkstream()
    } else {
      kanbanStore.setActiveScope('workstreams')
    }
  }

  /** The one card selected on the board, or a warning when there isn't exactly one. */
  function selectedCard(): KanbanCard | null {
    const cards = kanbanStore.selectedCards
    if (cards.length === 1) return cards[0]
    toast.add({
      title: cards.length ? 'Several cards selected' : 'No card selected',
      description: 'Select one card on the board first.',
      color: 'warning',
      icon: 'i-tabler-layout-kanban'
    })
    return null
  }

  const MOVES: [string, KanbanMoveDirection][] = [
    ['kanban:move-card-up', 'up'],
    ['kanban:move-card-down', 'down'],
    ['kanban:move-card-left', 'left'],
    ['kanban:move-card-right', 'right']
  ]
  // These put focus on the board (the moved card, the rename input). The palette
  // closes right after the action returns, so wait a task for its focus trap to
  // let go; the seeds' `handsOffFocus` stops it handing focus back on close.
  for (const [id, direction] of MOVES) {
    registerAction(id, () => {
      if (noProject()) return
      const card = selectedCard()
      if (card) setTimeout(() => void moveCardBy(card, direction))
    })
  }

  registerAction('kanban:rename-card', () => {
    if (noProject()) return
    const card = selectedCard()
    if (card) setTimeout(() => kanbanStore.setRenamingCard(card.taskId))
  })

  /** Resolve the card targeted by palette git actions: selected card, open detail card, or pinned card. */
  function activeCard(): KanbanCard | null {
    if (kanbanStore.selectedCards.length === 1) return kanbanStore.selectedCards[0]
    if (sidePanel.editingCard.value) return sidePanel.editingCard.value
    const pinned = contextCardsStore.cards.find(
      (c) => c.type === 'kanban-card' && typeof c.source?.metadata?.taskId === 'string'
    )
    const taskId = pinned?.source?.metadata?.taskId as string | undefined
    const pinnedCard = taskId ? kanbanStore.cardByTaskId(taskId) : undefined
    if (pinnedCard) return pinnedCard
    toast.add({
      title: 'No kanban card selected',
      description: 'Select a card on the board, open it in the detail panel, or pin it to chat.',
      color: 'warning',
      icon: 'i-tabler-layout-kanban'
    })
    return null
  }

  registerAction('kanban:create-branch', async () => {
    if (noProject()) return
    const card = activeCard()
    if (!card) return
    await createCardBranch(card)
  })

  registerAction('kanban:copy-branch-name', async () => {
    if (noProject()) return
    const card = activeCard()
    if (!card) return
    await copyCardBranchName(card)
  })

  registerAction('kanban:copy-pr-meta', async () => {
    if (noProject()) return
    const card = activeCard()
    if (!card) return
    await copyCardPrMeta(card)
  })

  registerAction('kanban:manage-workstreams', () => openWorkstreams(false))
  registerAction('kanban:new-workstream', () => openWorkstreams(true))

  registerAction('kanban:copy-workstream-summary', async () => {
    if (noProject()) return
    if (!kanbanStore.workstreamSnapshot) {
      await kanbanStore.loadWorkstreams()
    }
    const workstreams = kanbanStore.workstreams
    if (workstreams.length === 0) {
      toast.add({
        title: 'No workstreams yet',
        description: 'Create a workstream first to copy a status summary.',
        color: 'warning',
        icon: 'i-tabler-stack-2'
      })
      return
    }

    // Prefer the scoped workstream, then the active card's workstream, then the
    // sole workstream, else prompt.
    let target: Workstream | undefined
    const scope = kanbanStore.activeScope
    if (scope !== 'all' && scope !== 'live' && scope !== 'triage' && scope !== 'workstreams') {
      target = kanbanStore.workstreamByTag(scope)
    }
    if (!target) {
      const card =
        kanbanStore.selectedCards.length === 1
          ? kanbanStore.selectedCards[0]
          : sidePanel.editingCard.value
      if (card?.workstream) {
        target = kanbanStore.workstreamByTag(card.workstream)
      }
    }
    if (!target && workstreams.length === 1) {
      target = workstreams[0]
    }
    if (!target) {
      const picked = (await overlay
        .create(KanbanWorkstreamPickerModal, {
          destroyOnClose: true,
          props: { workstreams }
        })
        .open()) as Workstream | null | undefined
      if (!picked) return
      target = picked
    }

    await copyWorkstreamStatusSummary(target)
  })

  registerAction('kanban:import-ticket', () => {
    if (noProject()) return
    if (!settingsStore.get('trackers.enabled')) {
      toast.add({
        title: 'External trackers are off',
        description: 'Enable External Trackers in Settings → Kanban to import tickets.',
        color: 'warning',
        icon: 'i-tabler-ticket'
      })
      return
    }
    const api = dockviewApi.value
    if (api) {
      if (!api.getPanel('kanban')) layoutStore.togglePanel('kanban')
      else api.getPanel('kanban')?.focus()
    }
    kanbanStore.requestImportTicketModal()
  })

  registerAction('kanban:refresh-tickets', async () => {
    if (noProject()) return
    if (!settingsStore.get('trackers.enabled')) {
      toast.add({
        title: 'External trackers are off',
        description: 'Enable External Trackers in Settings → Kanban to refresh tickets.',
        color: 'warning',
        icon: 'i-tabler-ticket'
      })
      return
    }
    if (!kanbanStore.workstreamSnapshot) {
      await kanbanStore.loadWorkstreams()
    }
    const result = await kanbanStore.refreshAllBoundWorkstreams({ passive: false })
    if (result.total === 0) {
      toast.add({
        title: 'No linked external tickets',
        description: 'Bind a Jira, GitHub, or Linear ticket to a workstream first.',
        color: 'neutral',
        icon: 'i-tabler-ticket'
      })
      return
    }
    if (result.failed.length > 0 && result.failed.length === result.total) {
      notifyError({
        title: 'Could not refresh linked tickets',
        error: result.failed[0].error
      })
      return
    }
    const noun = result.total === 1 ? 'ticket' : 'tickets'
    if (result.failed.length > 0) {
      toast.add({
        title: `Refreshed ${result.refreshed} of ${result.total} ${noun}`,
        description: `${result.failed.length} failed to refresh.`,
        color: 'warning',
        icon: 'i-tabler-alert-triangle'
      })
    } else if (result.driftCount > 0) {
      toast.add({
        title: `Refreshed ${result.total} linked ${noun}`,
        description: `${result.driftCount} ${result.driftCount === 1 ? 'ticket has' : 'tickets have'} updates to review.`,
        color: 'warning',
        icon: 'i-tabler-git-compare'
      })
    } else {
      toast.add({
        title: `Refreshed ${result.total} linked ${noun}`,
        description: 'All linked tickets are up to date.',
        color: 'success',
        icon: 'i-tabler-check'
      })
    }
  })

  registerAction('kanban:keep-board-local', async () => {
    if (noProject()) return
    try {
      const [initialized, status] = await Promise.all([
        window.api.kanbanIsInitialized(),
        window.api.kanbanGetStorageStatus()
      ])
      if (!status.inGitRepo) {
        toast.add({
          title: 'Not a git repository',
          description: 'Local board excludes only apply inside a git repository.',
          color: 'warning',
          icon: 'i-tabler-alert-triangle'
        })
        return
      }
      if (!initialized && status.trackedFiles.length === 0) {
        toast.add({
          title: 'No Kanban board found',
          description: 'Initialize the board first — new boards default to .git/info/exclude.',
          color: 'warning',
          icon: 'i-tabler-layout-kanban'
        })
        return
      }
      const api = dockviewApi.value
      if (api) {
        if (!api.getPanel('kanban')) layoutStore.togglePanel('kanban')
        else api.getPanel('kanban')?.focus()
      }
      kanbanStore.requestLocalBoardModal()
    } catch (e) {
      notifyError({ title: 'Could not check board git status', error: e })
    }
  })
}
