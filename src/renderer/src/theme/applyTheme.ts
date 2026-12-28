/**
 * The only module that writes theme custom properties. They go on `documentElement` as inline
 * styles, which beat any `:root` rule regardless of stylesheet order, and removing one is a real
 * removal. The `.dark` class is not written here: VueUse owns it (see `useThemeSync`).
 */

import { lengthPx, panelGapPx, type SelectedTheme } from '@shared/theme'

/**
 * localStorage key holding the last applied custom properties, replayed by the
 * inline script in `index.html` before any module loads so the boot splash and
 * the first frame are already on the user's theme.
 */
export const THEME_VARS_CACHE_KEY = 'kleron-theme-vars'

/**
 * What we set last time, so a token that stops being defined is removed rather
 * than left behind. Reverting an override has to actually revert it.
 */
let applied: readonly string[] = []

/**
 * `--icon-scale` multiplies icon spacing (see `main.css`). It is the base text
 * size as a ratio of 1rem, and it is computed here because CSS cannot divide a
 * length by a length.
 */
function iconScale(baseSize: string | undefined): string {
  const px = lengthPx(baseSize)
  return px ? String(px / 16) : '1'
}

/**
 * `--kleron-panel-gap-px` is the gap after `panelGapPx` parses and clamps it, so CSS and Dockview
 * agree even on junk tokens. `data-panel-spacing` drives the `spaced:` variant; the `index.html`
 * replay rebuilds it from the cached variable, so first paint is right without a second key.
 */
const PANEL_GAP_VAR = '--kleron-panel-gap-px'

export function applyTheme(theme: SelectedTheme): void {
  const root = document.documentElement
  const next = new Map(theme.resolved.cssVars)
  next.set('--icon-scale', iconScale(theme.resolved.tokens.get('type.baseSize')))
  const gap = panelGapPx(theme.resolved.tokens)
  next.set(PANEL_GAP_VAR, `${gap}px`)
  root.dataset.panelSpacing = gap > 0 ? 'spaced' : 'flush'

  for (const name of applied) {
    if (!next.has(name)) root.style.removeProperty(name)
  }
  for (const [name, value] of next) {
    root.style.setProperty(name, value)
  }
  applied = [...next.keys()]

  try {
    localStorage.setItem(THEME_VARS_CACHE_KEY, JSON.stringify(Object.fromEntries(next)))
  } catch {
    // Storage blocked or full — the next launch paints the stylesheet defaults
    // until the theme applies, which is a flash, not a failure.
  }
}
