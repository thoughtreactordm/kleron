import { describe, expect, it } from 'vitest'
import { chromiumLogLevelOverride } from '../chromiumLogLevel'

describe('chromiumLogLevelOverride', () => {
  it('leaves macOS and Windows alone', () => {
    expect(chromiumLogLevelOverride('darwin', { WAYLAND_DISPLAY: 'wayland-1' })).toBeNull()
    expect(chromiumLogLevelOverride('win32', {})).toBeNull()
  })

  it('leaves X11 sessions alone', () => {
    expect(chromiumLogLevelOverride('linux', { DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' })).toBeNull()
  })

  it('limits Chromium to fatal logs under Wayland', () => {
    expect(chromiumLogLevelOverride('linux', { WAYLAND_DISPLAY: 'wayland-1' })).toBe('3')
    expect(chromiumLogLevelOverride('linux', { XDG_SESSION_TYPE: 'wayland' })).toBe('3')
  })

  it('keeps the default level when KLERON_CHROMIUM_LOGS=1', () => {
    expect(
      chromiumLogLevelOverride('linux', { WAYLAND_DISPLAY: 'wayland-1', KLERON_CHROMIUM_LOGS: '1' })
    ).toBeNull()
  })
})
