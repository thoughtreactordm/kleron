import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { shouldUseDarkColors: true, on: vi.fn() }
}))

import {
  detectGlassBackingSupport,
  isLinuxTilingCompositor,
  isWindowSeeThrough,
  MAIN_TITLEBAR_OVERLAY_HEIGHT,
  markSeeThrough,
  POPOUT_TITLEBAR_OVERLAY_HEIGHT,
  seeThroughWindowOptions,
  supportsDynamicTitleBarOverlay,
  titleBarOverlayOptions,
  WINDOWS_ACRYLIC_MIN_BUILD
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

  it('uses a transparent overlay color when created with see-through backing', () => {
    expect(titleBarOverlayOptions(chrome, MAIN_TITLEBAR_OVERLAY_HEIGHT, {}, 'win32', true)).toEqual(
      {
        color: '#00000000',
        symbolColor: chrome.titlebarSymbol,
        height: MAIN_TITLEBAR_OVERLAY_HEIGHT
      }
    )
    expect(
      titleBarOverlayOptions(
        chrome,
        MAIN_TITLEBAR_OVERLAY_HEIGHT,
        { XDG_CURRENT_DESKTOP: 'KDE' },
        'linux',
        true
      )
    ).toEqual({
      color: '#00000000',
      symbolColor: chrome.titlebarSymbol,
      height: MAIN_TITLEBAR_OVERLAY_HEIGHT
    })
  })
})

describe('windowTheme Glass backing support', () => {
  it('detects platform and session glass backing capabilities', () => {
    expect(detectGlassBackingSupport('darwin', 0, {})).toBe('vibrancy')
    expect(detectGlassBackingSupport('win32', WINDOWS_ACRYLIC_MIN_BUILD, {})).toBe('acrylic')
    expect(detectGlassBackingSupport('win32', 26100, {})).toBe('acrylic')
    expect(detectGlassBackingSupport('win32', 19045, {})).toBe('unsupported')
    expect(detectGlassBackingSupport('linux', 0, { WAYLAND_DISPLAY: 'wayland-0' })).toBe(
      'compositor'
    )
    expect(detectGlassBackingSupport('linux', 0, { DISPLAY: ':0' })).toBe('compositor')
    expect(detectGlassBackingSupport('linux', 0, {})).toBe('unsupported')
  })

  it('builds see-through BrowserWindow options per platform and falls back safely', () => {
    expect(seeThroughWindowOptions(false, 'darwin', 0, {})).toEqual({})
    expect(seeThroughWindowOptions(true, 'darwin', 0, {})).toEqual({
      backgroundColor: '#00000000',
      transparent: true,
      vibrancy: 'under-window',
      visualEffectState: 'active'
    })
    const win11 = seeThroughWindowOptions(true, 'win32', WINDOWS_ACRYLIC_MIN_BUILD, {})
    expect(win11).toEqual({
      backgroundColor: '#00000000',
      backgroundMaterial: 'acrylic'
    })
    expect(win11.transparent).toBeUndefined()
    expect(seeThroughWindowOptions(true, 'win32', 19045, {})).toEqual({})
    expect(seeThroughWindowOptions(true, 'linux', 0, { WAYLAND_DISPLAY: 'wayland-0' })).toEqual({
      backgroundColor: '#00000000',
      transparent: true
    })
    expect(seeThroughWindowOptions(true, 'linux', 0, {})).toEqual({})
  })

  it('tracks windows marked with see-through backing', () => {
    const opaqueWin = {} as Electron.BrowserWindow
    const glassWin = {} as Electron.BrowserWindow

    markSeeThrough(opaqueWin, {})
    markSeeThrough(glassWin, { backgroundColor: '#00000000', transparent: true })

    expect(isWindowSeeThrough(opaqueWin)).toBe(false)
    expect(isWindowSeeThrough(glassWin)).toBe(true)
  })
})
