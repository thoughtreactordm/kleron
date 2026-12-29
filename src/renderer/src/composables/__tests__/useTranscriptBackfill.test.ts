import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope, type Ref } from 'vue'
import { useTranscriptBackfill, type TranscriptBackfillOptions } from '../useTranscriptBackfill'

type Row = { id: string }
const rowsOf = (from: number, to: number): Row[] =>
  Array.from({ length: to - from }, (_, i) => ({ id: `m${from + i}` }))

/** A hand-cranked idle queue: `run()` runs the oldest pending callback. */
function idleQueue(): {
  schedule: (fn: () => void) => number
  cancel: (h: number) => void
  run: () => Promise<void>
  size: () => number
} {
  const queue = new Map<number, () => void>()
  let next = 1
  return {
    schedule: (fn) => {
      queue.set(next, fn)
      return next++
    },
    cancel: (h) => void queue.delete(h),
    size: () => queue.size,
    run: async () => {
      const [h, fn] = [...queue][0] ?? []
      if (h === undefined || !fn) return
      queue.delete(h)
      fn()
      await nextTick()
    }
  }
}

function setup(
  initial: Row[],
  opts: TranscriptBackfillOptions = {}
): {
  rows: Ref<Row[]>
  idle: ReturnType<typeof idleQueue>
  scope: EffectScope
  ids: () => string[]
  ensureMounted: (id: string) => void
  mountTo: (id: string) => Promise<void>
} {
  const rows = ref<Row[]>(initial)
  const idle = idleQueue()
  const scope = effectScope()
  const api = scope.run(() =>
    useTranscriptBackfill(rows, (r) => r.id, {
      tail: 3,
      chunk: 2,
      schedule: idle.schedule,
      cancel: idle.cancel,
      ...opts
    })
  )!
  const ids = (): string[] => api.visible.value.map((r) => r.id)
  return { rows, idle, scope, ids, ensureMounted: api.ensureMounted, mountTo: api.mountTo }
}

describe('useTranscriptBackfill', () => {
  it('mounts the newest rows first, then older ones a chunk per idle callback', async () => {
    const onChunk = vi.fn()
    const t = setup(rowsOf(0, 8), { onChunk })
    expect(t.ids()).toEqual(['m5', 'm6', 'm7'])
    await t.idle.run()
    expect(t.ids()).toEqual(['m3', 'm4', 'm5', 'm6', 'm7'])
    expect(onChunk).toHaveBeenCalledTimes(1)
    await t.idle.run()
    await t.idle.run()
    expect(t.ids()).toEqual(rowsOf(0, 8).map((r) => r.id))
    expect(t.idle.size()).toBe(0)
    expect(onChunk).toHaveBeenCalledTimes(3)
  })

  it('mounts up to a row a chunk at a time, then goes on in idle time', async () => {
    const seen: number[] = []
    const t = setup(rowsOf(0, 12), { onChunk: () => seen.push(t.ids().length) })
    const done = t.mountTo('m4')
    await done
    expect(t.ids()[0]).toBe('m3')
    expect(seen).toEqual([5, 7, 9])
    await t.idle.run()
    expect(t.ids()[0]).toBe('m1')
  })

  it('stops mounting up to a row once its chat is gone', async () => {
    const t = setup(rowsOf(0, 40))
    const done = t.mountTo('m0')
    t.scope.stop()
    await done
    expect(t.idle.size()).toBe(0)
  })

  it('never falls back to the tail for a list that grows from nothing', async () => {
    const t = setup([])
    for (let n = 1; n <= 9; n++) {
      t.rows.value = rowsOf(0, n)
      await nextTick()
      expect(t.ids()).toHaveLength(n)
    }
  })

  it('mounts a short thread whole, with nothing scheduled', () => {
    const t = setup(rowsOf(0, 3))
    expect(t.ids()).toEqual(['m0', 'm1', 'm2'])
    expect(t.idle.size()).toBe(0)
  })

  it('keeps streamed appends and holds prepends until the backfill reaches them', async () => {
    const t = setup(rowsOf(0, 6))
    t.rows.value = [...t.rows.value, { id: 'm6' }]
    expect(t.ids()).toEqual(['m3', 'm4', 'm5', 'm6'])
    t.rows.value = [...rowsOf(-2, 0), ...t.rows.value]
    expect(t.ids()).toEqual(['m3', 'm4', 'm5', 'm6'])
    while (t.idle.size()) await t.idle.run()
    expect(t.ids()[0]).toBe('m-2')
    expect(t.ids()).toHaveLength(9)
  })

  it('mounts a revealed message and everything after it at once', async () => {
    const t = setup(rowsOf(0, 10))
    t.ensureMounted('m2')
    expect(t.ids()[0]).toBe('m2')
    t.ensureMounted('m0')
    expect(t.ids()).toHaveLength(10)
    expect(t.idle.size()).toBe(0)
  })

  it('starts again from the tail when the thread changes or fills from empty', async () => {
    const key = ref('a')
    const t = setup(rowsOf(0, 8), { resetKey: () => key.value })
    while (t.idle.size()) await t.idle.run()
    expect(t.ids()).toHaveLength(8)

    key.value = 'b'
    t.rows.value = rowsOf(100, 110)
    await nextTick()
    expect(t.ids()).toEqual(['m107', 'm108', 'm109'])

    t.rows.value = []
    await nextTick()
    t.rows.value = rowsOf(0, 5)
    await nextTick()
    expect(t.ids()).toEqual(['m2', 'm3', 'm4'])
  })

  it('shows every row when the boundary row disappears', () => {
    const t = setup(rowsOf(0, 8))
    t.rows.value = rowsOf(20, 24)
    expect(t.ids()).toEqual(['m20', 'm21', 'm22', 'm23'])
  })

  it('cancels the pending callback when its scope is disposed', () => {
    const t = setup(rowsOf(0, 8))
    expect(t.idle.size()).toBe(1)
    t.scope.stop()
    expect(t.idle.size()).toBe(0)
  })
})
