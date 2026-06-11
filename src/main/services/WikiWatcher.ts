import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { WIKI_CHANGED_CHANNEL, WIKI_DIR } from '../../shared/wiki'
import { kanbanWatcher } from './KanbanWatcher'
import { wikiService, type WikiService } from './WikiService'
import { broadcast } from './windowBroadcast'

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
  service: WikiIndexService
  notifyChanged: () => void
  subscribeKanbanChanged: (listener: () => void) => () => void
  watch: (target: string) => WikiFsWatcher
  debounceMs: number
}

/** Keeps WikiService's in-memory index synchronized with external vault edits. */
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

  constructor(dependencies: Partial<WikiWatcherDependencies> = {}) {
    this.service = dependencies.service ?? wikiService
    this.notifyChanged = dependencies.notifyChanged ?? (() => broadcast(WIKI_CHANGED_CHANNEL))
    this.subscribeKanbanChanged =
      dependencies.subscribeKanbanChanged ?? ((listener) => kanbanWatcher.onChanged(listener))
    this.watch =
      dependencies.watch ??
      ((target) =>
        chokidar.watch(target, {
          ignoreInitial: true,
          ignored: /(^|[/\\])\.[^/\\]+\.tmp$/
        }) as FSWatcher)
    this.debounceMs = dependencies.debounceMs ?? 150
  }

  /** Watch the active project's vault and replace any prior watch. */
  start(projectPath: string): void {
    this.stop()
    this.active = true
    this.service.invalidate()
    this.service.getIndex()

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

    for (const [filePath, action] of files) {
      if (action === 'remove') this.service.removeFile(filePath)
      else this.service.indexFile(filePath)
    }
    if (reindexCards) this.service.reindexCards()
    if (files.length > 0 || reindexCards) this.notifyChanged()
  }
}

/** Shared singleton, re-pointed on project switch. */
export const wikiWatcher = new WikiWatcher()
