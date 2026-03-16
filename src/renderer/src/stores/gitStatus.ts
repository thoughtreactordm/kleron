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
  const fileStatuses = ref(new Map<string, GitFileStatus>())

  async function refresh(): Promise<void> {
    try {
      const statuses = await window.api.gitFileStatuses()
      const incoming = new Map(
        statuses.map((s) => {
          const fp = s.filepath.replace(/\\/g, '/')
          return [fp, { filepath: fp, status: s.status as GitFileStatusValue }] as const
        })
      )
      // Remove stale keys
      for (const key of fileStatuses.value.keys()) {
        if (!incoming.has(key)) fileStatuses.value.delete(key)
      }
      // Add / update changed keys
      for (const [key, val] of incoming) {
        const existing = fileStatuses.value.get(key)
        if (!existing || existing.status !== val.status) {
          fileStatuses.value.set(key, val)
        }
      }
    } catch {
      fileStatuses.value.clear()
    }
  }

  function getFileStatus(absolutePath: string, projectRoot: string): GitFileStatusValue | null {
    const rel = toRelative(absolutePath, projectRoot)
    return fileStatuses.value.get(rel)?.status ?? null
  }

  function getDirStatus(absolutePath: string, projectRoot: string): GitFileStatusValue | null {
    const relDir = toRelative(absolutePath, projectRoot) + '/'
    let best: GitFileStatusValue | null = null
    let bestIdx = STATUS_PRIORITY.length

    for (const [filepath, entry] of fileStatuses.value) {
      if (filepath.startsWith(relDir)) {
        const idx = STATUS_PRIORITY.indexOf(entry.status)
        if (idx !== -1 && idx < bestIdx) {
          bestIdx = idx
          best = entry.status
        }
      }
    }
    return best
  }

  return { fileStatuses, refresh, getFileStatus, getDirStatus }
})

function toRelative(absolutePath: string, projectRoot: string): string {
  const normalized = absolutePath.replace(/\\/g, '/')
  const root = projectRoot.replace(/\\/g, '/')
  const prefix = root.endsWith('/') ? root : root + '/'
  if (normalized.startsWith(prefix)) {
    return normalized.slice(prefix.length)
  }
  return normalized
}
