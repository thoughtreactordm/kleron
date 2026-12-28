/**
 * The colours a window paints before its renderer draws. Resolved from the same settings and
 * resolver the renderer uses, so the first frame, titlebar overlay and app header cannot drift
 * apart. Reduced motion is not read here.
 */

import os from 'os'
import { BrowserWindow, nativeTheme } from 'electron'
import type { GlassBackingSupport } from '@shared/ipc/contract'
import { resolveColorMode } from '@shared/settings/colorMode'
import { parseOverrides, selectTheme, windowChrome, type WindowChrome } from '@shared/theme'
import { syncsDesktopPalette, withNoctaliaColors } from '@shared/theme/noctalia'
import { withSystemAccent } from '@shared/theme/systemAccent'
import { getNoctaliaStatus, onNoctaliaChanged } from '../theme/noctalia'
import { getSystemAccent, onSystemAccentChanged } from '../theme/systemAccent'
import { settingsService } from '../services/SettingsService'

export function currentWindowChrome(): WindowChrome {
  const mode = resolveColorMode(
    settingsService.get('appearance.colorMode'),
    nativeTheme.shouldUseDarkColors
  )
  const { resolved } = selectTheme({
    themeId: settingsService.get('theme.name'),
    mode,
    darkSurface: settingsService.get('theme.darkSurface'),
    overrides: withNoctaliaColors(
      withSystemAccent(parseOverrides(settingsService.get('theme.overrides')), getSystemAccent()),
      syncsDesktopPalette(settingsService.get('theme.colorSource'))
        ? getNoctaliaStatus().palette
        : null,
      mode
    )
  })
  return windowChrome(resolved)
}

/** Matches `--ui-header-height: 2.75rem` (44px) in `main.css`, leaving the 1px border uncovered. */
export const MAIN_TITLEBAR_OVERLAY_HEIGHT = 43

/** Matches `PopoutShell.vue`'s `h-[34px]` titlebar. */
export const POPOUT_TITLEBAR_OVERLAY_HEIGHT = 34

/** Env vars set exclusively by Linux tiling compositors / WMs (keybind-driven, no window buttons). */
const TILING_ENV_VARS = [
  'HYPRLAND_INSTANCE_SIGNATURE',
  'SWAYSOCK',
  'NIRI_SOCKET',
  'I3SOCK',
  'BSPWM_SOCKET'
] as const

/** `XDG_CURRENT_DESKTOP` / `XDG_SESSION_DESKTOP` tokens for Linux tiling compositors / WMs. */
const TILING_DESKTOPS = new Set([
  'hyprland',
  'sway',
  'swayfx',
  'niri',
  'river',
  'i3',
  'bspwm',
  'awesome',
  'dwm',
  'dwl',
  'qtile',
  'xmonad',
  'herbstluftwm',
  'leftwm',
  'spectrwm',
  'mangowc',
  'mango'
])

/**
 * True on Linux tiling compositors (Hyprland, Sway, Niri, River, i3 and similar), where window
 * management is keybind-driven and Electron's client-side minimize, maximize and close buttons are
 * unwanted.
 */
export function isLinuxTilingCompositor(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (platform !== 'linux') return false
  if (TILING_ENV_VARS.some((key) => Boolean(env[key]))) return true
  const tokens = [env.XDG_CURRENT_DESKTOP, env.XDG_SESSION_DESKTOP]
    .filter(Boolean)
    .flatMap((v) => v!.toLowerCase().split(':'))
    .map((s) => s.trim())
  return tokens.some((token) => TILING_DESKTOPS.has(token))
}

/** Whether `BrowserWindow.setTitleBarOverlay` should be called on theme updates. */
export function supportsDynamicTitleBarOverlay(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean {
  return platform !== 'darwin' && !isLinuxTilingCompositor(env, platform)
}

/** Windows 11 22H2+ build required for Electron `backgroundMaterial: 'acrylic'`. */
export const WINDOWS_ACRYLIC_MIN_BUILD = 22621

/**
 * Whether the current platform and session can render native translucent window backing for Glass
 * polish.
 */
export function detectGlassBackingSupport(
  platform: NodeJS.Platform = process.platform,
  windowsBuild: number = platform === 'win32' ? Number(os.release().split('.').pop()) || 0 : 0,
  env: NodeJS.ProcessEnv = process.env
): GlassBackingSupport {
  if (platform === 'darwin') return 'vibrancy'
  if (platform === 'win32') {
    return windowsBuild >= WINDOWS_ACRYLIC_MIN_BUILD ? 'acrylic' : 'unsupported'
  }
  if (platform === 'linux') {
    // Wayland is always composited; X11 sessions may run a compositor (picom, KWin, Mutter).
    // Headless sessions without a display server stay opaque.
    if (!env.WAYLAND_DISPLAY && !env.DISPLAY) return 'unsupported'
    return 'compositor'
  }
  return 'unsupported'
}

/** Windows created see-through by the Glass polish, read once when each is made. */
const seeThrough = new WeakSet<BrowserWindow>()

/**
 * Constructor options that make a window see-through, so the renderer's translucent canvas shows
 * the desktop. Returns an empty object when Glass is off or unsupported, so the window keeps its
 * opaque theme background.
 */
export function seeThroughWindowOptions(
  glassEnabled: boolean = settingsService.get('appearance.polish.glass') &&
    settingsService.get('appearance.polish.glassCanvas'),
  platform: NodeJS.Platform = process.platform,
  windowsBuild?: number,
  env: NodeJS.ProcessEnv = process.env
): Partial<Electron.BrowserWindowConstructorOptions> {
  if (!glassEnabled) return {}
  const support = detectGlassBackingSupport(platform, windowsBuild, env)
  if (support === 'unsupported') return {}
  const clear = { backgroundColor: '#00000000' }
  if (support === 'vibrancy') {
    return { ...clear, transparent: true, vibrancy: 'under-window', visualEffectState: 'active' }
  }
  if (support === 'acrylic') {
    // Do NOT set `transparent: true` on Windows — avoids DWM layered-window artifacts with acrylic.
    return { ...clear, backgroundMaterial: 'acrylic' }
  }
  return { ...clear, transparent: true }
}

/** Record a window created with see-through Glass backing so theme sync leaves it clear. */
export function markSeeThrough(
  win: BrowserWindow,
  options: Partial<Electron.BrowserWindowConstructorOptions>
): void {
  if (options.backgroundColor === '#00000000') seeThrough.add(win)
}

export function isWindowSeeThrough(win: BrowserWindow): boolean {
  return seeThrough.has(win)
}

/**
 * Overlay for a new window. macOS ignores colours, but `true` still sets the Window Controls
 * Overlay env vars that `.titlebar-inset` pads by. Tiling Linux compositors get `false`, so no
 * redundant buttons. Windows and floating Linux desktops get themed buttons.
 */
export function titleBarOverlayOptions(
  chrome: WindowChrome,
  height = MAIN_TITLEBAR_OVERLAY_HEIGHT,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  seeThroughBacking = false
): Electron.TitleBarOverlay | boolean {
  if (platform === 'darwin') return true
  if (isLinuxTilingCompositor(env, platform)) return false
  return {
    color: seeThroughBacking ? '#00000000' : chrome.titlebar,
    symbolColor: chrome.titlebarSymbol,
    height
  }
}

/**
 * Keeps every open window's background on the current theme. It shows through on resize and during
 * reload, so a stale one flashes the old theme. The renderer pushes the titlebar overlay itself,
 * since it knows when its header repaints.
 */
export function installWindowThemeSync(): void {
  let last = ''
  const apply = (): void => {
    const { background } = currentWindowChrome()
    if (background === last) return
    last = background
    for (const win of BrowserWindow.getAllWindows()) {
      // A see-through window keeps its clear background (Glass polish).
      if (!win.isDestroyed() && !seeThrough.has(win)) win.setBackgroundColor(background)
    }
  }
  settingsService.on('changed', apply)
  nativeTheme.on('updated', apply)
  onNoctaliaChanged(apply)
  onSystemAccentChanged(apply)
}
