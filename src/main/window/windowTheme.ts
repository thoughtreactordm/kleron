/**
 * The colours a window paints before its renderer has drawn anything.
 *
 * Resolved from the same settings and the same resolver the renderer uses, so
 * the first frame, the titlebar overlay and the app header cannot drift apart —
 * the constants this replaced were a stone-900 guess that every other theme,
 * light mode and OLED contradicted.
 *
 * Reduced motion is irrelevant to colour and is not read here.
 */

import { BrowserWindow, nativeTheme } from 'electron'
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
 * True on Linux tiling compositors / window managers (Hyprland, Sway, Niri,
 * River, i3, …) where window management is keybind-driven and Electron's
 * client-side minimize/maximize/close overlay buttons are unwanted chrome.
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

/**
 * `titleBarOverlay` for a new window, from the current theme.
 * - macOS draws its own traffic lights and ignores colours, but `true` still
 *   turns on the Window Controls Overlay env vars that `.titlebar-inset` pads by.
 * - Linux tiling compositors omit the overlay (`false`) so Electron draws no
 *   redundant minimize/maximize/close buttons and leaves the full top bar free.
 * - Windows and floating Linux desktops (KDE, GNOME, …) get themed overlay buttons
 *   sized to the window's own header (`MAIN_TITLEBAR_OVERLAY_HEIGHT` or popout).
 */
export function titleBarOverlayOptions(
  chrome: WindowChrome,
  height = MAIN_TITLEBAR_OVERLAY_HEIGHT,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Electron.TitleBarOverlay | boolean {
  if (platform === 'darwin') return true
  if (isLinuxTilingCompositor(env, platform)) return false
  return {
    color: chrome.titlebar,
    symbolColor: chrome.titlebarSymbol,
    height
  }
}

/**
 * Keep every open window's background on the current theme. The background
 * shows through on resize and while a reload repaints, so a stale one flashes
 * the previous theme. The titlebar overlay is the renderer's to push — it knows
 * the moment its own header repaints.
 */
export function installWindowThemeSync(): void {
  let last = ''
  const apply = (): void => {
    const { background } = currentWindowChrome()
    if (background === last) return
    last = background
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.setBackgroundColor(background)
    }
  }
  settingsService.on('changed', apply)
  nativeTheme.on('updated', apply)
  onNoctaliaChanged(apply)
  onSystemAccentChanged(apply)
}
