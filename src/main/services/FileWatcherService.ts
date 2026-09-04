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
  /** The workspace root the change belongs to (WS19-10 multi-root). */
  root: string
}

/**
 * Per-root watch state. Each workspace root gets its own file + `.git` watchers
 * and its own debounce bookkeeping so events from one folder never coalesce with
 * another's — the payloads are root-tagged (WS19-10). The 5-second git poll is
 * the one thing kept shared across roots (see `gitPollTimer`).
 */
interface RootWatch {
  root: string
  watcher: FSWatcher | null
  gitWatcher: FSWatcher | null
  fsPendingDirs: Set<string>
  fsDebounceTimer: ReturnType<typeof setTimeout> | null
  gitDebounceTimer: ReturnType<typeof setTimeout> | null
  // Coalesced flags for this root's next debounced git:changed emission.
  pendingRefs: boolean
  pendingStatus: boolean
}

export class FileWatcherService {
  // One entry per watched root, keyed by root path. Adding or removing a folder
  // touches a single entry rather than tearing every watcher down.
  private roots = new Map<string, RootWatch>()
  // Deliberately ONE poll timer for the whole service, not one per root — it just
  // fans a synthetic tick out to every entry. N timers would be pure waste.
  private gitPollTimer: ReturnType<typeof setInterval> | null = null

  /**
   * Reconcile the watched set to exactly `roots`. New roots start watching;
   * dropped roots stop; unchanged roots keep their existing watchers untouched,
   * so a folder add/remove never restarts the others.
   */
  start(roots: string[]): void {
    const desired = new Set(roots)
    for (const [root, entry] of this.roots) {
      if (!desired.has(root)) {
        this.stopRoot(entry)
        this.roots.delete(root)
      }
    }
    for (const root of desired) {
      if (!this.roots.has(root)) this.startRoot(root)
    }
    if (this.roots.size > 0) this.startGitPolling()
    else this.stopGitPolling()
  }

  stop(): void {
    for (const entry of this.roots.values()) this.stopRoot(entry)
    this.roots.clear()
    this.stopGitPolling()
  }

  private startRoot(root: string): void {
    const entry: RootWatch = {
      root,
      watcher: null,
      gitWatcher: null,
      fsPendingDirs: new Set(),
      fsDebounceTimer: null,
      gitDebounceTimer: null,
      pendingRefs: false,
      pendingStatus: false
    }
    this.roots.set(root, entry)
    this.startFileWatcher(entry)
    this.startGitWatcher(entry)
  }

  private stopRoot(entry: RootWatch): void {
    entry.watcher?.close()
    entry.watcher = null
    entry.gitWatcher?.close()
    entry.gitWatcher = null
    if (entry.fsDebounceTimer) {
      clearTimeout(entry.fsDebounceTimer)
      entry.fsDebounceTimer = null
    }
    if (entry.gitDebounceTimer) {
      clearTimeout(entry.gitDebounceTimer)
      entry.gitDebounceTimer = null
    }
    entry.fsPendingDirs.clear()
    entry.pendingRefs = false
    entry.pendingStatus = false
  }

  private startFileWatcher(entry: RootWatch): void {
    // Route through the shared ignore predicate rather than a private regex list.
    // The old hardcoded array had `dist`/`build`/`out` but not `release`/`*.asar`,
    // so the walker descended into `release/` and the readdir that discovered a
    // vendored `default_app.asar` stat'd it — pinning the archive for the process
    // lifetime and making the watched project's own electron-builder run fail with
    // EBUSY. ALWAYS_IGNORED is a strict superset, so this can no longer drift.
    // chokidar hands the function absolute paths (we watch an absolute path), which
    // is exactly what `ignores` expects. The predicate is per-root (WS19-10).
    const projectIgnore = createProjectIgnore(entry.root)
    entry.watcher = chokidar.watch(entry.root, {
      ignored: (candidate: string) => projectIgnore.ignores(candidate),
      ignoreInitial: true,
      persistent: true,
      awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 },
      depth: undefined
    })

    entry.watcher.on('all', (_event, filePath) => {
      entry.fsPendingDirs.add(path.dirname(filePath))
      if (entry.fsDebounceTimer) clearTimeout(entry.fsDebounceTimer)
      entry.fsDebounceTimer = setTimeout(() => {
        for (const dir of entry.fsPendingDirs) {
          broadcast('fs:changed', { dir, root: entry.root })
        }
        entry.fsPendingDirs.clear()
        entry.fsDebounceTimer = null
        // Working-tree edits change git status, never the commit graph.
        this.emitGitChanged(entry, { status: true })
      }, 150)
    })

    entry.watcher.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EPERM') return
      console.error('[FileWatcherService] File watcher error:', err)
    })
  }

  private startGitWatcher(entry: RootWatch): void {
    const gitDir = path.join(entry.root, '.git')

    entry.gitWatcher = chokidar.watch(gitDir, {
      ignoreInitial: true,
      persistent: true,
      depth: 3,
      awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 25 }
    })

    entry.gitWatcher.on('all', (_event, filePath) => {
      const relative = path.relative(entry.root, filePath).replace(/\\/g, '/')
      if (!GIT_RELEVANT_PATTERN.test(relative)) return
      // HEAD/refs moves invalidate the graph; index/MERGE_HEAD/etc. are
      // status-only. A commit moves HEAD, so refs implies status too.
      this.emitGitChanged(entry, { refs: GIT_REFS_PATTERN.test(relative), status: true })
    })

    entry.gitWatcher.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EPERM') return
      console.error('[FileWatcherService] Git watcher error:', err)
    })
  }

  private startGitPolling(): void {
    if (this.gitPollTimer) return
    // Safety net for any event the watchers miss. One timer fans a tick out to
    // every root; refetches are guarded by a log-signature diff in the renderer,
    // so an unchanged graph never re-renders.
    this.gitPollTimer = setInterval(() => {
      for (const entry of this.roots.values()) {
        this.emitGitChanged(entry, { refs: true, status: true })
      }
    }, 5_000)
  }

  private stopGitPolling(): void {
    if (this.gitPollTimer) {
      clearInterval(this.gitPollTimer)
      this.gitPollTimer = null
    }
  }

  private emitGitChanged(entry: RootWatch, flags: { refs?: boolean; status?: boolean }): void {
    if (flags.refs) entry.pendingRefs = true
    if (flags.status) entry.pendingStatus = true
    if (entry.gitDebounceTimer) clearTimeout(entry.gitDebounceTimer)
    entry.gitDebounceTimer = setTimeout(() => {
      entry.gitDebounceTimer = null
      const payload: GitChangedPayload = {
        refs: entry.pendingRefs,
        status: entry.pendingStatus,
        root: entry.root
      }
      entry.pendingRefs = false
      entry.pendingStatus = false
      broadcast('git:changed', payload)
    }, 150)
  }
}
