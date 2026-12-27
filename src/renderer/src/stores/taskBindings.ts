// ---------------------------------------------------------------------------
// Task ↔ worktree bindings renderer store (D3)
// ---------------------------------------------------------------------------
// A reactive mirror of the per-project SQLite bindings owned by main (D1). The
// kanban card popovers and worktree badges read from here to know whether a card
// is bound to a running worktree; the kickoff flow writes here (via IPC) when it
// turns a card into agent work.
//
// Main is the source of truth: every mutation re-broadcasts the full binding list
// on `task:bindings-changed`, which this store applies wholesale. The optional
// `notice` on that broadcast (e.g. a discard that unlinked a card without moving
// it) is surfaced as a toast here, so the subscription lives in exactly one place.
// ---------------------------------------------------------------------------

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { TaskWorktreeBinding, TaskWorktreeBindInput } from '@shared/kanban'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

export const useTaskBindingsStore = defineStore('taskBindings', () => {
  const bindings = ref<TaskWorktreeBinding[]>([])

  const toast = useToast()
  let unsubscribe: (() => void) | null = null
  let lifecycleBound = false

  // ── getters ──────────────────────────────────────────────────────────────────
  /** The binding for a card, or undefined when the card isn't bound. */
  const bindingForTask = computed(() => {
    const index = new Map(bindings.value.map((b) => [b.taskId, b]))
    return (taskId: string): TaskWorktreeBinding | undefined => index.get(taskId)
  })

  /** The binding owning a worktree, or undefined when the worktree is unbound. */
  const bindingForWorktree = computed(() => {
    const index = new Map(bindings.value.map((b) => [b.worktreeId, b]))
    return (worktreeId: string): TaskWorktreeBinding | undefined => index.get(worktreeId)
  })

  /** Card ids currently bound to a conversation (empty set when none). */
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

  /** Whether a card currently has a worktree binding. */
  const isBound = computed(
    () =>
      (taskId: string): boolean =>
        bindingForTask.value(taskId) != null
  )

  // ── actions ──────────────────────────────────────────────────────────────────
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
   * Check out a card to a chat conversation with no worktree (WS1-15). A binding
   * with a null worktreeId; the board shows it in-progress and it survives project
   * open. Reuses the bind IPC — main reconciles via the change broadcast.
   */
  async function assignToChat(
    taskId: string,
    conversationId: string
  ): Promise<TaskWorktreeBinding> {
    return window.api.taskBindWorktree({ taskId, worktreeId: null, conversationId })
  }

  /** Release a chat-only checkout (the inverse of {@link assignToChat}). */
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
      // A cache of the shown space's bindings (main only broadcasts the
      // visible space's), so a switch drops it and reloads (WS35-11).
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
