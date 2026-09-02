// ---------------------------------------------------------------------------
// Color mode resolution — preference (system/light/dark) → resolved light/dark
// ---------------------------------------------------------------------------

import type { ColorModePreference } from './types'

export type ResolvedColorMode = 'light' | 'dark'

/** localStorage key written by the renderer so the next launch paints the right class before Vue. */
export const COLOR_MODE_CACHE_KEY = 'kleron-color-mode'

/**
 * Turn the stored preference into the class we actually paint.
 * `system` follows the OS; light and dark are explicit and ignore it.
 */
export function resolveColorMode(
  preference: ColorModePreference,
  systemPrefersDark: boolean
): ResolvedColorMode {
  if (preference === 'system') return systemPrefersDark ? 'dark' : 'light'
  return preference
}

/** Map our setting onto VueUse's store (`auto` is their name for system). */
export function preferenceToVueUseStore(
  preference: ColorModePreference
): 'auto' | 'light' | 'dark' {
  return preference === 'system' ? 'auto' : preference
}
