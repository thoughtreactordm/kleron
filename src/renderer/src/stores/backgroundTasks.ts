import { defineStore } from 'pinia'
import { reactive } from 'vue'
import type {
  StreamEvent,
  BackgroundTask,
  SubagentDetails,
  SubagentStep
} from '@shared/streamEvents'
import { useChatStore } from './chat'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

/** Oldest steps are dropped once a subagent's history passes this length. */
const MAX_SUBAGENT_STEPS = 500

/** A retained subagent task plus its accumulated step history. */
interface SubagentEntry {
  task: BackgroundTask
  steps: SubagentStep[]
}

/** Copy defined keys from `patch` onto `base` — never overwrites a known field with `undefined`. */
function mergeDefined<T extends object>(base: T, patch: T): T {
  const out = { ...base }
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (patch[key] !== undefined) out[key] = patch[key]
  }
  return out
}

/** Merge two (possibly partial) subagent detail snapshots, field by field. */
function mergeSubagent(
  prev: SubagentDetails | undefined,
  next: SubagentDetails | undefined
): SubagentDetails | undefined {
  if (!prev && !next) return undefined
  return mergeDefined(prev ?? ({} as SubagentDetails), next ?? ({} as SubagentDetails))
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
 * list above. Like the rest of this store, it is live-only and not persisted:
 * reloading the app loses it (the tool-card fallback then renders from the
 * persisted tool-use input alone — see `useSubagentSpecs`).
 */
export const useBackgroundTasksStore = defineStore('backgroundTasks', () => {
  const chatStore = useChatStore()

  /** convId → (taskId → task). Only running tasks are retained. */
  const byConversation = reactive(new Map<string, Map<string, BackgroundTask>>())

  /** convId → (taskId → subagent entry). Retained across terminal status. */
  const subagentsByConversation = reactive(new Map<string, Map<string, SubagentEntry>>())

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
   */
  function ingestSubagentEvent(convId: string, event: StreamEvent): void {
    const task = event.backgroundTask
    if (!task) return
    const map = subagentEntries(convId)
    const existing = map.get(task.id)
    if (!existing && !task.subagent && !event.subagentStep) return

    const mergedTask = existing ? mergeDefined(existing.task, task) : { ...task }
    mergedTask.subagent = mergeSubagent(existing?.task.subagent, task.subagent)

    const steps = existing?.steps ?? []
    if (event.type === 'agent:task-updated' && event.subagentStep) {
      steps.push(event.subagentStep)
      if (steps.length > MAX_SUBAGENT_STEPS) steps.splice(0, steps.length - MAX_SUBAGENT_STEPS)
    }

    map.set(task.id, { task: mergedTask, steps })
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
    const convId = chatStore.convIdForTerminal(event.agentId)
    if (!convId) return
    const m = tasksMap(convId)

    // Terminal → drop from the live list; otherwise upsert as running.
    if (event.type === 'agent:task-done' || task.status === 'done' || task.status === 'failed') {
      m.delete(task.id)
    } else {
      m.set(task.id, task)
    }

    ingestSubagentEvent(convId, event)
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

  /** Forget a conversation's tasks (e.g. on conversation delete). */
  function dropConversation(convId: string): void {
    byConversation.delete(convId)
    subagentsByConversation.delete(convId)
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
  function clear(): void {
    byConversation.clear()
    subagentsByConversation.clear()
  }

  return {
    byConversation,
    subagentsByConversation,
    ingestEvent,
    tasksFor,
    countFor,
    subagentsForCall,
    subagentTask,
    subagentSteps,
    dropConversation,
    init,
    destroy,
    clear
  }
})

// Live-only registry — drop everything when the project closes.
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  useBackgroundTasksStore().clear()
})
