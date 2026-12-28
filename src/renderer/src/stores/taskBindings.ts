// A reactive mirror of main's per-project task-to-worktree bindings. Main re-broadcasts the full
// list on `task:bindings-changed` and this store applies it wholesale; that broadcast's optional
// `notice` is shown as a toast here. Writes go through IPC.

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { TaskWorktreeBinding, TaskWorktreeBindInput } from '@shared/kanban'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

export const useTaskBindingsStore = defineStore('taskBindings', () => {
  const bindings = ref<TaskWorktreeBinding[]>([])

  const toast = useToast()
  let unsubscribe: (() => void) | null = null
  let lifecycleBound = false

  const bindingForTask = computed(() => {
    const index = new Map(bindings.value.map((b) => [b.taskId, b]))
    return (taskId: string): TaskWorktreeBinding | undefined => index.get(taskId)
  })

  const bindingForWorktree = computed(() => {
    const index = new Map(bindings.value.map((b) => [b.worktreeId, b]))
    return (worktreeId: string): TaskWorktreeBinding | undefined => index.get(worktreeId)
  })

  const taskIdsForConversation = computed(() => {
    const index = new Map<string, Set<string>>()
    for (const b of bindings.value) {
      if (!b.conversationId) continue
      let set = index.get(b.conversationId)
      if (!set) {
        set = new Set()
        index.set(b.conversationId, set)
      }
      set.add(b.taskId)
    }
    const empty = new Set<string>()
    return (conversationId: string | null): ReadonlySet<string> =>
      conversationId ? (index.get(conversationId) ?? empty) : empty
  })

  const isBound = computed(
    () =>
      (taskId: string): boolean =>
        bindingForTask.value(taskId) != null
  )

  async function load(): Promise<void> {
    try {
      bindings.value = await window.api.taskListBindings()
    } catch (err) {
      console.warn('[task-bindings] could not list task worktree bindings', err)
      bindings.value = []
    }
  }

  /** Bind a card to a worktree. The broadcast reconciles the list; returns the row. */
  async function bind(input: TaskWorktreeBindInput): Promise<TaskWorktreeBinding> {
    return window.api.taskBindWorktree(input)
  }

  /** Remove a card's binding (no-op if absent). */
  async function unbind(taskId: string): Promise<void> {
    await window.api.taskUnbindWorktree(taskId)
  }

  /**
   * Check out a card to a chat conversation with no worktree: a binding with a null worktreeId.
   * The board shows it in-progress and it survives project open. Reuses the bind IPC, and main
   * reconciles via the change broadcast.
   */
  async function assignToChat(
    taskId: string,
    conversationId: string
  ): Promise<TaskWorktreeBinding> {
    return window.api.taskBindWorktree({ taskId, worktreeId: null, conversationId })
  }

  async function unassign(taskId: string): Promise<void> {
    await window.api.taskUnbindWorktree(taskId)
  }

  /**
   * Load the current bindings, subscribe to main's change broadcast, and reload on
   * project open / clear on close. Idempotent — safe to call once at app start.
   */
  function init(): void {
    void load()

    if (!lifecycleBound) {
      const lifecycle = useProjectLifecycle()
      // A cache of the shown space's bindings (main only broadcasts the visible space's), so a
      // switch drops it and reloads.
      lifecycle.onSpaceShow((next) => {
        if (next) void load()
      })
      lifecycle.onSpaceLeave(() => {
        bindings.value = []
      })
      lifecycleBound = true
    }

    if (unsubscribe) return
    unsubscribe = window.api.onTaskBindingsChanged((payload) => {
      bindings.value = payload.bindings
      if (payload.notice) {
        toast.add({
          title: payload.notice.title,
          description: payload.notice.description,
          color: payload.notice.color,
          icon: 'i-tabler-unlink'
        })
      }
    })
  }

  function teardown(): void {
    unsubscribe?.()
    unsubscribe = null
  }

  return {
    bindings,
    bindingForTask,
    bindingForWorktree,
    taskIdsForConversation,
    isBound,
    load,
    bind,
    unbind,
    assignToChat,
    unassign,
    init,
    teardown
  }
})
