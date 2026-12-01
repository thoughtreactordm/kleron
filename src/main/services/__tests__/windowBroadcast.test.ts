// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import {
  BATCH_WINDOW_MS,
  broadcast,
  flushQueuedBroadcasts,
  onBroadcast,
  queueBroadcast,
  queueBroadcastText,
  registerBroadcastTarget
} from '../windowBroadcast'

// The one IPC batcher every stream source shares (WS48-5).

const sent: Array<[string, unknown]> = []
const win = {
  isDestroyed: () => false,
  webContents: { send: (channel: string, payload: unknown) => sent.push([channel, payload]) }
} as unknown as BrowserWindow

let unregister: () => void
// Each test starts a minute after the last one's flush: a quiet spell, so its
// first queued item leaves on the next turn.
let clock = Date.now()

beforeEach(() => {
  clock += 60_000
  vi.useFakeTimers({ now: clock })
  unregister = registerBroadcastTarget(() => [win])
})

afterEach(() => {
  flushQueuedBroadcasts()
  unregister()
  sent.length = 0
  vi.useRealTimers()
})

describe('queued broadcasts', () => {
  it('sends a burst of events as one array, in order, on the next turn', () => {
    for (let i = 0; i < 50; i++) queueBroadcast('parser:event', { n: i })
    expect(sent).toEqual([])

    vi.advanceTimersByTime(0)

    expect(sent).toHaveLength(1)
    expect(sent[0][0]).toBe('parser:event')
    expect((sent[0][1] as Array<{ n: number }>).map((e) => e.n)).toEqual(
      Array.from({ length: 50 }, (_, i) => i)
    )
  })

  it('caps a sustained stream at one message per frame and loses nothing', () => {
    queueBroadcast('parser:event', 0)
    vi.advanceTimersByTime(0)
    expect(sent).toHaveLength(1)

    // Tokens keep arriving inside the frame: they wait for it to end.
    queueBroadcast('parser:event', 1)
    vi.advanceTimersByTime(1)
    queueBroadcast('parser:event', 2)
    vi.advanceTimersByTime(BATCH_WINDOW_MS - 3)
    expect(sent).toHaveLength(1)

    vi.advanceTimersByTime(2)
    expect(sent).toEqual([
      ['parser:event', [0]],
      ['parser:event', [1, 2]]
    ])
  })

  it('joins text chunks per terminal id', () => {
    queueBroadcastText('terminal:data', 'a', 'he')
    queueBroadcastText('terminal:data', 'b', 'x')
    queueBroadcastText('terminal:data', 'a', 'llo')
    vi.advanceTimersByTime(0)

    expect(sent).toEqual([
      ['terminal:data', { id: 'a', data: 'hello' }],
      ['terminal:data', { id: 'b', data: 'x' }]
    ])
  })

  it('sends what is queued before a direct broadcast, so it never overtakes', () => {
    queueBroadcast('parser:event', { type: 'agent:complete' })
    queueBroadcastText('terminal:data', 't', 'bye')
    broadcast('terminal:exit', { id: 't', exitCode: 0 })

    expect(sent.map(([channel]) => channel)).toEqual([
      'parser:event',
      'terminal:data',
      'terminal:exit'
    ])
    vi.advanceTimersByTime(BATCH_WINDOW_MS)
    expect(sent).toHaveLength(3)
  })

  it('shows main-process listeners the batch when it is sent, not from inside the emitter', () => {
    const seen: unknown[] = []
    const off = onBroadcast((channel, args) => {
      if (channel === 'parser:event') seen.push(args[0])
    })
    queueBroadcast('parser:event', 'a')
    queueBroadcast('parser:event', 'b')
    expect(seen).toEqual([])

    vi.advanceTimersByTime(0)
    off()

    expect(seen).toEqual([['a', 'b']])
  })
})
