import { defineStore } from 'pinia'
import type { WorktreeInfo, WorktreeStatus } from '../types/worktree'
import type { WorktreeApplyResult, WorktreeFileChange } from '@shared/worktree'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { shownSpaceId } from '../composables/spaceScope'
import type { SpaceId } from '@shared/spaces'
import { useAppStore } from './app'
import { useWorkspaceStore } from './workspace'
import { emitAppEvent } from '@renderer/utils/appEvents'
import { useGitStore } from './git'
import { useTaskBindingsStore } from './taskBindings'
import { useChatRoutingStore } from './chat/routing'
import { foldPathCase, toPosixPath } from '@shared/platform'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'
import { diagEvent, startStartupSpan } from '@renderer/diagnostics/install'
import { serializeError } from '@shared/diagnostics'

/**
 * Git can rebuild a worktree's id, branch and path, so only renderer-owned fields are persisted.
 * One store key per folder: main caps a store value at 64 KB, and full records for 257 worktrees
 * reach 82 KB.
 */
const WT_STORE_KEY_PREFIX = 'worktrees.records.'

const LEGACY_WT_STORE_KEY = 'worktrees.records'

interface PersistedWorktreeRecord {
  path: string
  status: WorktreeStatus
  agentLabel: string
  conversationId?: string
}

type PersistedRecords = Record<string, WorktreeInfo[]>

export function worktreeStoreKey(folderPath: string): string {
  const spanned = folderPath.replace(/\\/g, '/').replace(/\/+$/, '')

  // Windows paths are case-insensitive, so fold case there; POSIX paths are case-sensitive, so
  // `/home/u/Proj` and `/home/u/proj` are different folders and must not share a store key.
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

const migrationState = new WeakMap<
  { migrateLegacyRecords(): Promise<void> },
  { promise: Promise<void> | null; cleared: boolean }
>()

const hiddenSpaces = new Map<
  SpaceId,
  { worktrees: WorktreeInfo[]; changes: Record<string, WorktreeFileChange[]> }
>()

export const useWorktreesStore = defineStore('worktrees', {
  state: () => ({
    worktrees: [] as WorktreeInfo[],

    changes: {} as Record<string, WorktreeFileChange[]>
  }),

  getters: {
    activeWorktrees(state): WorktreeInfo[] {
      return state.worktrees
    },

    count(state): number {
      return state.worktrees.length
    },

    byId(state): (id: string) => WorktreeInfo | undefined {
      return (id: string) => state.worktrees.find((w) => w.id === id)
    },

    byConversationId(state): (convId: string) => WorktreeInfo[] {
      return (convId: string) => state.worktrees.filter((w) => w.conversationId === convId)
    },

    forConversation(state): (convId: string) => WorktreeInfo | undefined {
      return (convId: string) => {
        const cardBinding = useTaskBindingsStore().bindingForWorktree
        return state.worktrees.find((w) => w.conversationId === convId && !cardBinding(w.id))
      }
    },

    changesForConversation(): (convId: string) => WorktreeFileChange[] {
      return (convId: string) => {
        const wt = this.forConversation(convId)
        return (wt && this.changes[wt.id]) || []
      }
    }
  },

  actions: {
    add(info: WorktreeInfo): void {
      this.worktrees.push(info)
      this.persist()
    },

    adoptForConversation(info: WorktreeInfo, convId: string): void {
      const existing = this.worktrees.find((w) => w.id === info.id)
      if (existing) existing.conversationId = convId
      else this.worktrees.push({ ...info, conversationId: convId })
      this.persist()
    },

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

    // Never persists: every change already did, and a list still hydrating would overwrite the
    // folder's records with nothing.
    stashFor(spaceId: SpaceId): void {
      hiddenSpaces.set(spaceId, { worktrees: this.worktrees, changes: this.changes })
      this.clearAll()
    },

    restoreFor(spaceId: SpaceId): boolean {
      const hidden = hiddenSpaces.get(spaceId)
      if (!hidden) return false
      hiddenSpaces.delete(spaceId)
      this.worktrees = hidden.worktrees
      this.changes = hidden.changes
      return true
    },

    remove(id: string): void {
      const removed = this.worktrees.find((w) => w.id === id)
      if (!removed) {
        for (const [spaceId, hidden] of hiddenSpaces) {
          if (!hidden.worktrees.some((w) => w.id === id)) continue
          hidden.worktrees = hidden.worktrees.filter((w) => w.id !== id)
          this.persist(hidden.worktrees, folderPathList(spaceId))
          return
        }
      }
      this.worktrees = this.worktrees.filter((w) => w.id !== id)
      this.persist()

      // If the removed worktree was the active repo, its directory is now gone — fall the active repo
      // back to the owning folder so getGit(), the Git panel and the Explorer never dangle on a
      // deleted path.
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

    clearAll(): void {
      this.worktrees = []
      this.changes = {}
    },

    /**
     * Returns the last-known list when git can't be read. When the worktree is gone, prunes the
     * record so the leave-chat gate never prompts about a deleted worktree.
     */
    async refreshChanges(wt: WorktreeInfo): Promise<WorktreeFileChange[]> {
      try {
        const { files, missing, branch } = await window.api.worktreeChanges(
          wt.id,
          worktreeOwnerFolder(wt)
        )
        if (missing) {
          this.forgetStaleWorktree(wt)
          return this.changes[wt.id] ?? []
        }
        this.changes[wt.id] = files
        const record = this.worktrees.find((w) => w.id === wt.id)
        if (record && branch !== undefined) record.branch = branch
        return files
      } catch (err) {
        if (isWorktreeMissingError(err)) {
          this.forgetStaleWorktree(wt)
          return this.changes[wt.id] ?? []
        }
        console.error('[worktrees] changes refresh failed:', err)
        return this.changes[wt.id] ?? []
      }
    },

    async refreshConversationChanges(convId: string): Promise<WorktreeFileChange[]> {
      const wt = this.forConversation(convId)
      return wt ? this.refreshChanges(wt) : []
    },

    async refreshAllConversationChanges(): Promise<void> {
      const chatIds = new Set(this.worktrees.map((w) => w.conversationId).filter(Boolean))
      await Promise.all(
        [...chatIds].map((convId) => this.refreshConversationChanges(convId as string))
      )
    },

    async applyForConversation(convId: string): Promise<WorktreeApplyResult> {
      const wt = this.forConversation(convId)
      if (!wt) return { ok: true, files: [] }
      const result = await window.api.worktreeApplyToIndex(wt.id, worktreeOwnerFolder(wt))
      if (result.ok && result.kept) {
        void this.refreshChanges(wt)
        void useGitStore().refresh()
      } else if (result.ok) {
        this.forgetConversationWorktree(convId, wt.id)
      }
      return result
    },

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

    /**
     * Forgetting a chat's worktree ends its session, so a background refresh never does it while a
     * turn runs. The Changes card refreshes again when the turn ends.
     */
    forgetStaleWorktree(wt: WorktreeInfo): void {
      if (wt.conversationId && useChatRoutingStore().isTurnRunning(wt.conversationId)) return
      diagEvent(
        'worktrees',
        'dropped a worktree that git does not list and whose folder is gone',
        { worktreeId: wt.id, path: wt.path, branch: wt.branch, conversationId: wt.conversationId },
        'warn'
      )
      this.forget(wt)
    },

    /** Drops a worktree whose folder is gone, and unbinds the chat that worked in it. */
    forget(wt: WorktreeInfo): void {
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

      emitAppEvent('worktree:conversation-unbound', { convId }).catch((err: unknown) =>
        console.warn('[worktrees] could not unbind the chat from its removed worktree', err, {
          convId
        })
      )
      void useGitStore().refresh()
    },

    async hydrate(spaceId: SpaceId | null = shownSpaceId.value): Promise<void> {
      const endHydrateSpan = startStartupSpan('worktrees.hydrate')
      const folderPaths = folderPathList(spaceId)
      if (folderPaths.length === 0) {
        endHydrateSpan({ folders: 0, worktrees: 0 })
        return
      }

      await this.migrateLegacyRecords()
      const reconciled: WorktreeInfo[] = []

      for (const folderPath of folderPaths) {
        // A chat keeps its worktree even if its branch was renamed.
        const chatPaths = (await this.readFolderRecords(folderPath))
          .filter((r) => r.conversationId)
          .map((r) => r.path)
        let live: Array<{ id: string; branch: string; path: string }> | null
        try {
          live = await window.api.worktreeList(folderPath, chatPaths)
        } catch (err) {
          console.error('[worktrees] hydrate: worktreeList failed:', err)
          continue
        }

        // Git can't read this folder (main reported it once). Keep its records as they are rather than
        // dropping them as gone.
        if (!live) continue

        // Read again: a save can land while git lists.
        const persisted = await this.readFolderRecords(folderPath)
        const byPath = new Map(persisted.map((r) => [pathKey(r.path), r]))
        const kept: WorktreeInfo[] = []
        for (const w of live) {
          const meta = byPath.get(pathKey(w.path))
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

        await window.api
          .storeSet(worktreeStoreKey(folderPath), kept.map(toPersisted))
          .catch((err: unknown) => reportPersistFailure('hydrate', err))
        reconciled.push(...kept)
      }

      endHydrateSpan({ folders: folderPaths.length, worktrees: reconciled.length })
      // The user can leave or close the space while git lists, so these may not be the shown ones.
      const hidden = spaceId ? hiddenSpaces.get(spaceId) : undefined
      if (hidden) hidden.worktrees = reconciled
      if (hidden || spaceId !== shownSpaceId.value) return
      this.worktrees = reconciled

      void this.refreshAllConversationChanges()
    },

    async readFolderRecords(folderPath: string): Promise<PersistedWorktreeRecord[]> {
      try {
        return (
          ((await window.api.storeGet(worktreeStoreKey(folderPath))) as
            PersistedWorktreeRecord[] | null) ?? []
        )
      } catch (err) {
        diagEvent(
          'worktrees',
          'failed to read folder worktree records; hydrating with empty list',
          { folderPath, error: serializeError(err) },
          'warn'
        )
        return []
      }
    },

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
          return
        }
        const folders = Object.keys(all)
        if (folders.length === 0) {
          state.cleared = true
          return
        }

        // Folders are independent: probe and split them concurrently rather than serializing two IPC
        // round trips per folder at startup. Each folder settles independently so one failing folder
        // cannot block or re-clobber the others on retry.
        const results = await Promise.allSettled(
          folders.map(async (folderPath) => {
            const probe = await window.api.fsExists(folderPath).catch(() => {
              // Probe failure means we cannot judge existence; keep the legacy entry.
              return null
            })

            // Prune only when main actually probed the disk and found it gone; an outside-workspace refusal
            // means "cannot judge", not "dead".
            if (probe && !probe.exists && !probe.reason) return
            const records = await this.readFolderRecords(folderPath)

            // Skip writing if folder already has non-empty per-folder records, to avoid overwriting newer
            // data with stale legacy data.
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

    persist(list?: WorktreeInfo[], folders?: string[]): void {
      const items = list ?? this.worktrees
      const folderPaths = folders ?? folderPathList()
      if (folderPaths.length === 0) return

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
                reportPersistFailure('persist', err)
              })
          )
        )
      })()
    }
  }
})

/** Git prints forward slashes on Windows; a new worktree's record has backslashes. */
function pathKey(p: string): string {
  return foldPathCase(toPosixPath(p))
}

function folderPathList(spaceId: SpaceId | null = shownSpaceId.value): string[] {
  const folders = useWorkspaceStore().workspaceFor(spaceId)?.folders ?? []
  if (folders.length) return folders.map((f) => f.path)
  const projectPath = useAppStore().projectFor(spaceId)?.path
  return projectPath ? [projectPath] : []
}

export function worktreeOwnerFolder(wt: Pick<WorktreeInfo, 'path'>): string | undefined {
  return ownerFolder(wt.path, folderPathList())
}

interface NormalizedFolder {
  folderPath: string
  normalized: string
  prefix: string
}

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

const lifecycle = useProjectLifecycle()
lifecycle.onSpaceOpen((_project, spaceId) => useWorktreesStore().hydrate(spaceId))
lifecycle.onSpaceLeave((spaceId) => useWorktreesStore().stashFor(spaceId))
lifecycle.onSpaceShow((next) => {
  if (next) useWorktreesStore().restoreFor(next)
})
lifecycle.onSpaceClose((spaceId) => void hiddenSpaces.delete(spaceId))
