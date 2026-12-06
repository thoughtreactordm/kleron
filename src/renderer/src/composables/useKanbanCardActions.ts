import { notifyError } from '@renderer/utils/notifyError'
import { TRIAGE_STATUS, type KanbanCard, type Workstream } from '@shared/kanban'
import {
  formatCardPrClipboardText,
  formatCardPrMeta,
  resolveWorkspaceFolder,
  suggestCardBranchName
} from '@shared/kanbanGit'
import { formatWorkstreamStatusSummary } from '@shared/kanbanSummary'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { buildKanbanContextCard } from '@renderer/utils/kanbanContextCard'
import { UNASSIGNED_WORKSTREAM, useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useLayoutStore } from '@renderer/stores/layout'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import KanbanDeleteCardModal from '@renderer/components/panels/kanban/KanbanDeleteCardModal.vue'
import KanbanCreateBranchModal, {
  type KanbanCreateBranchResult
} from '@renderer/components/panels/kanban/KanbanCreateBranchModal.vue'

/**
 * Per-card actions shared by every surface that renders a `KanbanCard` — the
 * board, the streams view, command palette, and chat widgets — so pin, delete,
 * and manual git helpers behave the same everywhere.
 */
export function useKanbanCardActions(): {
  pinToChat: (card: KanbanCard) => void
  requestDelete: (card: KanbanCard) => Promise<void>
  createCardBranch: (card: KanbanCard) => Promise<boolean>
  copyCardBranchName: (card: KanbanCard) => Promise<boolean>
  copyCardPrMeta: (card: KanbanCard) => Promise<boolean>
  copyWorkstreamStatusSummary: (workstream: Workstream) => Promise<boolean>
  openInBoard: (taskId: string) => void
  openWorkstream: (tag: string) => void
} {
  const kanban = useKanbanStore()
  const settingsStore = useSettingsStore()
  const contextCardsStore = useContextCardsStore()
  const workspaceStore = useWorkspaceStore()
  const overlay = useOverlay()
  const toast = useToast()
  const layoutStore = useLayoutStore()
  const kanbanSidePanel = useKanbanSidePanel()

  /** Open the card's editor from outside the board, mounting the Kanban panel if needed. */
  function openInBoard(taskId: string): void {
    layoutStore.ensurePanel('kanban')
    kanbanSidePanel.openCard(taskId)
  }

  /** Show one workstream from outside the board: List view grouped by workstream, only its group open. */
  function openWorkstream(tag: string): void {
    layoutStore.ensurePanel('kanban')
    if (kanban.activeScope !== 'all') {
      kanban.setActiveScope('all')
    }
    settingsStore.set('kanban.viewMode', 'list')
    settingsStore.set('kanban.listGroupBy', 'workstream')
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
      notifyError({ title: 'Could not delete card', error: e })
    }
  }

  /**
   * Prompt for a branch name (pre-filled from card/workstream metadata), create
   * it in the card's target repo (or active repo), and persist `card.branch`.
   */
  async function createCardBranch(card: KanbanCard): Promise<boolean> {
    const workstream = kanban.workstreamByTag(card.workstream)
    const initialBranch = card.branch?.trim() || suggestCardBranchName(card, workstream)
    const targetFolder = resolveWorkspaceFolder(card.repo, workspaceStore.folders)
    const targetFolderPath = targetFolder?.available !== false ? targetFolder?.path : undefined
    const repoLabel = workspaceStore.isMultiRoot ? targetFolder?.name : undefined

    const result = (await overlay
      .create(KanbanCreateBranchModal, {
        destroyOnClose: true,
        props: {
          cardTitle: card.title,
          initialBranch,
          repoLabel
        }
      })
      .open()) as KanbanCreateBranchResult | null | undefined

    if (!result?.branch?.trim()) return false
    const branchName = result.branch.trim()

    try {
      await window.api.gitCreateBranch(branchName, result.checkout, targetFolderPath)
    } catch (error) {
      notifyError({ title: 'Could not create branch', error })
      return false
    }

    try {
      await kanban.updateCard(card.taskId, { branch: branchName })
    } catch (error) {
      notifyError({
        title: 'Branch created, but card could not be updated',
        description: `Created "${branchName}" in git, but saving it onto the card failed.`,
        error
      })
      return false
    }

    toast.add({
      title: result.checkout ? 'Branch created & checked out' : 'Branch created',
      description: repoLabel ? `${branchName} (${repoLabel})` : branchName,
      icon: 'i-lucide-git-branch-plus',
      color: 'success'
    })
    return true
  }

  /** Copy the card's branch name (or suggested branch name) to the clipboard. */
  async function copyCardBranchName(card: KanbanCard): Promise<boolean> {
    const workstream = kanban.workstreamByTag(card.workstream)
    const branch = card.branch?.trim() || suggestCardBranchName(card, workstream)
    try {
      const ok = await copyToClipboard(branch)
      if (!ok) {
        notifyError({
          title: 'Could not copy branch name',
          description: 'Clipboard write did not take effect. Try again.'
        })
        return false
      }
      toast.add({
        title: 'Branch name copied',
        description: branch,
        icon: 'i-lucide-git-branch',
        color: 'success'
      })
      return true
    } catch (error) {
      notifyError({ title: 'Could not copy branch name', error })
      return false
    }
  }

  /** Copy the formatted PR title and footer (including ticket key) to the clipboard. */
  async function copyCardPrMeta(card: KanbanCard): Promise<boolean> {
    const workstream = kanban.workstreamByTag(card.workstream)
    const meta = formatCardPrMeta(card, workstream)
    const text = formatCardPrClipboardText(card, workstream)
    try {
      const ok = await copyToClipboard(text)
      if (!ok) {
        notifyError({
          title: 'Could not copy PR title/footer',
          description: 'Clipboard write did not take effect. Try again.'
        })
        return false
      }
      toast.add({
        title: meta.footer ? 'PR title & footer copied' : 'PR title copied',
        description: meta.title,
        icon: 'i-lucide-git-pull-request',
        color: 'success'
      })
      return true
    } catch (error) {
      notifyError({ title: 'Could not copy PR title/footer', error })
      return false
    }
  }

  /** Copy a zero-AI markdown status summary for a workstream (spec-kanban-v2 §5.3.4, V5). */
  async function copyWorkstreamStatusSummary(workstream: Workstream): Promise<boolean> {
    const cards = kanban.allCards.filter(
      (c) => c.workstream === workstream.tag && c.status !== TRIAGE_STATUS
    )
    const ticket = kanban.ticketSnapshotFor(workstream.tag)?.current ?? null
    const summary = formatWorkstreamStatusSummary({
      workstream,
      cards,
      columns: kanban.columns,
      ticket,
      isMultiRepo: workspaceStore.isMultiRoot
    })
    try {
      const ok = await copyToClipboard(summary)
      if (!ok) {
        notifyError({
          title: 'Could not copy status summary',
          description: 'Clipboard write did not take effect. Try again.'
        })
        return false
      }
      toast.add({
        title: 'Status summary copied',
        description: `${workstream.tag} · ${workstream.name}`,
        icon: 'i-lucide-clipboard-check',
        color: 'success'
      })
      return true
    } catch (error) {
      notifyError({ title: 'Could not copy status summary', error })
      return false
    }
  }

  return {
    pinToChat,
    requestDelete,
    createCardBranch,
    copyCardBranchName,
    copyCardPrMeta,
    copyWorkstreamStatusSummary,
    openInBoard,
    openWorkstream
  }
}
