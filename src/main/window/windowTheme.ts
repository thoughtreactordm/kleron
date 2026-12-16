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

import { isMac } from '@shared/platform'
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

/**
 * `titleBarOverlay` for a new window, from the current theme. macOS draws its
 * own traffic lights and ignores the colours, but `true` still turns on the
 * Window Controls Overlay env vars that `.titlebar-inset` pads by. Without it
 * the header slides under the traffic lights outside fullscreen.
 */
export function titleBarOverlayOptions(chrome: WindowChrome): Electron.TitleBarOverlay | boolean {
  if (isMac()) return true
  return {
    color: chrome.titlebar,
    symbolColor: chrome.titlebarSymbol,
    height: 50 // matches --ui-header-height: 3.25rem in main.css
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
