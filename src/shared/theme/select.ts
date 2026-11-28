/**
 * Picking a built-in by id and resolving it — the one call both the renderer
 * and the main process make, so the window background and the first painted
 * frame cannot disagree about what the theme is.
 */

import { themeHex } from './hex'
import { isSpaced } from './spacing'
import { resolveTheme, type ResolvedTheme, type ThemeOverrides } from './resolve'
import {
  BUILT_IN_THEMES,
  DEFAULT_THEME_ID,
  findTheme,
  type DarkSurface,
  type ThemeMode
} from './themes'

export interface ThemeSelection {
  readonly themeId: string
  readonly mode: ThemeMode
  readonly darkSurface?: DarkSurface
  readonly overrides?: ThemeOverrides
  readonly reducedMotion?: boolean
}

export interface SelectedTheme {
  readonly resolved: ResolvedTheme
  readonly mode: ThemeMode
  /** The theme actually showing — the default when the selected id is unknown. */
  readonly themeId: string
  /**
   * True when the selected id names nothing we ship. The default is shown but
   * the setting is *not* rewritten: a theme that disappears on a downgrade
   * should come back on the upgrade.
   */
  readonly themeMissing: boolean
}

export function selectTheme(selection: ThemeSelection): SelectedTheme {
  const selected = findTheme(selection.themeId)
  const theme = selected ?? findTheme(DEFAULT_THEME_ID) ?? BUILT_IN_THEMES[0]!
  return {
    resolved: resolveTheme({
      theme,
      mode: selection.mode,
      overrides: selection.overrides,
      reducedMotion: selection.reducedMotion,
      darkSurface: selection.darkSurface
    }),
    mode: selection.mode,
    themeId: theme.id,
    themeMissing: selected === undefined
  }
}

/** The literal colours a native window needs, which cannot read a custom property. */
export interface WindowChrome {
  /** `BrowserWindow` background — what shows before the renderer paints. */
  readonly background: string
  /** Titlebar overlay fill (Windows/Linux). Sits behind the app header. */
  readonly titlebar: string
  /** Titlebar overlay glyphs — minimise, maximise, close. */
  readonly titlebarSymbol: string
  /**
   * Backdrop of a native view (Preview, Artifact) before its page paints. The
   * view sits inside a panel, so this stays the panel surface in both modes.
   */
  readonly view: string
}

/**
 * Derived from the resolved surface rather than a constant, so the window, the
 * overlay and the header behind it stay one surface across every theme,
 * variant, dark-surface choice and override. In spaced mode the header sits on
 * the canvas, so the window and overlay follow it there (spec-spaced-panels
 * S11); flush keeps the base surface.
 */
export function windowChrome(resolved: ResolvedTheme): WindowChrome {
  const hex = themeHex(resolved.tokens)
  const surface = isSpaced(resolved.tokens) ? 'surface.canvas' : 'surface.base'
  return {
    background: hex.token(surface),
    titlebar: hex.token(surface),
    titlebarSymbol: hex.token('text.muted'),
    view: hex.token('surface.base')
  }
}
