// =============================================================================
// widgetDevWatchers — debounced chokidar watchers for linked dev `dist/` dirs.
// =============================================================================
// Active only while `widgets.devMode` is enabled and at least one `folder` dev
// link is registered (WS55-4). Every watcher is closed cleanly on unlink, when
// devMode is toggled off, or on app quit.
// =============================================================================

import chokidar, { type FSWatcher } from 'chokidar'

interface WatchedEntry {
  dir: string
  watcher: FSWatcher
  timer: ReturnType<typeof setTimeout> | null
}

const DEFAULT_DEBOUNCE_MS = 250

export class WidgetDevWatchers {
  private entries = new Map<string, WatchedEntry>()

  constructor(private readonly debounceMs = DEFAULT_DEBOUNCE_MS) {}

  /**
   * Reconcile active watchers against the desired list of `(id, dir)` folder
   * links. Unchanged entries stay running; removed or moved entries are closed
   * cleanly; new entries start watching.
   */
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
          console.warn('[widgets] dev folder watcher error', { widgetId: id, dir }, err)
        })
        this.entries.set(id, entry)
      } catch (err) {
        console.warn('[widgets] failed to watch dev widget folder', { widgetId: id, dir }, err)
      }
    }
  }

  /** Stop watching a single widget id. */
  stop(id: string): void {
    const entry = this.entries.get(id)
    if (entry) this.stopEntry(id, entry)
  }

  /** Stop all active watchers and clear pending debounce timers. */
  disposeAll(): void {
    for (const [id, entry] of [...this.entries]) {
      this.stopEntry(id, entry)
    }
  }

  /** Currently watched widget ids (for diagnostics and tests). */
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
      console.warn('[widgets] error closing dev widget watcher', { widgetId: id }, err)
    })
  }
}

export const widgetDevWatchers = new WidgetDevWatchers()
