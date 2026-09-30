import { describe, expect, it } from 'vitest'
import { linuxPasswordStoreOverride } from '../linuxPasswordStore'

describe('linuxPasswordStoreOverride', () => {
  it('leaves macOS and Windows alone', () => {
    expect(linuxPasswordStoreOverride('darwin', {})).toBeNull()
    expect(linuxPasswordStoreOverride('win32', {})).toBeNull()
  })

  it('forces libsecret on desktops Chromium does not recognise', () => {
    for (const desktop of ['Hyprland', 'sway', 'i3', 'niri', '']) {
      expect(linuxPasswordStoreOverride('linux', { XDG_CURRENT_DESKTOP: desktop })).toBe(
        'gnome-libsecret'
      )
    }
  })

  it('matches Chromium on GNOME-family desktops', () => {
    expect(linuxPasswordStoreOverride('linux', { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' })).toBe(
      'gnome-libsecret'
    )
  })

  it('leaves KDE on KWallet', () => {
    expect(linuxPasswordStoreOverride('linux', { XDG_CURRENT_DESKTOP: 'KDE' })).toBeNull()
    expect(linuxPasswordStoreOverride('linux', { DESKTOP_SESSION: 'plasmawayland' })).toBeNull()
    expect(linuxPasswordStoreOverride('linux', { KDE_FULL_SESSION: 'true' })).toBeNull()
  })
})
