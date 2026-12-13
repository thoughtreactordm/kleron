import type { Project } from '@renderer/types'
import { pathBasename } from '@shared/platform'
import { notifyError } from '@renderer/utils/notifyError'

// wraps Electron openFolder IPC for use in components. A dialog that fails to
// open is reported here and reads as a cancel, so callers never see it reject.
export function useDialog(): { openFolder: () => Promise<Project | null> } {
  const openFolder = async (): Promise<Project | null> => {
    let path: string | null | undefined
    try {
      path = await window.api.openFolder()
    } catch (error) {
      notifyError({ title: "Couldn't show the folder picker", error })
      return null
    }
    if (!path) return null
    return { path, name: pathBasename(path) }
  }

  return { openFolder }
}
