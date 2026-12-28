import { describe, it, expect } from 'vitest'
// Import through the barrel to assert backward-compat of the @shared/settings/schema surface.
import { SETTINGS_DEFAULTS, SETTINGS_METADATA, type SettingsSchema } from '@shared/settings/schema'

// Guards the split of `schema.ts` into types, defaults and metadata behind a re-export barrel.
// These assertions prove the move dropped no keys and that defaults and metadata stay in lockstep.

describe('settings schema split (barrel backward-compat)', () => {
  it('exposes a non-empty defaults object via the barrel', () => {
    expect(Object.keys(SETTINGS_DEFAULTS).length).toBeGreaterThan(0)
  })

  it('exposes a non-empty metadata list via the barrel', () => {
    expect(SETTINGS_METADATA.length).toBeGreaterThan(0)
  })

  it('has exactly one metadata entry per default key (1:1, no drops or extras)', () => {
    const defaultKeys = Object.keys(SETTINGS_DEFAULTS).sort()
    const metadataKeys = SETTINGS_METADATA.map((m) => m.key as string).sort()

    expect(new Set(metadataKeys).size).toBe(metadataKeys.length)
    expect(metadataKeys).toEqual(defaultKeys)
  })

  it('every metadata key is a valid SettingsSchema key with a corresponding default', () => {
    for (const meta of SETTINGS_METADATA) {
      const key = meta.key as keyof SettingsSchema
      expect(SETTINGS_DEFAULTS).toHaveProperty(key as string)
    }
  })
})
