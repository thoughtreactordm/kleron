import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOOP_GRAPH_EXT, LOOP_GRAPHS_DIR } from '../../../shared/loop'

vi.mock('../windowBroadcast', () => ({ broadcast: vi.fn() }))

import { LoopWatcher } from './LoopWatcher'

type WatchEvent = 'add' | 'change' | 'unlink'

class FakeWatcher {
  private readonly listeners = new Map<WatchEvent, (filePath: string) => void>()
  readonly close = vi.fn(async () => {})

  on(event: WatchEvent, listener: (filePath: string) => void): this {
    this.listeners.set(event, listener)
    return this
  }

  emit(event: WatchEvent, filePath: string): void {
    this.listeners.get(event)?.(filePath)
  }
}

describe('LoopWatcher', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('emits on external .ouro.json edits after debounce', () => {
    const fsWatcher = new FakeWatcher()
    const notifyChanged = vi.fn()
    const watch = vi.fn(() => fsWatcher)
    const watcher = new LoopWatcher({ notifyChanged, watch, debounceMs: 150 })
    const projectPath = path.resolve('/tmp/loop-watcher-project')
    const graphPath = path.join(projectPath, LOOP_GRAPHS_DIR, `fix-until-green${LOOP_GRAPH_EXT}`)

    watcher.start(projectPath)
    expect(watch).toHaveBeenCalledWith(path.join(projectPath, LOOP_GRAPHS_DIR))

    fsWatcher.emit('add', graphPath)
    fsWatcher.emit('change', path.join(projectPath, LOOP_GRAPHS_DIR, 'notes.txt'))
    vi.advanceTimersByTime(149)
    expect(notifyChanged).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(notifyChanged).toHaveBeenCalledOnce()

    fsWatcher.emit('unlink', graphPath)
    vi.advanceTimersByTime(150)
    expect(notifyChanged).toHaveBeenCalledTimes(2)
  })

  it('notifies local onChanged listeners alongside the broadcast', () => {
    const fsWatcher = new FakeWatcher()
    const notifyChanged = vi.fn()
    const local = vi.fn()
    const watcher = new LoopWatcher({
      notifyChanged,
      watch: () => fsWatcher,
      debounceMs: 150
    })
    const unsubscribe = watcher.onChanged(local)

    watcher.start('/tmp/loop-watcher-project')
    fsWatcher.emit(
      'change',
      path.join('/tmp/loop-watcher-project', LOOP_GRAPHS_DIR, `a${LOOP_GRAPH_EXT}`)
    )
    vi.advanceTimersByTime(150)

    expect(notifyChanged).toHaveBeenCalledOnce()
    expect(local).toHaveBeenCalledOnce()

    unsubscribe()
    fsWatcher.emit(
      'change',
      path.join('/tmp/loop-watcher-project', LOOP_GRAPHS_DIR, `b${LOOP_GRAPH_EXT}`)
    )
    vi.advanceTimersByTime(150)
    expect(local).toHaveBeenCalledOnce()
    expect(notifyChanged).toHaveBeenCalledTimes(2)
  })

  it('discards pending work when stopped', () => {
    const fsWatcher = new FakeWatcher()
    const notifyChanged = vi.fn()
    const watcher = new LoopWatcher({
      notifyChanged,
      watch: () => fsWatcher,
      debounceMs: 150
    })

    watcher.start('/tmp/loop-watcher-project')
    fsWatcher.emit(
      'change',
      path.join('/tmp/loop-watcher-project', LOOP_GRAPHS_DIR, `x${LOOP_GRAPH_EXT}`)
    )
    watcher.stop()
    vi.advanceTimersByTime(150)

    expect(fsWatcher.close).toHaveBeenCalledOnce()
    expect(notifyChanged).not.toHaveBeenCalled()
  })
})
