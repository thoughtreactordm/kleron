/**
 * The theme snapshot pushed to external widgets (`host:theme`).
 *
 * A widget runs in a cross-origin iframe, so neither the `--kleron-*`
 * properties `applyTheme` writes nor the aliases `bridge.css` declares reach
 * it. This resolves both to concrete values on the host, which lets a widget
 * style with the vocabulary the app uses (`var(--ui-bg)`, `var(--ui-primary)`)
 * without scraping parent CSS.
 */

import bridgeCss from './bridge.css?raw'
import type { SelectedTheme } from '@shared/theme'
import type { WidgetTheme } from '@shared/widgets'

/**
 * Every custom property `bridge.css` declares, read from the file itself so the
 * list cannot drift from the bridge. Comment lines start with `*`, not `--`.
 */
const BRIDGE_VARS = [
  ...new Set(Array.from(bridgeCss.matchAll(/^\s*(--[\w-]+)\s*:/gm), (match) => match[1]))
]

/**
 * Read after `applyTheme` has run: computed custom properties come back with
 * their `var()` references substituted, so `--ui-bg` arrives as a colour rather
 * than as `var(--kleron-surface-base)`, which the iframe could not resolve.
 */
export function widgetThemeSnapshot(
  theme: SelectedTheme,
  colorMode: WidgetTheme['colorMode']
): WidgetTheme {
  const computed = getComputedStyle(document.documentElement)
  const vars: Record<string, string> = {}
  for (const name of [...theme.resolved.cssVars.keys(), ...BRIDGE_VARS]) {
    const value = computed.getPropertyValue(name).trim()
    if (value) vars[name] = value
  }
  return { colorMode, vars }
}
