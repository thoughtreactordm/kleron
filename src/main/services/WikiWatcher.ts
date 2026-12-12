import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { WIKI_CHANGED_CHANNEL, WIKI_DIR } from '../../shared/wiki'
import type { WikiService } from './WikiService'
import { broadcast } from './windowBroadcast'
import { spacesWithPmRoot } from './projectState'

type PendingFileAction = 'index' | 'remove'
type WikiIndexService = Pick<
  WikiService,
  'getIndex' | 'indexFile' | 'invalidate' | 'reindexCards' | 'removeFile'
>

interface WikiFsWatcher {
  on(event: 'add' | 'change' | 'unlink', listener: (filePath: string) => void): WikiFsWatcher
  close(): Promise<void>
}

interface WikiWatcherDependencies {
  /** Bound to the root this watcher is started on. */
  service: WikiIndexService
  /** Defaults to a `wiki:changed` broadcast tagged with the root's spaces. */
  notifyChanged: () => void
  /** The same root's board changes (its KanbanWatcher). */
  subscribeKanbanChanged: (listener: () => void) => () => void
  watch: (target: string) => WikiFsWatcher
  debounceMs: number
}

type RequiredDependencies = 'service' | 'subscribeKanbanChanged'

/**
 * Keeps WikiService's in-memory index for one PM root synchronized with
 * external vault edits. One instance per watched root (pmWatchers.ts, WS35-10).
 */
export class WikiWatcher {
  private readonly service: WikiIndexService
  private readonly notifyChanged: () => void
  private readonly subscribeKanbanChanged: (listener: () => void) => () => void
  private readonly watch: (target: string) => WikiFsWatcher
  private readonly debounceMs: number

  private watcher: WikiFsWatcher | null = null
  private unsubscribeKanban: (() => void) | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private readonly pendingFiles = new Map<string, PendingFileAction>()
  private cardsDirty = false
  private active = false
  private root: string | null = null

  constructor(
    dependencies: Pick<WikiWatcherDependencies, RequiredDependencies> &
      Partial<Omit<WikiWatcherDependencies, RequiredDependencies>>
  ) {
    this.service = dependencies.service
    this.notifyChanged =
      dependencies.notifyChanged ??
      (() => {
        if (this.root) broadcast(WIKI_CHANGED_CHANNEL, spacesWithPmRoot(this.root))
      })
    this.subscribeKanbanChanged = dependencies.subscribeKanbanChanged
    this.watch =
      dependencies.watch ??
      ((target) =>
        chokidar
          .watch(target, {
            ignoreInitial: true,
            ignored: /(^|[/\\])\.[^/\\]+\.tmp$/
          })
          .on('error', (err) =>
            console.warn('[wiki:watch] watcher error', { target }, err)
          ) as FSWatcher)
    this.debounceMs = dependencies.debounceMs ?? 150
  }

  /** Watch `projectPath`'s vault and replace any prior watch. */
  start(projectPath: string): void {
    this.stop()
    this.active = true
    this.root = projectPath
    this.service.invalidate()
    // Warm the index; a read that fails here is retried by the next one.
    this.service.getIndex().catch((err: unknown) => {
      console.warn('[wiki:index] could not build the link index', { root: projectPath }, err)
    })

    this.unsubscribeKanban = this.subscribeKanbanChanged(() => {
      this.cardsDirty = true
      this.scheduleFlush()
    })

    const target = path.join(projectPath, WIKI_DIR)
    this.watcher = this.watch(target)
    this.watcher
      .on('add', (filePath) => this.queueFile(filePath, 'index'))
      .on('change', (filePath) => this.queueFile(filePath, 'index'))
      .on('unlink', (filePath) => this.queueFile(filePath, 'remove'))
  }

  stop(): void {
    void this.watcher?.close()
    this.watcher = null
    this.unsubscribeKanban?.()
    this.unsubscribeKanban = null
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = null
    this.pendingFiles.clear()
    this.cardsDirty = false
    if (this.active) this.service.invalidate()
    this.active = false
    this.root = null
  }

  private queueFile(filePath: string, action: PendingFileAction): void {
    if (!this.active) return
    if (!filePath.toLowerCase().endsWith('.md')) return
    this.pendingFiles.set(path.resolve(filePath), action)
    this.scheduleFlush()
  }

  private scheduleFlush(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => this.flush(), this.debounceMs)
  }

  private flush(): void {
    this.debounceTimer = null
    const files = [...this.pendingFiles]
    const reindexCards = this.cardsDirty
    this.pendingFiles.clear()
    this.cardsDirty = false
    if (files.length === 0 && !reindexCards) return
    void this.reindex(files, reindexCards)
  }

  /** Bring the index up to date with the queued files, then tell the windows. Never rejects. */
  private async reindex(
    files: [string, PendingFileAction][],
    reindexCards: boolean
  ): Promise<void> {
    try {
      for (const [filePath, action] of files) {
        if (action === 'remove') this.service.removeFile(filePath)
        else await this.service.indexFile(filePath)
      }
      if (reindexCards) await this.service.reindexCards()
    } catch (err) {
      // The index is dropped, so the next read rebuilds it from disk.
      console.warn('[wiki:index] could not update the link index', { root: this.root }, err)
      this.service.invalidate()
    }
    // Stopped or moved to another root while reading: this change isn't news any more.
    if (this.active) this.notifyChanged()
  }
}
