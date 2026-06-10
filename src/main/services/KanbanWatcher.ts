// =============================================================================
// KanbanWatcher — watches `<project>/.kleron/` and broadcasts `kanban:changed`.
// =============================================================================
// Kept separate from KanbanService so the service stays Electron-free and unit-
// testable. Re-pointed on project switch (see projectHandlers.ts). Fires on
// external edits too (Obsidian, a teammate's `git pull`), which is the whole
// point of the git-tracked store — the future board panel re-reads on the event.
// =============================================================================

import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { broadcast } from './windowBroadcast'
import { KANBAN_CHANGED_CHANNEL, KLERON_DIR } from '../../shared/kanban'

export class KanbanWatcher {
  private watcher: FSWatcher | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null

  /** Watch the `.kleron/` directory of `projectPath`. Replaces any prior watch. */
  start(projectPath: string): void {
    this.stop()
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
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }

  private emitDebounced(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      broadcast(KANBAN_CHANGED_CHANNEL)
    }, 150)
  }
}

/** Shared singleton, re-pointed on project switch. */
export const kanbanWatcher = new KanbanWatcher()
