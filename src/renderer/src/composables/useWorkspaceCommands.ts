import { useCommandRegistry } from './useCommandRegistry'
import { useProjectPicker } from './useProjectPicker'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useAppStore } from '@renderer/stores/app'

/**
 * Workspace command palette + File-menu wiring (WS19-16).
 *
 * The three folder-management ops (add / remove / switch active repo) and the
 * two workspace-file ops (save-as / open) are exposed as headless helpers so the
 * command palette and the TopMenu File menu drive the same code. Feedback is via
 * toast because both entry points dismiss before the op resolves.
 *
 * Remove-folder and switch-active-repo have no headless flow of their own —
 * choosing *which* folder is a per-row decision — so they open the Project
 * Picker, where those actions live on each folder row.
 */

/** True (and warns) when no project/workspace is open — callers should bail. */
function noWorkspace(): boolean {
  if (useAppStore().currentProject) return false
  useToast().add({
    title: 'No workspace open',
    color: 'warning',
    icon: 'i-lucide-alert-triangle'
  })
  return true
}

const ADD_REJECTIONS: Record<'duplicate' | 'nested' | 'claimed', string> = {
  duplicate: 'That folder is already in the workspace.',
  nested: 'That folder overlaps a folder already in the workspace.',
  claimed: 'That folder is open in another Kleron window.'
}

export async function addFolderToWorkspace(): Promise<void> {
  if (noWorkspace()) return
  const folderPath = await window.api.openFolder()
  if (!folderPath) return
  const result = await useWorkspaceStore().addFolder(folderPath)
  if (!result.ok) {
    useToast().add({
      title: 'Could not add folder',
      description: ADD_REJECTIONS[result.reason],
      color: 'warning',
      icon: 'i-lucide-folder-x'
    })
  }
}

export async function saveWorkspaceAs(): Promise<void> {
  if (noWorkspace()) return
  const filePath = await window.api.workspaceSaveAsDialog()
  if (!filePath) return
  const result = await useWorkspaceStore().saveAs(filePath)
  useToast().add(
    result.ok
      ? { title: 'Workspace saved', color: 'success', icon: 'i-lucide-save' }
      : { title: 'Could not save workspace', color: 'error', icon: 'i-lucide-alert-circle' }
  )
}

export async function openWorkspaceFromDialog(): Promise<void> {
  const filePath = await window.api.workspaceOpenDialog()
  if (!filePath) return
  const result = await useAppStore().openWorkspaceFile(filePath)
  if (!result.ok) {
    useToast().add({
      title: 'Could not open workspace',
      description: 'None of its folders could be opened.',
      color: 'warning',
      icon: 'i-lucide-folder-x'
    })
    return
  }
  if (result.unavailable.length > 0) {
    useToast().add({
      title: 'Some folders unavailable',
      description: `${result.unavailable.length} folder(s) are missing or open elsewhere.`,
      color: 'warning',
      icon: 'i-lucide-triangle-alert'
    })
  }
}

export function useWorkspaceCommands(): void {
  const { registerAction } = useCommandRegistry()

  registerAction('workspace:add-folder', () => void addFolderToWorkspace())
  registerAction('workspace:remove-folder', () => useProjectPicker().openProjectPicker())
  registerAction('workspace:switch-active-repo', () => useProjectPicker().openProjectPicker())
  registerAction('file:saveWorkspaceAs', () => void saveWorkspaceAs())
  registerAction('file:openWorkspace', () => void openWorkspaceFromDialog())
}
