// =============================================================================
// WorkstreamWatcher — watches `.kleron/workstreams.json` → `workstreams:changed`.
// =============================================================================
// A clone of KanbanWatcher scoped to the workstream registry. Kept separate from
// WorkstreamService so the service stays Electron-free and unit-testable.
// Re-pointed on project switch (see projectHandlers.ts). Fires on external edits
// too (a teammate's `git pull`), which is the whole point of the git-tracked
// store — the renderer re-reads on the event.
// =============================================================================

import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { broadcast } from './windowBroadcast'
import { KLERON_DIR, WORKSTREAMS_CHANGED_CHANNEL, WORKSTREAMS_FILE } from '../../shared/kanban'

export class WorkstreamWatcher {
  private watcher: FSWatcher | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<() => void>()

  /** Subscribe to the main-process change event that accompanies the IPC broadcast. */
  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Watch the `.kleron/` directory of `projectPath`. Replaces any prior watch. */
  start(projectPath: string): void {
    this.stop()
    const target = path.join(projectPath, KLERON_DIR)
    this.watcher = chokidar.watch(target, {
      ignoreInitial: true,
      // The registry is a single file at `.kleron/workstreams.json`; depth 0
      // covers it (lazy-created, so we watch the dir to catch the first add).
      depth: 0,
      ignored: /(^|[/\\])\.[^/\\]+\.tmp$/
    })
    const onChange = (changedPath: string): void => {
      if (path.basename(changedPath) === WORKSTREAMS_FILE) this.emitDebounced()
    }
    this.watcher.on('add', onChange).on('change', onChange).on('unlink', onChange)
  }

  stop(): void {
    this.watcher?.close()
    this.watcher = null
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }

  private emitDebounced(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      broadcast(WORKSTREAMS_CHANGED_CHANNEL)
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

/** Shared singleton, re-pointed on project switch. */
export const workstreamWatcher = new WorkstreamWatcher()
