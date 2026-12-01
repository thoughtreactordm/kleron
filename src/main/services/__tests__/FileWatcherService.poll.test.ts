// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The backup git poll only ticks for the visible space's roots while a Kleron
// window has focus, and catches up on what it skipped (WS48-5).

const broadcast = vi.fn()
vi.mock('../windowBroadcast', () => ({ broadcast: (...args: unknown[]) => broadcast(...args) }))
vi.mock('chokidar', () => ({
  default: { watch: () => ({ on: () => undefined, close: () => undefined }) }
}))
const spaces = vi.hoisted(() => ({
  visible: 's1' as string | null,
  owners: { '/no/such/a': ['s1'], '/no/such/b': ['s2'] } as Record<string, string[]>
}))
vi.mock('../projectState', () => ({
  getVisibleSpaceId: () => spaces.visible,
  spacesOwningRoot: (root: string) => ({ spaceIds: spaces.owners[root] ?? [] })
}))

import { FileWatcherService } from '../FileWatcherService'

const POLL_MS = 30_000
const DEBOUNCE_MS = 150

const polledRoots = (): string[] =>
  broadcast.mock.calls
    .filter(([channel]) => channel === 'git:changed')
    .map(([, payload]) => (payload as { root: string }).root)
    .sort()

describe('FileWatcherService git poll gate', () => {
  let focused = true
  let service: FileWatcherService

  beforeEach(() => {
    vi.useFakeTimers()
    focused = true
    spaces.visible = 's1'
    broadcast.mockClear()
    service = new FileWatcherService({ appFocused: () => focused })
    service.start(['/no/such/a', '/no/such/b'])
  })

  afterEach(() => {
    service.stop()
    vi.useRealTimers()
  })

  it('polls only the visible space’s roots while the app has focus', () => {
    vi.advanceTimersByTime(POLL_MS + DEBOUNCE_MS)
    expect(polledRoots()).toEqual(['/no/such/a'])
  })

  it('skips every root while unfocused, then catches up once on focus', () => {
    focused = false
    vi.advanceTimersByTime(POLL_MS * 3 + DEBOUNCE_MS)
    expect(polledRoots()).toEqual([])

    focused = true
    service.catchUpGitPoll()
    vi.advanceTimersByTime(DEBOUNCE_MS)
    expect(polledRoots()).toEqual(['/no/such/a'])

    // Caught up: a second focus with nothing missed sends nothing.
    service.catchUpGitPoll()
    vi.advanceTimersByTime(DEBOUNCE_MS)
    expect(polledRoots()).toEqual(['/no/such/a'])
  })

  it('catches a hidden space’s roots up when it is shown', () => {
    vi.advanceTimersByTime(POLL_MS + DEBOUNCE_MS)
    broadcast.mockClear()

    spaces.visible = 's2'
    service.catchUpGitPoll()
    vi.advanceTimersByTime(DEBOUNCE_MS)
    expect(polledRoots()).toEqual(['/no/such/b'])
  })

  it('polls nothing from the Hub', () => {
    spaces.visible = null
    vi.advanceTimersByTime(POLL_MS + DEBOUNCE_MS)
    expect(polledRoots()).toEqual([])
  })
})
