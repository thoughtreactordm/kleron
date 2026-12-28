import { ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { useAppStore } from './app'
import { useWorkspaceStore } from './workspace'
import { emitAppEvent } from '@renderer/utils/appEvents'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { shownSpaceId } from '../composables/spaceScope'
import type { FileStatusEntry, GitFileStatusValue, RootStatus } from '@renderer/types'
import { errorMessage, swallowTransient } from '@shared/errorStrategy'
import type { GitRepoFailure } from '@shared/gitHealth'
import type { GitBranchList } from '@shared/gitGraph'
import { samePath } from '@renderer/utils/samePath'
import { notifyError } from '@renderer/utils/notifyError'

const emptyBranches = (): GitBranchList => ({ local: [], remote: [], heldByWorktree: {} })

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
  const workspaceStore = useWorkspaceStore()

  // Branch + dirty state (from useGitStatus) — active (pinned) repo only.
  const branch = ref<string | null>(null)
  const isDirty = ref(false)
  // True from leaving a space or switching the active repo until the incoming `gitStatus`
  // resolves, so the project navigator fades its content in once rather than snapping in without a
  // branch.
  const branchPending = ref(false)

  /**
   * Decoration state keyed by absolute root path. Git is pinned to one active repo for branch, log
   * and ahead-behind, but every root needs its own colours and ignored dimming. `getFileStatus`
   * and `getDirStatus` find a path's owning root by prefix.
   */
  const statusesByRoot = ref(new Map<string, RootStatus>())

  const stagedFiles = ref<Array<{ path: string; status: string }>>([])
  const unstagedFiles = ref<Array<{ path: string; status: string }>>([])
  const unpushedCount = ref(0)
  const hasUpstream = ref(false)
  const ahead = ref(0)
  const behind = ref(0)
  const branches = ref<GitBranchList>(emptyBranches())
  const commitLog = ref<
    Array<{ hash: string; fullHash: string; message: string; date: string; refs: string }>
  >([])

  /**
   * Why git can't serve the active repo, or null when it can. Set by the `git:status` probe at the
   * start of every `refresh()`; while set, the rest of the git polling is skipped, as a persistent
   * failure under errorStrategy.
   */
  const repoFailure = ref<GitRepoFailure | null>(null)
  // The failure message the user was last told about, so a failure repeated
  // on every poll raises one toast, and a new or returning one raises another.
  let notifiedFailure: string | null = null

  function setRepoFailure(failure: GitRepoFailure | null): void {
    // Unchanged across polls: don't re-trigger the panel's reactivity on every poll.
    const current = repoFailure.value
    if (current?.kind === failure?.kind && current?.message === failure?.message) return
    repoFailure.value = failure
    if (!failure) {
      notifiedFailure = null
      return
    }
    // Stale panel lists would suggest git is still working.
    stagedFiles.value = []
    unstagedFiles.value = []
    commitLog.value = []
    // Not being a repo is a normal state; the Git panel says so quietly.
    if (failure.kind === 'not-a-repo' || notifiedFailure === failure.message) return
    notifiedFailure = failure.message
    notifyError({
      title: "Git can't read this project",
      description:
        failure.kind === 'unsafe-repository'
          ? 'Git refuses it because another user owns the folder. Open the Git panel for the fix.'
          : failure.message,
      icon: 'i-tabler-git-branch',
      actions: [
        {
          label: 'Open Git panel',
          icon: 'i-tabler-git-branch',
          onClick: () => {
            emitAppEvent('layout:open-panel', { panelId: 'git' }).catch((err: unknown) =>
              notifyError({ title: "Couldn't open the Git panel", error: err })
            )
          }
        },
        {
          label: 'Retry',
          icon: 'i-tabler-rotate',
          onClick: () => {
            // A retry that fails the same way should say so again.
            notifiedFailure = null
            repoFailure.value = null
            return refresh()
          }
        }
      ]
    })
  }

  // Bumped in `clearRepoState()`, so an in-flight IPC from the space or repo being left cannot
  // land after the switch and stamp the old branch onto the new project.
  let repoEpoch = 0

  async function refreshPanel(): Promise<void> {
    if (!appStore.currentProject || repoFailure.value) return
    const epoch = repoEpoch
    const spaceId = shownSpaceId.value

    // Transient git polling (errorStrategy bucket 2): on failure keep a safe
    // fallback and do NOT flash the UI — `swallowTransient` documents that the
    // silence is intentional, not an accidental empty catch.
    const [panelStatus, log, branchList] = await Promise.all([
      window.api.gitPanelStatus(),
      window.api.gitLog(20),
      window.api.gitBranches().catch(swallowTransient(emptyBranches(), 'git branches'))
    ])
    if (epoch !== repoEpoch || shownSpaceId.value !== spaceId) return

    const untrackedEntries = (panelStatus.untracked || []).map((p) => ({ path: p, status: '?' }))
    const unstagedEntries = panelStatus.unstaged || []
    const seen = new Set(unstagedEntries.map((e) => e.path))
    const allUnstaged = [...unstagedEntries, ...untrackedEntries.filter((e) => !seen.has(e.path))]
    stagedFiles.value = panelStatus.staged || []
    unstagedFiles.value = allUnstaged
    commitLog.value = log
    unpushedCount.value = panelStatus.unpushed
    hasUpstream.value = panelStatus.hasUpstream
    ahead.value = panelStatus.ahead
    behind.value = panelStatus.behind
    branches.value = branchList
  }

  /**
   * The roots to decorate: every workspace root, folders plus the active worktree, or the sole
   * project when the registry is not yet populated.
   */
  function currentRoots(): string[] {
    const roots = workspaceStore.roots
    if (roots.length) return roots
    return appStore.currentProject ? [appStore.currentProject.path] : []
  }

  /**
   * Pulls the cheap per-root status feed into `statusesByRoot`, driven by root-tagged
   * `git:changed` events via `refresh()` and by workspace folder changes. `only` limits the work
   * to changed roots, since each root costs a full `git status --ignored`, slow in a big repo.
   */
  async function refreshRootStatuses(only?: string[]): Promise<void> {
    const epoch = repoEpoch
    const spaceId = shownSpaceId.value
    const allRoots = currentRoots()
    if (!allRoots.length) return
    const roots = only ? allRoots.filter((r) => only.some((o) => samePath(o, r))) : allRoots

    let byRoot: Record<string, FileStatusEntry[]> = {}
    if (roots.length) {
      try {
        byRoot = await window.api.gitStatusesForRoots(roots)
      } catch {
        // Transient git failure — keep last known colours rather than clearing.
        return
      }
    }
    if (epoch !== repoEpoch || shownSpaceId.value !== spaceId) return

    for (const key of [...statusesByRoot.value.keys()]) {
      if (!allRoots.includes(key)) statusesByRoot.value.delete(key)
    }
    for (const root of roots) {
      applyRootStatus(root, byRoot[root] ?? [])
    }
  }

  /** Diff a freshly-parsed `RootStatus` into the store in place, minimising re-renders. */
  function applyRootStatus(root: string, entries: FileStatusEntry[]): void {
    const built = buildRootStatus(entries)
    const existing = statusesByRoot.value.get(root)
    if (!existing) {
      statusesByRoot.value.set(root, built)
      return
    }

    // Only touch changed keys so a root whose tree is unchanged does not
    // invalidate every Explorer row decoration on each poll.
    for (const key of existing.files.keys()) {
      if (!built.files.has(key)) existing.files.delete(key)
    }
    for (const [key, val] of built.files) {
      if (existing.files.get(key) !== val) existing.files.set(key, val)
    }
    for (const key of existing.dirs.keys()) {
      if (!built.dirs.has(key)) existing.dirs.delete(key)
    }
    for (const [key, val] of built.dirs) {
      if (existing.dirs.get(key) !== val) existing.dirs.set(key, val)
    }
    if (
      existing.ignoredDirs.length !== built.ignoredDirs.length ||
      built.ignoredDirs.some((d, i) => existing.ignoredDirs[i] !== d)
    ) {
      existing.ignoredDirs = built.ignoredDirs
    }
  }

  function isActiveRoot(root: string): boolean {
    // No workspace yet (early boot, or a popout that never loads one): we can't
    // tell, so treat every root as the active repo, which is the safe choice.
    const active = workspaceStore.activeRepoPath
    return !active || samePath(root, active)
  }

  // Requests for the next refresh pass. Every window gets one `git:changed` per root and a pass
  // spawns several git processes, so requests merge and one pass runs at a time. Without this, a
  // pass slower than the event rate (a large repo on macOS) piled git processes up.
  let queuedAll = false
  let queuedActive = false
  const queuedRoots = new Set<string>()
  let draining: Promise<void> | null = null
  let wakeDebounce: (() => void) | null = null

  /**
   * No argument refreshes everything; a `root` refreshes only that root's decorations, plus the
   * active repo's state if the root is active or its refs moved. Never rejects, as no caller
   * catches it. An unreadable repo goes to `repoFailure`; other errors keep last-known state.
   */
  function refresh(change?: { root?: string; refs?: boolean; immediate?: boolean }): Promise<void> {
    if (!change?.root) {
      queuedAll = true
    } else {
      queuedRoots.add(change.root)
      if (change.refs || isActiveRoot(change.root)) queuedActive = true
    }
    const immediate = change?.immediate === true
    if (immediate) wakeDebounce?.()
    draining ??= (async () => {
      try {
        if (!immediate) {
          // The main process emits one event per root in the same tick. Let the
          // rest of the burst arrive so it shares this pass.
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              wakeDebounce = null
              resolve()
            }, 50)
            wakeDebounce = () => {
              clearTimeout(timer)
              wakeDebounce = null
              resolve()
            }
          })
        }
        while (queuedAll || queuedRoots.size) {
          const roots = queuedAll ? undefined : [...queuedRoots]
          const active = queuedAll || queuedActive
          queuedAll = false
          queuedActive = false
          queuedRoots.clear()
          await runRefresh(roots, active)
        }
      } finally {
        draining = null
      }
    })()
    return draining
  }

  async function runRefresh(roots: string[] | undefined, active: boolean): Promise<void> {
    const epoch = repoEpoch
    const spaceId = shownSpaceId.value
    if (!appStore.currentProject) {
      branch.value = null
      isDirty.value = false
      branchPending.value = false
      statusesByRoot.value.clear()
      return
    }

    if (!active) {
      await refreshRootStatuses(roots)
      return
    }

    // Branch/dirty is the active (pinned) repo only; decoration covers every root.
    const [statusResult] = await Promise.allSettled([
      window.api.gitStatus(),
      refreshRootStatuses(roots)
    ])
    if (epoch !== repoEpoch || shownSpaceId.value !== spaceId) return

    // A rejected IPC call itself (not a git failure, which `git:status` returns)
    // is transient: keep last known state.
    if (statusResult.status === 'rejected') {
      branchPending.value = false
      console.debug('[transient] git status:', errorMessage(statusResult.reason))
      return
    }

    const status = statusResult.value
    // Main hasn't resolved the active repo yet: nothing is wrong, just wait.
    if (!status.ok && status.failure.kind === 'no-active-repo') {
      branchPending.value = false
      return
    }
    if (!status.ok) {
      branch.value = null
      isDirty.value = false
      branchPending.value = false
      setRepoFailure(status.failure)
      return
    }
    branch.value = status.branch
    isDirty.value = status.isDirty
    branchPending.value = false
    setRepoFailure(null)

    await refreshPanel().catch(swallowTransient(undefined, 'git panel refresh'))
  }

  function ownerRoot(absolutePath: string): string | null {
    const normalized = absolutePath.replace(/\\/g, '/')
    let bestKey: string | null = null
    let bestLen = -1
    for (const root of statusesByRoot.value.keys()) {
      const r = root.replace(/\\/g, '/')
      const prefix = r.endsWith('/') ? r : r + '/'
      if ((normalized === r || normalized.startsWith(prefix)) && r.length > bestLen) {
        bestKey = root
        bestLen = r.length
      }
    }
    return bestKey
  }

  function isUnderIgnoredDir(relativePath: string, ignoredDirs: string[]): boolean {
    return ignoredDirs.some((dir) => relativePath === dir || relativePath.startsWith(`${dir}/`))
  }

  function getFileStatus(absolutePath: string): GitFileStatusValue | null {
    const root = ownerRoot(absolutePath)
    if (!root) return null
    const status = statusesByRoot.value.get(root)!
    const relative = toRelative(absolutePath, root)
    // An explicit status always wins: git still reports a tracked file inside an
    // ignored tree, and "modified" is more useful to show than "ignored".
    const exact = status.files.get(relative)
    if (exact) return exact
    return isUnderIgnoredDir(relative, status.ignoredDirs) ? 'ignored' : null
  }

  function getDirStatus(absolutePath: string): GitFileStatusValue | null {
    const root = ownerRoot(absolutePath)
    if (!root) return null
    const status = statusesByRoot.value.get(root)!
    const relative = toRelative(absolutePath, root)
    const exact = status.dirs.get(relative)
    if (exact) return exact
    return isUnderIgnoredDir(relative, status.ignoredDirs) ? 'ignored' : null
  }

  function clearRepoState(): void {
    repoEpoch += 1
    queuedAll = false
    queuedActive = false
    queuedRoots.clear()
    branch.value = null
    isDirty.value = false
    statusesByRoot.value.clear()
    stagedFiles.value = []
    unstagedFiles.value = []
    unpushedCount.value = 0
    hasUpstream.value = false
    ahead.value = 0
    behind.value = 0
    branches.value = emptyBranches()
    commitLog.value = []
    repoFailure.value = null
    notifiedFailure = null
  }

  watch(
    () => appStore.currentProject,
    (project) => {
      if (project) {
        void refresh({ immediate: true })
      } else {
        clearRepoState()
        branchPending.value = false
      }
    },
    { immediate: true }
  )

  // A root added or removed after open does not fire `currentProject`, so decorate the new set as
  // soon as the workspace registry reports it. `roots` also folds in the active worktree, so
  // selecting one decorates it too.
  watch(
    () => workspaceStore.roots.join('\n'),
    () => {
      if (appStore.currentProject) void refreshRootStatuses()
    }
  )

  // Re-points on an active-repo switch between repos. Open and close stay owned by the
  // `currentProject` watch. Clears the repo-scoped branch, log and diff first so nothing from the
  // old repo flashes, then reloads against the new one.
  watch(
    () => workspaceStore.activeRepoPath,
    (newPath, oldPath) => {
      if (!oldPath || !newPath || newPath === oldPath) return
      branchPending.value = true
      clearRepoState()
      void refresh({ immediate: true })
    },
    { flush: 'sync' }
  )

  // Branch, diff and log mirror the shown space's active repo, and a hidden space keeps none of
  // it: its git events are dropped in App.vue and showing it reloads. Clearing on leave stops the
  // old space's state flashing in the new one until its refresh lands.
  const lifecycle = useProjectLifecycle()
  lifecycle.onSpaceLeave(() => {
    branchPending.value = true
    clearRepoState()
  })

  return {
    branch,
    isDirty,
    branchPending,
    statusesByRoot,
    stagedFiles,
    unstagedFiles,
    unpushedCount,
    hasUpstream,
    ahead,
    behind,
    branches,
    commitLog,
    repoFailure,
    refresh,
    refreshPanel,
    refreshRootStatuses,
    getFileStatus,
    getDirStatus
  }
})

/**
 * Parses a root's status feed into its decoration maps. Collapsed ignored-directory entries are
 * split out first, since they are directories. Each file's status propagates up to its ancestor
 * dirs, except `ignored`, which would paint a legitimate parent as ignored.
 */
function buildRootStatus(entries: FileStatusEntry[]): RootStatus {
  const ignoredDirs: string[] = []
  const files = new Map<string, GitFileStatusValue>()
  for (const entry of entries) {
    const fp = entry.filepath.replace(/\\/g, '/')
    if (fp.endsWith('/')) {
      ignoredDirs.push(fp.slice(0, -1))
      continue
    }
    files.set(fp, entry.status as GitFileStatusValue)
  }

  const dirs = new Map<string, GitFileStatusValue>()
  for (const [filepath, status] of files) {
    if (status === 'ignored') continue
    const parts = filepath.split('/')
    for (let i = 1; i < parts.length; i++) {
      const dirPath = parts.slice(0, i).join('/')
      const current = dirs.get(dirPath)
      const currentIdx =
        current !== undefined ? STATUS_PRIORITY.indexOf(current) : STATUS_PRIORITY.length
      const entryIdx = STATUS_PRIORITY.indexOf(status)
      if (entryIdx !== -1 && entryIdx < currentIdx) {
        dirs.set(dirPath, status)
      }
    }
  }

  // Longest-first so the prefix scan settles on the most specific match.
  ignoredDirs.sort((a, b) => b.length - a.length)
  return { files, dirs, ignoredDirs }
}

function toRelative(absolutePath: string, projectRoot: string): string {
  const normalized = absolutePath.replace(/\\/g, '/')
  const root = projectRoot.replace(/\\/g, '/')
  const prefix = root.endsWith('/') ? root : root + '/'
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized
}
