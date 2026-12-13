import { canonicalLocalPath, isMac } from '@shared/platform'
import fs from 'fs'
import path from 'path'
import chokidar from 'chokidar'
import { broadcast } from './windowBroadcast'
import { createProjectIgnore } from '../util/projectIgnore'
import { getVisibleSpaceId, spacesOwningRoot } from './projectState'
import type { SpaceId } from '../../shared/spaces'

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

// macOS watches each tree with one native recursive fs.watch (FSEvents) instead
// of chokidar. chokidar v4+ has no FSEvents backend, so on macOS it holds a
// kqueue descriptor open for every watched file and directory. A mature
// multi-folder workspace reached 11k descriptors that way (`.git` to depth 3
// alone takes in every loose object). That starved node-pty, which then closed
// each new PTY at once, so every shell read EOF and exited 0 with no prompt;
// git spawns failed too. Linux keeps chokidar: inotify watches cost no
// descriptors.
const USE_NATIVE_RECURSIVE_WATCH = isMac()

const GIT_POLL_INTERVAL_MS = 30_000

/** Stands in for the changed entry when FSEvents does not name it. */
const UNKNOWN_CHILD = '.unknown-change'

interface TreeWatcher {
  close(): unknown
}

interface WatchTreeOptions {
  ignored?: (absPath: string) => boolean
  depth?: number
  stabilityThreshold: number
  pollInterval: number
}

/** Watch `dir` recursively, reporting each changed absolute path. */
function watchTree(
  dir: string,
  opts: WatchTreeOptions,
  onChange: (absPath: string) => void,
  onError: (err: Error) => void
): TreeWatcher | null {
  if (!USE_NATIVE_RECURSIVE_WATCH) {
    const watcher = chokidar.watch(dir, {
      ignored: opts.ignored,
      ignoreInitial: true,
      persistent: true,
      depth: opts.depth,
      awaitWriteFinish: {
        stabilityThreshold: opts.stabilityThreshold,
        pollInterval: opts.pollInterval
      }
    })
    watcher.on('all', (_event, filePath) => onChange(filePath))
    watcher.on('error', (err) => onError(err as Error))
    return watcher
  }

  // FSEvents reports deep paths directly rather than walking to them, so the
  // ignore predicate filters events instead of pruning the walk. No depth limit
  // is needed: one stream covers the tree at no per-file cost. The callers'
  // 150ms debounce stands in for chokidar's awaitWriteFinish.
  try {
    const watcher = fs.watch(dir, { recursive: true, persistent: true }, (_event, filename) => {
      if (!filename) {
        // FSEvents can coalesce to an event with no filename. Report a
        // placeholder child of `dir`: callers take `path.dirname` of what they
        // get, and passing `dir` itself refreshed the folder above the tree.
        onChange(path.join(dir, UNKNOWN_CHILD))
        return
      }
      const absPath = path.join(dir, filename.toString())
      if (opts.ignored?.(absPath)) return
      onChange(absPath)
    })
    watcher.on('error', onError)
    return watcher
  } catch (err) {
    // fs.watch throws synchronously for a missing dir (e.g. a root with no .git).
    onError(err as Error)
    return null
  }
}

/** What a `git:changed` event invalidates. */
export interface GitChangedPayload {
  /** The commit graph (set/order of commits or ref pointers) changed. */
  refs: boolean
  /** Working-tree / index status changed. */
  status: boolean
  /** The workspace root the change belongs to (WS19-10 multi-root). */
  root: string
  /** The live spaces that own `root` (WS35-10). */
  spaceIds: SpaceId[]
}

/**
 * Per-root watch state. Each workspace root gets its own file + `.git` watchers
 * and its own debounce bookkeeping so events from one folder never coalesce with
 * another's — the payloads are root-tagged (WS19-10). The backup git poll is
 * the one thing kept shared across roots (see `gitPollTimer`).
 */
interface RootWatch {
  root: string
  watcher: TreeWatcher | null
  gitWatcher: TreeWatcher | null
  fsPendingDirs: Set<string>
  fsDebounceTimer: ReturnType<typeof setTimeout> | null
  gitDebounceTimer: ReturnType<typeof setTimeout> | null
  // Coalesced flags for this root's next debounced git:changed emission.
  pendingRefs: boolean
  pendingStatus: boolean
  /** A poll tick skipped this root (app unfocused or space not visible): catch up later. */
  pollMissed: boolean
}

export interface FileWatcherOptions {
  /**
   * Whether a Kleron window has focus. The backup git poll only ticks while
   * one does (WS48-5): nobody reads a git panel behind another app, and each
   * tick costs every window a `git status` per root. Defaults to always.
   */
  appFocused?: () => boolean
}

function logWatcherError(kind: 'File' | 'Git', err: Error): void {
  const code = (err as NodeJS.ErrnoException).code
  if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EPERM') return
  console.error(`[FileWatcherService] ${kind} watcher error:`, err)
}

export class FileWatcherService {
  // One entry per watched root, keyed by root path. Adding or removing a folder
  // touches a single entry rather than tearing every watcher down.
  private roots = new Map<string, RootWatch>()
  // Deliberately ONE poll timer for the whole service, not one per root — it just
  // fans a synthetic tick out to every entry. N timers would be pure waste.
  private gitPollTimer: ReturnType<typeof setInterval> | null = null
  private readonly appFocused: () => boolean

  constructor(opts: FileWatcherOptions = {}) {
    this.appFocused = opts.appFocused ?? (() => true)
  }

  /**
   * Reconcile the watched set to exactly `roots`, which is every live space's
   * roots (`getLiveRoots()`, WS35-10), never the visible space's alone. New
   * roots start watching, dropped roots stop, and unchanged roots keep their
   * watchers, so opening a space or adding a folder never restarts the others.
   */
  start(roots: string[]): void {
    const desired = new Map<string, string>()
    for (const root of roots) {
      const key = canonicalLocalPath(root)
      if (!desired.has(key)) desired.set(key, root)
    }
    for (const [key, entry] of this.roots) {
      if (!desired.has(key)) {
        this.stopRoot(entry)
        this.roots.delete(key)
      }
    }
    for (const [key, root] of desired) {
      if (!this.roots.has(key)) this.startRoot(key, root)
    }
    if (this.roots.size > 0) this.startGitPolling()
    else this.stopGitPolling()
  }

  stop(): void {
    for (const entry of this.roots.values()) this.stopRoot(entry)
    this.roots.clear()
    this.stopGitPolling()
  }

  private startRoot(key: string, root: string): void {
    const entry: RootWatch = {
      root,
      watcher: null,
      gitWatcher: null,
      fsPendingDirs: new Set(),
      fsDebounceTimer: null,
      gitDebounceTimer: null,
      pendingRefs: false,
      pendingStatus: false,
      pollMissed: false
    }
    this.roots.set(key, entry)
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
    entry.pollMissed = false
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
    entry.watcher = watchTree(
      entry.root,
      {
        ignored: (candidate: string) => projectIgnore.ignores(candidate),
        stabilityThreshold: 100,
        pollInterval: 50
      },
      (filePath) => {
        entry.fsPendingDirs.add(path.dirname(filePath))
        if (entry.fsDebounceTimer) clearTimeout(entry.fsDebounceTimer)
        entry.fsDebounceTimer = setTimeout(() => {
          // One message per debounce window: an agent's write burst across a
          // hundred folders is one IPC send, not a hundred (WS48-5).
          const { spaceIds } = spacesOwningRoot(entry.root)
          broadcast('fs:changed', { dirs: [...entry.fsPendingDirs], root: entry.root, spaceIds })
          entry.fsPendingDirs.clear()
          entry.fsDebounceTimer = null
          // Working-tree edits change git status, never the commit graph.
          this.emitGitChanged(entry, { status: true })
        }, 150)
      },
      (err) => logWatcherError('File', err)
    )
  }

  private startGitWatcher(entry: RootWatch): void {
    const gitDir = path.join(entry.root, '.git')

    entry.gitWatcher = watchTree(
      gitDir,
      { depth: 3, stabilityThreshold: 50, pollInterval: 25 },
      (filePath) => {
        const relative = path.relative(entry.root, filePath).replace(/\\/g, '/')
        if (!GIT_RELEVANT_PATTERN.test(relative)) return
        // HEAD/refs moves invalidate the graph; index/MERGE_HEAD/etc. are
        // status-only. A commit moves HEAD, so refs implies status too.
        this.emitGitChanged(entry, { refs: GIT_REFS_PATTERN.test(relative), status: true })
      },
      (err) => logWatcherError('Git', err)
    )
  }

  private startGitPolling(): void {
    if (this.gitPollTimer) return
    // Safety net for any event the watchers miss, such as a commit in a worktree,
    // whose `.git` is a file the git watcher cannot watch. One timer fans a tick
    // out to every root. Each tick makes every window run `git status` per root
    // plus the git panel's commands, which is heavy in a multi-folder workspace
    // of large repos. So the interval is long: the watchers carry live updates.
    // A tick only reaches the visible space's roots while a Kleron window has
    // focus; every root it skips is caught up by `catchUpGitPoll` when the app
    // regains focus or the space is shown (WS48-5).
    this.gitPollTimer = setInterval(() => {
      for (const entry of this.roots.values()) {
        if (this.pollWanted(entry)) this.emitGitChanged(entry, { refs: true, status: true })
        else entry.pollMissed = true
      }
    }, GIT_POLL_INTERVAL_MS)
  }

  private pollWanted(entry: RootWatch): boolean {
    if (!this.appFocused()) return false
    const visible = getVisibleSpaceId()
    return visible !== null && spacesOwningRoot(entry.root).spaceIds.includes(visible)
  }

  /**
   * Run the poll ticks that were skipped for roots now wanted: call it when a
   * Kleron window gains focus or a space is shown.
   */
  catchUpGitPoll(): void {
    for (const entry of this.roots.values()) {
      if (!entry.pollMissed || !this.pollWanted(entry)) continue
      entry.pollMissed = false
      this.emitGitChanged(entry, { refs: true, status: true })
    }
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
        root: entry.root,
        spaceIds: spacesOwningRoot(entry.root).spaceIds
      }
      entry.pendingRefs = false
      entry.pendingStatus = false
      broadcast('git:changed', payload)
    }, 150)
  }
}
