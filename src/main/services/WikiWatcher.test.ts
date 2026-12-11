import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WIKI_DIR } from '../../shared/wiki'
import type { WikiService } from './WikiService'

vi.mock('./windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('./projectState', () => ({ spacesWithPmRoot: () => ({ spaceIds: [] }) }))

import { WikiWatcher } from './WikiWatcher'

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

function createService(): Pick<
  WikiService,
  'getIndex' | 'indexFile' | 'invalidate' | 'reindexCards' | 'removeFile'
> {
  return {
    getIndex: vi.fn(async () => []),
    indexFile: vi.fn(async () => {}),
    invalidate: vi.fn(),
    reindexCards: vi.fn(async () => {}),
    removeFile: vi.fn()
  }
}

describe('WikiWatcher', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('coalesces vault writes and removes into incremental index updates', async () => {
    const fsWatcher = new FakeWatcher()
    const service = createService()
    const notifyChanged = vi.fn()
    const watch = vi.fn(() => fsWatcher)
    const watcher = new WikiWatcher({
      service,
      notifyChanged,
      subscribeKanbanChanged: () => () => {},
      watch,
      debounceMs: 150
    })
    const projectPath = path.resolve('/tmp/wiki-watcher-project')
    const docPath = path.join(projectPath, WIKI_DIR, 'notes', 'design.md')

    watcher.start(projectPath)
    expect(watch).toHaveBeenCalledWith(path.join(projectPath, WIKI_DIR))
    expect(service.invalidate).toHaveBeenCalledOnce()
    expect(service.getIndex).toHaveBeenCalledOnce()

    fsWatcher.emit('add', docPath)
    fsWatcher.emit('change', docPath)
    fsWatcher.emit('add', path.join(projectPath, WIKI_DIR, 'ignored.txt'))
    await vi.advanceTimersByTimeAsync(149)
    expect(service.indexFile).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(service.indexFile).toHaveBeenCalledOnce()
    expect(service.indexFile).toHaveBeenCalledWith(docPath)
    expect(notifyChanged).toHaveBeenCalledOnce()

    fsWatcher.emit('unlink', docPath)
    await vi.advanceTimersByTimeAsync(150)
    expect(service.removeFile).toHaveBeenCalledWith(docPath)
    expect(notifyChanged).toHaveBeenCalledTimes(2)
  })

  it('reindexes cards after a debounced kanban change', async () => {
    const fsWatcher = new FakeWatcher()
    const service = createService()
    const notifyChanged = vi.fn()
    let onKanbanChanged = (): void => {
      throw new Error('Kanban listener was not registered')
    }
    const watcher = new WikiWatcher({
      service,
      notifyChanged,
      subscribeKanbanChanged: (listener) => {
        onKanbanChanged = listener
        return vi.fn()
      },
      watch: () => fsWatcher,
      debounceMs: 150
    })

    watcher.start('/tmp/wiki-watcher-project')
    onKanbanChanged()
    onKanbanChanged()
    await vi.advanceTimersByTimeAsync(150)

    expect(service.reindexCards).toHaveBeenCalledOnce()
    expect(notifyChanged).toHaveBeenCalledOnce()
  })

  it('discards pending work and unsubscribes when stopped', async () => {
    const fsWatcher = new FakeWatcher()
    const service = createService()
    const notifyChanged = vi.fn()
    const unsubscribe = vi.fn()
    const watcher = new WikiWatcher({
      service,
      notifyChanged,
      subscribeKanbanChanged: () => unsubscribe,
      watch: () => fsWatcher,
      debounceMs: 150
    })

    watcher.start('/tmp/wiki-watcher-project')
    fsWatcher.emit('change', '/tmp/wiki-watcher-project/.kleron/wiki/design.md')
    watcher.stop()
    await vi.advanceTimersByTimeAsync(150)

    expect(fsWatcher.close).toHaveBeenCalledOnce()
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(service.indexFile).not.toHaveBeenCalled()
    expect(notifyChanged).not.toHaveBeenCalled()
  })
})
