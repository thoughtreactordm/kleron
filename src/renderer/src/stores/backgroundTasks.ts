// Renderer store for background/subagent tasks and their persisted run snapshots.
import { defineStore } from 'pinia'
import { reactive } from 'vue'
import type { StreamEvent, BackgroundTask, SubagentStep } from '@shared/streamEvents'
import { isDetachedTaskOwner } from '@shared/streamEvents'
import type { DelegateCounts } from '@shared/turnCutOff'
import type { SubagentRunCounts } from '@shared/chatDb'
import { useChatRoutingStore } from './chat/routing'
import { serializeError } from '@shared/diagnostics'
import { errorMessage } from '@shared/errorStrategy'
import { diagEvent } from '@renderer/diagnostics/install'
import { emitAppEvent } from '@renderer/utils/appEvents'
import { notifyError } from '@renderer/utils/notifyError'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import type { SpaceId } from '@shared/spaces'

const MAX_SUBAGENT_STEPS = 500

const SUBAGENT_STEP_TRIM_SLACK = 100

const MAX_PERSISTED_SUBAGENT_STEPS = 200

const MAX_DETACHED_SUBAGENTS = 20

interface SubagentEntry {
  task: BackgroundTask
  steps: SubagentStep[]
}

function mergeDefinedInPlace<T extends object>(target: T, patch: Partial<T>): void {
  for (const key of Object.keys(patch) as (keyof T)[]) {
    const val = patch[key]
    if (val !== undefined && target[key] !== val) {
      target[key] = val as never
    }
  }
}

function isOpen(task: BackgroundTask): boolean {
  return task.status === 'running' || task.status === 'queued'
}

/**
 * A saved task that was open when Kleron closed. It gets no `finishedAt` or result: those would be
 * made up. Older versions saved no folder, and did not save that a queued job had started.
 */
function lostTask(task: BackgroundTask): BackgroundTask {
  if (task.taskType !== 'delegate') return { ...task, status: 'abandoned' }
  const lostWhile = !task.cwd ? 'unknown' : task.status === 'queued' ? 'queued' : 'running'
  return { ...task, status: 'abandoned', lostWhile }
}

/** What main says about a job that is still going, over what was saved when it started. */
function withLive(saved: BackgroundTask, live: BackgroundTask): BackgroundTask {
  const task = { ...saved, ...live }
  if (live.subagent) task.subagent = { ...saved.subagent, ...live.subagent }
  if (live.status !== 'queued') {
    delete task.queuePosition
    delete task.runningSiblings
  }
  return task
}

/** A delegate that ended without an answer and was not run again since. */
export function canRunAgain(task: BackgroundTask | undefined): boolean {
  return (
    task?.taskType === 'delegate' &&
    !task.rerunId &&
    (task.status === 'abandoned' || task.status === 'failed')
  )
}

/** What a rerun asks first. `started` counts the jobs that had started, or may have. */
export function runAgainWarning(count: number, started: number): string {
  const who = count === 1 ? 'It' : started === count ? 'They' : `${started} of them`
  return `${who} may have started already and changed some files. Running again starts from the beginning.`
}

export const useBackgroundTasksStore = defineStore('backgroundTasks', () => {
  const routing = useChatRoutingStore()

  const byConversation = reactive(new Map<string, Map<string, BackgroundTask>>())

  const subagentsByConversation = reactive(new Map<string, Map<string, SubagentEntry>>())

  const expandSignalByConversation = reactive(
    new Map<string, { expanded: boolean; nonce: number }>()
  )

  const drawerToggleSignalByConversation = reactive(
    new Map<string, { taskId?: string; nonce: number }>()
  )

  const drawerRequestByConversation = reactive(new Map<string, { taskId: string; nonce: number }>())

  function tasksMap(convId: string): Map<string, BackgroundTask> {
    let m = byConversation.get(convId)
    if (!m) {
      m = reactive(new Map<string, BackgroundTask>())
      byConversation.set(convId, m)
    }
    return m
  }

  function subagentEntries(convId: string): Map<string, SubagentEntry> {
    let m = subagentsByConversation.get(convId)
    if (!m) {
      m = reactive(new Map<string, SubagentEntry>())
      subagentsByConversation.set(convId, m)
    }
    return m
  }

  function ingestSubagentEvent(convId: string, event: StreamEvent, terminal: boolean): void {
    const task = event.backgroundTask
    if (!task) return
    const map = subagentEntries(convId)
    const existing = map.get(task.id)
    if (!existing && !task.subagent && !event.subagentStep) return

    // Mutate an existing entry in place: `map.set` would invalidate every reader that iterates the
    // map (each subagent card in the conversation), and assigning an unchanged value to a reactive
    // field triggers nothing.
    let entry = existing
    // Saved, so that after a restart the chat knows this job had started.
    const began = existing?.task.status === 'queued' && task.status === 'running'
    if (entry) {
      const { subagent, route, ...rest } = task
      mergeDefinedInPlace(entry.task, rest)
      if (task.status !== 'queued') {
        delete entry.task.queuePosition
        delete entry.task.runningSiblings
      }

      // A stopped subagent keeps its id when the agent sends it on again.
      if (event.type === 'agent:task-started') delete entry.task.cancelled

      if (route && JSON.stringify(entry.task.route) !== JSON.stringify(route)) {
        entry.task.route = route
      }
      if (subagent) {
        if (entry.task.subagent) mergeDefinedInPlace(entry.task.subagent, subagent)
        else entry.task.subagent = { ...subagent }
      }
    } else {
      map.set(task.id, {
        task: {
          ...task,
          subagent: task.subagent ? { ...task.subagent } : undefined
        },
        steps: []
      })
      entry = map.get(task.id)!
      if (isDetachedTaskOwner(convId) && map.size > MAX_DETACHED_SUBAGENTS) {
        map.delete(map.keys().next().value!)
      }
    }

    if (event.type === 'agent:task-updated' && event.subagentStep) {
      entry.steps.push(event.subagentStep)
      if (entry.steps.length > MAX_SUBAGENT_STEPS + SUBAGENT_STEP_TRIM_SLACK) {
        entry.steps.splice(0, entry.steps.length - MAX_SUBAGENT_STEPS)
      }
    }

    if ((!existing || began || terminal) && !isDetachedTaskOwner(convId)) {
      persistSubagentRun(convId, task.id, entry.task, terminal ? entry.steps : [])
    }
  }

  function ingestEvent(event: StreamEvent): void {
    if (
      event.type !== 'agent:task-started' &&
      event.type !== 'agent:task-updated' &&
      event.type !== 'agent:task-done'
    ) {
      return
    }
    const task = event.backgroundTask
    if (!task) return

    const convId =
      routing.convIdForTerminal(event.agentId) ??
      (isDetachedTaskOwner(event.agentId) ? event.agentId : null)
    if (!convId) return
    const m = tasksMap(convId)

    const active = task.status === 'running' || task.status === 'queued'
    const terminal = event.type === 'agent:task-done' || !active

    if (terminal) {
      m.delete(task.id)
    } else if (!event.subagentStep || !m.has(task.id)) {
      m.set(task.id, task)
    }

    ingestSubagentEvent(convId, event, terminal)
  }

  function tasksFor(convId: string | null | undefined): BackgroundTask[] {
    if (!convId) return []
    const m = byConversation.get(convId)
    if (!m) return []
    // Running first, then the queue in order: a job's start moves its `startedAt` past waiting ones.
    return [...m.values()].sort(
      (a, b) =>
        Number(a.status === 'queued') - Number(b.status === 'queued') ||
        (a.queuePosition ?? 0) - (b.queuePosition ?? 0) ||
        a.startedAt - b.startedAt
    )
  }

  function countFor(convId: string | null | undefined): number {
    if (!convId) return 0
    return byConversation.get(convId)?.size ?? 0
  }

  function subagentsForCall(
    convId: string | null | undefined,
    callId: string | null | undefined
  ): BackgroundTask[] {
    if (!convId || !callId) return []
    const m = subagentsByConversation.get(convId)
    if (!m) return []
    return [...m.values()]
      .map((e) => e.task)
      .filter((t) => t.toolUseId === callId)
      .sort((a, b) => a.startedAt - b.startedAt)
  }

  /**
   * Includes finished subagents. `tasksFor` drops a task once it ends, which would make the
   * drawer's tabs disappear.
   */
  function subagentsFor(convId: string | null | undefined): BackgroundTask[] {
    if (!convId) return []
    const m = subagentsByConversation.get(convId)
    if (!m) return []
    return [...m.values()].map((e) => e.task).sort((a, b) => a.startedAt - b.startedAt)
  }

  function detachedSubagents(): { owner: string; task: BackgroundTask }[] {
    const out: { owner: string; task: BackgroundTask }[] = []
    for (const [owner, map] of subagentsByConversation) {
      if (!isDetachedTaskOwner(owner)) continue
      for (const entry of map.values()) out.push({ owner, task: entry.task })
    }
    return out.sort((a, b) => a.task.startedAt - b.task.startedAt)
  }

  function subagentTask(
    convId: string | null | undefined,
    taskId: string | null | undefined
  ): BackgroundTask | undefined {
    if (!convId || !taskId) return undefined
    return subagentsByConversation.get(convId)?.get(taskId)?.task
  }

  function subagentSteps(
    convId: string | null | undefined,
    taskId: string | null | undefined
  ): SubagentStep[] {
    if (!convId || !taskId) return []
    return subagentsByConversation.get(convId)?.get(taskId)?.steps ?? []
  }

  function subagentExpandSignal(
    convId: string | null | undefined
  ): { expanded: boolean; nonce: number } | undefined {
    if (!convId) return undefined
    return expandSignalByConversation.get(convId)
  }

  function setAllSubagentsExpanded(convId: string, expanded: boolean): void {
    const current = expandSignalByConversation.get(convId)
    expandSignalByConversation.set(convId, { expanded, nonce: (current?.nonce ?? 0) + 1 })
  }

  function subagentDrawerRequest(
    convId: string | null | undefined
  ): { taskId: string; nonce: number } | undefined {
    if (!convId) return undefined
    return drawerRequestByConversation.get(convId)
  }

  function requestSubagentDrawer(convId: string, taskId: string): void {
    const current = drawerRequestByConversation.get(convId)
    drawerRequestByConversation.set(convId, { taskId, nonce: (current?.nonce ?? 0) + 1 })
  }

  function subagentDrawerToggleSignal(
    convId: string | null | undefined
  ): { taskId?: string; nonce: number } | undefined {
    if (!convId) return undefined
    return drawerToggleSignalByConversation.get(convId)
  }

  function toggleSubagentDrawer(convId: string, taskId?: string): void {
    const current = drawerToggleSignalByConversation.get(convId)
    drawerToggleSignalByConversation.set(convId, { taskId, nonce: (current?.nonce ?? 0) + 1 })
  }

  /** Ids of the tasks with a stop request the agent has not answered yet. */
  const stopping = reactive(new Set<string>())
  const hydratedConvIds = reactive(new Set<string>())
  const hydratingConvIds = reactive(new Set<string>())

  function isHydrated(convId: string): boolean {
    return hydratedConvIds.has(convId) && !hydratingConvIds.has(convId)
  }

  function isHydrating(convId: string): boolean {
    return hydratingConvIds.has(convId)
  }

  const persistedCounts = reactive(new Map<string, SubagentRunCounts>())
  let persistedCountsLoad: Promise<void> | null = null

  function loadPersistedCounts(): Promise<void> {
    if (persistedCountsLoad) return persistedCountsLoad
    const load: Promise<void> = window.api
      .chatCountSubagentRuns()
      .then((counts) => {
        if (persistedCountsLoad !== load) return
        for (const [convId, c] of Object.entries(counts)) persistedCounts.set(convId, c)
      })
      .catch((err) => {
        diagEvent(
          'background-tasks',
          'subagent counts failed to load; rows fall back to loading on expand',
          { error: serializeError(err) },
          'warn'
        )
        if (persistedCountsLoad === load) persistedCountsLoad = null
      })
    persistedCountsLoad = load
    return load
  }

  /**
   * Load the counts of the space that just opened into the map, which keeps every other live
   * space's. A panel mounted before the space opened may have loaded the scratch database's
   * (empty) counts.
   */
  function reloadPersistedCounts(): Promise<void> {
    persistedCountsLoad = null
    return loadPersistedCounts()
  }

  function persistedCountsFor(convId: string): SubagentRunCounts | undefined {
    return persistedCounts.get(convId)
  }

  /**
   * `task` and `steps` are Vue proxies, which the IPC bridge's structured clone rejects, so
   * round-trip them through JSON first.
   */
  function persistSubagentRun(
    convId: string,
    taskId: string,
    task: BackgroundTask,
    steps: SubagentStep[]
  ): void {
    try {
      const plain = JSON.parse(
        JSON.stringify({ task, steps: steps.slice(-MAX_PERSISTED_SUBAGENT_STEPS) })
      ) as { task: BackgroundTask; steps: SubagentStep[] }

      emitAppEvent('chat:subagent-run-changed', {
        convId,
        taskId,
        task: plain.task,
        steps: plain.steps
      }).catch((err) => {
        diagEvent(
          'background-tasks',
          'persist subagent run failed',
          { convId, taskId, error: serializeError(err) },
          'warn'
        )
      })
    } catch (err) {
      diagEvent(
        'background-tasks',
        'persist subagent run failed',
        { convId, taskId, error: serializeError(err) },
        'error'
      )
    }
  }

  /**
   * Live state wins over what SQLite captured. A saved task that is still open is one main knows
   * (the window reloaded) or one that ended with Kleron, so main is asked first.
   */
  async function hydrateConversation(convId: string): Promise<boolean> {
    if (hydratedConvIds.has(convId)) return true
    hydratedConvIds.add(convId)
    hydratingConvIds.add(convId)
    try {
      const [rows, live] = await Promise.all([
        window.api.chatListSubagentRuns(convId),
        window.api.claudeStreamDelegateTasks(convId)
      ])
      const map = subagentEntries(convId)
      for (const { taskId, task: saved, steps } of rows) {
        if (map.has(taskId)) continue
        if (!isOpen(saved)) {
          map.set(taskId, { task: saved, steps })
          continue
        }
        const job = live.find((task) => task.id === taskId)
        const task = job ? withLive(saved, job) : lostTask(saved)
        map.set(taskId, { task, steps })
        if (isOpen(task)) tasksMap(convId).set(taskId, { ...task })
        else if (task.taskType === 'delegate') persistSubagentRun(convId, taskId, task, steps)
      }
      return true
    } catch (err) {
      diagEvent(
        'background-tasks',
        'hydrate subagent runs failed',
        {
          convId,
          error: serializeError(err)
        },
        'warn'
      )

      // Allow a later retry rather than permanently marking this conversation hydrated.
      hydratedConvIds.delete(convId)
      return false
    } finally {
      hydratingConvIds.delete(convId)
    }
  }

  /** Cancels every running and queued delegate of the chat, with or without a live session. */
  async function stopDelegates(convId: string): Promise<void> {
    try {
      await window.api.claudeStreamStopDelegates(convId)
    } catch (error) {
      notifyError({ title: "Couldn't stop this chat's delegates", error })
    }
  }

  async function stopDelegate(convId: string, taskId: string): Promise<void> {
    try {
      await window.api.claudeStreamStopDelegate(convId, taskId)
    } catch (error) {
      notifyError({ title: "Couldn't stop this delegate", error })
    }
  }

  /** Asks the agent to stop one task. The row stays until the agent says that the task ended. */
  async function stopTask(convId: string, task: BackgroundTask): Promise<void> {
    if (task.taskType === 'delegate') return stopDelegate(convId, task.id)
    if (stopping.has(task.id)) return
    stopping.add(task.id)
    try {
      await window.api.claudeStreamStopTask(convId, task.id)
    } catch (error) {
      notifyError({
        title: `Couldn't stop "${task.label}"`,
        description: `${errorMessage(error)} It may still be running. Try again, or close the chat to end its session.`,
        error
      })
    } finally {
      stopping.delete(task.id)
    }
  }

  function canStop(task: BackgroundTask): boolean {
    return !!task.stoppable || task.taskType === 'delegate'
  }

  /** Stops the chat's background tasks and leaves the turn running. */
  async function stopAllTasks(convId: string): Promise<void> {
    const single = tasksFor(convId).filter((task) => task.stoppable)
    await Promise.all([
      ...single.map((task) => stopTask(convId, task)),
      ...(hasDelegates(convId) ? [stopDelegates(convId)] : [])
    ])
  }

  /** The newest run of a job: the job itself, or what it was run again as. */
  function latestRun(
    convId: string | null | undefined,
    taskId: string
  ): BackgroundTask | undefined {
    const task = subagentTask(convId, taskId)
    return (task?.rerunId && latestRun(convId, task.rerunId)) || task
  }

  /** The job the agent asked for: only that one has a saved tool call. */
  function firstRun(convId: string, taskId: string): string {
    const before = subagentsFor(convId).find((task) => task.rerunId === taskId)
    return before ? firstRun(convId, before.id) : taskId
  }

  /** Delegates that ended with Kleron and were not run again. */
  function lostDelegates(convId: string | null | undefined): string[] {
    return subagentsFor(convId)
      .filter((task) => task.status === 'abandoned' && canRunAgain(task))
      .map((task) => task.id)
  }

  async function confirmRunAgain(count: number, started: number): Promise<boolean> {
    const { default: ConfirmRunAgainModal } =
      await import('@renderer/components/chat/ConfirmRunAgainModal.vue')
    const confirmed: unknown = await useOverlay()
      .create(ConfirmRunAgainModal, { destroyOnClose: true, props: { count, started } })
      .open()
    return confirmed === true
  }

  function rerunnable(convId: string, taskIds: string[]): BackgroundTask[] {
    return taskIds.flatMap((id) => subagentTask(convId, id) ?? []).filter(canRunAgain)
  }

  /** How many of these jobs can run again, and how many of them may have changed files. */
  function rerunPlan(
    convId: string | null | undefined,
    taskIds: string[]
  ): { count: number; started: number } {
    const tasks = convId ? rerunnable(convId, taskIds) : []
    const neverRan = (task: BackgroundTask): boolean =>
      task.lostWhile === 'queued' || task.cancelled === 'queued'
    return { count: tasks.length, started: tasks.filter((task) => !neverRan(task)).length }
  }

  /**
   * Runs delegates again as new jobs. Asks first when one may have changed files already, unless
   * the caller has asked (`skipConfirm`).
   */
  async function runAgain(
    convId: string,
    taskIds: string[],
    opts?: { skipConfirm?: boolean }
  ): Promise<void> {
    const title =
      taskIds.length === 1 ? "Couldn't run the job again" : "Couldn't run some jobs again"
    try {
      const tasks = rerunnable(convId, taskIds)
      if (!tasks.length) return
      const { count, started } = rerunPlan(convId, taskIds)
      if (started && !opts?.skipConfirm && !(await confirmRunAgain(count, started))) return

      const newest = new Map(tasks.map((task) => [firstRun(convId, task.id), task.id]))
      const results = await window.api.claudeStreamRerunDelegates(convId, [...newest.keys()])
      for (const { id, jobId } of results) {
        const entry = subagentEntries(convId).get(newest.get(id) ?? id)
        if (!jobId || !entry || jobId === entry.task.id) continue
        entry.task.rerunId = jobId
        persistSubagentRun(convId, entry.task.id, entry.task, entry.steps)
      }
      const refused = new Set(results.flatMap(({ error }) => error ?? []))
      if (refused.size) notifyError({ title, description: [...refused].join(' ') })
    } catch (error) {
      notifyError({ title, error })
    }
  }

  function delegateCounts(convId: string | null | undefined): DelegateCounts {
    // Not `tasksFor`: that list drops a job once it finishes. A job that was run again counts once.
    const jobs = subagentsFor(convId).filter(
      (task) => task.taskType === 'delegate' && !task.rerunId
    )
    const count = (status: BackgroundTask['status']): number =>
      jobs.filter((task) => task.status === status).length
    return {
      done: count('done'),
      failed: count('failed'),
      running: count('running'),
      queued: count('queued'),
      lost: count('abandoned')
    }
  }

  function hasDelegates(convId: string | null | undefined): boolean {
    return tasksFor(convId).some((task) => task.taskType === 'delegate')
  }

  function dropConversation(convId: string): void {
    const dropped = subagentsByConversation.get(convId)
    if (dropped?.size) {
      const tasks = [...dropped.values()].map((e) => e.task)
      persistedCounts.set(convId, {
        total: tasks.length,
        failed: tasks.filter((t) => t.status === 'failed').length,
        interrupted: tasks.filter(
          (t) => t.status === 'running' || t.status === 'queued' || t.status === 'abandoned'
        ).length
      })
    }
    byConversation.delete(convId)
    subagentsByConversation.delete(convId)
    expandSignalByConversation.delete(convId)
    drawerToggleSignalByConversation.delete(convId)
    drawerRequestByConversation.delete(convId)
    hydratedConvIds.delete(convId)
  }

  let unsub: (() => void) | null = null
  function init(): void {
    if (unsub) return
    unsub = window.api.onParserEvent(ingestEvent)
  }
  function destroy(): void {
    unsub?.()
    unsub = null
  }

  function clearSpace(spaceId: SpaceId): void {
    const convIds = new Set([
      ...byConversation.keys(),
      ...subagentsByConversation.keys(),
      ...persistedCounts.keys()
    ])
    for (const convId of convIds) {
      if (routing.spaceOfConversation(convId) !== spaceId) continue
      dropConversation(convId)
      persistedCounts.delete(convId)
    }
  }
  function clear(): void {
    byConversation.clear()
    subagentsByConversation.clear()
    expandSignalByConversation.clear()
    drawerToggleSignalByConversation.clear()
    drawerRequestByConversation.clear()
    hydratedConvIds.clear()
    persistedCounts.clear()
    persistedCountsLoad = null
  }

  return {
    byConversation,
    subagentsByConversation,
    ingestEvent,
    tasksFor,
    countFor,
    subagentsForCall,
    subagentsFor,
    detachedSubagents,
    subagentTask,
    subagentSteps,
    subagentExpandSignal,
    setAllSubagentsExpanded,
    subagentDrawerRequest,
    requestSubagentDrawer,
    subagentDrawerToggleSignal,
    toggleSubagentDrawer,
    stopDelegates,
    stopDelegate,
    stopping,
    stopTask,
    canStop,
    stopAllTasks,
    latestRun,
    lostDelegates,
    rerunPlan,
    runAgain,
    delegateCounts,
    hasDelegates,
    dropConversation,
    hydrateConversation,
    isHydrated,
    isHydrating,
    loadPersistedCounts,
    reloadPersistedCounts,
    persistedCountsFor,
    init,
    destroy,
    clear,
    clearSpace
  }
})

const lifecycle = useProjectLifecycle()
lifecycle.onSpaceClose((spaceId) => {
  useBackgroundTasksStore().clearSpace(spaceId)
})
lifecycle.onSpaceOpen(async () => {
  await useBackgroundTasksStore().reloadPersistedCounts()
})
