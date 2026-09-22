// Selection and open/minimise/close state for the in-panel subagent drawer
// (`ChatSubagentDrawer`). Split out of the component because the repo has no
// component-mounting test setup — this is the part with actual rules in it, so
// it lives where it can be tested directly.

import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { BackgroundTask } from '@shared/streamEvents'

export interface SubagentDrawerState {
  /** The subagent currently shown. Survives minimise; cleared by close. */
  selectedTaskId: Ref<string | null>
  /** Whether the drawer body is showing. */
  open: Ref<boolean>
  /** Tabs to offer, oldest first. Only rendered by the drawer when > 1. */
  tabs: ComputedRef<BackgroundTask[]>
  /** True when `taskId` is the one on screen right now. */
  isActive: (taskId: string) => boolean
  /** Open the drawer on a subagent, or re-focus it if already shown. */
  show: (taskId: string) => void
  /** Switch tabs without closing. */
  select: (taskId: string) => void
  /** Fold the body away but remember which subagent was open. */
  minimize: () => void
  /** Dismiss entirely and forget the selection. */
  close: () => void
  /** Clicking the row of the subagent already on screen folds it away again. */
  toggle: (taskId: string) => void
}

/**
 * `availableTasks` must be the RETAINED subagent list, not the running-only
 * one: the drawer deliberately stays open after its subagent finishes, and
 * tabs sourced from the running list would vanish out from under the user
 * mid-read (and could strand them on a tab that no longer exists).
 */
export function useSubagentDrawer(availableTasks: () => BackgroundTask[]): SubagentDrawerState {
  const selectedTaskId = ref<string | null>(null)
  const open = ref(false)

  const tabs = computed(() => availableTasks())

  function isActive(taskId: string): boolean {
    return open.value && selectedTaskId.value === taskId
  }

  function show(taskId: string): void {
    selectedTaskId.value = taskId
    open.value = true
  }

  function select(taskId: string): void {
    selectedTaskId.value = taskId
  }

  function minimize(): void {
    open.value = false
  }

  function close(): void {
    open.value = false
    // Unlike minimise, a close means "I'm done with this one" — the next row
    // click should open fresh rather than silently restoring the old task.
    selectedTaskId.value = null
  }

  function toggle(taskId: string): void {
    if (isActive(taskId)) {
      minimize()
      return
    }
    show(taskId)
  }

  return { selectedTaskId, open, tabs, isActive, show, select, minimize, close, toggle }
}
