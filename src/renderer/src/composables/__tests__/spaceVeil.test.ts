import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  calmFrames,
  clearSpaceFade,
  fadingSpaceId,
  heldSpaceId,
  runVeiledSwitch,
  spaceFading,
  veilUp,
  LONG_FRAME_MS,
  SETTLE_CAP_MS,
  SPACE_FADE_MS,
  VEIL_IN_MS
} from '../spaceVeil'
import { shownSpaceId } from '../spaceScope'
import { atHub } from '../hubState'

// WS35-13 (spec-hub H22): a cold return runs under the veil, and the camera
// moves only once the grid has restored and the main thread has gone calm.
// Frames are driven by hand: `frame(gap)` advances the clock and runs the
// pending rAF callbacks, so a long gap stands in for a long task.

let now = 0
let rafs: Array<() => void> = []

function frame(gap = 16): void {
  now += gap
  const due = rafs
  rafs = []
  due.forEach((cb) => cb())
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  now = 0
  rafs = []
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => rafs.push(cb))
  vi.stubGlobal('window', {
    ...window,
    setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
    clearTimeout: (id: number) => clearTimeout(id)
  })
})

afterEach(() => {
  clearSpaceFade()
  shownSpaceId.value = null
  atHub.value = true
  veilUp.value = false
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('calmFrames', () => {
  it('resolves after two on-time frames', async () => {
    let done = false
    void calmFrames().then(() => (done = true))
    frame()
    await flush()
    expect(done).toBe(false)
    frame()
    await flush()
    expect(done).toBe(true)
  })

  it('starts counting again after a long task', async () => {
    let done = false
    void calmFrames().then(() => (done = true))
    frame()
    frame(LONG_FRAME_MS + 200) // a rebuild held the main thread
    frame()
    await flush()
    expect(done).toBe(false)
    frame()
    await flush()
    expect(done).toBe(true)
  })

  it('gives up at the cap when frames never come', async () => {
    let done = false
    void calmFrames().then(() => (done = true))
    vi.advanceTimersByTime(SETTLE_CAP_MS)
    await flush()
    expect(done).toBe(true)
  })
})

describe('runVeiledSwitch', () => {
  it('enters under the veil and reveals before it lifts', async () => {
    const order: string[] = []
    let restore!: () => void
    const run = runVeiledSwitch({
      from: 'space:a',
      enter: async () => {
        order.push(`enter veil=${veilUp.value} held=${heldSpaceId.value}`)
        return true
      },
      restored: () => new Promise((r) => (restore = r)),
      reveal: () => order.push(`reveal veil=${veilUp.value}`)
    })
    await flush()
    expect(veilUp.value).toBe(true)
    expect(order).toEqual([]) // the veil comes up before the switch starts
    vi.advanceTimersByTime(VEIL_IN_MS)
    await flush()
    expect(order).toEqual(['enter veil=true held=space:a'])

    restore()
    await flush()
    frame()
    frame()
    await flush()
    expect(await run).toBe(true)
    expect(order[1]).toBe('reveal veil=true')
    expect(veilUp.value).toBe(false)
    expect(heldSpaceId.value).toBeNull()
  })

  it('lifts without revealing when the space did not open', async () => {
    const reveal = vi.fn()
    const run = runVeiledSwitch({
      from: null,
      enter: async () => false,
      restored: () => Promise.resolve(),
      reveal
    })
    await flush()
    vi.advanceTimersByTime(VEIL_IN_MS)
    expect(await run).toBe(false)
    expect(reveal).not.toHaveBeenCalled()
    expect(veilUp.value).toBe(false)
  })

  it('runs a second pick after the first finishes', async () => {
    const order: string[] = []
    const step = (name: string): Parameters<typeof runVeiledSwitch>[0] => ({
      from: null,
      enter: async () => (order.push(`enter ${name}`), true),
      restored: () => Promise.resolve(),
      reveal: () => order.push(`reveal ${name}`)
    })
    const first = runVeiledSwitch(step('b'))
    const second = runVeiledSwitch(step('c'))
    for (let i = 0; i < 2; i++) {
      await flush()
      vi.advanceTimersByTime(VEIL_IN_MS)
      await flush()
      frame()
      frame()
      await flush()
    }
    await Promise.all([first, second])
    expect(order).toEqual(['enter b', 'reveal b', 'enter c', 'reveal c'])
  })
})

describe('warm space-to-space fade (B9)', () => {
  function stubReducedMotion(matches: boolean): void {
    vi.stubGlobal('window', {
      ...window,
      setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
      clearTimeout: (id: number) => clearTimeout(id),
      matchMedia: () => ({ matches })
    })
  }

  it('fades the incoming space for SPACE_FADE_MS on a warm switch and clears after', () => {
    stubReducedMotion(false)
    atHub.value = false
    shownSpaceId.value = 'space:a'
    expect(spaceFading.value).toBe(false)

    shownSpaceId.value = 'space:b'
    expect(fadingSpaceId.value).toBe('space:b')
    expect(spaceFading.value).toBe(true)

    vi.advanceTimersByTime(SPACE_FADE_MS - 1)
    expect(spaceFading.value).toBe(true)

    vi.advanceTimersByTime(1)
    expect(fadingSpaceId.value).toBeNull()
    expect(spaceFading.value).toBe(false)
  })

  it('resets the fade window on rapid switches and cancels on Hub or cold veil', () => {
    stubReducedMotion(false)
    atHub.value = false
    shownSpaceId.value = 'space:a'

    shownSpaceId.value = 'space:b'
    vi.advanceTimersByTime(60)
    shownSpaceId.value = 'space:c'
    expect(fadingSpaceId.value).toBe('space:c')

    vi.advanceTimersByTime(80)
    expect(fadingSpaceId.value).toBe('space:c')

    atHub.value = true
    expect(fadingSpaceId.value).toBeNull()
    expect(spaceFading.value).toBe(false)
  })

  it('skips the fade during Hub camera moves, cold veiled switches, and reduced motion', () => {
    stubReducedMotion(false)
    // Hub camera: atHub is true when shownSpaceId flips.
    atHub.value = true
    shownSpaceId.value = 'space:a'
    shownSpaceId.value = 'space:b'
    expect(spaceFading.value).toBe(false)

    // Cold veiled switch: veilUp is true when shownSpaceId flips.
    atHub.value = false
    veilUp.value = true
    shownSpaceId.value = 'space:c'
    expect(spaceFading.value).toBe(false)
    veilUp.value = false

    // prefers-reduced-motion: reduce
    stubReducedMotion(true)
    shownSpaceId.value = 'space:a'
    expect(spaceFading.value).toBe(false)
    expect(fadingSpaceId.value).toBeNull()
  })
})
