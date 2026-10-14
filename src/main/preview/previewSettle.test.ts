import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  FatalWaitError,
  settleOn,
  settleProbeExpression,
  waitConditionExpression,
  waitUntil,
  type SettleEvent,
  type SettleSource
} from './previewSettle'

interface FakeSource {
  source: SettleSource
  fire: (event: SettleEvent) => void
  probes: Array<{ resolve: () => void; reject: (e: Error) => void }>
  listenerCount: () => number
}

/** A scriptable SettleSource: tests fire events and resolve probes by hand. */
function fakeSource(opts: { busy?: () => boolean } = {}): FakeSource {
  const listeners = new Map<SettleEvent, Set<() => void>>()
  const probes: FakeSource['probes'] = []
  const source: SettleSource = {
    on(event, listener) {
      const set = listeners.get(event) ?? new Set()
      set.add(listener)
      listeners.set(event, set)
      return () => set.delete(listener)
    },
    probe() {
      return new Promise<void>((resolve, reject) => probes.push({ resolve, reject }))
    },
    busy: opts.busy
  }
  const fire = (event: SettleEvent): void => {
    for (const l of [...(listeners.get(event) ?? [])]) l()
  }
  const listenerCount = (): number => [...listeners.values()].reduce((n, set) => n + set.size, 0)
  return { source, fire, probes, listenerCount }
}

describe('settleOn', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('settles as soon as an SPA action goes quiet, not at the timeout', async () => {
    const { source, probes, listenerCount } = fakeSource()
    const done = settleOn(source, () => {}, { timeoutMs: 1500 })
    expect(probes).toHaveLength(1)
    probes[0].resolve()
    const outcome = await done
    expect(outcome).toMatchObject({ ready: true, errored: false, settledBy: 'quiet' })
    expect(listenerCount()).toBe(0)
  })

  it('settles on load', async () => {
    const { source, fire } = fakeSource()
    const done = settleOn(source, () => fire('load'), { timeoutMs: 1500 })
    expect(await done).toMatchObject({ ready: true, settledBy: 'load' })
  })

  it('reports a main-frame load failure', async () => {
    const { source, fire } = fakeSource()
    const done = settleOn(source, () => fire('fail'), { timeoutMs: 1500 })
    expect(await done).toMatchObject({ ready: false, errored: true, settledBy: 'error' })
  })

  it('times out truthfully when nothing settles', async () => {
    const { source } = fakeSource()
    const done = settleOn(source, () => {}, { timeoutMs: 500 })
    await vi.advanceTimersByTimeAsync(500)
    expect(await done).toMatchObject({ ready: false, errored: false, settledBy: 'timeout' })
  })

  it('ignores a probe of the page a click navigated away from', async () => {
    const { source, fire, probes } = fakeSource()
    const done = settleOn(source, () => {}, { timeoutMs: 1500 })
    fire('navStart')
    probes[0].resolve() // the old document went quiet — must not count
    await vi.advanceTimersByTimeAsync(0)
    fire('commit') // the new document reached dom-ready
    expect(probes).toHaveLength(2)
    probes[1].resolve()
    expect(await done).toMatchObject({ ready: true, settledBy: 'quiet' })
  })

  it('does not probe the old page when the trigger is a navigation', async () => {
    const { source, fire, probes } = fakeSource()
    const done = settleOn(source, () => {}, { timeoutMs: 1500, expectNavigation: true })
    expect(probes).toHaveLength(0)
    fire('commit')
    probes[0].resolve()
    expect(await done).toMatchObject({ settledBy: 'quiet' })
  })

  it('keeps waiting while requests are in flight', async () => {
    let busy = true
    const { source, probes } = fakeSource({ busy: () => busy })
    const done = settleOn(source, () => {}, { timeoutMs: 1500 })
    probes[0].resolve()
    await vi.advanceTimersByTimeAsync(50)
    // Still busy → it re-probes rather than settling.
    expect(probes).toHaveLength(2)
    busy = false
    probes[1].resolve()
    expect(await done).toMatchObject({ settledBy: 'quiet' })
  })

  it('falls back to load or timeout when the probe cannot run', async () => {
    const { source, fire, probes } = fakeSource()
    const done = settleOn(source, () => {}, { timeoutMs: 1500 })
    probes[0].reject(new Error('Execution context was destroyed'))
    await vi.advanceTimersByTimeAsync(10)
    fire('load')
    expect(await done).toMatchObject({ settledBy: 'load' })
  })
})

describe('settle and wait expressions', () => {
  it('builds syntactically valid page scripts', () => {
    expect(() => new Function(`return ${settleProbeExpression(100)}`)).not.toThrow()
    expect(
      () => new Function(`return ${waitConditionExpression({ selector: 'a"]', text: "it's" })}`)
    ).not.toThrow()
  })

  it('inverts the check for gone', () => {
    expect(waitConditionExpression({ selector: '.spinner', gone: true })).toContain('met: !hit')
    expect(waitConditionExpression({ selector: '.list' })).toContain('met: hit')
  })
})

describe('waitUntil', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('returns as soon as the check passes', async () => {
    let calls = 0
    const done = waitUntil(async () => ({ done: ++calls >= 3, value: calls }), {
      timeoutMs: 5000,
      intervalMs: 100
    })
    await vi.advanceTimersByTimeAsync(200)
    expect(await done).toMatchObject({ met: true, last: 3 })
  })

  it('treats a throwing check as not yet, and times out with the last value', async () => {
    let calls = 0
    const done = waitUntil(
      async () => {
        calls++
        if (calls === 1) throw new Error('mid-navigation')
        return { done: false, value: 'absent' }
      },
      { timeoutMs: 300, intervalMs: 100 }
    )
    await vi.advanceTimersByTimeAsync(300)
    expect(await done).toMatchObject({ met: false, last: 'absent' })
  })

  it('stops immediately on a FatalWaitError', async () => {
    const done = waitUntil(
      async () => {
        throw new FatalWaitError('bad selector')
      },
      { timeoutMs: 5000, intervalMs: 100 }
    )
    await expect(done).rejects.toThrow('bad selector')
  })
})
