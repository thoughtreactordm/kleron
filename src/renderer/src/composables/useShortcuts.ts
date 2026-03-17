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
