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
import { diagEvent, startStartupSpan } from '@renderer/diagnostics/install'

/**
 * Worktree metadata persistence (WS19-13, WS31-1). A worktree belongs to one
 * owning workspace folder; git's `worktree list` can reconstruct a worktree's
 * existence (path/branch/id) but NOT the renderer-owned metadata
 * (conversationId, agentLabel, status), so we persist only that metadata,
 * per folder, and reconcile against git on `hydrate`.
 *
 * Each folder lives under its own store key (`worktrees.records.<slug>-<hash>`)
 * because main caps one store value at 64 KB: measured on this repo (257 live
 * worktrees, WS31-1), full `WorktreeInfo` records serialize to 82,089 bytes
 * and even dropping only `terminalId`/`createdAt` leaves 64,209 — one folder
 * alone busts the cap in the old single-key whole-map shape. Persisting just
 * the renderer-owned fields (id/branch/path come back from git) is ~37 KB
 * for the same 257, with headroom.
 */
const WT_STORE_KEY_PREFIX = 'worktrees.records.'
/** Legacy single-key whole map; migrated (then cleared) on first load. */
const LEGACY_WT_STORE_KEY = 'worktrees.records'

/** The renderer-owned slice of a worktree record that git cannot rebuild. */
interface PersistedWorktreeRecord {
  path: string
  status: WorktreeStatus
  agentLabel: string
  conversationId?: string
}

type PersistedRecords = Record<string, WorktreeInfo[]>

/** Key-safe per-folder store key: readable folder slug + path hash. */
export function worktreeStoreKey(folderPath: string): string {
  const spanned = folderPath.replace(/\\/g, '/').replace(/\/+$/, '')
  // Windows paths are case-insensitive, so fold case there; POSIX paths are
  // case-sensitive, so `/home/u/Proj` and `/home/u/proj` are different
  // folders and must not share a store key.
  const windowsStyle =
    /^[a-zA-Z]:\//.test(spanned) || spanned.startsWith('//') || folderPath.includes('\\')
  const normalized = windowsStyle ? spanned.toLowerCase() : spanned
  let hash = 0x811c9dc5
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  const slug =
    (normalized.split('/').pop() ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'folder'
  return `${WT_STORE_KEY_PREFIX}${slug}-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

function toPersisted(w: WorktreeInfo): PersistedWorktreeRecord {
  return {
    path: w.path,
    status: w.status,
    agentLabel: w.agentLabel,
    ...(w.conversationId ? { conversationId: w.conversationId } : {})
  }
}

function isWorktreeMissingError(err: unknown): boolean {
  return /no longer exists/i.test(errorMessage(err))
}

const reportedPersistFailures = new Set<string>()

/** Report a persistence failure to diagnostics at most once per cause per session. */
function reportPersistFailure(cause: string, err: unknown): void {
  if (reportedPersistFailures.has(cause)) return
  reportedPersistFailures.add(cause)
  diagEvent(
    'worktrees:persist-failed',
    'could not persist worktree records',
    { cause, error: errorMessage(err) },
    'error'
  )
}

/** Migration state per store instance; keyed on `this` for test isolation. */
const migrationState = new WeakMap<
  { migrateLegacyRecords(): Promise<void> },
  { promise: Promise<void> | null; cleared: boolean }
>()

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
     * When git reports the worktree no longer exists, prunes the stale record
     * so callers (like the leave-chat gate) never prompt on a deleted worktree.
     */
    async refreshChanges(wt: WorktreeInfo): Promise<WorktreeFileChange[]> {
      try {
        const { files, missing } = await window.api.worktreeChanges(wt.id, worktreeOwnerFolder(wt))
        if (missing) {
          this.forgetStaleWorktree(wt)
          return []
        }
        this.changes[wt.id] = files
        return files
      } catch (err) {
        if (isWorktreeMissingError(err)) {
          this.forgetStaleWorktree(wt)
          return []
        }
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
      try {
        await window.api.worktreeDiscardChanges(wt.id, worktreeOwnerFolder(wt))
      } catch (err) {
        if (!isWorktreeMissingError(err)) throw err
      }
      this.forgetConversationWorktree(convId, wt.id)
    },

    forgetStaleWorktree(wt: WorktreeInfo): void {
      if (wt.conversationId) {
        this.forgetConversationWorktree(wt.conversationId, wt.id)
      } else {
        delete this.changes[wt.id]
        this.remove(wt.id)
      }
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
      // WS31-10: a named startup span, so perf bursts can attribute time here.
      const endHydrateSpan = startStartupSpan('worktrees.hydrate')
      const folderPaths = folderPathList()
      if (folderPaths.length === 0) {
        endHydrateSpan({ folders: 0, worktrees: 0 })
        return
      }

      await this.migrateLegacyRecords()
      const reconciled: WorktreeInfo[] = []

      // Reconcile each owning folder's records against that folder's live git
      // worktrees, so a multi-folder workspace keeps every folder's set current.
      for (const folderPath of folderPaths) {
        let live: Array<{ id: string; branch: string; path: string }> | null
        try {
          live = await window.api.worktreeList(folderPath)
        } catch (err) {
          // Failed to list worktrees in folder; continue with other folders.
          console.error('[worktrees] hydrate: worktreeList failed:', err)
          continue
        }
        // Git can't read this folder (main reported it once). Keep its records
        // as they are rather than dropping them as gone.
        if (!live) continue

        const persisted = await this.readFolderRecords(folderPath)
        const byPath = new Map(persisted.map((r) => [r.path, r]))
        const kept: WorktreeInfo[] = []
        for (const w of live) {
          const meta = byPath.get(w.path)
          kept.push({
            id: w.id,
            branch: w.branch,
            path: w.path,
            status: meta?.status ?? 'running',
            agentLabel: meta?.agentLabel ?? '',
            terminalId: '',
            createdAt: new Date().toISOString(),
            ...(meta?.conversationId ? { conversationId: meta.conversationId } : {})
          })
        }
        // Re-persist this folder only, so merged/discarded entries don't linger.
        await window.api
          .storeSet(worktreeStoreKey(folderPath), kept.map(toPersisted))
          .catch((err: unknown) => reportPersistFailure('hydrate', err))
        reconciled.push(...kept)
      }

      this.worktrees = reconciled
      endHydrateSpan({ folders: folderPaths.length, worktrees: reconciled.length })
      // Chats kept for later show a pending badge in the sidebar (WS24-13).
      void this.refreshAllConversationChanges()
    },

    /** Read one folder's persisted records from its per-folder store key. */
    async readFolderRecords(folderPath: string): Promise<PersistedWorktreeRecord[]> {
      try {
        return (
          ((await window.api.storeGet(worktreeStoreKey(folderPath))) as
            PersistedWorktreeRecord[] | null) ?? []
        )
      } catch {
        // Failed to read folder records; return empty list to proceed with hydration.
        return []
      }
    },

    /**
     * One-time migration (WS31-1): split the legacy single-key whole map into
     * per-folder keys, then clear the legacy key. Buckets whose folder main
     * probed and found gone are dropped; folders main cannot judge (outside
     * the open workspace) are kept. No-ops once the legacy key reads empty;
     * a failure reports to diagnostics and leaves the legacy key in place.
     */
    async migrateLegacyRecords(): Promise<void> {
      const state = migrationState.get(this) ?? { promise: null, cleared: false }
      migrationState.set(this, state)
      if (state.cleared) return
      if (state.promise) return await state.promise

      const promise = (async () => {
        let all: PersistedRecords
        try {
          all = ((await window.api.storeGet(LEGACY_WT_STORE_KEY)) as PersistedRecords | null) ?? {}
        } catch {
          // Failed to read legacy records; leave the key in place for next attempt.
          return
        }
        const folders = Object.keys(all)
        if (folders.length === 0) {
          state.cleared = true
          return
        }

        // Folders are independent: probe and split them concurrently rather
        // than serializing two IPC round trips per folder at startup. Each
        // folder settles independently so one failing folder cannot block or
        // re-clobber the others on retry.
        const results = await Promise.allSettled(
          folders.map(async (folderPath) => {
            const probe = await window.api.fsExists(folderPath).catch(() => {
              // Probe failure means we cannot judge existence; keep the legacy entry.
              return null
            })
            // Prune only when main actually probed the disk and found it gone;
            // an outside-workspace refusal means "cannot judge", not "dead".
            if (probe && !probe.exists && !probe.reason) return
            const records = await this.readFolderRecords(folderPath)
            // Skip writing if folder already has non-empty per-folder records,
            // to avoid overwriting newer data with stale legacy data.
            if (records.length > 0) return

            await window.api.storeSet(
              worktreeStoreKey(folderPath),
              (all[folderPath] ?? []).map(toPersisted)
            )
          })
        )

        const remaining: PersistedRecords = {}
        let firstRejection: unknown = null
        for (let i = 0; i < folders.length; i++) {
          const r = results[i]
          if (r.status === 'rejected') {
            remaining[folders[i]] = all[folders[i]]
            if (firstRejection === null) firstRejection = r.reason
          }
        }
        if (firstRejection !== null) {
          reportPersistFailure('migrate', firstRejection)
        }

        // Write back only the folders that failed to migrate (`{}` when all succeeded).
        try {
          await window.api.storeSet(LEGACY_WT_STORE_KEY, remaining)
          if (Object.keys(remaining).length === 0) {
            state.cleared = true
          }
        } catch (err) {
          reportPersistFailure('migrate', err)
        }
      })()

      state.promise = promise
      try {
        await promise
      } finally {
        state.promise = null
      }
    },

    /**
     * Persist worktrees grouped by owning folder (fire-and-forget): the shown
     * space's by default, or a hidden space's list with its own folders. Each
     * folder writes only its own key; other folders are never read or carried.
     */
    persist(list?: WorktreeInfo[], folders?: string[]): void {
      const items = list ?? this.worktrees
      const folderPaths = folders ?? folderPathList()
      if (folderPaths.length === 0) return

      // Bucket the in-memory worktrees by the folder that owns each. A worktree
      // lives under its folder (`<folder>/.claude/worktrees/...`), so the longest
      // matching folder path prefix is its owner.
      // Normalize each folder path once for the whole bucketing pass instead
      // of re-replacing separators per worktree per folder (O(W×F) → O(F)
      // setup + O(W×F) prefix compares on precomputed strings).
      const normalizedFolders = normalizeFolders(folderPaths)
      const byFolder = new Map<string, WorktreeInfo[]>()
      for (const w of items) {
        const owner = ownerFolderIn(w.path, normalizedFolders)
        if (!owner) continue
        const bucket = byFolder.get(owner) ?? []
        bucket.push(w)
        byFolder.set(owner, bucket)
      }

      void (async () => {
        await this.migrateLegacyRecords()
        await Promise.all(
          folderPaths.map((folderPath) =>
            window.api
              .storeSet(
                worktreeStoreKey(folderPath),
                (byFolder.get(folderPath) ?? []).map(toPersisted)
              )
              .catch((err: unknown) => {
                // Failed to persist; report and continue.
                reportPersistFailure('persist', err)
              })
          )
        )
      })()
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
export function worktreeOwnerFolder(wt: Pick<WorktreeInfo, 'path'>): string | undefined {
  return ownerFolder(wt.path, folderPathList())
}

interface NormalizedFolder {
  folderPath: string
  normalized: string
  prefix: string
}

/** Forward-slash forms of the folder paths, computed once per batch. */
function normalizeFolders(folderPaths: string[]): NormalizedFolder[] {
  return folderPaths.map((folderPath) => {
    const normalized = folderPath.replace(/\\/g, '/')
    return {
      folderPath,
      normalized,
      prefix: normalized.endsWith('/') ? normalized : normalized + '/'
    }
  })
}

/** The longest folder-path prefix that owns `wtPath`. */
function ownerFolder(wtPath: string, folderPaths: string[]): string | undefined {
  return ownerFolderIn(wtPath, normalizeFolders(folderPaths))
}

function ownerFolderIn(wtPath: string, folders: NormalizedFolder[]): string | undefined {
  const target = wtPath.replace(/\\/g, '/')
  let best: string | undefined
  let bestLen = -1
  for (const { folderPath, normalized, prefix } of folders) {
    if ((target === normalized || target.startsWith(prefix)) && normalized.length > bestLen) {
      best = folderPath
      bestLen = normalized.length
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
