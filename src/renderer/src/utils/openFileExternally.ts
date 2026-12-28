import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { notifyError } from './notifyError'

/**
 * Open a file in the external editor (or the OS default app). Reports its own
 * failure and never rejects, so handlers may `void` it.
 */
export async function openFileExternally(filePath: string, errorTitle: string): Promise<void> {
  try {
    const result = await window.api.editorOpenExternal(filePath)
    if (!result.ok) throw new Error(result.error ?? 'The external editor did not start.')
  } catch (error) {
    notifyError({
      title: errorTitle,
      error,
      actions: [
        {
          label: 'Open settings',
          icon: 'i-tabler-settings',
          onClick: () => openSettingsAt({ query: 'editor.externalCommand' })
        }
      ]
    })
  }
}
