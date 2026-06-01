import { defineStore } from 'pinia'
import type { WorktreeInfo, WorktreeStatus } from '../types/worktree'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { useAppStore } from './app'

/**
 * electron-store key holding worktree metadata keyed by project path. git's
 * `worktree list` can reconstruct a worktree's existence (path/branch/id) but
 * NOT the renderer-owned metadata (conversationId, agentLabel, status), so we
 * persist that here and reconcile against git on `hydrate`.
 */
const WT_STORE_KEY = 'worktrees.records'

type PersistedRecords = Record<string, WorktreeInfo[]>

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
    },

    /**
     * All worktrees owned by a given conversation. Usually 0 or 1 (a chat thread
     * binds to a single worktree), but returns an array so callers can render
     * grouped runs without special-casing. The bridge Workstream C consumes.
     */
    byConversationId(state): (convId: string) => WorktreeInfo[] {
      return (convId: string) => state.worktrees.filter((w) => w.conversationId === convId)
    }
  },

  actions: {
    /** Register a newly created worktree. */
    add(info: WorktreeInfo): void {
      this.worktrees.push(info)
      this.persist()
    },

    /** Update the status of a worktree (e.g. running -> done on agent complete). */
    updateStatus(id: string, status: WorktreeStatus): void {
      const wt = this.worktrees.find((w) => w.id === id)
      if (wt) {
        wt.status = status
        this.persist()
      }
    },

    /** Remove a worktree from the store (after merge or discard cleanup). */
    remove(id: string): void {
      this.worktrees = this.worktrees.filter((w) => w.id !== id)
      this.persist()
    },

    /** Clear all worktrees (e.g. on project close). Does not touch persistence. */
    clearAll(): void {
      this.worktrees = []
    },

    /**
     * Rehydrate the store on project open: load this project's persisted records
     * and reconcile them against git's live worktree list, so the store reflects
     * what actually exists on disk while keeping the rich metadata git can't know.
     *
     * - Persisted records whose worktree still exists in git are kept (carrying
     *   conversationId / agentLabel / status forward).
     * - Worktrees git knows about but we have no record for (created in another
     *   session, or before persistence existed) are added as bare entries.
     * - Persisted records git no longer tracks (merged / discarded) are dropped.
     */
    async hydrate(): Promise<void> {
      const appStore = useAppStore()
      const projectPath = appStore.currentProject?.path
      if (!projectPath) return

      let live: Array<{ id: string; branch: string; path: string }> = []
      try {
        live = await window.api.worktreeList()
      } catch (err) {
        console.error('[worktrees] hydrate: worktreeList failed:', err)
        return
      }

      const livePaths = new Set(live.map((w) => w.path))
      const all = await this.readPersisted()
      const persisted = all[projectPath] ?? []

      const reconciled = persisted.filter((w) => livePaths.has(w.path))
      const knownPaths = new Set(reconciled.map((w) => w.path))
      for (const w of live) {
        if (knownPaths.has(w.path)) continue
        reconciled.push({
          id: w.id,
          branch: w.branch,
          path: w.path,
          status: 'running',
          agentLabel: '',
          terminalId: '',
          createdAt: new Date().toISOString()
        })
      }

      this.worktrees = reconciled
      // Re-persist the reconciled set so merged/discarded entries don't linger.
      all[projectPath] = reconciled.map((w) => ({ ...w }))
      await window.api.storeSet(WT_STORE_KEY, all).catch(() => {})
    },

    /** Read the full project-keyed record map from electron-store. */
    async readPersisted(): Promise<PersistedRecords> {
      try {
        return ((await window.api.storeGet(WT_STORE_KEY)) as PersistedRecords | null) ?? {}
      } catch {
        return {}
      }
    },

    /** Persist the current project's worktrees (fire-and-forget). */
    persist(): void {
      const appStore = useAppStore()
      const projectPath = appStore.currentProject?.path
      if (!projectPath) return
      const snapshot = this.worktrees.map((w) => ({ ...w }))
      this.readPersisted()
        .then((all) => {
          all[projectPath] = snapshot
          return window.api.storeSet(WT_STORE_KEY, all)
        })
        .catch((err) => console.error('[worktrees] persist failed:', err))
    }
  }
})

// Register project lifecycle hooks: rehydrate on open, clear in-memory on close.
const lifecycle = useProjectLifecycle()
lifecycle.onProjectOpen(() => {
  const store = useWorktreesStore()
  return store.hydrate()
})
lifecycle.onProjectClose(() => {
  const store = useWorktreesStore()
  store.clearAll()
})
