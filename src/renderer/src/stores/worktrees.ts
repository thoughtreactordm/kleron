import { defineStore } from 'pinia'
import type { WorktreeInfo, WorktreeStatus } from '../types/worktree'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

export const useWorktreesStore = defineStore('worktrees', {
  state: () => ({
    worktrees: [] as WorktreeInfo[]
  }),

  getters: {
    /** All active worktrees (not yet cleaned up). */
    activeWorktrees(state): WorktreeInfo[] {
      return state.worktrees
    },

    /** Count of active worktrees — used for section header badge. */
    count(state): number {
      return state.worktrees.length
    },

    /** Find a worktree by ID. */
    byId(state): (id: string) => WorktreeInfo | undefined {
      return (id: string) => state.worktrees.find((w) => w.id === id)
    }
  },

  actions: {
    /** Register a newly created worktree. */
    add(info: WorktreeInfo): void {
      this.worktrees.push(info)
    },

    /** Update the status of a worktree (e.g. running -> done on agent complete). */
    updateStatus(id: string, status: WorktreeStatus): void {
      const wt = this.worktrees.find((w) => w.id === id)
      if (wt) wt.status = status
    },

    /** Remove a worktree from the store (after merge or discard cleanup). */
    remove(id: string): void {
      this.worktrees = this.worktrees.filter((w) => w.id !== id)
    },

    /** Clear all worktrees (e.g. on project close). */
    clearAll(): void {
      this.worktrees = []
    }
  }
})

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useWorktreesStore()
  store.clearAll()
})
