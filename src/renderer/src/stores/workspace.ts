import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type {
  ActiveRepo,
  AddFolderResult,
  RemoveFolderResult,
  Workspace,
  WorkspaceFolder
} from '../../../shared/workspace'

/**
 * Renderer mirror of the main-process workspace registry (WS19-8). The Explorer
 * and, later, the Git panel read the folder list and the PM/active-repo pointers
 * from here rather than the single `currentProject` string.
 *
 * Kept in sync two ways: `workspace:changed` fires whenever a multi-folder
 * mutation lands in main, and callers refresh explicitly after opening/closing a
 * project (project:setPath does NOT broadcast — see refresh() call sites).
 */
export const useWorkspaceStore = defineStore('workspace', () => {
  const workspace = ref<Workspace | null>(null)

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
    const target = absPath.replace(/\\/g, '/')
    let best: WorkspaceFolder | undefined
    let bestLen = -1
    for (const f of folders.value) {
      const p = f.path.replace(/\\/g, '/')
      const prefix = p.endsWith('/') ? p : p + '/'
      if ((target === p || target.startsWith(prefix)) && p.length > bestLen) {
        best = f
        bestLen = p.length
      }
    }
    return best
  }

  async function refresh(): Promise<void> {
    workspace.value = await window.api.workspaceGet()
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

  /** Serialize to a `.kleron-workspace.json` and record it in Recent. */
  async function saveAs(filePath: string): Promise<{ ok: boolean }> {
    const result = await window.api.workspaceSaveAs(filePath)
    if (result.ok) {
      await refresh()
      await recordRecentWorkspace()
    }
    return result
  }

  /**
   * Push the current (saved) workspace to the `recentWorkspaces` store key. Also
   * called by the app store after `openWorkspaceFile` adopts a loaded workspace.
   */
  async function recordRecentWorkspace(): Promise<void> {
    const ws = workspace.value
    if (!ws?.filePath) return
    const raw = await window.api.storeGet('recentWorkspaces')
    const list = Array.isArray(raw) ? raw : []
    const updated = [
      { path: ws.filePath, name: ws.name, lastOpened: new Date().toISOString() },
      ...list.filter((r) => r && typeof r.path === 'string' && r.path !== ws.filePath)
    ].slice(0, 10)
    await window.api.storeSet('recentWorkspaces', updated)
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
    recordRecentWorkspace
  }
})
