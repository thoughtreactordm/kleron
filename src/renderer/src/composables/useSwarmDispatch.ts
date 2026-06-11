import { computed, effectScope, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { AgentRun } from '@shared/agents/run'
import type { KanbanCard } from '@shared/kanban'
import type { AgentConfig, EffortLevel } from '@renderer/types'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKickoff, type KickoffCardResult } from './useKickoff'
import { useProjectLifecycle } from './useProjectLifecycle'

export type SwarmDispatchEntryState = 'queued' | 'starting' | 'running'

export interface SwarmDispatchEntry {
  id: string
  card: KanbanCard
  agent: AgentConfig
  effort: EffortLevel | null
  state: SwarmDispatchEntryState
  conversationId?: string
  terminalId?: string
  worktreeId?: string
  cancelRequested?: boolean
}

export interface SwarmDispatchControllerDeps {
  getConcurrency: () => number
  kickoffCard: (entry: SwarmDispatchEntry) => Promise<KickoffCardResult>
  stopConversation: (conversationId: string) => void
  onLaunchBlocked?: (
    entry: SwarmDispatchEntry,
    result: Exclude<KickoffCardResult, { status: 'started' }>
  ) => void
}

export interface SwarmDispatchController {
  activeEntries: Ref<SwarmDispatchEntry[]>
  queuedEntries: Ref<SwarmDispatchEntry[]>
  trackedTaskIds: ComputedRef<Set<string>>
  activeCount: ComputedRef<number>
  queuedCount: ComputedRef<number>
  totalCount: ComputedRef<number>
  enqueueCards: (cards: KanbanCard[], agent: AgentConfig, effort: EffortLevel | null) => number
  cancelEntry: (entryId: string) => boolean
  skipEntry: (entryId: string) => boolean
  clear: () => void
  pump: () => void
  syncRuns: (runs: AgentRun[]) => void
}

let entrySeq = 0

function nextEntryId(): string {
  entrySeq += 1
  return `swarm-${entrySeq}`
}

function normalizeConcurrency(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(1, Math.floor(value))
}

export function createSwarmDispatchController(
  deps: SwarmDispatchControllerDeps
): SwarmDispatchController {
  const activeEntries = ref<SwarmDispatchEntry[]>([])
  const queuedEntries = ref<SwarmDispatchEntry[]>([])
  const activeCount = computed(() => activeEntries.value.length)
  const queuedCount = computed(() => queuedEntries.value.length)
  const totalCount = computed(() => activeCount.value + queuedCount.value)
  const trackedTaskIds = computed(
    () =>
      new Set([...activeEntries.value, ...queuedEntries.value].map((entry) => entry.card.taskId))
  )

  let lastRuns: AgentRun[] = []

  function removeActive(entryId: string): SwarmDispatchEntry | undefined {
    const index = activeEntries.value.findIndex((entry) => entry.id === entryId)
    if (index === -1) return undefined
    const [removed] = activeEntries.value.splice(index, 1)
    return removed
  }

  function releaseFinishedEntries(): void {
    let released = false
    const runsByConversation = new Map(lastRuns.map((run) => [run.conversationId, run]))
    for (const entry of [...activeEntries.value]) {
      if (!entry.conversationId) continue
      const run = runsByConversation.get(entry.conversationId)
      if (!run) continue
      if (run.status === 'running') {
        entry.state = 'running'
        continue
      }
      removeActive(entry.id)
      released = true
    }
    if (released) pump()
  }

  async function launch(entry: SwarmDispatchEntry): Promise<void> {
    const result = await deps.kickoffCard(entry)
    const target = activeEntries.value.find((item) => item.id === entry.id)

    if (result.status !== 'started') {
      if (target) removeActive(entry.id)
      deps.onLaunchBlocked?.(entry, result)
      pump()
      return
    }

    if (!target) {
      deps.stopConversation(result.conversationId)
      return
    }

    target.conversationId = result.conversationId
    target.terminalId = result.terminalId
    target.worktreeId = result.worktreeId

    if (target.cancelRequested) {
      removeActive(target.id)
      deps.stopConversation(result.conversationId)
      pump()
      return
    }

    target.state = 'running'
    releaseFinishedEntries()
  }

  function pump(): void {
    const limit = normalizeConcurrency(deps.getConcurrency())
    while (activeEntries.value.length < limit && queuedEntries.value.length > 0) {
      const entry = queuedEntries.value.shift()
      if (!entry) break
      entry.state = 'starting'
      activeEntries.value.push(entry)
      void launch(entry)
    }
  }

  function enqueueCards(
    cards: KanbanCard[],
    agent: AgentConfig,
    effort: EffortLevel | null
  ): number {
    let added = 0
    for (const card of cards) {
      if (trackedTaskIds.value.has(card.taskId)) continue
      queuedEntries.value.push({
        id: nextEntryId(),
        card,
        agent,
        effort,
        state: 'queued'
      })
      added += 1
    }
    pump()
    return added
  }

  function cancelEntry(entryId: string): boolean {
    const entry = activeEntries.value.find((item) => item.id === entryId)
    if (!entry) return false
    if (!entry.conversationId) {
      entry.cancelRequested = true
      return true
    }
    removeActive(entryId)
    deps.stopConversation(entry.conversationId)
    pump()
    return true
  }

  function skipEntry(entryId: string): boolean {
    const index = queuedEntries.value.findIndex((entry) => entry.id === entryId)
    if (index === -1) return false
    queuedEntries.value.splice(index, 1)
    return true
  }

  function clear(): void {
    activeEntries.value = []
    queuedEntries.value = []
    lastRuns = []
  }

  function syncRuns(runs: AgentRun[]): void {
    lastRuns = runs
    releaseFinishedEntries()
  }

  return {
    activeEntries,
    queuedEntries,
    trackedTaskIds,
    activeCount,
    queuedCount,
    totalCount,
    enqueueCards,
    cancelEntry,
    skipEntry,
    clear,
    pump,
    syncRuns
  }
}

interface UseSwarmDispatchResult extends SwarmDispatchController {
  dialogOpen: Ref<boolean>
  concurrency: ComputedRef<number>
  openDialog: () => void
  closeDialog: () => void
}

let singleton: UseSwarmDispatchResult | null = null

export function useSwarmDispatch(): UseSwarmDispatchResult {
  if (singleton) return singleton

  const chatStore = useChatStore()
  const agentRunsStore = useAgentRunsStore()
  const settingsStore = useSettingsStore()
  const { kickoffCard } = useKickoff()
  const toast = useToast()

  const dialogOpen = ref(false)
  const concurrency = computed(() =>
    normalizeConcurrency((settingsStore.get('kanban.swarmConcurrency') as number) ?? 3)
  )

  const controller = createSwarmDispatchController({
    getConcurrency: () => concurrency.value,
    kickoffCard: (entry) =>
      kickoffCard({
        card: entry.card,
        agent: entry.agent,
        effort: entry.effort
      }),
    stopConversation: (conversationId) => {
      chatStore.stopCurrentTurn(conversationId)
    },
    onLaunchBlocked: (entry, result) => {
      if (result.status === 'orphan-confirm-needed') {
        toast.add({
          title: 'Skipped already-bound card',
          description: `${entry.card.title} is already bound to another worktree.`,
          color: 'warning',
          icon: 'i-lucide-unlink'
        })
      }
    }
  })

  const scope = effectScope(true)
  scope.run(() => {
    watch(
      () =>
        agentRunsStore.runs.map(
          (run) => `${run.conversationId}:${run.model}:${run.status}:${run.updatedAt ?? ''}`
        ),
      () => controller.syncRuns(agentRunsStore.runs),
      { immediate: true }
    )
    watch(concurrency, () => controller.pump())
  })

  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    dialogOpen.value = false
    controller.clear()
  })

  singleton = {
    ...controller,
    dialogOpen,
    concurrency,
    openDialog: () => {
      dialogOpen.value = true
    },
    closeDialog: () => {
      dialogOpen.value = false
    }
  }

  return singleton
}
