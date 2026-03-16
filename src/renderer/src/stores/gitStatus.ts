import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { GitFileStatus, GitFileStatusValue } from '@renderer/types'

// Priority order: lower index = higher priority
const STATUS_PRIORITY: GitFileStatusValue[] = [
  'new',
  'staged',
  'staged_modified',
  'modified',
  'untracked',
  'ignored'
]

export const useGitStatusStore = defineStore('gitStatus', () => {
  // Keyed by normalized relative filepath (forward slashes)
  const fileStatuses = ref(new Map<string, GitFileStatus>())
  // Keyed by normalized relative dir path — pre-computed to avoid ITERATE tracking
  const dirStatuses = ref(new Map<string, GitFileStatusValue>())

  async function refresh(): Promise<void> {
    try {
      const statuses = await window.api.gitFileStatuses()

      // Build incoming file map
      const incoming = new Map<string, GitFileStatus>(
        statuses.map((s) => {
          const fp = s.filepath.replace(/\\/g, '/')
          return [fp, { filepath: fp, status: s.status as GitFileStatusValue }] as const
        })
      )

      // Build incoming dir map: for each file, propagate status up to all ancestor dirs
      const incomingDirs = new Map<string, GitFileStatusValue>()
      for (const [filepath, entry] of incoming) {
        const parts = filepath.split('/')
        for (let i = 1; i < parts.length; i++) {
          const dirPath = parts.slice(0, i).join('/')
          const current = incomingDirs.get(dirPath)
          const currentIdx = current !== undefined ? STATUS_PRIORITY.indexOf(current) : STATUS_PRIORITY.length
          const entryIdx = STATUS_PRIORITY.indexOf(entry.status)
          if (entryIdx !== -1 && entryIdx < currentIdx) {
            incomingDirs.set(dirPath, entry.status)
          }
        }
      }

      // Update fileStatuses in-place — only touch changed keys to minimise re-renders
      for (const key of fileStatuses.value.keys()) {
        if (!incoming.has(key)) fileStatuses.value.delete(key)
      }
      for (const [key, val] of incoming) {
        const existing = fileStatuses.value.get(key)
        if (!existing || existing.status !== val.status) {
          fileStatuses.value.set(key, val)
        }
      }

      // Update dirStatuses in-place — same strategy
      for (const key of dirStatuses.value.keys()) {
        if (!incomingDirs.has(key)) dirStatuses.value.delete(key)
      }
      for (const [key, val] of incomingDirs) {
        if (dirStatuses.value.get(key) !== val) {
          dirStatuses.value.set(key, val)
        }
      }
    } catch {
      // Keep last known state on error — transient git failures (lock contention
      // etc.) should not cause a visible flash by clearing all colors.
    }
  }

  function getFileStatus(absolutePath: string, projectRoot: string): GitFileStatusValue | null {
    return fileStatuses.value.get(toRelative(absolutePath, projectRoot))?.status ?? null
  }

  function getDirStatus(absolutePath: string, projectRoot: string): GitFileStatusValue | null {
    return dirStatuses.value.get(toRelative(absolutePath, projectRoot)) ?? null
  }

  return { fileStatuses, refresh, getFileStatus, getDirStatus }
})

function toRelative(absolutePath: string, projectRoot: string): string {
  const normalized = absolutePath.replace(/\\/g, '/')
  const root = projectRoot.replace(/\\/g, '/')
  const prefix = root.endsWith('/') ? root : root + '/'
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized
}
