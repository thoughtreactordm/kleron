// Renderer store for background/subagent tasks and their persisted run snapshots.
import { defineStore } from 'pinia'
import { reactive } from 'vue'
import type { StreamEvent, BackgroundTask, SubagentStep } from '@shared/streamEvents'
import { isDetachedTaskOwner } from '@shared/streamEvents'
import type { DelegateCounts } from '@shared/turnCutOff'
import type { SubagentRunCounts } from '@shared/chatDb'
import { useChatRoutingStore } from './chat/routing'
import { serializeError } from '@shared/diagnostics'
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
    if (entry) {
      const { subagent, route, ...rest } = task
      mergeDefinedInPlace(entry.task, rest)
      if (task.status !== 'queued') {
        delete entry.task.queuePosition
        delete entry.task.runningSiblings
      }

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

    if ((!existing || terminal) && !isDetachedTaskOwner(convId)) {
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
   * Live state wins over what SQLite captured.
   * A persisted `'running'` run means the app reloaded mid-task and its CLI is gone, so it loads
   * as `'abandoned'` with no `finishedAt` or result: those would be made up.
   */
  async function hydrateConversation(convId: string): Promise<boolean> {
    if (hydratedConvIds.has(convId)) return true
    hydratedConvIds.add(convId)
    hydratingConvIds.add(convId)
    try {
      const rows = await window.api.chatListSubagentRuns(convId)
      const map = subagentEntries(convId)
      for (const row of rows) {
        if (map.has(row.taskId)) continue
        const task: BackgroundTask =
          row.task.status === 'running' || row.task.status === 'queued'
            ? { ...row.task, status: 'abandoned' }
            : row.task
        map.set(row.taskId, { task, steps: row.steps })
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

  /** Cancels one running or queued delegate of the chat. */
  async function stopDelegate(convId: string, taskId: string): Promise<void> {
    try {
      await window.api.claudeStreamStopDelegate(convId, taskId)
    } catch (error) {
      notifyError({ title: "Couldn't stop this delegate", error })
    }
  }

  function delegateCounts(convId: string | null | undefined): DelegateCounts {
    // Not `tasksFor`: that list drops a job once it finishes.
    const jobs = subagentsFor(convId).filter((task) => task.taskType === 'delegate')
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
