import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import type { BrowserWindow } from 'electron'

const GIT_RELEVANT_PATTERN = /^\.git[\\/](HEAD|index|FETCH_HEAD|MERGE_HEAD|REBASE_HEAD|refs[\\/])/

export class FileWatcherService {
  private watcher: FSWatcher | null = null
  private gitWatcher: FSWatcher | null = null
  private gitPollTimer: ReturnType<typeof setInterval> | null = null
  private getWindow: () => BrowserWindow | null

  private fsPendingDirs = new Set<string>()
  private fsDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private gitDebounceTimer: ReturnType<typeof setTimeout> | null = null

  constructor(getWindow: () => BrowserWindow | null) {
    this.getWindow = getWindow
  }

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
  }

  private startFileWatcher(projectPath: string): void {
    this.watcher = chokidar.watch(projectPath, {
      ignored: [
        /(^|[/\\])\.git([/\\]|$)/,
        /(^|[/\\])node_modules([/\\]|$)/,
        /(^|[/\\])\.cache([/\\]|$)/,
        /(^|[/\\])\.vite([/\\]|$)/,
        /(^|[/\\])\.next([/\\]|$)/,
        /(^|[/\\])\.nuxt([/\\]|$)/,
        /(^|[/\\])__pycache__([/\\]|$)/,
        /(^|[/\\])dist([/\\]|$)/,
        /(^|[/\\])build([/\\]|$)/,
        /(^|[/\\])out([/\\]|$)/
      ],
      ignoreInitial: true,
      persistent: true,
      awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 },
      depth: undefined
    })

    this.watcher.on('all', (_event, filePath) => {
      const win = this.getWindow()
      if (!win || win.isDestroyed()) return

      this.fsPendingDirs.add(path.dirname(filePath))
      if (this.fsDebounceTimer) clearTimeout(this.fsDebounceTimer)
      this.fsDebounceTimer = setTimeout(() => {
        const win = this.getWindow()
        if (!win || win.isDestroyed()) return
        for (const dir of this.fsPendingDirs) {
          win.webContents.send('fs:changed', { dir })
        }
        this.fsPendingDirs.clear()
        this.fsDebounceTimer = null
        this.emitGitChanged()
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
      this.emitGitChanged()
    })

    this.gitWatcher.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EPERM') return
      console.error('[FileWatcherService] Git watcher error:', err)
    })
  }

  private startGitPolling(): void {
    this.gitPollTimer = setInterval(() => {
      this.emitGitChanged()
    }, 5_000)
  }

  private emitGitChanged(): void {
    if (this.gitDebounceTimer) clearTimeout(this.gitDebounceTimer)
    this.gitDebounceTimer = setTimeout(() => {
      this.gitDebounceTimer = null
      const win = this.getWindow()
      if (win && !win.isDestroyed()) {
        win.webContents.send('git:changed')
      }
    }, 150)
  }
}
