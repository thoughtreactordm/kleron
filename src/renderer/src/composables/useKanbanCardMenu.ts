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
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useWorkstreamFamiliar } from '@renderer/composables/useWorkstreamFamiliar'
import { useHandToFamiliar } from '@renderer/composables/useHandToFamiliar'
import { buildKanbanContextCard } from '@renderer/utils/kanbanContextCard'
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
  effortLabelFor: (value: EffortLevel | null) => string
  workstreamMenuItems: (card: KanbanCard, after?: () => void) => ContextMenuItem[][]
  resolveKickoffAgent: (preferredId: string | null) => AgentConfig | undefined
  workstreamsEnabled: ComputedRef<boolean>
  edit: (card: KanbanCard) => void
  pinToChat: (card: KanbanCard) => void
  deleteCard: (card: KanbanCard) => void
  openInWiki: (card: KanbanCard) => Promise<boolean>
  assignToChat: (card: KanbanCard) => Promise<boolean>
  unassign: (card: KanbanCard) => Promise<boolean>
  familiarAssign: ComputedRef<FamiliarAssignAvailability>
  assignToFamiliar: (card: KanbanCard) => Promise<boolean>
  unassignFromFamiliar: (card: KanbanCard) => Promise<boolean>
  /** Hand to Familiar… (spec-familiar-sidekick §4.2); hidden while Familiar is disabled. */
  handAvailable: ComputedRef<boolean>
  handToFamiliar: (card: KanbanCard) => Promise<boolean>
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

/** Whether "Assign to Familiar" shows, and why it's disabled when it is. */
export interface FamiliarAssignAvailability {
  visible: boolean
  reason: string | null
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
  const familiar = useFamiliarStore()
  const streamFamiliar = useWorkstreamFamiliar()
  const hand = useHandToFamiliar()
  const settingsStore = useSettingsStore()
  const { agents, availableAgents } = useAgentConfig()
  const { kickoffCard } = useKickoff()
  const { openWiki } = useWikiPanel()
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

  function statusMenuItems(card: KanbanCard, after?: () => void): ContextMenuItem[][] {
    return [
      statusColumns().map((column) => {
        const meta = kanbanStatusMeta(column.id)
        return {
          label: column.title,
          icon: card.status === column.id ? 'i-lucide-check' : meta.icon,
          onSelect: () => {
            void kanban.moveCard(card.taskId, column.id)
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
            ? 'i-lucide-check'
            : kanbanPriorityIcon(priority) || 'i-lucide-minus',
        onSelect: () => {
          void kanban.updateCard(card.taskId, { priority })
          after?.()
        }
      }))
    ]
  }

  function agentMenuItems(card: KanbanCard, after?: () => void): ContextMenuItem[][] {
    return [
      groupedAgents((agent) => ({
        label: agent.label,
        icon: card.agent === agent.id ? 'i-lucide-check' : undefined,
        onSelect: () => {
          void kanban.updateCard(card.taskId, { agent: agent.id })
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
        icon: selectedId === agent.id ? 'i-lucide-check' : undefined,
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
        icon: selected === option.value ? 'i-lucide-check' : 'i-lucide-circle',
        onSelect: () => onSelect(option.value)
      }))
    ]
  }

  function workstreamMenuItems(card: KanbanCard, after?: () => void): ContextMenuItem[][] {
    const streamItems: ContextMenuItem[] = kanban.workstreams.map((workstream) => ({
      label: workstream.name,
      icon: card.workstream === workstream.tag ? 'i-lucide-check' : 'i-lucide-layers',
      onSelect: () => {
        void kanban.updateCard(card.taskId, { workstream: workstream.tag })
        after?.()
      }
    }))
    const clearItem: ContextMenuItem = {
      label: 'Clear',
      icon: 'i-lucide-x',
      onSelect: () => {
        void kanban.updateCard(card.taskId, { workstream: '' })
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
      toast.add({
        title: 'Could not open in Wiki',
        description: err instanceof Error ? err.message : String(err),
        color: 'error',
        icon: 'i-lucide-x-circle'
      })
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
        icon: 'i-lucide-user-round-check'
      })
      return true
    } catch (err) {
      toast.add({
        title: 'Could not assign card',
        description: err instanceof Error ? err.message : String(err),
        color: 'error',
        icon: 'i-lucide-x-circle'
      })
      return false
    }
  }

  async function unassign(card: KanbanCard): Promise<boolean> {
    try {
      await bindings.unassign(card.taskId)
      return true
    } catch (err) {
      toast.add({
        title: 'Could not unassign card',
        description: err instanceof Error ? err.message : String(err),
        color: 'error',
        icon: 'i-lucide-x-circle'
      })
      return false
    }
  }

  /**
   * Whether "Assign to Familiar" shows, and why it's disabled (§13 Q5). Hidden
   * while `familiar.enabled` is off; disabled until the host is up and the open
   * project has an active project access.
   */
  const familiarAssign = computed<FamiliarAssignAvailability>(() =>
    settingsStore.get('familiar.enabled')
      ? { visible: true, reason: familiar.assignBlock }
      : { visible: false, reason: null }
  )

  async function assignToFamiliar(card: KanbanCard): Promise<boolean> {
    try {
      await familiar.assign(card.taskId)
      toast.add({
        title: `Assigned to ${familiar.name}`,
        description: card.title,
        color: 'success',
        icon: 'i-lucide-cat'
      })
      return true
    } catch (err) {
      notifyError({ title: `Couldn't assign the card to ${familiar.name}`, error: err })
      return false
    }
  }

  async function unassignFromFamiliar(card: KanbanCard): Promise<boolean> {
    try {
      await familiar.unassign(card.taskId)
      return true
    } catch (err) {
      notifyError({ title: `Couldn't take the card back from ${familiar.name}`, error: err })
      return false
    }
  }

  /** The card as pinning would build it, in Familiar's composer. */
  function handToFamiliar(card: KanbanCard): Promise<boolean> {
    return hand.handToFamiliar(buildKanbanContextCard(card, kanban.columnTitle(card.status)))
  }

  async function preview(card: KanbanCard): Promise<void> {
    const { worktree } = cardWorktreeSnapshot(card.taskId)
    const root = resolvePreviewRoot()
    if (!worktree || !root) return
    try {
      await previewSessions.createFromActiveConfig(root, worktree.id)
      toast.add({ title: 'Preview starting', color: 'success', icon: 'i-lucide-play' })
    } catch (err) {
      toast.add({
        title: 'Could not start preview',
        description: err instanceof Error ? err.message : String(err),
        color: 'error',
        icon: 'i-lucide-x-circle'
      })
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
    if (convId) void chatStore.switchConversation(convId)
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
          icon: 'i-lucide-rocket'
        })
      }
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

  function kickoffLeaf(card: KanbanCard, agent: AgentConfig): ContextMenuItem {
    if (!agent.supportsEffort) {
      return {
        label: agent.label,
        onSelect: () => {
          void kickoff(card, { agent, effort: null, force: false })
        }
      }
    }
    return {
      label: agent.label,
      children: effortOptionsFor(agent).map((option) => ({
        label: option.label,
        icon: 'i-lucide-brain',
        onSelect: () => {
          void kickoff(card, { agent, effort: option.value, force: false })
        }
      }))
    }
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
    if (work.binding?.conversationId && !work.isFamiliar) {
      items.push({
        label: 'Open chat',
        icon: 'i-lucide-messages-square',
        onSelect: () => focusChat(card)
      })
    }
    if (work.isFamiliar) {
      items.push({
        label: `Unassign from ${familiar.name}`,
        icon: 'i-lucide-user-round-x',
        onSelect: () => {
          void unassignFromFamiliar(card)
        }
      })
    }
    // A chat a Familiar run continued in holds the shared worktree until you let it go.
    if (work.isChatOnly || (work.inFamiliarWorktree && !work.isFamiliar)) {
      items.push({
        label: 'Unassign from chat',
        icon: 'i-lucide-user-round-x',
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
          icon: 'i-lucide-play',
          disabled: blocked,
          onSelect: () => {
            void preview(card)
          }
        },
        {
          label: 'Merge',
          icon: 'i-lucide-git-merge',
          disabled: blocked,
          onSelect: () => merge(card)
        }
      )
      // Familiar's worktree is shared across its cards: discard and re-run live in its inbox.
      if (!work.inFamiliarWorktree) {
        items.push(
          {
            label: 'Delete worktree',
            icon: 'i-lucide-trash-2',
            color: 'error',
            disabled: blocked,
            loading: work.worktree?.status === 'discarding',
            onSelect: () => deleteWorktree(card)
          },
          {
            label: 'Re-run in a new worktree',
            icon: 'i-lucide-rotate-cw',
            disabled: !resolveKickoffAgent(preferredAgentId(card)),
            onSelect: () => kickoffResolved(card, false)
          }
        )
      }
    }
    return items
  }

  function standardActions(card: KanbanCard): ContextMenuItem[] {
    const items: ContextMenuItem[] = [
      { label: 'Edit', icon: 'i-lucide-pencil', onSelect: () => edit(card) },
      {
        label: 'Open in Wiki',
        icon: 'i-lucide-book-open-text',
        onSelect: () => {
          void openInWiki(card)
        }
      },
      { label: 'Pin to Chat', icon: 'i-lucide-pin', onSelect: () => pinToChat(card) }
    ]
    const unbound = cardWorktreeSnapshot(card.taskId).state === 'unbound'
    if (unbound && chatStore.currentConversationId) {
      items.push({
        label: 'Assign to this chat',
        icon: 'i-lucide-user-round-check',
        onSelect: () => {
          void assignToChat(card)
        }
      })
    }
    if (unbound && familiarAssign.value.visible) {
      const reason = familiarAssign.value.reason
      items.push({
        label: `Assign to ${familiar.name}`,
        icon: 'i-lucide-cat',
        disabled: !!reason,
        ...(reason && { description: reason }),
        onSelect: () => {
          void assignToFamiliar(card)
        }
      })
    }
    items.push(
      ...hand.menuItem(() => buildKanbanContextCard(card, kanban.columnTitle(card.status)))
    )
    // The card's workstream, handed to Familiar as a chain (spec-familiar-chains CH1).
    const streamItem = workstreamsEnabled.value ? streamFamiliar.cardItem(card.workstream) : null
    if (streamItem) items.push(streamItem)
    items.push(
      {
        label: 'Set status',
        icon: 'i-lucide-columns-3',
        children: statusMenuItems(card)
      },
      {
        label: 'Set priority',
        icon: 'i-lucide-flag',
        children: priorityMenuItems(card)
      },
      {
        label: 'Set agent',
        icon: 'i-lucide-bot',
        children: agentMenuItems(card)
      }
    )
    if (workstreamsEnabled.value) {
      items.push({
        label: 'Set workstream',
        icon: 'i-lucide-layers',
        children: workstreamMenuItems(card)
      })
    }
    items.push({
      label: 'Delete',
      icon: 'i-lucide-trash-2',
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
        icon: 'i-lucide-rocket',
        description,
        disabled: !agent,
        onSelect: () => {
          if (agent) void kickoff(card, { agent, effort, force: false })
        }
      },
      {
        label: 'Kick off with…',
        icon: 'i-lucide-bot',
        children: groupedAgents((leaf) => kickoffLeaf(card, leaf))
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
    agentMenuItems,
    agentPickerItems,
    effortPickerItems,
    effortLabelFor,
    workstreamMenuItems,
    resolveKickoffAgent,
    workstreamsEnabled,
    edit,
    pinToChat,
    deleteCard,
    openInWiki,
    assignToChat,
    unassign,
    familiarAssign,
    assignToFamiliar,
    unassignFromFamiliar,
    handAvailable: hand.available,
    handToFamiliar,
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
