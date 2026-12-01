/**
 * Override rows (spec-settings-overrides OV2): an override equal to what it
 * inherits is dropped rather than stored, so "yours" always means "different"
 * and a later change to the inherited value still flows through.
 */

/** The value to store for a text-like override, or `undefined` to inherit. */
export function overrideFor(
  value: string | null | undefined,
  inherited: string
): string | undefined {
  const v = (value ?? '').trim()
  return v === '' || v === inherited.trim() ? undefined : v
}

/**
 * A copy of `record` with `key` set to the override, or with `key` removed
 * when the value is empty or equals the inherited one. Passing `undefined`
 * reverts the key.
 */
export function withOverride(
  record: Readonly<Record<string, string>> | null | undefined,
  key: string,
  value: string | null | undefined,
  inherited: string
): Record<string, string> {
  const next = { ...(record ?? {}) }
  const stored = overrideFor(value, inherited)
  if (stored === undefined) delete next[key]
  else next[key] = stored
  return next
}
