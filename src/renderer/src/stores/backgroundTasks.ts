import { defineStore } from 'pinia'
import { reactive } from 'vue'
import type { StreamEvent, BackgroundTask, SubagentStep } from '@shared/streamEvents'
import { isDetachedTaskOwner } from '@shared/streamEvents'
import type { SubagentRunCounts } from '@shared/chatDb'
import { useChatRoutingStore } from './chat/routing'
import { emitAppEvent } from '@renderer/utils/appEvents'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import type { SpaceId } from '@shared/spaces'

/** Oldest steps are dropped once a subagent's history passes this length. */
const MAX_SUBAGENT_STEPS = 500

/** Slack above MAX_SUBAGENT_STEPS before batch-trimming oldest steps. */
const SUBAGENT_STEP_TRIM_SLACK = 100

/** Persisted step history is capped tighter than the in-memory list — only the
 *  terminal write ever persists steps, so this just bounds the DB row size. */
const MAX_PERSISTED_SUBAGENT_STEPS = 200

/** Detached owners (no chat, never persisted) keep only their newest subagents. */
const MAX_DETACHED_SUBAGENTS = 20

/** A retained subagent task plus its accumulated step history. */
interface SubagentEntry {
  task: BackgroundTask
  steps: SubagentStep[]
}

/**
 * Merge defined keys from `patch` into `target` in place without replacing the
 * target object reference, so reactive readers only fire for fields that actually changed.
 */
function mergeDefinedInPlace<T extends object>(target: T, patch: Partial<T>): void {
  for (const key of Object.keys(patch) as (keyof T)[]) {
    const val = patch[key]
    if (val !== undefined && target[key] !== val) {
      target[key] = val as never
    }
  }
}

/**
 * Live registry of in-flight background tasks, keyed by conversation id. A
 * background task is a `run_in_background` Bash command or a `Task`/sub-agent
 * the CLI runs out-of-band; it can outlive the turn that spawned it, and the
 * conversation auto-resumes when it completes (see the parked-turn / waiting
 * state in the chat store).
 *
 * This store holds only *running* tasks — a task is removed the moment it
 * reaches a terminal state (`agent:task-done`, or `agent:task-updated` with a
 * terminal status). It owns its own parser subscription (mirroring agentRuns),
 * so the Agents panel can show which tasks are running per conversation without
 * threading state through the chat store. Nothing here is persisted: a task's
 * source of truth is the live CLI, not our DB.
 *
 * A second, *retained* registry tracks subagent tasks specifically (any task
 * whose events carry `subagent` — Claude native `Agent`/`Task`, Antigravity
 * `invoke_subagent` children, `kleron_delegate` jobs) so the chat transcript can
 * still render a finished subagent's prompt/result after it leaves the running
 * list above. Unlike the running-only registry, this one is backed by the
 * `subagent_runs` SQLite table (mirroring `agent_runs`/agentRuns.ts): entries
 * are upserted on meaningful transitions (first creation, terminal status) —
 * never per step — and `hydrateConversation` loads them back on conversation
 * open, filling only task ids the live registry hasn't already seen this
 * session. Live state always wins over a hydrated one.
 */
export const useBackgroundTasksStore = defineStore('backgroundTasks', () => {
  const routing = useChatRoutingStore()

  /** convId → (taskId → task). Only running tasks are retained. */
  const byConversation = reactive(new Map<string, Map<string, BackgroundTask>>())

  /** convId → (taskId → subagent entry). Retained across terminal status. */
  const subagentsByConversation = reactive(new Map<string, Map<string, SubagentEntry>>())

  /**
   * convId → the most recent "expand/collapse all subagents" command for that
   * conversation (see command palette `chat:expand-all-subagents` /
   * `chat:collapse-all-subagents`, wired in `useAgentCommands`). `nonce` is
   * bumped on every call so `ChatSubagentCard` — which otherwise leaves a
   * user's own per-card toggle alone once it settles — can tell "the palette
   * command fired again" apart from "expanded didn't change" and react both
   * times. Nothing here is persisted, matching the rest of this store.
   */
  const expandSignalByConversation = reactive(
    new Map<string, { expanded: boolean; nonce: number }>()
  )

  /**
   * convId → the most recent "toggle subagent drawer" command for that
   * conversation (see command palette `chat:toggle-subagent-drawer`, wired in
   * `useAgentCommands`). `nonce` is bumped on every call so `ChatWaitingBar`
   * can toggle or open the drawer repeatedly.
   */
  const drawerToggleSignalByConversation = reactive(
    new Map<string, { taskId?: string; nonce: number }>()
  )

  /**
   * convId → the most recent request to open the drawer on a specific subagent.
   * A nonce is used because repeated requests for the same task must still fire watchers.
   */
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

  /**
   * Track/merge a subagent task's fields and append its step, if any. A task
   * enters this registry the first time an event about it carries `subagent`
   * or `subagentStep` — later events (which may carry only a status flip or a
   * step, with no `subagent` object at all) still merge into the same entry.
   *
   * Persists to SQLite on exactly two transitions — first creation and the
   * terminal write (`terminal`, computed by the caller from the same event)
   * — never per step, so a chatty subagent doesn't spam the DB. Step history
   * is only ever attached to the terminal write, capped to the last
   * `MAX_PERSISTED_SUBAGENT_STEPS`; the initial write persists an empty list.
   */
  function ingestSubagentEvent(convId: string, event: StreamEvent, terminal: boolean): void {
    const task = event.backgroundTask
    if (!task) return
    const map = subagentEntries(convId)
    const existing = map.get(task.id)
    if (!existing && !task.subagent && !event.subagentStep) return

    // Mutate an existing entry in place: `map.set` would invalidate every
    // reader that iterates the map (each subagent card in the conversation),
    // and assigning an unchanged value to a reactive field triggers nothing.
    let entry = existing
    if (entry) {
      const { subagent, route, ...rest } = task
      mergeDefinedInPlace(entry.task, rest)
      if (task.status !== 'queued') {
        delete entry.task.queuePosition
        delete entry.task.runningSiblings
      }
      // Routed delegates re-send an equal `route` object on every step.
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
    // A panel's own jobs (Prose AI) belong to no chat: their owner stands in for one.
    const convId =
      routing.convIdForTerminal(event.agentId) ??
      (isDetachedTaskOwner(event.agentId) ? event.agentId : null)
    if (!convId) return
    const m = tasksMap(convId)

    // Active statuses are `'running'` and `'queued'` (delegate waiting for a
    // concurrency slot); every other status -- including `'abandoned'` -- is
    // terminal and dropped from the live list so nothing leaks forever.
    const active = task.status === 'running' || task.status === 'queued'
    const terminal = event.type === 'agent:task-done' || !active

    // Terminal → drop from the live list; otherwise upsert as running.
    if (terminal) {
      m.delete(task.id)
    } else if (!event.subagentStep || !m.has(task.id)) {
      // A step carries no new task state; skip the write so the running list's readers stay idle.
      m.set(task.id, task)
    }

    ingestSubagentEvent(convId, event, terminal)
  }

  /** Running background tasks for a conversation, oldest first. */
  function tasksFor(convId: string | null | undefined): BackgroundTask[] {
    if (!convId) return []
    const m = byConversation.get(convId)
    if (!m) return []
    return [...m.values()].sort((a, b) => a.startedAt - b.startedAt)
  }

  /** Count of running background tasks for a conversation. */
  function countFor(convId: string | null | undefined): number {
    if (!convId) return 0
    return byConversation.get(convId)?.size ?? 0
  }

  /** Retained subagent tasks whose spawning tool call matches `callId`, oldest first. */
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
   * Every retained subagent of a conversation, oldest first — including ones
   * that have already finished. `tasksFor` deliberately drops a task the moment
   * it goes terminal, which is right for a "what is running" bar but wrong for
   * anything that has to keep offering a finished subagent (the drawer's tabs
   * stay switchable after the work is done).
   */
  function subagentsFor(convId: string | null | undefined): BackgroundTask[] {
    if (!convId) return []
    const m = subagentsByConversation.get(convId)
    if (!m) return []
    return [...m.values()].map((e) => e.task).sort((a, b) => a.startedAt - b.startedAt)
  }

  /** Subagents that belong to no chat (see `isDetachedTaskOwner`), oldest first. */
  function detachedSubagents(): { owner: string; task: BackgroundTask }[] {
    const out: { owner: string; task: BackgroundTask }[] = []
    for (const [owner, map] of subagentsByConversation) {
      if (!isDetachedTaskOwner(owner)) continue
      for (const entry of map.values()) out.push({ owner, task: entry.task })
    }
    return out.sort((a, b) => a.task.startedAt - b.task.startedAt)
  }

  /** A single retained subagent task by id (e.g. a `kleron_delegate` jobId). */
  function subagentTask(
    convId: string | null | undefined,
    taskId: string | null | undefined
  ): BackgroundTask | undefined {
    if (!convId || !taskId) return undefined
    return subagentsByConversation.get(convId)?.get(taskId)?.task
  }

  /** A subagent task's accumulated steps, in arrival order. */
  function subagentSteps(
    convId: string | null | undefined,
    taskId: string | null | undefined
  ): SubagentStep[] {
    if (!convId || !taskId) return []
    return subagentsByConversation.get(convId)?.get(taskId)?.steps ?? []
  }

  /** The current expand/collapse-all signal for a conversation, if one has fired. */
  function subagentExpandSignal(
    convId: string | null | undefined
  ): { expanded: boolean; nonce: number } | undefined {
    if (!convId) return undefined
    return expandSignalByConversation.get(convId)
  }

  /** Tell every subagent card in `convId` to expand or collapse, overriding per-card state. */
  function setAllSubagentsExpanded(convId: string, expanded: boolean): void {
    const current = expandSignalByConversation.get(convId)
    expandSignalByConversation.set(convId, { expanded, nonce: (current?.nonce ?? 0) + 1 })
  }

  /** The current request to open the drawer on a subagent, if one has fired. */
  function subagentDrawerRequest(
    convId: string | null | undefined
  ): { taskId: string; nonce: number } | undefined {
    if (!convId) return undefined
    return drawerRequestByConversation.get(convId)
  }

  /**
   * Request that the subagent drawer open on a specific task. Bumps the nonce
   * so repeated requests for the same task still fire.
   */
  function requestSubagentDrawer(convId: string, taskId: string): void {
    const current = drawerRequestByConversation.get(convId)
    drawerRequestByConversation.set(convId, { taskId, nonce: (current?.nonce ?? 0) + 1 })
  }

  /** The current drawer toggle signal for a conversation, if one has fired. */
  function subagentDrawerToggleSignal(
    convId: string | null | undefined
  ): { taskId?: string; nonce: number } | undefined {
    if (!convId) return undefined
    return drawerToggleSignalByConversation.get(convId)
  }

  /** Tell the chat panel's subagent drawer in `convId` to toggle. */
  function toggleSubagentDrawer(convId: string, taskId?: string): void {
    const current = drawerToggleSignalByConversation.get(convId)
    drawerToggleSignalByConversation.set(convId, { taskId, nonce: (current?.nonce ?? 0) + 1 })
  }

  // ── SQLite persistence (retained subagent registry) ───────────────────────
  //
  // Mirrors agentRuns.ts's persist/load shape, but event-triggered rather than
  // watcher-debounced: a subagent's `{ task, steps }` snapshot is upserted
  // exactly on creation and on its terminal write (see ingestSubagentEvent),
  // and reloaded into the ledger on conversation open.

  /** Conversation ids hydrated from SQLite this session. Guards both against
   *  re-fetching on every panel remount (idempotent) and against a second
   *  concurrent call double-fetching (the id is added before the `await`).
   *  Reactive so the Agents panel can tell a loaded conversation from one
   *  still loading or never opened. */
  const hydratedConvIds = reactive(new Set<string>())
  const hydratingConvIds = reactive(new Set<string>())

  /** Whether a conversation's subagent history has finished loading from SQLite. */
  function isHydrated(convId: string): boolean {
    return hydratedConvIds.has(convId) && !hydratingConvIds.has(convId)
  }

  /** Whether a conversation's subagent history is loading from SQLite right now. */
  function isHydrating(convId: string): boolean {
    return hydratingConvIds.has(convId)
  }

  /**
   * Every conversation's persisted subagent counts, loaded once per project,
   * so the Agents panel can say a finished conversation had subagents without
   * hydrating it. Conversations hydrated or live this session read their own
   * entries instead; these counts are only for the ones that aren't.
   */
  const persistedCounts = reactive(new Map<string, SubagentRunCounts>())
  let persistedCountsLoad: Promise<void> | null = null

  function loadPersistedCounts(): Promise<void> {
    if (persistedCountsLoad) return persistedCountsLoad
    const load: Promise<void> = window.api
      .chatCountSubagentRuns()
      .then((counts) => {
        // A project switch mid-load starts a newer one; this answer is stale.
        if (persistedCountsLoad !== load) return
        for (const [convId, c] of Object.entries(counts)) persistedCounts.set(convId, c)
      })
      .catch((err) => {
        // Rows then fall back to loading on expand, as before; allow a retry.
        console.error('[backgroundTasks] subagent counts failed:', err)
        if (persistedCountsLoad === load) persistedCountsLoad = null
      })
    persistedCountsLoad = load
    return load
  }

  /**
   * Load the counts of the space that just opened into the map, which keeps
   * every other live space's (WS35-11). A panel mounted before the space
   * opened may have loaded the scratch database's (empty) counts.
   */
  function reloadPersistedCounts(): Promise<void> {
    persistedCountsLoad = null
    return loadPersistedCounts()
  }

  function persistedCountsFor(convId: string): SubagentRunCounts | undefined {
    return persistedCounts.get(convId)
  }

  /**
   * Persist a subagent's snapshot to SQLite (fire-and-forget) — never throws
   * out of the ingestion path a caller might be mid-event on. `task`/`steps`
   * are Vue reactive proxies (see `subagentEntries`); the IPC bridge's
   * structured-clone step rejects Proxies, so round-trip through JSON first to
   * hand over a plain object (this also drops any lingering `undefined`
   * fields the field-by-field merge in `ingestSubagentEvent` can leave).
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
      // The chat store owns conversation writes and their guards (WS47-6).
      emitAppEvent('chat:subagent-run-changed', {
        convId,
        taskId,
        task: plain.task,
        steps: plain.steps
      }).catch((err) => console.error('[backgroundTasks] persist subagent run failed:', err))
    } catch (err) {
      console.error('[backgroundTasks] persist subagent run failed:', err)
    }
  }

  /**
   * Load a conversation's persisted subagent runs into the retained registry.
   * Idempotent per conversation (a repeat call is a no-op) and additive-only:
   * a task id already present in the live registry is left untouched — live
   * state always wins over whatever SQLite captured. A persisted run whose
   * status is still `'running'` means the app reloaded mid-task: the CLI
   * process that would have reported completion is gone, so it can never
   * reach a real terminal event. It's loaded as `'abandoned'` (Kleron simply
   * stopped tracking it, not a failure) with no `finishedAt`/result — those
   * would be fabricated, since the CLI never actually reported them.
   *
   * Resolves `false` when the load failed (already logged), so a user-driven
   * caller can report it; background callers can ignore the result.
   */
  async function hydrateConversation(convId: string): Promise<boolean> {
    if (hydratedConvIds.has(convId)) return true
    hydratedConvIds.add(convId)
    hydratingConvIds.add(convId)
    try {
      const rows = await window.api.chatListSubagentRuns(convId)
      const map = subagentEntries(convId)
      for (const row of rows) {
        if (map.has(row.taskId)) continue // live state wins
        const task: BackgroundTask =
          row.task.status === 'running' || row.task.status === 'queued'
            ? { ...row.task, status: 'abandoned' }
            : row.task
        map.set(row.taskId, { task, steps: row.steps })
      }
      return true
    } catch (err) {
      console.error('[backgroundTasks] hydrate failed:', err)
      // Allow a later retry rather than permanently marking this conversation hydrated.
      hydratedConvIds.delete(convId)
      return false
    } finally {
      hydratingConvIds.delete(convId)
    }
  }

  /** Forget a conversation's tasks (e.g. on conversation delete). */
  function dropConversation(convId: string): void {
    // Memory eviction lands here too, and the dropped subagents stay in SQLite,
    // so keep their counts for the Agents panel.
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

  // ── Lifecycle (own parser subscription; call once from App.vue) ─────────────
  let unsub: (() => void) | null = null
  function init(): void {
    if (unsub) return
    unsub = window.api.onParserEvent(ingestEvent)
  }
  function destroy(): void {
    unsub?.()
    unsub = null
  }
  /** Forget a closed space's conversations; every other live space's stay. */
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

// Live-only registry, keyed by conversation: a switch keeps every space's
// tasks running and landing; a space's close drops its own.
const lifecycle = useProjectLifecycle()
lifecycle.onSpaceClose((spaceId) => {
  useBackgroundTasksStore().clearSpace(spaceId)
})
lifecycle.onSpaceOpen(async () => {
  await useBackgroundTasksStore().reloadPersistedCounts()
})
