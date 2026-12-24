import { useSettingsStore } from '@renderer/stores/settings'
import { currentPlatform } from '@shared/platform'
import { formatShortcutKeycaps, getDefaultShortcut, type ShortcutAction } from '@shared/shortcuts'

/**
 * Resolves an action's shortcut: the platform default merged with user overrides in
 * `settings.shortcuts`. Returns the key string in underscore grammar (e.g. `ctrl_b`), or an empty
 * string when explicitly unbound.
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
 * Binding → kbds array for `UKbd` and menu items. Single bindings split into keycaps (`['⌘', '⇧',
 * 'P']` on macOS, `['Ctrl', 'Shift', 'P']` elsewhere); chords give one string per segment (`['⌘K',
 * '⌘P']` on macOS, `['Ctrl+K', 'Ctrl+P']` elsewhere).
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
