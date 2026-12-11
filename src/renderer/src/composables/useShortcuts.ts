import { useSettingsStore } from '@renderer/stores/settings'
import { currentPlatform } from '@shared/platform'
import { formatShortcutKeycaps, getDefaultShortcut, type ShortcutAction } from '@shared/shortcuts'

/**
 * Provides a `resolve` function that merges the platform-aware default shortcut
 * registry with user overrides stored in `settings.shortcuts`.
 *
 * Returns the resolved key string (underscore grammar, e.g. `ctrl_b` or
 * `raw_ctrl_\``) for a given action ID, or an empty string if explicitly unbound.
 */
export function useShortcuts(): { resolve: (action: ShortcutAction) => string } {
  const settingsStore = useSettingsStore()

  function resolve(action: ShortcutAction): string {
    const overrides = settingsStore.get('shortcuts') as Record<string, string>
    const override = overrides[action]
    if (override === '') return '' // explicitly unbound
    return override ?? getDefaultShortcut(action)
  }

  return { resolve }
}

/**
 * Binding → kbds array for `UKbd` / UCommandPalette / UDropdownMenu items.
 * Single bindings split into platform-appropriate keycaps (`['⌘', '⇧', 'P']` or
 * `['⌃', '`']` on macOS; `['Ctrl', 'Shift', 'P']` elsewhere). Chord bindings
 * yield one compact string per segment (`['⌘K', '⌘P']` on macOS,
 * `['Ctrl+K', 'Ctrl+P']` elsewhere).
 */
export function bindingToKbds(
  binding: string,
  platform: NodeJS.Platform = currentPlatform()
): string[] {
  const groups = formatShortcutKeycaps(binding, platform)
  if (!groups.length) return []
  if (groups.length === 1) return groups[0]
  const joiner = platform === 'darwin' ? '' : '+'
  return groups.map((seg) => seg.join(joiner))
}
