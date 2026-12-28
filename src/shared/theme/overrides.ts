/**
 * Validates the override map read from storage, the only gate before the theme layer. Entries
 * naming a token the catalog does not define are kept, since themes gain and lose tokens. A
 * `null`, a number or a nested object that is not a ramp spec is corruption and is dropped.
 */

import { RAMP_STEPS, isTailwindPalette, type RampSpec, type RampSteps } from './ramp'
import type { ThemeOverrides } from './resolve'

/**
 * The longest a literal token value may be. A font stack is the legitimate maximum and fits
 * comfortably; anything longer is a paste accident or a stylesheet someone tried to smuggle
 * through the editor. Bounded because the value reaches a `<style>` element.
 */
const MAX_VALUE_LENGTH = 512

/**
 * Stops a value from breaking out of its `--token: <value>` declaration, where a `;` or comment
 * terminator could append rules of its own. A correctness guard rather than a security boundary: a
 * stray semicolon should corrupt one token, not the whole sheet.
 */
const UNSAFE = /[;{}]|<\/|\/\*|\*\//

export function isSafeValue(value: string): boolean {
  return value.length > 0 && value.length <= MAX_VALUE_LENGTH && !UNSAFE.test(value)
}

export function readRampSpec(raw: Record<string, unknown>): RampSpec | null {
  switch (raw.mode) {
    case 'palette':
      return typeof raw.palette === 'string' && isTailwindPalette(raw.palette)
        ? { mode: 'palette', palette: raw.palette }
        : null

    case 'seed':
      return typeof raw.seed === 'string' && isSafeValue(raw.seed)
        ? { mode: 'seed', seed: raw.seed }
        : null

    case 'custom': {
      const steps = raw.steps
      if (typeof steps !== 'object' || steps === null) return null
      const record = steps as Record<string, unknown>
      const out: Partial<Record<string, string>> = {}
      for (const step of RAMP_STEPS) {
        const value = record[step]
        if (typeof value !== 'string' || !isSafeValue(value)) return null
        out[step] = value
      }
      return { mode: 'custom', steps: out as RampSteps }
    }

    default:
      return null
  }
}

/**
 * Reads the stored value into an override map, dropping what cannot be a token value and keeping
 * names of unknown tokens. Never throws or returns null: a corrupt blob becomes no overrides, so
 * the theme still renders instead of an error taking the window down.
 */
export function parseOverrides(raw: unknown): ThemeOverrides {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}

  const out: Record<string, string | RampSpec> = {}

  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key.length === 0 || key.length > 128) continue

    if (typeof value === 'string') {
      if (isSafeValue(value)) out[key] = value
      continue
    }

    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      const spec = readRampSpec(value as Record<string, unknown>)
      if (spec) out[key] = spec
    }
  }

  return out
}

/** True when the map holds nothing — the editor's "nothing overridden" state. */
export function hasOverrides(overrides: ThemeOverrides): boolean {
  return Object.keys(overrides).length > 0
}

/**
 * Drop one token's override.
 *
 * Returns a new map rather than mutating, so the caller can compare identity to
 * decide whether a write is needed — reverting an already-default token should
 * not spend a debounced database write.
 */
export function withoutOverride(overrides: ThemeOverrides, id: string): ThemeOverrides {
  if (!Object.hasOwn(overrides, id)) return overrides
  const next = { ...overrides }
  delete next[id]
  return next
}

/** Set one token's override, or clear it when the value is null. */
export function withOverride(
  overrides: ThemeOverrides,
  id: string,
  value: string | RampSpec | null
): ThemeOverrides {
  if (value === null) return withoutOverride(overrides, id)
  return { ...overrides, [id]: value }
}
