// =============================================================================
// LoopWatcher — watches `<project>/.kleron/loops/` → `loop:changed`.
// =============================================================================
// Kept separate from LoopGraphService so the service stays Electron-free and
// unit-testable. Re-pointed on project switch (see projectHandlers.ts). Fires
// on external edits too (a teammate's `git pull`, hand-authored JSON), which is
// the whole point of the git-tracked store — the future Ouro panel re-reads on
// the event.
// =============================================================================

import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { broadcast } from '../windowBroadcast'
import { LOOP_CHANGED_CHANNEL, LOOP_GRAPH_EXT, LOOP_GRAPHS_DIR } from '../../../shared/loop'

interface LoopFsWatcher {
  on(event: 'add' | 'change' | 'unlink', listener: (filePath: string) => void): LoopFsWatcher
  close(): Promise<void>
}

interface LoopWatcherDependencies {
  notifyChanged: () => void
  watch: (target: string) => LoopFsWatcher
  debounceMs: number
}

export class LoopWatcher {
  private readonly notifyChanged: () => void
  private readonly watch: (target: string) => LoopFsWatcher
  private readonly debounceMs: number

  private watcher: LoopFsWatcher | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<() => void>()

  constructor(dependencies: Partial<LoopWatcherDependencies> = {}) {
    this.notifyChanged = dependencies.notifyChanged ?? (() => broadcast(LOOP_CHANGED_CHANNEL))
    this.watch =
      dependencies.watch ??
      ((target) =>
        chokidar.watch(target, {
          ignoreInitial: true,
          // `.kleron/loops/` is flat (`*.ouro.json`); depth 0 covers the dir
          // itself so the first create of a missing folder still fires `add`.
          depth: 0,
          ignored: /(^|[/\\])\.[^/\\]+\.tmp$/
        }) as FSWatcher)
    this.debounceMs = dependencies.debounceMs ?? 150
  }

  /** Subscribe to the main-process change event that accompanies the IPC broadcast. */
  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Watch the `.kleron/loops/` directory of `projectPath`. Replaces any prior watch. */
  start(projectPath: string): void {
    this.stop()
    const target = path.join(projectPath, LOOP_GRAPHS_DIR)
    this.watcher = this.watch(target)
    const onChange = (changedPath: string): void => {
      if (!changedPath.endsWith(LOOP_GRAPH_EXT)) return
      this.emitDebounced()
    }
    this.watcher.on('add', onChange).on('change', onChange).on('unlink', onChange)
  }

  stop(): void {
    void this.watcher?.close()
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
      this.notifyChanged()
      for (const listener of this.listeners) {
        try {
          listener()
        } catch {
          // One consumer must not prevent the remaining change listeners.
        }
      }
    }, this.debounceMs)
  }
}

/** Shared singleton, re-pointed on project switch. */
export const loopWatcher = new LoopWatcher()
