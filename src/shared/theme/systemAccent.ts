import type { ThemeOverrides } from './resolve'

/**
 * Normalise Electron's accent (`RRGGBBAA`, no `#`) to `#rrggbb`. Anything else
 * — `false`, an empty string from a Linux desktop with no portal accent — is
 * null, meaning the OS reports no accent.
 */
export function parseSystemAccent(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const match = /^#?([\da-f]{6})(?:[\da-f]{2})?$/i.exec(raw.trim())
  return match ? `#${match[1].toLowerCase()}` : null
}

/**
 * The OS accent seeds the primary ramp, exactly as picking a primary color in
 * the token editor does. Seeding rather than pinning `accent.primary` keeps the
 * theme's per-mode step, so a pale or dark accent still reads in both modes.
 */
export function withSystemAccent(overrides: ThemeOverrides, accent: string | null): ThemeOverrides {
  if (!accent) return overrides
  return { ...overrides, 'color.primary': { mode: 'seed', seed: accent } }
}
