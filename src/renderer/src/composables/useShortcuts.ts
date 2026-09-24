import { useSettingsStore } from '@renderer/stores/settings'
import { SHORTCUT_DEFAULTS, type ShortcutAction } from '@shared/shortcuts'

/**
 * Provides a `resolve` function that merges the default shortcut registry with
 * user overrides stored in `settings.shortcuts.*`.
 *
 * Returns the resolved key string (Nuxt UI format, e.g. `ctrl_b`) for a given
 * action ID, or an empty string if the shortcut has been explicitly unbound.
 *
 * Because `resolve` reads from the reactive settings store, passing it inside
 * a getter to `defineShortcuts` gives full runtime reactivity:
 *
 * ```ts
 * const { resolve } = useShortcuts()
 * defineShortcuts(() => {
 *   const map: Record<string, () => void> = {}
 *   const k = resolve('terminal.toggle')
 *   if (k) map[k] = handler
 *   return map
 * })
 * ```
 */
export function useShortcuts(): { resolve: (action: ShortcutAction) => string } {
  const settingsStore = useSettingsStore()

  function resolve(action: ShortcutAction): string {
    const overrides = settingsStore.get('shortcuts') as Record<string, string>
    const override = overrides[action]
    if (override === '') return '' // explicitly unbound
    return override ?? SHORTCUT_DEFAULTS[action]
  }

  return { resolve }
}

/**
 * Binding → kbds array for `UKbd` / UCommandPalette items. Single bindings split
 * into individual key names (e.g. ['ctrl', 'shift', 'p']); chord bindings yield
 * one formatted string per segment (e.g. ['Ctrl+K', 'Ctrl+P']).
 */
export function bindingToKbds(binding: string): string[] {
  if (!binding) return []
  const segments = binding.split(' ')
  if (segments.length > 1) {
    return segments.map((seg) =>
      seg
        .split('_')
        .map((k) => k.charAt(0).toUpperCase() + k.slice(1))
        .join('+')
    )
  }
  return binding.split('_')
}
