import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import {
  MODE_ORDER,
  MODE_SETTING_KEYS,
  SETTINGS_DEFAULTS,
  SETTINGS_METADATA,
  modeSwitchChanges,
  resolveDefault,
  resolveModeDefaults,
  type SettingsSchema
} from '@shared/settings'
import { PANEL_METADATA } from '@shared/panels'

// ---------------------------------------------------------------------------
// WS24-1: a mode is a default layer derived from per-key tiers. Advanced adds
// nothing; Lite and Nimble only subtract (`min`) or alter (`values`).
// ---------------------------------------------------------------------------

describe('resolveModeDefaults', () => {
  it('adds no layer for Advanced or an unset mode', () => {
    expect(resolveModeDefaults('advanced')).toEqual({})
    expect(resolveModeDefaults('unset')).toEqual({})
  })

  it('turns off Nimble- and Advanced-tier features in Lite', () => {
    const lite = resolveModeDefaults('lite')
    expect(lite['panels.enabled.git']).toBe(false)
    expect(lite['panels.enabled.editor']).toBe(false)
    expect(lite['layout.allowEditorMode']).toBe(false)
    expect(lite['chat.allowMultipleChats']).toBe(false)
    expect(lite['chat.allowFafo']).toBe(false)
    expect(lite['workspaces.enabled']).toBe(false)
    expect(lite['panels.enabled.ouro']).toBe(false)
    expect(lite['agents.preview.control']).toBe(false)
  })

  it('keeps Lite-tier features at their base default in Lite', () => {
    const lite = resolveModeDefaults('lite')
    expect('panels.enabled.media' in lite).toBe(false)
    expect('panels.enabled.wellbeing' in lite).toBe(false)
    expect('kanban.enabled' in lite).toBe(false)
    expect('wiki.enabled' in lite).toBe(false)
    expect('artifacts.enabled' in lite).toBe(false)
  })

  it('turns off only Advanced-tier features in Nimble', () => {
    const nimble = resolveModeDefaults('nimble')
    expect(nimble['panels.enabled.ouro']).toBe(false)
    expect(nimble['panels.enabled.widget']).toBe(false)
    expect(nimble['workspaces.enabled']).toBe(false)
    expect(nimble['agents.preview.control']).toBe(false)
    expect('panels.enabled.git' in nimble).toBe(false)
    expect('chat.allowFafo' in nimble).toBe(false)
  })

  it('applies per-mode values, falling back to the base elsewhere', () => {
    expect(resolveModeDefaults('lite')['chat.effortCeiling']).toBe('medium')
    expect('chat.effortCeiling' in resolveModeDefaults('nimble')).toBe(false)
    expect(resolveDefault('chat.effortCeiling', 'lite')).toBe('medium')
    expect(resolveDefault('chat.effortCeiling', 'nimble')).toBe('unlimited')
  })

  it('never turns on a feature that is off by default', () => {
    for (const mode of MODE_ORDER) {
      for (const [key, value] of Object.entries(resolveModeDefaults(mode))) {
        if (value === true) {
          expect(SETTINGS_DEFAULTS[key as keyof typeof SETTINGS_DEFAULTS], key).toBe(true)
        }
      }
    }
  })
})

// ---------------------------------------------------------------------------
// Governance (spec D5): every feature flag declares how it behaves across
// modes, so a new flag cannot silently ship in Lite. Panels declare theirs on
// `PANEL_METADATA` (WS24-2).
// ---------------------------------------------------------------------------

const GOVERNED = [/\.enabled$/, /^panels\.enabled\./, /^chat\.allow/, /^chat\.show/]

describe('experience mode governance', () => {
  it('every feature flag declares a tier (or explicitly opts out)', () => {
    const missing = SETTINGS_METADATA.filter(
      (m) => GOVERNED.some((re) => re.test(m.key)) && m.tier === undefined
    ).map((m) => m.key)
    expect(missing, "add `tier: { min }` or `tier: 'ungated'` to these keys").toEqual([])
  })

  it('declares `min` tiers only on booleans', () => {
    const wrong = SETTINGS_METADATA.filter(
      (m) => typeof m.tier === 'object' && 'min' in m.tier && m.valueType !== 'boolean'
    ).map((m) => m.key)
    expect(wrong).toEqual([])
  })

  it('never gives Advanced its own values — it is the base', () => {
    const wrong = SETTINGS_METADATA.filter(
      (m) => typeof m.tier === 'object' && 'values' in m.tier && 'advanced' in m.tier.values
    ).map((m) => m.key)
    expect(wrong).toEqual([])
  })

  it('every panel is gated by a tiered boolean flag or explicitly always available', () => {
    const byKey = new Map(SETTINGS_METADATA.map((m) => [m.key, m]))
    for (const meta of Object.values(PANEL_METADATA)) {
      if (!meta.featureKey) {
        expect(meta.minTier, `${meta.id}: no featureKey means always available`).toBe('lite')
        continue
      }
      const flag = byKey.get(meta.featureKey)
      expect(flag?.valueType, `${meta.id} → ${meta.featureKey}`).toBe('boolean')
      expect(flag?.tier, `${meta.id} → ${meta.featureKey}`).toEqual({ min: meta.minTier })
    }
  })

  it("gives every `'ungated'` escape hatch a one-line reason comment", () => {
    const source = readFileSync(new URL('../metadata.ts', import.meta.url), 'utf8')
    const bare = source
      .split('\n')
      .map((line, i) => ({ line: line.trim(), n: i + 1 }))
      .filter(({ line }) => /^tier: 'ungated',?$/.test(line))
      .map(({ n }) => `metadata.ts:${n}`)
    expect(bare, "explain why with `tier: 'ungated' // <reason>`").toEqual([])
  })

  it("keeps per-mode values inside the key's enum", () => {
    for (const m of SETTINGS_METADATA) {
      if (typeof m.tier !== 'object' || !('values' in m.tier) || !m.enum) continue
      for (const value of Object.values(m.tier.values)) {
        expect(m.enum, m.key).toContain(value)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// WS24-6: the switch summary lists effective changes only, after overrides.
// ---------------------------------------------------------------------------

/** Resolved getter for a stored mode plus overrides, as the store merges them. */
function resolved(
  mode: 'lite' | 'nimble' | 'advanced',
  overrides: Partial<SettingsSchema> = {}
): (key: keyof SettingsSchema) => SettingsSchema[keyof SettingsSchema] {
  const all = { ...SETTINGS_DEFAULTS, ...resolveModeDefaults(mode), ...overrides }
  return (key) => all[key]
}

describe('MODE_SETTING_KEYS', () => {
  it('holds visible gated keys only', () => {
    expect(MODE_SETTING_KEYS.has('panels.enabled.git')).toBe(true)
    expect(MODE_SETTING_KEYS.has('layout.allowEditorMode')).toBe(true)
    expect(MODE_SETTING_KEYS.has('experience.mode')).toBe(false)
    expect(MODE_SETTING_KEYS.has('startup.reopenLastProject')).toBe(false)
    for (const m of SETTINGS_METADATA) {
      if (m.hidden) expect(MODE_SETTING_KEYS.has(m.key), m.key).toBe(false)
    }
  })
})

describe('modeSwitchChanges', () => {
  it('lists gains from Lite to Advanced but not a kept override', () => {
    const kept = new Set<keyof SettingsSchema>(['panels.enabled.git'])
    const changes = modeSwitchChanges(
      resolved('lite', { 'panels.enabled.git': true }),
      'advanced',
      kept
    )
    const keys = changes.map((c) => c.key)
    expect(keys).toContain('panels.enabled.editor')
    expect(keys).toContain('panels.enabled.ouro')
    expect(keys).not.toContain('panels.enabled.git')
    expect(changes.find((c) => c.key === 'panels.enabled.editor')).toEqual({
      key: 'panels.enabled.editor',
      from: false,
      to: true
    })
  })

  it('turns a customization off when the switch resets it', () => {
    const changes = modeSwitchChanges(
      resolved('advanced', { 'panels.enabled.git': true }),
      'lite',
      new Set()
    )
    expect(changes.find((c) => c.key === 'panels.enabled.git')).toMatchObject({ to: false })
  })

  it('reports nothing when switching to the current mode', () => {
    expect(modeSwitchChanges(resolved('nimble'), 'nimble', new Set())).toEqual([])
  })
})
