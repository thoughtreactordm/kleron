import { defineStore } from 'pinia'
import type { WorktreeInfo, WorktreeStatus } from '../types/worktree'
import type { WorktreeApplyResult, WorktreeFileChange } from '@shared/worktree'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import type { SpaceId } from '@shared/spaces'
import { useAppStore } from './app'
import { useWorkspaceStore } from './workspace'
import { emitAppEvent } from '@renderer/utils/appEvents'
import { useGitStore } from './git'
import { useTaskBindingsStore } from './taskBindings'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'

/**
 * electron-store key holding worktree metadata keyed by their OWNING workspace
 * folder path (WS19-13) — a worktree belongs to one folder, so a multi-folder
 * workspace keeps each folder's records separate. git's `worktree list` can
 * reconstruct a worktree's existence (path/branch/id) but NOT the renderer-owned
 * metadata (conversationId, agentLabel, status), so we persist that here and
 * reconcile against git on `hydrate`.
 */
const WT_STORE_KEY = 'worktrees.records'

type PersistedRecords = Record<string, WorktreeInfo[]>

/**
 * The worktrees of live spaces that aren't shown (WS35-11). State holds the
 * shown space's; a leave stashes them here and a show takes them back, so
 * nothing is re-read from git on a switch. A hidden space's agent can still
 * finish, so `updateStatus` reaches in here too.
 */
const hiddenSpaces = new Map<
  SpaceId,
  { worktrees: WorktreeInfo[]; changes: Record<string, WorktreeFileChange[]> }
>()

export const useWorktreesStore = defineStore('worktrees', {
  state: () => ({
    worktrees: [] as WorktreeInfo[],
    /**
     * Last-known changes per worktree id vs where it branched (WS24-13): what
     * the chat Changes card shows and the leave-chat gate checks. Refreshed on
     * demand; absent means not yet loaded.
     */
    changes: {} as Record<string, WorktreeFileChange[]>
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
    },

    /**
     * The isolation worktree a chat's changes live in, which Apply stages and
     * the leave-chat gate guards (WS24-13). Worktrees bound to a kanban card are
     * excluded: those land through Merge, which drives the card to Done.
     */
    forConversation(state): (convId: string) => WorktreeInfo | undefined {
      return (convId: string) => {
        const cardBinding = useTaskBindingsStore().bindingForWorktree
        return state.worktrees.find((w) => w.conversationId === convId && !cardBinding(w.id))
      }
    },

    /** Last-known unapplied changes of a chat's worktree; empty when none or unloaded. */
    changesForConversation(): (convId: string) => WorktreeFileChange[] {
      return (convId: string) => {
        const wt = this.forConversation(convId)
        return (wt && this.changes[wt.id]) || []
      }
    }
  },

  actions: {
    /** Register a newly created worktree. */
    add(info: WorktreeInfo): void {
      this.worktrees.push(info)
      this.persist()
    },

    /**
     * Hand an existing worktree to a chat, e.g. the shared Familiar worktree a
     * run continues in (spec-familiar Q6), so a restart picks it back up instead
     * of cutting a new one. Adds the record when git listed none yet.
     */
    adoptForConversation(info: WorktreeInfo, convId: string): void {
      const existing = this.worktrees.find((w) => w.id === info.id)
      if (existing) existing.conversationId = convId
      else this.worktrees.push({ ...info, conversationId: convId })
      this.persist()
    },

    /** Update the status of a worktree (e.g. running -> done on agent complete). */
    updateStatus(id: string, status: WorktreeStatus): void {
      const wt = this.worktrees.find((w) => w.id === id)
      if (wt) {
        wt.status = status
        this.persist()
        return
      }
      for (const [spaceId, hidden] of hiddenSpaces) {
        const hiddenWt = hidden.worktrees.find((w) => w.id === id)
        if (!hiddenWt) continue
        hiddenWt.status = status
        const folders = useWorkspaceStore().workspaceFor(spaceId)?.folders ?? []
        this.persist(
          hidden.worktrees,
          folders.map((f) => f.path)
        )
        return
      }
    },

    /** Stash the shown space's worktrees as it's left (see `hiddenSpaces`). */
    stashFor(spaceId: SpaceId): void {
      this.persist()
      hiddenSpaces.set(spaceId, { worktrees: this.worktrees, changes: this.changes })
      this.clearAll()
    },

    /** Take a shown space's stashed worktrees back. False when it has none (it just opened). */
    restoreFor(spaceId: SpaceId): boolean {
      const hidden = hiddenSpaces.get(spaceId)
      if (!hidden) return false
      hiddenSpaces.delete(spaceId)
      this.worktrees = hidden.worktrees
      this.changes = hidden.changes
      return true
    },

    /** Remove a worktree from the store (after merge or discard cleanup). */
    remove(id: string): void {
      const removed = this.worktrees.find((w) => w.id === id)
      this.worktrees = this.worktrees.filter((w) => w.id !== id)
      this.persist()
      // If the removed worktree was the active repo, its directory is now gone —
      // fall the active repo back to the owning folder so getGit(), the Git panel
      // and the Explorer never dangle on a deleted path (WS19-13).
      if (removed) {
        const workspaceStore = useWorkspaceStore()
        if (workspaceStore.activeRepoPath === removed.path) {
          const owner = workspaceStore.folderForPath(removed.path)
          if (owner) {
            workspaceStore
              .setActiveRepo({ kind: 'folder', folderId: owner.id })
              .catch((error: unknown) => {
                notifyError({
                  title: `Couldn't switch back to ${owner.name}`,
                  error,
                  description: `${errorMessage(error)}. Pick the repo again from the repo switcher.`
                })
              })
          }
        }
      }
    },

    /** Clear all worktrees (e.g. on project close). Does not touch persistence. */
    clearAll(): void {
      this.worktrees = []
      this.changes = {}
    },

    /**
     * Reload a chat worktree's changes. Returns them, or the last-known list
     * when git can't be read (the caller decides whether that matters).
     */
    async refreshChanges(wt: WorktreeInfo): Promise<WorktreeFileChange[]> {
      try {
        const { files } = await window.api.worktreeChanges(wt.id, worktreeOwnerFolder(wt))
        this.changes[wt.id] = files
        return files
      } catch (err) {
        console.error('[worktrees] changes refresh failed:', err)
        return this.changes[wt.id] ?? []
      }
    },

    /** Reload the changes of the worktree a chat runs in; empty when it has none. */
    async refreshConversationChanges(convId: string): Promise<WorktreeFileChange[]> {
      const wt = this.forConversation(convId)
      return wt ? this.refreshChanges(wt) : []
    },

    /** Reload every chat worktree's changes, e.g. for the sidebar's pending badges. */
    async refreshAllConversationChanges(): Promise<void> {
      const chatIds = new Set(this.worktrees.map((w) => w.conversationId).filter(Boolean))
      await Promise.all(
        [...chatIds].map((convId) => this.refreshConversationChanges(convId as string))
      )
    },

    /**
     * Stage a chat's worktree changes in its checkout, uncommitted (WS24-11).
     * On success the worktree is gone and the chat unbound from it. A refusal
     * (conflict or dirty overlap) leaves everything as it was. Throws on
     * unexpected failures.
     */
    async applyForConversation(convId: string): Promise<WorktreeApplyResult> {
      const wt = this.forConversation(convId)
      if (!wt) return { ok: true, files: [] }
      const result = await window.api.worktreeApplyToIndex(wt.id, worktreeOwnerFolder(wt))
      if (result.ok) this.forgetConversationWorktree(convId, wt.id)
      return result
    },

    /** Throw a chat's worktree changes away: remove the worktree and its branch. */
    async discardForConversation(convId: string): Promise<void> {
      const wt = this.forConversation(convId)
      if (!wt) return
      await window.api.worktreeDiscardChanges(wt.id, worktreeOwnerFolder(wt))
      this.forgetConversationWorktree(convId, wt.id)
    },

    forgetConversationWorktree(convId: string, worktreeId: string): void {
      delete this.changes[worktreeId]
      this.remove(worktreeId)
      // Chat sits above this store; it unbinds on the event (WS47-6).
      emitAppEvent('worktree:conversation-unbound', { convId }).catch((err: unknown) =>
        console.warn('[worktrees] could not unbind the chat from its removed worktree', err, {
          convId
        })
      )
      void useGitStore().refresh()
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
      const folderPaths = folderPathList()
      if (folderPaths.length === 0) return

      const all = await this.readPersisted()
      const reconciled: WorktreeInfo[] = []

      // Reconcile each owning folder's records against that folder's live git
      // worktrees, so a multi-folder workspace keeps every folder's set current.
      for (const folderPath of folderPaths) {
        let live: Array<{ id: string; branch: string; path: string }> | null
        try {
          live = await window.api.worktreeList(folderPath)
        } catch (err) {
          console.error('[worktrees] hydrate: worktreeList failed:', err)
          continue
        }
        // Git can't read this folder (main reported it once). Keep its records
        // as they are rather than dropping them as gone.
        if (!live) continue

        const livePaths = new Set(live.map((w) => w.path))
        const persisted = all[folderPath] ?? []
        const kept = persisted.filter((w) => livePaths.has(w.path))
        const knownPaths = new Set(kept.map((w) => w.path))
        for (const w of live) {
          if (knownPaths.has(w.path)) continue
          kept.push({
            id: w.id,
            branch: w.branch,
            path: w.path,
            status: 'running',
            agentLabel: '',
            terminalId: '',
            createdAt: new Date().toISOString()
          })
        }
        // Re-persist so merged/discarded entries don't linger for this folder.
        all[folderPath] = kept.map((w) => ({ ...w }))
        reconciled.push(...kept)
      }

      this.worktrees = reconciled
      await window.api.storeSet(WT_STORE_KEY, all).catch((err: unknown) => {
        // The next load reconciles again, so stale entries only linger until then.
        console.warn('[worktrees] could not persist reconciled worktrees', err)
      })
      // Chats kept for later show a pending badge in the sidebar (WS24-13).
      void this.refreshAllConversationChanges()
    },

    /** Read the full project-keyed record map from electron-store. */
    async readPersisted(): Promise<PersistedRecords> {
      try {
        return ((await window.api.storeGet(WT_STORE_KEY)) as PersistedRecords | null) ?? {}
      } catch {
        return {}
      }
    },

    /**
     * Persist worktrees grouped by owning folder (fire-and-forget): the shown
     * space's by default, or a hidden space's list with its own folders.
     */
    persist(list?: WorktreeInfo[], folders?: string[]): void {
      const items = list ?? this.worktrees
      const folderPaths = folders ?? folderPathList()
      if (folderPaths.length === 0) return

      // Bucket the in-memory worktrees by the folder that owns each. A worktree
      // lives under its folder (`<folder>/.claude/worktrees/...`), so the longest
      // matching folder path prefix is its owner.
      const byFolder = new Map<string, WorktreeInfo[]>()
      for (const w of items) {
        const owner = ownerFolder(w.path, folderPaths)
        if (!owner) continue
        const list = byFolder.get(owner) ?? []
        list.push({ ...w })
        byFolder.set(owner, list)
      }

      this.readPersisted()
        .then((all) => {
          // Rewrite every current folder's bucket (emptying folders that now own
          // none); leave folders outside this workspace untouched.
          for (const folderPath of folderPaths) {
            all[folderPath] = byFolder.get(folderPath) ?? []
          }
          return window.api.storeSet(WT_STORE_KEY, all)
        })
        .catch((err) => console.error('[worktrees] persist failed:', err))
    }
  }
})

/**
 * The workspace folder paths worktrees are keyed by. Prefers the workspace
 * registry; falls back to the single open project when the registry has not yet
 * hydrated (project-open timing), keeping single-folder behaviour intact.
 */
function folderPathList(): string[] {
  const workspaceStore = useWorkspaceStore()
  if (workspaceStore.folders.length) return workspaceStore.folders.map((f) => f.path)
  const projectPath = useAppStore().currentProject?.path
  return projectPath ? [projectPath] : []
}

/** The workspace folder a worktree was cut from, for the main-side lookups. */
export function worktreeOwnerFolder(wt: WorktreeInfo): string | undefined {
  return ownerFolder(wt.path, folderPathList())
}

/** The longest folder-path prefix that owns `wtPath`. */
function ownerFolder(wtPath: string, folderPaths: string[]): string | undefined {
  const target = wtPath.replace(/\\/g, '/')
  let best: string | undefined
  let bestLen = -1
  for (const folderPath of folderPaths) {
    const p = folderPath.replace(/\\/g, '/')
    const prefix = p.endsWith('/') ? p : p + '/'
    if ((target === p || target.startsWith(prefix)) && p.length > bestLen) {
      best = folderPath
      bestLen = p.length
    }
  }
  return best
}

// Space lifecycle: hydrate on open, stash on leave, take back on show, and
// forget on close (WS35-11).
const lifecycle = useProjectLifecycle()
lifecycle.onSpaceOpen(() => useWorktreesStore().hydrate())
lifecycle.onSpaceLeave((spaceId) => useWorktreesStore().stashFor(spaceId))
lifecycle.onSpaceShow((next) => {
  if (next) useWorktreesStore().restoreFor(next)
})
lifecycle.onSpaceClose((spaceId) => void hiddenSpaces.delete(spaceId))
