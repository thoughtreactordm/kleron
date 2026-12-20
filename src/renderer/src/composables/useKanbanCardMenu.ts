import { notifyError } from '@renderer/utils/notifyError'
import { computed, ref, type ComputedRef, type InjectionKey, type Ref } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import type { KanbanCard, KanbanColumn, KanbanPriority } from '@shared/kanban'
import { DEFAULT_KANBAN_COLUMNS, TRIAGE_STATUS } from '@shared/kanban'
import { BRAND_CAPABILITY } from '@shared/capabilities'
import { agentBrandLabel } from '@shared/agentBrands'
import type { AgentConfig, EffortLevel } from '@renderer/types'
import type { WorktreeInfo } from '@renderer/types/worktree'
import { useAgentConfig, ensureLazyCatalogsLoaded } from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
import { useWorktreeActions } from '@renderer/composables/useWorktreeActions'
import { cardWorktreeSnapshot } from '@renderer/composables/useCardWorktree'
import { useChatStore } from '@renderer/stores/chat'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { resolvePreviewRoot } from '@renderer/composables/usePreviewRoot'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useTaskBindingsStore } from '@renderer/stores/taskBindings'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { kanbanPriorityIcon, kanbanStatusMeta } from '@renderer/utils/kanbanMeta'

/**
 * Full card-action model behind the ⋯ popover and the right-click menu.
 *
 * The popover keeps its richer layout (status line, kickoff pickers) and calls
 * these functions; `buildCardMenuItems` turns the same actions into a
 * `UContextMenu` item tree. Pin and delete go through the caller's handlers
 * (normally `useKanbanCardActions`). The Kanban panel creates one instance and
 * provides it under `KANBAN_CARD_MENU`, so a board of cards shares one set of
 * stores and one pair of confirm dialogs (`KanbanCardActionDialogs`).
 */
export interface KanbanCardMenuHandlers {
  onEdit: (card: KanbanCard) => void
  onPinToChat: (card: KanbanCard) => void
  onDelete: (card: KanbanCard) => void
  /** Start the inline title edit. Only the board, which renders the edit, passes it. */
  onRename?: (card: KanbanCard) => void
}

export interface KanbanCardKickoffOptions {
  agent: AgentConfig
  effort: EffortLevel | null
  force: boolean
}

export interface KanbanCardMenu {
  preloadAgents: () => void
  buildCardMenuItems: (card: KanbanCard) => ContextMenuItem[][]
  statusMenuItems: (card: KanbanCard, after?: () => void) => ContextMenuItem[][]
  priorityMenuItems: (card: KanbanCard, after?: () => void) => ContextMenuItem[][]
  gitMenuItems: (card: KanbanCard, after?: () => void) => ContextMenuItem[][]
  agentMenuItems: (card: KanbanCard, after?: () => void) => ContextMenuItem[][]
  agentPickerItems: (
    onSelect: (agent: AgentConfig) => void,
    selectedId: string | null
  ) => ContextMenuItem[][]
  effortPickerItems: (
    agent: AgentConfig | undefined,
    selected: EffortLevel | null,
    onSelect: (value: EffortLevel | null) => void
  ) => ContextMenuItem[][]
  effortOptionsFor: (
    agent: AgentConfig | undefined
  ) => { value: EffortLevel | null; label: string }[]
  effortLabelFor: (value: EffortLevel | null) => string
  workstreamMenuItems: (card: KanbanCard, after?: () => void) => ContextMenuItem[][]
  pickerState: Ref<{ mode: 'workstream' | 'agent' | 'kickoff'; card: KanbanCard } | null>
  openCardPicker: (mode: 'workstream' | 'agent' | 'kickoff', card: KanbanCard) => void
  closeCardPicker: () => void
  setCardAgent: (card: KanbanCard, agentId: string) => void
  setCardWorkstream: (card: KanbanCard, tag: string) => void
  resolveKickoffAgent: (preferredId: string | null) => AgentConfig | undefined
  workstreamsEnabled: ComputedRef<boolean>
  edit: (card: KanbanCard) => void
  pinToChat: (card: KanbanCard) => void
  deleteCard: (card: KanbanCard) => void
  createBranch: (card: KanbanCard) => Promise<boolean>
  copyBranchName: (card: KanbanCard) => Promise<boolean>
  copyPrMeta: (card: KanbanCard) => Promise<boolean>
  openInWiki: (card: KanbanCard) => Promise<boolean>
  assignToChat: (card: KanbanCard) => Promise<boolean>
  unassign: (card: KanbanCard) => Promise<boolean>
  preview: (card: KanbanCard) => Promise<void>
  merge: (card: KanbanCard) => void
  deleteWorktree: (card: KanbanCard) => void
  focusChat: (card: KanbanCard) => void
  kickoff: (card: KanbanCard, opts: KanbanCardKickoffOptions) => Promise<void>
  orphanOpen: Ref<boolean>
  orphanTitle: ComputedRef<string>
  kicking: Ref<boolean>
  dismissOrphan: (open: boolean) => void
  confirmOrphan: () => void
  discardDialogOpen: Ref<boolean>
  discardTarget: Ref<WorktreeInfo | null>
  confirmDiscard: () => void
  cancelDiscard: () => void
  setDiscardOpen: (open: boolean) => void
}

export const KANBAN_CARD_MENU: InjectionKey<KanbanCardMenu> = Symbol('kanbanCardMenu')

/** Leave focus where a menu action put it. Reka would otherwise restore the trigger. */
export function preventContextMenuFocusRestore(event: Event): void {
  event.preventDefault()
}

const EFFORT_OPTIONS: { value: EffortLevel | null; label: string }[] = [
  { value: null, label: 'Default' },
  { value: 'ultracode', label: 'Ultracode' },
  { value: 'max', label: 'Max' },
  { value: 'xhigh', label: 'XHigh' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' }
]

const PRIORITY_ORDER: KanbanPriority[] = ['none', 'low', 'medium', 'high', 'urgent']

const PRIORITY_LABEL: Record<KanbanPriority, string> = {
  none: 'None',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent'
}

export function useKanbanCardMenu(handlers: KanbanCardMenuHandlers): KanbanCardMenu {
  const chatStore = useChatStore()
  const capStore = useCapabilitiesStore()
  const previewSessions = usePreviewSessionsStore()
  const kanban = useKanbanStore()
  const bindings = useTaskBindingsStore()
  const settingsStore = useSettingsStore()
  const { agents, availableAgents } = useAgentConfig()
  const { kickoffCard } = useKickoff()
  const { openWiki } = useWikiPanel()
  const { createCardBranch, copyCardBranchName, copyCardPrMeta } = useKanbanCardActions()
  const toast = useToast()
  const {
    discardDialogOpen,
    discardTarget,
    mergeWorktree,
    openDiscardDialog,
    confirmDiscard,
    cancelDiscard
  } = useWorktreeActions()

  const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))
  const kicking = ref(false)
  const orphanOpen = ref(false)
  const orphanCard = ref<KanbanCard | null>(null)
  const orphanAgent = ref<AgentConfig | null>(null)
  const orphanEffort = ref<EffortLevel | null>(null)
  const orphanTitle = computed(() => orphanCard.value?.title ?? '')

  function preloadAgents(): void {
    ensureLazyCatalogsLoaded()
  }

  function statusColumns(): KanbanColumn[] {
    const cols = kanban.columns.filter((column) => column.id !== TRIAGE_STATUS)
    return cols.length ? cols : DEFAULT_KANBAN_COLUMNS
  }

  function effortOptionsFor(
    agent: AgentConfig | undefined
  ): { value: EffortLevel | null; label: string }[] {
    if (agent?.brand === 'claude') return EFFORT_OPTIONS
    return EFFORT_OPTIONS.filter((option) => option.value !== 'max' && option.value !== 'ultracode')
  }

  function effortLabelFor(value: EffortLevel | null): string {
    return EFFORT_OPTIONS.find((option) => option.value === value)?.label ?? 'Default'
  }

  function resolveKickoffAgent(preferredId: string | null): AgentConfig | undefined {
    const available = availableAgents.value
    if (preferredId) {
      const match = available.find((agent) => agent.id === preferredId)
      if (match) return match
    }
    return available[0]
  }

  function resolveKickoffEffort(
    agent: AgentConfig | undefined,
    preferred: EffortLevel | null
  ): EffortLevel | null {
    if (!agent?.supportsEffort) return null
    if (agent.brand !== 'claude' && (preferred === 'max' || preferred === 'ultracode')) return null
    return preferred
  }

  function groupedAgents(leaf: (agent: AgentConfig) => ContextMenuItem): ContextMenuItem[] {
    const groups = new Map<string, AgentConfig[]>()
    for (const agent of agents.value) {
      const key = agent.brand ?? 'other'
      const list = groups.get(key) ?? []
      list.push(agent)
      groups.set(key, list)
    }
    return Array.from(groups.entries()).map(([brand, brandAgents]) => {
      const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
      const label = agentBrandLabel(brand)
      const icon = brandAgents[0]?.icon
      if (cap && !capStore.isAvailable(cap)) {
        return {
          label: `${label} · not installed`,
          icon,
          description: capStore.hintFor(cap),
          disabled: true
        }
      }
      return {
        label,
        icon,
        children: brandAgents.map(leaf)
      }
    })
  }

  /** A card edit from a menu: the menu has closed, so a failure is a toast. */
  function reportCardEdit(edit: Promise<unknown>, what: string): void {
    edit.catch((error: unknown) => {
      notifyError({ title: `Couldn't ${what}`, error })
    })
  }

  function statusMenuItems(card: KanbanCard, after?: () => void): ContextMenuItem[][] {
    return [
      statusColumns().map((column) => {
        const meta = kanbanStatusMeta(column.id)
        return {
          label: column.title,
          icon: card.status === column.id ? 'i-tabler-check' : meta.icon,
          onSelect: () => {
            reportCardEdit(kanban.moveCard(card.taskId, column.id), `move ${card.title}`)
            after?.()
          }
        }
      })
    ]
  }

  function priorityMenuItems(card: KanbanCard, after?: () => void): ContextMenuItem[][] {
    return [
      PRIORITY_ORDER.map((priority) => ({
        label: PRIORITY_LABEL[priority],
        icon:
          card.priority === priority
            ? 'i-tabler-check'
            : kanbanPriorityIcon(priority) || 'i-tabler-minus',
        onSelect: () => {
          reportCardEdit(
            kanban.updateCard(card.taskId, { priority }),
            `set the priority of ${card.title}`
          )
          after?.()
        }
      }))
    ]
  }

  function gitMenuItems(card: KanbanCard, after?: () => void): ContextMenuItem[][] {
    return [
      [
        {
          label: 'Create branch…',
          icon: 'i-tabler-git-branch',
          onSelect: () => {
            after?.()
            void createCardBranch(card)
          }
        },
        {
          label: 'Copy branch name',
          icon: 'i-tabler-copy',
          onSelect: () => {
            after?.()
            void copyCardBranchName(card)
          }
        },
        {
          label: 'Copy PR title & footer',
          icon: 'i-tabler-git-pull-request',
          onSelect: () => {
            after?.()
            void copyCardPrMeta(card)
          }
        }
      ]
    ]
  }

  function agentMenuItems(card: KanbanCard, after?: () => void): ContextMenuItem[][] {
    return [
      groupedAgents((agent) => ({
        label: agent.label,
        icon: card.agent === agent.id ? 'i-tabler-check' : undefined,
        onSelect: () => {
          reportCardEdit(
            kanban.updateCard(card.taskId, { agent: agent.id }),
            `set the agent of ${card.title}`
          )
          after?.()
        }
      }))
    ]
  }

  function agentPickerItems(
    onSelect: (agent: AgentConfig) => void,
    selectedId: string | null
  ): ContextMenuItem[][] {
    return [
      groupedAgents((agent) => ({
        label: agent.label,
        icon: selectedId === agent.id ? 'i-tabler-check' : undefined,
        onSelect: () => onSelect(agent)
      }))
    ]
  }

  function effortPickerItems(
    agent: AgentConfig | undefined,
    selected: EffortLevel | null,
    onSelect: (value: EffortLevel | null) => void
  ): ContextMenuItem[][] {
    return [
      effortOptionsFor(agent).map((option) => ({
        label: option.label,
        icon: selected === option.value ? 'i-tabler-check' : 'i-tabler-circle',
        onSelect: () => onSelect(option.value)
      }))
    ]
  }

  function workstreamMenuItems(card: KanbanCard, after?: () => void): ContextMenuItem[][] {
    const streamItems: ContextMenuItem[] = kanban.workstreams.map((workstream) => ({
      label: workstream.name,
      icon: card.workstream === workstream.tag ? 'i-tabler-check' : 'i-tabler-stack-2',
      onSelect: () => {
        reportCardEdit(
          kanban.updateCard(card.taskId, { workstream: workstream.tag }),
          `set the workstream of ${card.title}`
        )
        after?.()
      }
    }))
    const clearItem: ContextMenuItem = {
      label: 'Clear',
      icon: 'i-tabler-x',
      onSelect: () => {
        reportCardEdit(
          kanban.updateCard(card.taskId, { workstream: '' }),
          `clear the workstream of ${card.title}`
        )
        after?.()
      }
    }
    return [streamItems, [clearItem]]
  }

  function edit(card: KanbanCard): void {
    handlers.onEdit(card)
  }

  function pinToChat(card: KanbanCard): void {
    handlers.onPinToChat(card)
  }

  function deleteCard(card: KanbanCard): void {
    handlers.onDelete(card)
  }

  async function openInWiki(card: KanbanCard): Promise<boolean> {
    try {
      const path = await window.api.kanbanGetCardPath(card.taskId)
      if (!path) return false
      openWiki(path)
      return true
    } catch (err) {
      notifyError({ title: 'Could not open in Wiki', error: err })
      return false
    }
  }

  async function assignToChat(card: KanbanCard): Promise<boolean> {
    const convId = chatStore.currentConversationId
    if (!convId) return false
    try {
      await bindings.assignToChat(card.taskId, convId)
      toast.add({
        title: 'Assigned to chat',
        description: card.title,
        color: 'success',
        icon: 'i-tabler-user-check'
      })
      return true
    } catch (err) {
      notifyError({ title: 'Could not assign card', error: err })
      return false
    }
  }

  async function unassign(card: KanbanCard): Promise<boolean> {
    try {
      await bindings.unassign(card.taskId)
      return true
    } catch (err) {
      notifyError({ title: 'Could not unassign card', error: err })
      return false
    }
  }

  async function preview(card: KanbanCard): Promise<void> {
    const { worktree } = cardWorktreeSnapshot(card.taskId)
    const root = resolvePreviewRoot()
    if (!worktree || !root) return
    try {
      await previewSessions.createFromActiveConfig(root, worktree.id)
      toast.add({
        title: 'Preview starting',
        color: 'success',
        icon: 'i-tabler-player-play'
      })
    } catch (err) {
      notifyError({ title: 'Could not start preview', error: err })
    }
  }

  function merge(card: KanbanCard): void {
    const { worktree } = cardWorktreeSnapshot(card.taskId)
    if (worktree) void mergeWorktree(worktree)
  }

  function deleteWorktree(card: KanbanCard): void {
    const { worktree } = cardWorktreeSnapshot(card.taskId)
    if (worktree) openDiscardDialog(worktree)
  }

  function focusChat(card: KanbanCard): void {
    const convId = cardWorktreeSnapshot(card.taskId).binding?.conversationId
    if (!convId) return
    chatStore.switchConversation(convId).catch((error: unknown) => {
      notifyError({ title: "Couldn't open the card's chat", error })
    })
  }

  async function kickoff(card: KanbanCard, opts: KanbanCardKickoffOptions): Promise<void> {
    if (kicking.value) return
    kicking.value = true
    try {
      const result = await kickoffCard({
        card,
        agent: opts.agent,
        effort: opts.effort,
        force: opts.force
      })
      if (result.status === 'orphan-confirm-needed') {
        orphanCard.value = card
        orphanAgent.value = opts.agent
        orphanEffort.value = opts.effort
        orphanOpen.value = true
        return
      }
      if (result.status === 'started') {
        orphanOpen.value = false
        toast.add({
          title: 'Kicked off',
          description: card.title,
          color: 'success',
          icon: 'i-tabler-rocket'
        })
      }
    } catch (error) {
      notifyError({ title: `Couldn't kick off ${card.title}`, error })
    } finally {
      kicking.value = false
    }
  }

  function dismissOrphan(open: boolean): void {
    orphanOpen.value = open
  }

  function setDiscardOpen(open: boolean): void {
    discardDialogOpen.value = open
  }

  function confirmOrphan(): void {
    const card = orphanCard.value
    const agent = orphanAgent.value
    if (!card || !agent) return
    void kickoff(card, { agent, effort: orphanEffort.value, force: true })
  }

  function preferredAgentId(card: KanbanCard): string | null {
    return card.agent ?? chatStore.selectedAgent?.id ?? null
  }

  function preferredEffort(card: KanbanCard): EffortLevel | null {
    return card.effort ?? chatStore.selectedEffort ?? null
  }

  function kickoffResolved(card: KanbanCard, force: boolean): void {
    const agent = resolveKickoffAgent(preferredAgentId(card))
    if (!agent) return
    void kickoff(card, {
      agent,
      effort: resolveKickoffEffort(agent, preferredEffort(card)),
      force
    })
  }

  function bindingItems(card: KanbanCard): ContextMenuItem[] {
    const work = cardWorktreeSnapshot(card.taskId)
    if (!work.badge) return []
    const branch = work.worktree?.branch
    return [
      {
        type: 'label',
        icon: work.badge.icon,
        label: branch ? `${work.badge.label} · ${branch}` : work.badge.label
      }
    ]
  }

  function workActions(card: KanbanCard): ContextMenuItem[] {
    const work = cardWorktreeSnapshot(card.taskId)
    const items: ContextMenuItem[] = []
    if (work.binding?.conversationId) {
      items.push({
        label: 'Open chat',
        icon: 'i-tabler-messages',
        onSelect: () => focusChat(card)
      })
    }
    if (work.isChatOnly) {
      items.push({
        label: 'Unassign from chat',
        icon: 'i-tabler-user-x',
        onSelect: () => {
          void unassign(card)
        }
      })
    }
    if (work.binding && !work.isChatOnly && work.binding.worktreeId) {
      const blocked = !work.worktree || work.worktree.status === 'discarding'
      items.push(
        {
          label: 'Preview',
          icon: 'i-tabler-player-play',
          disabled: blocked,
          onSelect: () => {
            void preview(card)
          }
        },
        {
          label: 'Merge',
          icon: 'i-tabler-git-merge',
          disabled: blocked,
          onSelect: () => merge(card)
        },
        {
          label: 'Delete worktree',
          icon: 'i-tabler-trash',
          color: 'error',
          disabled: blocked,
          loading: work.worktree?.status === 'discarding',
          onSelect: () => deleteWorktree(card)
        },
        {
          label: 'Re-run in a new worktree',
          icon: 'i-tabler-rotate-clockwise',
          disabled: !resolveKickoffAgent(preferredAgentId(card)),
          onSelect: () => kickoffResolved(card, false)
        }
      )
    }
    return items
  }

  const pickerState = ref<{ mode: 'workstream' | 'agent' | 'kickoff'; card: KanbanCard } | null>(
    null
  )

  function openCardPicker(mode: 'workstream' | 'agent' | 'kickoff', card: KanbanCard): void {
    preloadAgents()
    pickerState.value = { mode, card }
  }

  function closeCardPicker(): void {
    pickerState.value = null
  }

  function setCardAgent(card: KanbanCard, agentId: string): void {
    reportCardEdit(
      kanban.updateCard(card.taskId, { agent: agentId }),
      agentId ? `set the agent of ${card.title}` : `clear the agent of ${card.title}`
    )
  }

  function setCardWorkstream(card: KanbanCard, tag: string): void {
    reportCardEdit(
      kanban.updateCard(card.taskId, { workstream: tag }),
      tag ? `set the workstream of ${card.title}` : `clear the workstream of ${card.title}`
    )
  }

  function standardActions(card: KanbanCard): ContextMenuItem[] {
    const items: ContextMenuItem[] = [
      { label: 'Edit', icon: 'i-tabler-pencil', onSelect: () => edit(card) },
      ...(handlers.onRename
        ? [
            {
              label: 'Rename',
              icon: 'i-tabler-forms',
              kbds: ['F2'],
              onSelect: () => handlers.onRename?.(card)
            }
          ]
        : []),
      {
        label: 'Open in Wiki',
        icon: 'i-tabler-book-2',
        onSelect: () => {
          void openInWiki(card)
        }
      },
      { label: 'Pin to Chat', icon: 'i-tabler-pin', onSelect: () => pinToChat(card) }
    ]
    const unbound = cardWorktreeSnapshot(card.taskId).state === 'unbound'
    if (unbound && chatStore.currentConversationId) {
      items.push({
        label: 'Assign to this chat',
        icon: 'i-tabler-user-check',
        onSelect: () => {
          void assignToChat(card)
        }
      })
    }
    items.push(
      {
        label: 'Move to…',
        icon: 'i-tabler-columns-3',
        children: statusMenuItems(card)
      },
      {
        label: 'Set priority',
        icon: 'i-tabler-flag',
        children: priorityMenuItems(card)
      },
      {
        label: 'Git',
        icon: 'i-tabler-git-branch',
        children: gitMenuItems(card)
      },
      {
        label: 'Set agent…',
        icon: 'i-tabler-robot',
        onSelect: () => openCardPicker('agent', card)
      }
    )
    if (workstreamsEnabled.value) {
      items.push({
        label: 'Set workstream…',
        icon: 'i-tabler-stack-2',
        onSelect: () => openCardPicker('workstream', card)
      })
    }
    items.push({
      label: 'Delete',
      icon: 'i-tabler-trash',
      color: 'error',
      onSelect: () => deleteCard(card)
    })
    return items
  }

  function kickoffActions(card: KanbanCard): ContextMenuItem[] {
    if (cardWorktreeSnapshot(card.taskId).state !== 'unbound') return []
    const agent = resolveKickoffAgent(preferredAgentId(card))
    const effort = resolveKickoffEffort(agent, preferredEffort(card))
    const description = !agent
      ? 'No agent available'
      : agent.supportsEffort
        ? `${agent.label} · ${effortLabelFor(effort)}`
        : agent.label
    return [
      {
        label: 'Kick off',
        icon: 'i-tabler-rocket',
        description,
        disabled: !agent,
        onSelect: () => {
          if (agent) void kickoff(card, { agent, effort, force: false })
        }
      },
      {
        label: 'Kick off with…',
        icon: 'i-tabler-robot',
        onSelect: () => openCardPicker('kickoff', card)
      }
    ]
  }

  function pushGroup(groups: ContextMenuItem[][], items: ContextMenuItem[]): void {
    if (items.length) groups.push(items)
  }

  function buildCardMenuItems(card: KanbanCard): ContextMenuItem[][] {
    preloadAgents()
    const groups: ContextMenuItem[][] = []
    pushGroup(groups, bindingItems(card))
    pushGroup(groups, workActions(card))
    pushGroup(groups, standardActions(card))
    pushGroup(groups, kickoffActions(card))
    return groups
  }

  return {
    preloadAgents,
    buildCardMenuItems,
    statusMenuItems,
    priorityMenuItems,
    gitMenuItems,
    agentMenuItems,
    agentPickerItems,
    effortPickerItems,
    effortOptionsFor,
    effortLabelFor,
    workstreamMenuItems,
    pickerState,
    openCardPicker,
    closeCardPicker,
    setCardAgent,
    setCardWorkstream,
    resolveKickoffAgent,
    workstreamsEnabled,
    edit,
    pinToChat,
    deleteCard,
    createBranch: createCardBranch,
    copyBranchName: copyCardBranchName,
    copyPrMeta: copyCardPrMeta,
    openInWiki,
    assignToChat,
    unassign,
    preview,
    merge,
    deleteWorktree,
    focusChat,
    kickoff,
    orphanOpen,
    orphanTitle,
    kicking,
    dismissOrphan,
    confirmOrphan,
    discardDialogOpen,
    discardTarget,
    confirmDiscard,
    cancelDiscard,
    setDiscardOpen
  }
}
