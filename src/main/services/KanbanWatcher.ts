// Kept separate from KanbanService so the service stays Electron-free and unit-testable. One
// instance per PM root; events are tagged with the spaces that own it. Also fires on external
// edits (Obsidian, a teammate's git pull).

import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { broadcast } from './windowBroadcast'
import { spacesWithPmRoot } from './projectState'
import { detectAndHealGitWipe, mirrorDirFor } from './BoardBackupService'
import {
  KANBAN_CHANGED_CHANNEL,
  KLERON_DIR,
  WORKSTREAMS_CHANGED_CHANNEL
} from '../../shared/kanban'

export class KanbanWatcher {
  private watcher: FSWatcher | null = null
  private root: string | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private sawUnlink = false
  private generation = 0
  private readonly listeners = new Set<() => void>()

  /** `broadcast: false` for a main-only watch (Familiar's board events on another project). */
  constructor(private readonly opts: { broadcast?: boolean } = {}) {}

  /** Subscribe to the main-process change event that accompanies the IPC broadcast. */
  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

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
    const onUnlink = (): void => {
      this.sawUnlink = true
      this.emitDebounced()
    }
    this.watcher
      .on('add', onChange)
      .on('change', onChange)
      .on('unlink', onUnlink)
      .on('error', (err) =>
        console.warn('[kanban:watch] watcher error', { root: projectPath }, err)
      )
  }

  stop(): void {
    this.generation++
    this.sawUnlink = false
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
      const root = this.root
      if (!root) return
      const shouldHeal = this.sawUnlink && mirrorDirFor(root) !== null
      this.sawUnlink = false
      if (!shouldHeal) {
        this.deliverChange(root, false)
        return
      }
      const gen = this.generation
      void this.healAndDeliver(root, gen)
    }, 150)
  }

  private async healAndDeliver(root: string, gen: number): Promise<void> {
    // Heal from the git-immune mirror before notifying the renderer, so a git checkout or pull
    // that deleted excluded board files never flashes 'Initialize Board' or loses cards and
    // workstreams.
    const healed = await detectAndHealGitWipe(root).catch(() => null)
    if (this.generation !== gen || this.root !== root) return
    this.deliverChange(root, Boolean(healed?.restoredWorkstreams))
  }

  private deliverChange(root: string, restoredWorkstreams: boolean): void {
    if (this.opts.broadcast !== false) {
      const spaces = spacesWithPmRoot(root)
      broadcast(KANBAN_CHANGED_CHANNEL, spaces)
      if (restoredWorkstreams) {
        broadcast(WORKSTREAMS_CHANGED_CHANNEL, spaces)
      }
    }
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // One consumer must not prevent the remaining change listeners.
      }
    }
  }
}
