import { describe, expect, it } from 'vitest'
import { clampPopoverSize, readStoredPopoverSize } from '../usePopoverResize'

describe('usePopoverResize helpers', () => {
  it('clamps sizes within min and viewport-minus-margin bounds', () => {
    const min = { width: 360, height: 360 }
    const viewport = { width: 1280, height: 800 }

    expect(clampPopoverSize({ width: 560, height: 680 }, min, viewport)).toEqual({
      width: 560,
      height: 680
    })

    expect(clampPopoverSize({ width: 200, height: 150 }, min, viewport)).toEqual({
      width: 360,
      height: 360
    })

    expect(clampPopoverSize({ width: 2000, height: 2000 }, min, viewport)).toEqual({
      width: 1280 - 96,
      height: 800 - 64
    })
  })

  it('never shrinks max below minSize on tiny viewports', () => {
    expect(
      clampPopoverSize(
        { width: 500, height: 500 },
        { width: 360, height: 360 },
        { width: 300, height: 300 }
      )
    ).toEqual({ width: 360, height: 360 })
  })

  it('reads valid stored sizes and ignores malformed storage', () => {
    const store = new Map<string, string>()
    const original = globalThis.localStorage
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v)
      }
    })
    try {
      expect(readStoredPopoverSize('k')).toBeNull()
      store.set('k', JSON.stringify({ width: 620, height: 700 }))
      expect(readStoredPopoverSize('k')).toEqual({ width: 620, height: 700 })
      store.set('k', '{bad json')
      expect(readStoredPopoverSize('k')).toBeNull()
      store.set('k', JSON.stringify({ width: '620', height: 700 }))
      expect(readStoredPopoverSize('k')).toBeNull()
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: original })
    }
  })
})
