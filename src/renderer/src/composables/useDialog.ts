import type { Project } from '@renderer/types'
import { basename } from 'path-browserify'

// wraps Electron openFolder IPC for use in components
export function useDialog(): { openFolder: () => Promise<Project | null> } {
  const openFolder = async (): Promise<Project | null> => {
    const path = await window.api.openFolder()
    if (!path) return null
    return { path, name: basename(path) }
  }

  return { openFolder }
}
