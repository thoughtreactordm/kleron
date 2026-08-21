import { ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { useAppStore } from './app'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import type { GitFileStatus, GitFileStatusValue } from '@renderer/types'
import { swallowTransient } from '@shared/errorStrategy'

// Priority order: lower index = higher priority
const STATUS_PRIORITY: GitFileStatusValue[] = [
  'new',
  'staged',
  'staged_modified',
  'modified',
  'untracked',
  'ignored'
]

export const useGitStore = defineStore('git', () => {
  const appStore = useAppStore()

  // Branch + dirty state (from useGitStatus)
  const branch = ref<string | null>(null)
  const isDirty = ref(false)

  // File status state (from gitStatus store)
  const fileStatuses = ref(new Map<string, GitFileStatus>())
  const dirStatuses = ref(new Map<string, GitFileStatusValue>())

  // Panel-level state
  const stagedFiles = ref<Array<{ path: string; status: string }>>([])
  const unstagedFiles = ref<Array<{ path: string; status: string }>>([])
  const unpushedCount = ref(0)
  const hasUpstream = ref(false)
  const ahead = ref(0)
  const behind = ref(0)
  const branches = ref<{ local: string[]; remote: string[] }>({ local: [], remote: [] })
  const commitLog = ref<
    Array<{ hash: string; fullHash: string; message: string; date: string; refs: string }>
  >([])

  async function refreshPanel(): Promise<void> {
    if (!appStore.currentProject) return

    // Transient git polling (errorStrategy bucket 2): on failure keep a safe
    // fallback and do NOT flash the UI — `swallowTransient` documents that the
    // silence is intentional, not an accidental empty catch.
    const [fileStatus, log, count, upstream, ab, branchList] = await Promise.all([
      window.api.gitFileStatus(),
      window.api.gitLog(20),
      window.api.gitUnpushedCount().catch(swallowTransient(0, 'git unpushed count')),
      window.api.gitHasUpstream().catch(swallowTransient(false, 'git has-upstream')),
      window.api
        .gitAheadBehind()
        .catch(swallowTransient({ ahead: 0, behind: 0 }, 'git ahead/behind')),
      window.api.gitBranches().catch(swallowTransient({ local: [], remote: [] }, 'git branches'))
    ])

    const untrackedEntries = (fileStatus.untracked || []).map((p) => ({ path: p, status: '?' }))
    const unstagedEntries = fileStatus.unstaged || []
    const seen = new Set(unstagedEntries.map((e) => e.path))
    const allUnstaged = [...unstagedEntries, ...untrackedEntries.filter((e) => !seen.has(e.path))]
    stagedFiles.value = fileStatus.staged || []
    unstagedFiles.value = allUnstaged
    commitLog.value = log
    unpushedCount.value = count
    hasUpstream.value = upstream
    ahead.value = ab.ahead
    behind.value = ab.behind
    branches.value = branchList
  }

  async function refresh(): Promise<void> {
    if (!appStore.currentProject) {
      branch.value = null
      isDirty.value = false
      fileStatuses.value.clear()
      dirStatuses.value.clear()
      return
    }

    // Fetch both in parallel — batch update to avoid intermediate renders
    const [statusResult, fileStatusesResult] = await Promise.allSettled([
      window.api.gitStatus(),
      window.api.gitFileStatuses()
    ])

    if (statusResult.status === 'fulfilled') {
      branch.value = statusResult.value.branch
      isDirty.value = statusResult.value.isDirty
    }
    // On error keep last known branch/dirty state (transient git failures shouldn't flash)

    if (fileStatusesResult.status === 'fulfilled') {
      const statuses = fileStatusesResult.value

      // Build incoming file map
      const incoming = new Map<string, GitFileStatus>(
        statuses.map((s) => {
          const fp = s.filepath.replace(/\\/g, '/')
          return [fp, { filepath: fp, status: s.status as GitFileStatusValue }] as const
        })
      )

      // Build incoming dir map: propagate status up to all ancestor dirs
      const incomingDirs = new Map<string, GitFileStatusValue>()
      for (const [filepath, entry] of incoming) {
        const parts = filepath.split('/')
        for (let i = 1; i < parts.length; i++) {
          const dirPath = parts.slice(0, i).join('/')
          const current = incomingDirs.get(dirPath)
          const currentIdx =
            current !== undefined ? STATUS_PRIORITY.indexOf(current) : STATUS_PRIORITY.length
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
    }
    // On error keep last known file colors — transient failures shouldn't clear the tree

    await refreshPanel()
  }

  function getFileStatus(absolutePath: string, projectRoot: string): GitFileStatusValue | null {
    return fileStatuses.value.get(toRelative(absolutePath, projectRoot))?.status ?? null
  }

  function getDirStatus(absolutePath: string, projectRoot: string): GitFileStatusValue | null {
    return dirStatuses.value.get(toRelative(absolutePath, projectRoot)) ?? null
  }

  /** Reset all repo-derived state to the cold-start (no-project) baseline. */
  function clearRepoState(): void {
    branch.value = null
    isDirty.value = false
    fileStatuses.value.clear()
    dirStatuses.value.clear()
    stagedFiles.value = []
    unstagedFiles.value = []
    unpushedCount.value = 0
    hasUpstream.value = false
    ahead.value = 0
    behind.value = 0
    branches.value = { local: [], remote: [] }
    commitLog.value = []
  }

  // Watch project changes — refresh on open, clear on close
  watch(
    () => appStore.currentProject,
    (project) => {
      if (project) {
        refresh()
      } else {
        clearRepoState()
      }
    },
    { immediate: true }
  )

  // PROJECT-SCOPED: every field mirrors the active repo. The watcher above already
  // reloads when `currentProject` flips to B, but that leaves A's branch, diff and
  // commit log on screen until B's async refresh lands. Registering an explicit
  // close clears them the moment teardown runs, so nothing from A flashes in B.
  const lifecycle = useProjectLifecycle()
  lifecycle.onProjectClose(() => {
    clearRepoState()
  })

  return {
    branch,
    isDirty,
    fileStatuses,
    stagedFiles,
    unstagedFiles,
    unpushedCount,
    hasUpstream,
    ahead,
    behind,
    branches,
    commitLog,
    refresh,
    refreshPanel,
    getFileStatus,
    getDirStatus
  }
})

function toRelative(absolutePath: string, projectRoot: string): string {
  const normalized = absolutePath.replace(/\\/g, '/')
  const root = projectRoot.replace(/\\/g, '/')
  const prefix = root.endsWith('/') ? root : root + '/'
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized
}
