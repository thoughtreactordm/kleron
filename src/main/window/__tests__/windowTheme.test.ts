import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { shouldUseDarkColors: true, on: vi.fn() }
}))

import {
  isLinuxTilingCompositor,
  MAIN_TITLEBAR_OVERLAY_HEIGHT,
  POPOUT_TITLEBAR_OVERLAY_HEIGHT,
  supportsDynamicTitleBarOverlay,
  titleBarOverlayOptions
} from '../windowTheme'

const chrome = {
  background: '#111111',
  view: '#111111',
  titlebar: '#111111',
  titlebarSymbol: '#eeeeee'
}

describe('windowTheme titleBarOverlay & Linux tiling compositor detection', () => {
  it('detects Linux tiling compositors via compositor env sockets and XDG desktop tokens', () => {
    expect(isLinuxTilingCompositor({ HYPRLAND_INSTANCE_SIGNATURE: 'abc123' }, 'linux')).toBe(true)
    expect(isLinuxTilingCompositor({ SWAYSOCK: '/run/user/1000/sway.sock' }, 'linux')).toBe(true)
    expect(isLinuxTilingCompositor({ NIRI_SOCKET: '/run/user/1000/niri.sock' }, 'linux')).toBe(true)
    expect(isLinuxTilingCompositor({ XDG_CURRENT_DESKTOP: 'Hyprland' }, 'linux')).toBe(true)
    expect(isLinuxTilingCompositor({ XDG_CURRENT_DESKTOP: 'wlroots:river' }, 'linux')).toBe(true)
    expect(isLinuxTilingCompositor({ XDG_SESSION_DESKTOP: 'niri' }, 'linux')).toBe(true)

    expect(isLinuxTilingCompositor({ XDG_CURRENT_DESKTOP: 'KDE' }, 'linux')).toBe(false)
    expect(isLinuxTilingCompositor({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }, 'linux')).toBe(false)
    expect(isLinuxTilingCompositor({ HYPRLAND_INSTANCE_SIGNATURE: 'abc123' }, 'darwin')).toBe(false)
    expect(isLinuxTilingCompositor({ XDG_CURRENT_DESKTOP: 'Hyprland' }, 'win32')).toBe(false)
  })

  it('disables titleBarOverlay on Linux tiling compositors and enables it on floating desktops & Windows', () => {
    expect(titleBarOverlayOptions(chrome, MAIN_TITLEBAR_OVERLAY_HEIGHT, {}, 'darwin')).toBe(true)
    expect(supportsDynamicTitleBarOverlay({}, 'darwin')).toBe(false)

    expect(
      titleBarOverlayOptions(
        chrome,
        MAIN_TITLEBAR_OVERLAY_HEIGHT,
        { XDG_CURRENT_DESKTOP: 'Hyprland' },
        'linux'
      )
    ).toBe(false)
    expect(supportsDynamicTitleBarOverlay({ XDG_CURRENT_DESKTOP: 'Hyprland' }, 'linux')).toBe(false)

    expect(
      titleBarOverlayOptions(
        chrome,
        MAIN_TITLEBAR_OVERLAY_HEIGHT,
        { XDG_CURRENT_DESKTOP: 'KDE' },
        'linux'
      )
    ).toEqual({
      color: chrome.titlebar,
      symbolColor: chrome.titlebarSymbol,
      height: MAIN_TITLEBAR_OVERLAY_HEIGHT
    })
    expect(supportsDynamicTitleBarOverlay({ XDG_CURRENT_DESKTOP: 'KDE' }, 'linux')).toBe(true)

    expect(titleBarOverlayOptions(chrome, POPOUT_TITLEBAR_OVERLAY_HEIGHT, {}, 'win32')).toEqual({
      color: chrome.titlebar,
      symbolColor: chrome.titlebarSymbol,
      height: POPOUT_TITLEBAR_OVERLAY_HEIGHT
    })
  })
})
