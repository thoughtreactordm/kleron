import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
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

  async function refresh(): Promise<void> {
    workspace.value = await window.api.workspaceGet()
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

  return {
    workspace,
    folders,
    isMultiRoot,
    name,
    pmRootId,
    activeRepo,
    init,
    refresh,
    addFolder,
    removeFolder
  }
})
