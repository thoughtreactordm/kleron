/**
 * Theme snapshot pushed to external widgets (`host:theme`). Widgets run in a cross-origin iframe,
 * where neither the `--kleron-` properties nor the `bridge.css` aliases reach, so this resolves
 * both to concrete values on the host.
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
