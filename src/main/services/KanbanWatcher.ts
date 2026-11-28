// =============================================================================
// KanbanWatcher — watches `<project>/.kleron/` and broadcasts `kanban:changed`.
// =============================================================================
// Kept separate from KanbanService so the service stays Electron-free and unit-
// testable. One instance per watched PM root: every live space's board is
// watched (pmWatchers.ts, WS35-10), and each event is tagged with the spaces
// whose PM root it is. Fires on
// external edits too (Obsidian, a teammate's `git pull`), which is the whole
// point of the git-tracked store — the future board panel re-reads on the event.
// =============================================================================

import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { broadcast } from './windowBroadcast'
import { spacesWithPmRoot } from './projectState'
import { KANBAN_CHANGED_CHANNEL, KLERON_DIR } from '../../shared/kanban'

export class KanbanWatcher {
  private watcher: FSWatcher | null = null
  private root: string | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<() => void>()

  /** `broadcast: false` for a main-only watch (Familiar's board events on another project). */
  constructor(private readonly opts: { broadcast?: boolean } = {}) {}

  /** Subscribe to the main-process change event that accompanies the IPC broadcast. */
  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Watch the `.kleron/` directory of `projectPath`. Replaces any prior watch. */
  start(projectPath: string): void {
    this.stop()
    this.root = projectPath
    const target = path.join(projectPath, KLERON_DIR)
    this.watcher = chokidar.watch(target, {
      ignoreInitial: true,
      // `.kleron/` is small; depth 2 covers board.json + board/<card>.md and
      // ignores nothing meaningful. Atomic-write temp files are dot-prefixed.
      depth: 2,
      ignored: /(^|[/\\])\.[^/\\]+\.tmp$/
    })
    const onChange = (): void => this.emitDebounced()
    this.watcher.on('add', onChange).on('change', onChange).on('unlink', onChange)
  }

  stop(): void {
    this.watcher?.close()
    this.watcher = null
    this.root = null
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }

  private emitDebounced(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      if (this.opts.broadcast !== false && this.root) {
        broadcast(KANBAN_CHANGED_CHANNEL, spacesWithPmRoot(this.root))
      }
      for (const listener of this.listeners) {
        try {
          listener()
        } catch {
          // One consumer must not prevent the remaining change listeners.
        }
      }
    }, 150)
  }
}
