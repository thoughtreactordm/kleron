import { defineStore } from 'pinia'
import { computed, watch } from 'vue'
import type {
  ActiveRepo,
  AddFolderResult,
  RemoveFolderResult,
  Workspace,
  WorkspaceFolder
} from '../../../shared/workspace'
import type { SpaceId } from '@shared/spaces'
import { canonicalLocalPath } from '@shared/platform'
import { recordSpace } from '../utils/recordSpace'
import { shownSpaceId, spaceSlots } from '../composables/spaceScope'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

/**
 * Renderer mirror of the main-process workspace registry (WS19-8). The Explorer
 * and, later, the Git panel read the folder list and the PM/active-repo pointers
 * from here rather than the single `currentProject` string.
 *
 * Kept in sync two ways: `workspace:changed` fires whenever a multi-folder
 * mutation lands in main, and the app store refreshes explicitly after it
 * shows a space (space:show does NOT broadcast — see refresh() call sites).
 *
 * Each live space keeps its own mirror (WS35-11). `workspace` and everything
 * derived from it are the shown space's; `workspaceFor(id)` reads any space's.
 */
export const useWorkspaceStore = defineStore('workspace', () => {
  const slots = spaceSlots(() => ({ workspace: null as Workspace | null }))
  const workspace = slots.field('workspace')
  useProjectLifecycle().onSpaceClose((id) => slots.drop(id))

  /** A live space's workspace, shown or not. Null before the space was first shown. */
  function workspaceFor(id: SpaceId | null): Workspace | null {
    return slots.peek(id)?.workspace ?? null
  }

  const folders = computed<WorkspaceFolder[]>(() => workspace.value?.folders ?? [])
  /** ≥2 folders → the Explorer renders collapsible root sections (WS19-11). */
  const isMultiRoot = computed(() => folders.value.length > 1)
  /** Display name: the workspace name, or the sole folder's name when single. */
  const name = computed<string | null>(() => {
    if (!workspace.value) return null
    if (folders.value.length === 1) return folders.value[0].name
    return workspace.value.name
  })
  const pmRootId = computed<string | null>(() => workspace.value?.pmRootId ?? null)
  const activeRepo = computed<ActiveRepo | null>(() => workspace.value?.activeRepo ?? null)

  /** Absolute path git operations target — a folder or the active worktree. */
  const activeRepoPath = computed<string | null>(() => {
    const ws = workspace.value
    if (!ws) return null
    if (ws.activeRepo.kind === 'worktree') return ws.activeRepo.path
    return ws.folders.find((f) => f.id === ws.activeRepo.folderId)?.path ?? null
  })

  /**
   * Every root this window shows: the workspace folders plus the active worktree
   * when one is selected. Mirrors main's `getWorkspaceRoots()` — the file watcher
   * and the git decoration feed both cover this set (WS19-13).
   */
  const roots = computed<string[]>(() => {
    const list = folders.value.map((f) => f.path)
    const ar = workspace.value?.activeRepo
    if (ar?.kind === 'worktree' && !list.includes(ar.path)) list.push(ar.path)
    return list
  })

  /**
   * Roots the Explorer renders. An active worktree appears as an *additional*
   * synthetic root below the folders (never mutating `folders`); switching away
   * drops it. Its id is namespaced on the path so it stays stable and never
   * collides with a folder id.
   */
  const displayRoots = computed<WorkspaceFolder[]>(() => {
    const ar = workspace.value?.activeRepo
    if (ar?.kind !== 'worktree') return folders.value
    return [
      ...folders.value,
      { id: `worktree:${ar.path}`, path: ar.path, name: ar.branch, available: true }
    ]
  })

  /** The workspace folder that owns `absPath` — the longest matching path prefix. */
  function folderForPath(absPath: string): WorkspaceFolder | undefined {
    const target = canonicalLocalPath(absPath)
    let best: WorkspaceFolder | undefined
    let bestLen = -1
    for (const f of folders.value) {
      const p = canonicalLocalPath(f.path)
      const prefix = p.endsWith('/') ? p : p + '/'
      if ((target === p || target.startsWith(prefix)) && p.length > bestLen) {
        best = f
        bestLen = p.length
      }
    }
    return best
  }

  /**
   * Re-read the visible space's workspace from main into the shown space's
   * mirror, or into `spaceId`'s when the caller has just made it visible in
   * main. An answer for the shown space that lands after a switch is dropped:
   * it may be either space's.
   */
  async function refresh(spaceId?: SpaceId): Promise<void> {
    const id = spaceId ?? shownSpaceId.value
    const next = await window.api.workspaceGet()
    if (spaceId !== undefined || shownSpaceId.value === id) slots.for(id).workspace = next
  }

  /** Re-point the active repo (a folder or one of its worktrees) and re-sync. */
  async function setActiveRepo(ar: ActiveRepo): Promise<void> {
    await window.api.workspaceSetActiveRepo(ar)
    await refresh()
  }

  let unsubscribe: (() => void) | null = null

  /** Wire the workspace:changed subscription once (idempotent). */
  function init(): void {
    if (unsubscribe) return
    unsubscribe = window.api.onWorkspaceChanged(() => {
      void refresh()
    })
    void refresh()
  }

  async function addFolder(folderPath: string): Promise<AddFolderResult> {
    const result = await window.api.workspaceAddFolder(folderPath)
    if (result.ok) await refresh()
    return result
  }

  async function removeFolder(folderId: string): Promise<RemoveFolderResult> {
    const result = await window.api.workspaceRemoveFolder(folderId)
    if (result.ok) await refresh()
    return result
  }

  /** Rename a folder's display label. */
  async function renameFolder(folderId: string, name: string): Promise<{ ok: boolean }> {
    const result = await window.api.workspaceRename(folderId, name)
    if (result.ok) await refresh()
    return result
  }

  /** Rename the workspace itself (persists across reboots). */
  async function renameWorkspace(name: string): Promise<{ ok: boolean }> {
    const result = await window.api.workspaceRenameWorkspace(name)
    if (result.ok) await refresh()
    return result
  }

  /** Re-point the PM root (re-scopes board, wiki, chat DB in main) and re-sync. */
  async function setPmRoot(folderId: string): Promise<{ ok: boolean }> {
    const result = await window.api.workspaceSetPmRoot(folderId)
    if (result.ok) await refresh()
    return result
  }

  /** Serialize to a `.kleron-workspace.json` and record it as a space. */
  async function saveAs(filePath: string): Promise<{ ok: boolean }> {
    const result = await window.api.workspaceSaveAs(filePath)
    if (result.ok) {
      await refresh()
      await recordWorkspaceSpace()
    }
    return result
  }

  /**
   * Record the current (saved) workspace in the space registry (WS35-1). Also
   * called by the app store after `openWorkspaceFile` adopts a loaded workspace.
   */
  async function recordWorkspaceSpace(): Promise<void> {
    const ws = workspace.value
    if (!ws?.filePath) return
    await recordSpace({
      kind: 'workspace',
      name: ws.name,
      location: { type: 'local', path: ws.filePath }
    })
  }

  /**
   * Run `cb` when the PM root moves to another folder of the same workspace. A
   * project or workspace open mints a new workspace id and goes through the
   * project lifecycle instead, so it never fires this.
   */
  function onPmRootChange(cb: (next: WorkspaceFolder, prev: WorkspaceFolder) => void): void {
    watch(
      () => [workspace.value?.id, workspace.value?.pmRootId] as const,
      ([id, pmId], [prevId, prevPmId]) => {
        if (!id || id !== prevId || !pmId || !prevPmId || pmId === prevPmId) return
        const next = folders.value.find((f) => f.id === pmId)
        const prev = folders.value.find((f) => f.id === prevPmId)
        if (next && prev) cb(next, prev)
      }
    )
  }

  return {
    workspace,
    workspaceFor,
    folders,
    onPmRootChange,
    isMultiRoot,
    name,
    pmRootId,
    activeRepo,
    activeRepoPath,
    roots,
    displayRoots,
    folderForPath,
    init,
    refresh,
    setActiveRepo,
    addFolder,
    removeFolder,
    renameFolder,
    renameWorkspace,
    setPmRoot,
    saveAs,
    recordWorkspaceSpace
  }
})
