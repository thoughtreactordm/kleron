import { defineStore } from 'pinia'
import { reactive } from 'vue'
import type { StreamEvent, BackgroundTask } from '@shared/streamEvents'
import { useChatStore } from './chat'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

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
 */
export const useBackgroundTasksStore = defineStore('backgroundTasks', () => {
  const chatStore = useChatStore()

  /** convId → (taskId → task). Only running tasks are retained. */
  const byConversation = reactive(new Map<string, Map<string, BackgroundTask>>())

  function tasksMap(convId: string): Map<string, BackgroundTask> {
    let m = byConversation.get(convId)
    if (!m) {
      m = reactive(new Map<string, BackgroundTask>())
      byConversation.set(convId, m)
    }
    return m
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

  /** Forget a conversation's tasks (e.g. on conversation delete). */
  function dropConversation(convId: string): void {
    byConversation.delete(convId)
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
  }

  return {
    byConversation,
    ingestEvent,
    tasksFor,
    countFor,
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
