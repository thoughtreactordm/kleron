import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { broadcast } from './windowBroadcast'
import { createProjectIgnore } from '../util/projectIgnore'

// `.git/index` is deliberately NOT matched. The renderer's gitStore.refresh runs
// `git status` on every git:changed, and `git status` rewrites the index stat-
// cache for racy-clean entries — which would re-fire this watcher and refresh
// again, an unbounded loop that froze the app on save (save → fs:changed → status
// refresh → index rewrite → git:changed → refresh → …). Working-tree/index status
// is already delivered by the fs watcher (emitGitChanged({status:true})), and
// stage/unstage/commit actions refresh the panel themselves (useGitActions.ts),
// so dropping index here costs no real signal.
const GIT_RELEVANT_PATTERN = /^\.git[\\/](HEAD|FETCH_HEAD|MERGE_HEAD|REBASE_HEAD|refs[\\/])/
// Commit-graph–affecting changes: branch tip moves (HEAD) and any ref update
// (local/remote branches, tags). MERGE_HEAD/etc. change working-tree status but
// not the set or ordering of commits, so they are status-only.
const GIT_REFS_PATTERN = /^\.git[\\/](HEAD|refs[\\/])/

/** What a `git:changed` event invalidates. */
export interface GitChangedPayload {
  /** The commit graph (set/order of commits or ref pointers) changed. */
  refs: boolean
  /** Working-tree / index status changed. */
  status: boolean
}

export class FileWatcherService {
  private watcher: FSWatcher | null = null
  private gitWatcher: FSWatcher | null = null
  private gitPollTimer: ReturnType<typeof setInterval> | null = null

  private fsPendingDirs = new Set<string>()
  private fsDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private gitDebounceTimer: ReturnType<typeof setTimeout> | null = null

  // Coalesced flags for the next debounced git:changed emission.
  private pendingRefs = false
  private pendingStatus = false

  start(projectPath: string): void {
    this.stop()
    this.startFileWatcher(projectPath)
    this.startGitWatcher(projectPath)
    this.startGitPolling()
  }

  stop(): void {
    this.watcher?.close()
    this.watcher = null
    this.gitWatcher?.close()
    this.gitWatcher = null
    if (this.gitPollTimer) {
      clearInterval(this.gitPollTimer)
      this.gitPollTimer = null
    }
    if (this.fsDebounceTimer) {
      clearTimeout(this.fsDebounceTimer)
      this.fsDebounceTimer = null
    }
    if (this.gitDebounceTimer) {
      clearTimeout(this.gitDebounceTimer)
      this.gitDebounceTimer = null
    }
    this.fsPendingDirs.clear()
    this.pendingRefs = false
    this.pendingStatus = false
  }

  private startFileWatcher(projectPath: string): void {
    // Route through the shared ignore predicate rather than a private regex list.
    // The old hardcoded array had `dist`/`build`/`out` but not `release`/`*.asar`,
    // so the walker descended into `release/` and the readdir that discovered a
    // vendored `default_app.asar` stat'd it — pinning the archive for the process
    // lifetime and making the watched project's own electron-builder run fail with
    // EBUSY. ALWAYS_IGNORED is a strict superset, so this can no longer drift.
    // chokidar hands the function absolute paths (we watch an absolute path), which
    // is exactly what `ignores` expects.
    const projectIgnore = createProjectIgnore(projectPath)
    this.watcher = chokidar.watch(projectPath, {
      ignored: (candidate: string) => projectIgnore.ignores(candidate),
      ignoreInitial: true,
      persistent: true,
      awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 },
      depth: undefined
    })

    this.watcher.on('all', (_event, filePath) => {
      this.fsPendingDirs.add(path.dirname(filePath))
      if (this.fsDebounceTimer) clearTimeout(this.fsDebounceTimer)
      this.fsDebounceTimer = setTimeout(() => {
        for (const dir of this.fsPendingDirs) {
          broadcast('fs:changed', { dir })
        }
        this.fsPendingDirs.clear()
        this.fsDebounceTimer = null
        // Working-tree edits change git status, never the commit graph.
        this.emitGitChanged({ status: true })
      }, 150)
    })

    this.watcher.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EPERM') return
      console.error('[FileWatcherService] File watcher error:', err)
    })
  }

  private startGitWatcher(projectPath: string): void {
    const gitDir = path.join(projectPath, '.git')

    this.gitWatcher = chokidar.watch(gitDir, {
      ignoreInitial: true,
      persistent: true,
      depth: 3,
      awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 25 }
    })

    this.gitWatcher.on('all', (_event, filePath) => {
      const relative = path.relative(projectPath, filePath).replace(/\\/g, '/')
      if (!GIT_RELEVANT_PATTERN.test(relative)) return
      // HEAD/refs moves invalidate the graph; index/MERGE_HEAD/etc. are
      // status-only. A commit moves HEAD, so refs implies status too.
      this.emitGitChanged({ refs: GIT_REFS_PATTERN.test(relative), status: true })
    })

    this.gitWatcher.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EPERM') return
      console.error('[FileWatcherService] Git watcher error:', err)
    })
  }

  private startGitPolling(): void {
    // Safety net for any event the watchers miss. Refetches are guarded by a
    // log-signature diff in the renderer, so an unchanged graph never re-renders.
    this.gitPollTimer = setInterval(() => {
      this.emitGitChanged({ refs: true, status: true })
    }, 5_000)
  }

  private emitGitChanged(flags: { refs?: boolean; status?: boolean }): void {
    if (flags.refs) this.pendingRefs = true
    if (flags.status) this.pendingStatus = true
    if (this.gitDebounceTimer) clearTimeout(this.gitDebounceTimer)
    this.gitDebounceTimer = setTimeout(() => {
      this.gitDebounceTimer = null
      const payload: GitChangedPayload = { refs: this.pendingRefs, status: this.pendingStatus }
      this.pendingRefs = false
      this.pendingStatus = false
      broadcast('git:changed', payload)
    }, 150)
  }
}
