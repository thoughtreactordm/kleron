// widgetDevWatchers — debounced chokidar watchers for linked dev `dist/` dirs.
import path from 'path'
import { recordDiagnostic } from '../../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import chokidar, { type FSWatcher } from 'chokidar'

interface WatchedEntry {
  dir: string
  watcher: FSWatcher
  timer: ReturnType<typeof setTimeout> | null
}

const DEFAULT_DEBOUNCE_MS = 250

export class WidgetDevWatchers {
  private entries = new Map<string, WatchedEntry>()
  private readonly errors = createRepeatCollapser(60_000)

  constructor(private readonly debounceMs = DEFAULT_DEBOUNCE_MS) {}

  sync(
    targets: ReadonlyArray<{ id: string; dir: string }>,
    onRebuild: (widgetId: string) => void
  ): void {
    const desired = new Map(targets.map((t) => [t.id, t.dir]))

    for (const [id, entry] of this.entries) {
      if (desired.get(id) !== entry.dir) {
        this.stopEntry(id, entry)
      }
    }

    for (const [id, dir] of desired) {
      if (this.entries.has(id)) continue
      try {
        const watcher = chokidar.watch(dir, {
          ignoreInitial: true,
          persistent: false
        })
        const entry: WatchedEntry = { dir, watcher, timer: null }
        const schedule = (): void => {
          if (entry.timer) clearTimeout(entry.timer)
          entry.timer = setTimeout(() => {
            entry.timer = null
            onRebuild(id)
          }, this.debounceMs)
        }
        watcher.on('add', schedule)
        watcher.on('change', schedule)
        watcher.on('unlink', schedule)
        watcher.on('error', (err) => {
          const { report, repeats } = this.errors(id, Date.now())
          if (!report) return
          recordDiagnostic({
            level: 'warn',
            tag: 'widgets',
            msg: 'dev folder watcher error',
            data: { widgetId: id, ...(repeats ? { repeats } : {}), error: serializeError(err) }
          })
        })
        this.entries.set(id, entry)
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'widgets',
          msg: 'failed to watch dev widget folder',
          data: { widgetId: id, folder: path.basename(dir), error: serializeError(err) }
        })
      }
    }
  }

  stop(id: string): void {
    const entry = this.entries.get(id)
    if (entry) this.stopEntry(id, entry)
  }

  disposeAll(): void {
    for (const [id, entry] of [...this.entries]) {
      this.stopEntry(id, entry)
    }
  }

  watchedIds(): string[] {
    return [...this.entries.keys()]
  }

  private stopEntry(id: string, entry: WatchedEntry): void {
    this.entries.delete(id)
    if (entry.timer) {
      clearTimeout(entry.timer)
      entry.timer = null
    }
    void entry.watcher.close().catch((err: unknown) => {
      recordDiagnostic({
        level: 'warn',
        tag: 'widgets',
        msg: 'error closing dev widget watcher',
        data: { widgetId: id, error: serializeError(err) }
      })
    })
  }
}

export const widgetDevWatchers = new WidgetDevWatchers()
