import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))

import { SettingsService } from '../SettingsService'

// WS31-7: the service legitimately carries 14 startup 'changed' subscribers,
// past Node's default cap of 10. The constructor raises the cap deliberately
// (counted set + headroom, minimum 25) instead of silencing it with Infinity.
describe('SettingsService listener cap (WS31-7)', () => {
  it('allows the counted subscriber set without a MaxListenersExceededWarning', () => {
    const service = new SettingsService()
    expect(service.getMaxListeners()).toBe(25)

    const warnings: Error[] = []
    const onWarning = (w: Error): void => {
      warnings.push(w)
    }
    process.on('warning', onWarning)
    try {
      const offs = Array.from({ length: 14 }, () => service.onChange(() => {}))
      expect(service.listenerCount('changed')).toBe(14)
      expect(warnings.filter((w) => w.name === 'MaxListenersExceededWarning')).toEqual([])
      offs.forEach((off) => off())
      expect(service.listenerCount('changed')).toBe(0)
    } finally {
      process.off('warning', onWarning)
    }
  })

  it('keeps a finite cap so a future accidental leak still warns', () => {
    const service = new SettingsService()
    expect(Number.isFinite(service.getMaxListeners())).toBe(true)
  })
})
