import { describe, expect, it, vi } from 'vitest'
import { effectScope, type Ref } from 'vue'
import { useSharedNow } from '../useSubagentStatus'

describe('useSharedNow', () => {
  it('shares a single interval across subscribers, advances after 1000ms, and cleans up when all scopes stop', () => {
    vi.useFakeTimers()
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval')

    const scope1 = effectScope()
    let now1!: Ref<number>
    scope1.run(() => {
      now1 = useSharedNow()
    })

    expect(setIntervalSpy).toHaveBeenCalledTimes(1)
    const initialTime = now1.value

    const scope2 = effectScope()
    let now2!: Ref<number>
    scope2.run(() => {
      now2 = useSharedNow()
    })

    // Two subscribers cause setInterval to be called once
    expect(setIntervalSpy).toHaveBeenCalledTimes(1)
    expect(now2.value).toBe(initialTime)

    // The value advances after 1000 ms
    vi.advanceTimersByTime(1000)
    expect(now1.value).toBe(initialTime + 1000)
    expect(now2.value).toBe(initialTime + 1000)

    // First scope stops, clearInterval has NOT been called yet
    scope1.stop()
    expect(clearIntervalSpy).not.toHaveBeenCalled()

    // After both scopes stop, clearInterval has been called
    scope2.stop()
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1)

    vi.useRealTimers()
    vi.restoreAllMocks()
  })
})
