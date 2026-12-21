import { computed, reactive, type ComputedRef, type WritableComputedRef } from 'vue'
import type { BackgroundTask } from '@shared/streamEvents'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { workSummary, type WorkSummaryPart } from '@renderer/components/agents/runFormat'

// ---------------------------------------------------------------------------
// A conversation's subagents and background tasks, as the Agents panel shows
// them (D10, D11). The narrow row and the wide table both read this. Expand
// state lives at module scope, keyed by conversation, so an open row stays open
// across a layout swap or a panel re-mount.
// ---------------------------------------------------------------------------

/** User toggles. A conversation without one follows whether it has live work. */
const expandedOverrides = reactive(new Map<string, boolean>())

interface RunWork {
  /** Every retained subagent, running and finished, oldest first. */
  subagents: BackgroundTask[]
  /** In-flight out-of-band work (a run_in_background Bash, say), subagents excluded. */
  backgroundTasks: BackgroundTask[]
  runningSubagents: number
  failedSubagents: number
  /** Subagents Kleron stopped tracking mid-run (an app restart, say). */
  abandonedSubagents: number
}

function workOf(
  store: ReturnType<typeof useBackgroundTasksStore>,
  conversationId: string
): RunWork {
  const subagents = store.subagentsFor(conversationId)
  const subagentIds = new Set(subagents.map((t) => t.id))
  const count = (status: BackgroundTask['status']): number =>
    subagents.filter((t) => t.status === status).length
  return {
    subagents,
    backgroundTasks: store.tasksFor(conversationId).filter((t) => !subagentIds.has(t.id)),
    runningSubagents: count('running'),
    failedSubagents: count('failed'),
    abandonedSubagents: count('abandoned')
  }
}

/** Work still in flight. A turn can park on it, leaving the row Idle meanwhile. */
function hasLiveWork(work: RunWork): boolean {
  return work.backgroundTasks.length > 0 || work.runningSubagents > 0
}

/** Rows with live work start expanded and everything else collapsed, until the user toggles it. */
export function isRunWorkExpanded(conversationId: string): boolean {
  return (
    expandedOverrides.get(conversationId) ??
    hasLiveWork(workOf(useBackgroundTasksStore(), conversationId))
  )
}

export function setRunWorkExpanded(conversationId: string, open: boolean): void {
  expandedOverrides.set(conversationId, open)
}

/**
 * Keep a row that is open for its live work open once that work ends, so its
 * finished and failed subagents stay readable. Rows the user has toggled
 * themselves keep their own choice.
 */
export function latchRunWorkOpen(conversationId: string): void {
  if (expandedOverrides.has(conversationId)) return
  if (hasLiveWork(workOf(useBackgroundTasksStore(), conversationId))) {
    expandedOverrides.set(conversationId, true)
  }
}

/**
 * D11: the chat store evicts idle conversations' subagents to bound memory, and
 * rows never reload them on mount. The expanded list calls this when it opens,
 * loading them from SQLite once (a no-op for a conversation already loaded). A
 * failure collapses the row and reports itself.
 */
export async function loadRunWork(conversationId: string): Promise<void> {
  if (await useBackgroundTasksStore().hydrateConversation(conversationId)) return
  setRunWorkExpanded(conversationId, false)
  notifyError({
    title: "Couldn't load subagents",
    description: "Reading this chat's subagent history failed. Try again.",
    actions: [
      {
        label: 'Retry',
        icon: 'i-tabler-rotate-clockwise',
        onClick: () => setRunWorkExpanded(conversationId, true)
      }
    ]
  })
}

export interface RunGroupWork {
  /** D14: `agents.showBackgroundTasks` gates subagents and background tasks everywhere. */
  showBackgroundTasks: ComputedRef<boolean>
  subagents: ComputedRef<BackgroundTask[]>
  backgroundTasks: ComputedRef<BackgroundTask[]>
  runningSubagents: ComputedRef<number>
  hasWork: ComputedRef<boolean>
  /** Has loaded work, or persisted subagents not loaded yet. */
  mayHaveWork: ComputedRef<boolean>
  hasLiveWork: ComputedRef<boolean>
  /** The plain-words summary (`workSummary`), from persisted counts until loaded. */
  summary: ComputedRef<WorkSummaryPart[]>
  expanded: WritableComputedRef<boolean>
  isLoading: ComputedRef<boolean>
  isLoaded: ComputedRef<boolean>
}

export function useRunGroupWork(conversationId: () => string): RunGroupWork {
  const store = useBackgroundTasksStore()
  const settingsStore = useSettingsStore()
  const work = computed(() => workOf(store, conversationId()))
  const live = computed(() => hasLiveWork(work.value))
  // Until a conversation's subagents load, its persisted counts stand in, so a
  // finished conversation still shows it had them (D11).
  const persisted = computed(() =>
    work.value.subagents.length || store.isHydrated(conversationId())
      ? undefined
      : store.persistedCountsFor(conversationId())
  )
  const hasWork = computed(
    () => work.value.subagents.length > 0 || work.value.backgroundTasks.length > 0
  )
  return {
    showBackgroundTasks: computed(() => settingsStore.get('agents.showBackgroundTasks') as boolean),
    subagents: computed(() => work.value.subagents),
    backgroundTasks: computed(() => work.value.backgroundTasks),
    runningSubagents: computed(() => work.value.runningSubagents),
    hasWork,
    mayHaveWork: computed(() => hasWork.value || (persisted.value?.total ?? 0) > 0),
    hasLiveWork: live,
    summary: computed(() =>
      workSummary(
        persisted.value
          ? {
              subagents: persisted.value.total,
              running: work.value.backgroundTasks.length,
              failed: persisted.value.failed,
              abandoned: persisted.value.interrupted
            }
          : {
              subagents: work.value.subagents.length,
              running: work.value.runningSubagents + work.value.backgroundTasks.length,
              failed: work.value.failedSubagents,
              abandoned: work.value.abandonedSubagents
            }
      )
    ),
    expanded: computed({
      get: () => expandedOverrides.get(conversationId()) ?? live.value,
      set: (open) => setRunWorkExpanded(conversationId(), open)
    }),
    isLoading: computed(() => store.isHydrating(conversationId())),
    isLoaded: computed(() => store.isHydrated(conversationId()))
  }
}
