import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness } from './_harness'
import { useSettingsStore } from '../settings'
import { useWellbeingStore } from '../wellbeing'

const HOUR = 60 * 60_000

describe('wellbeing in a second window', () => {
  let toast: ReturnType<typeof vi.fn>
  let api: Record<string, ReturnType<typeof vi.fn>>

  beforeEach(() => {
    vi.useFakeTimers()
    setupHarness()
    toast = vi.fn()
    vi.stubGlobal('useToast', () => ({ add: toast }))
    api = { storeGet: vi.fn(), storeSet: vi.fn(), storeSetSync: vi.fn(), notify: vi.fn() }
    Object.assign(window.api, api)
    const settings = useSettingsStore()
    settings._data['wellbeing.enabled'] = true
    settings._data['wellbeing.hydration.enabled'] = true
    settings._data['wellbeing.hydration.intervalMinutes'] = 30
  })
  afterEach(() => {
    useWellbeingStore().stopAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function runFor(search: string): Promise<void> {
    window.location = { search } as Window['location'] & string
    const wellbeing = useWellbeingStore()
    await wellbeing.hydrate()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(wellbeing.activeTimerTicks.hydration).toBeGreaterThan(0)
    wellbeing.dispose()
  }

  it('reminds and saves from the main window', async () => {
    await runFor('')
    expect(toast).toHaveBeenCalled()
    expect(api.notify).toHaveBeenCalled()
    expect(api.storeSet).toHaveBeenCalled()
    expect(api.storeSetSync).toHaveBeenCalled()
  })

  it('only counts down in a pop-out', async () => {
    await runFor('?popout=git')
    expect(toast).not.toHaveBeenCalled()
    expect(api.notify).not.toHaveBeenCalled()
    expect(api.storeSet).not.toHaveBeenCalled()
    expect(api.storeSetSync).not.toHaveBeenCalled()
  })

  it('keeps the active timer count in step as timers start and stop', async () => {
    const wellbeing = useWellbeingStore()
    expect(wellbeing.activeTimerCount).toBe(0)
    await wellbeing.hydrate()
    const started = Object.keys(wellbeing.activeTimerTicks).length
    expect(started).toBeGreaterThan(0)
    expect(wellbeing.activeTimerCount).toBe(started)
    wellbeing.stopTimer('hydration')
    expect(wellbeing.activeTimerCount).toBe(started - 1)
  })

  it('starts a new day at midnight while the app stays open', async () => {
    vi.setSystemTime(new Date(2026, 0, 1, 22, 30))
    window.location = { search: '' } as Window['location'] & string
    const settings = useSettingsStore()
    settings._data['wellbeing.extremeUsage.enabled'] = true
    settings._data['wellbeing.extremeUsage.brutalMode'] = false
    settings._data['wellbeing.extremeUsage.maxHours'] = 1
    const wellbeing = useWellbeingStore()
    const alerts = (): number =>
      toast.mock.calls.filter(([t]) => t.title === 'Extreme Usage').length

    await wellbeing.hydrate()
    wellbeing.incrementHydration()
    await vi.advanceTimersByTimeAsync(1.25 * HOUR)
    expect(alerts()).toBe(1)

    await vi.advanceTimersByTimeAsync(0.5 * HOUR)
    expect(wellbeing.stats.activeMinutesToday).toBeLessThan(20)
    expect(wellbeing.stats.hydrationCount).toBe(0)

    await vi.advanceTimersByTimeAsync(HOUR)
    expect(alerts()).toBe(2)
  })
})
