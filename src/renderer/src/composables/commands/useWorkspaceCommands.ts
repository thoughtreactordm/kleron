import { useCommandRegistry } from '../useCommandRegistry'
import { useProjectPicker } from '../useProjectPicker'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { openSettingsAt } from '../openSettingsAt'
import { notifyError } from '@renderer/utils/notifyError'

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
 *
 * The headless helpers report their own failures and never reject, so the
 * palette, the File menu and `@click` bindings may call them without a catch.
 */

/** True (and warns) when no project/workspace is open — callers should bail. */
function noWorkspace(): boolean {
  if (useAppStore().currentProject) return false
  useToast().add({
    title: 'No workspace open',
    color: 'warning',
    icon: 'i-tabler-alert-triangle'
  })
  return true
}

/** Multi-folder workspaces are allowed (WS24-10, `workspaces.enabled`). */
export function workspacesEnabled(): boolean {
  return useSettingsStore().get('workspaces.enabled') !== false
}

/** True (and points at the setting) when multi-folder workspaces are off — callers should bail. */
export function workspacesRefused(): boolean {
  if (workspacesEnabled()) return false
  useToast().add({
    title: 'Multi-folder workspaces are off',
    description: 'Turn on Multi-Folder Workspaces in Settings → General to use workspaces.',
    color: 'warning',
    icon: 'i-tabler-columns-2',
    actions: [
      {
        label: 'Open Settings',
        icon: 'i-tabler-settings',
        onClick: () => openSettingsAt({ query: 'workspaces.enabled' })
      }
    ]
  })
  return true
}

const ADD_REJECTIONS: Record<'duplicate' | 'nested' | 'claimed' | 'disabled', string> = {
  duplicate: 'That folder is already in the workspace.',
  nested: 'That folder overlaps a folder already in the workspace.',
  claimed: 'That folder is open in another Kleron window.',
  disabled: 'Multi-folder workspaces are turned off in Settings → General.'
}

export async function addFolderToWorkspace(): Promise<void> {
  if (workspacesRefused() || noWorkspace()) return
  let result: Awaited<ReturnType<ReturnType<typeof useWorkspaceStore>['addFolder']>>
  try {
    const folderPath = await window.api.openFolder()
    if (!folderPath) return
    result = await useWorkspaceStore().addFolder(folderPath)
  } catch (error) {
    notifyError({ title: "Couldn't add the folder to the workspace", error })
    return
  }
  if (!result.ok) {
    useToast().add({
      title: 'Could not add folder',
      description: ADD_REJECTIONS[result.reason],
      color: 'warning',
      icon: 'i-tabler-folder-x'
    })
  }
}

export async function saveWorkspaceAs(): Promise<void> {
  if (workspacesRefused() || noWorkspace()) return
  let filePath: string | null
  let result: Awaited<ReturnType<ReturnType<typeof useWorkspaceStore>['saveAs']>>
  try {
    filePath = await window.api.workspaceSaveAsDialog()
    if (!filePath) return
    result = await useWorkspaceStore().saveAs(filePath)
  } catch (error) {
    notifyError({ title: "Couldn't save the workspace", error })
    return
  }
  if (result.ok) {
    useToast().add({
      title: 'Workspace saved',
      color: 'success',
      icon: 'i-tabler-device-floppy'
    })
  } else {
    notifyError({
      title: 'Could not save workspace',
      description: `Couldn't write ${filePath}. Check the folder is writable and try again.`
    })
  }
}

export async function openWorkspaceFromDialog(): Promise<void> {
  if (workspacesRefused()) return
  try {
    const filePath = await window.api.workspaceOpenDialog()
    if (filePath) await openWorkspaceAt(filePath)
  } catch (error) {
    notifyError({ title: "Couldn't open the workspace", error })
  }
}

/**
 * Open a workspace file (dialog or a Recent entry) and report the outcome by
 * toast. Resolves true when the workspace opened, even with some folders missing.
 */
export async function openWorkspaceAt(filePath: string): Promise<boolean> {
  if (workspacesRefused()) return false
  const result = await useAppStore().openWorkspaceFile(filePath)
  if (!result.ok) {
    useToast().add({
      title: 'Could not open workspace',
      description: 'None of its folders could be opened.',
      color: 'warning',
      icon: 'i-tabler-folder-x'
    })
    return false
  }
  if (result.unavailable.length > 0) {
    useToast().add({
      title: 'Some folders unavailable',
      description: `${result.unavailable.length} folder(s) are missing or open elsewhere.`,
      color: 'warning',
      icon: 'i-tabler-alert-triangle'
    })
  }
  return true
}

export function useWorkspaceCommands(): void {
  const { registerAction } = useCommandRegistry()

  registerAction('workspace:add-folder', () => void addFolderToWorkspace())
  registerAction('workspace:remove-folder', () => {
    if (!workspacesRefused()) useProjectPicker().openProjectPicker()
  })
  registerAction('workspace:switch-active-repo', () => {
    if (!workspacesRefused()) useProjectPicker().openProjectPicker()
  })
  registerAction('file:saveWorkspaceAs', () => void saveWorkspaceAs())
  registerAction('file:openWorkspace', () => void openWorkspaceFromDialog())
}
