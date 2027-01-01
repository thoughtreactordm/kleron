import { describe, expect, it } from 'vitest'
import {
  BLUEPRINT_LAYOUT_PRESETS,
  BUILT_IN_BLUEPRINTS,
  BUILT_IN_BLUEPRINT_IDS,
  BlueprintSchema,
  normalizeBlueprintLayoutPreset,
  slugifyBlueprintId,
  validateBlueprint,
  type BlueprintDefinition
} from '../blueprints'

describe('slugifyBlueprintId', () => {
  it('normalizes names into lowercase hyphenated ASCII slugs', () => {
    expect(slugifyBlueprintId('Electron + Nuxt UI Starter')).toBe('electron-nuxt-ui-starter')
    expect(slugifyBlueprintId('  Café & Résumé!  ')).toBe('cafe-resume')
    expect(slugifyBlueprintId('ESP32_S3__Synth')).toBe('esp32-s3-synth')
  })

  it('returns empty string for non-alphanumeric input and caps length at 64 chars', () => {
    expect(slugifyBlueprintId('!!! ---')).toBe('')
    expect(slugifyBlueprintId('a'.repeat(100))).toHaveLength(64)
  })
})

describe('normalizeBlueprintLayoutPreset', () => {
  it('accepts all current layout presets and normalizes legacy Orchestration to Standard', () => {
    for (const preset of BLUEPRINT_LAYOUT_PRESETS) {
      expect(normalizeBlueprintLayoutPreset(preset)).toBe(preset)
    }
    expect(normalizeBlueprintLayoutPreset('Orchestration')).toBe('Standard')
    expect(normalizeBlueprintLayoutPreset(' Orchestration ')).toBe('Standard')
  })

  it('rejects unknown or non-string presets', () => {
    expect(normalizeBlueprintLayoutPreset('Custom')).toBeNull()
    expect(normalizeBlueprintLayoutPreset('')).toBeNull()
    expect(normalizeBlueprintLayoutPreset(42)).toBeNull()
  })
})

describe('BUILT_IN_BLUEPRINTS', () => {
  it('ships the 6 spec-HB21 built-in blueprints with expected ids, icons, presets, and panels', () => {
    expect(BUILT_IN_BLUEPRINTS.map((b) => b.id)).toEqual([
      'web',
      'embedded',
      'game',
      'cli',
      'writing',
      'blank'
    ])
    expect(BUILT_IN_BLUEPRINT_IDS.size).toBe(6)

    const byId = Object.fromEntries(BUILT_IN_BLUEPRINTS.map((b) => [b.id, b]))
    expect(byId.web).toMatchObject({
      name: 'Web App',
      icon: 'i-tabler-world',
      recommendedPreset: 'Designer',
      recommendedPanels: ['Explorer', 'Editor', 'Preview', 'Terminal']
    })
    expect(byId.embedded).toMatchObject({
      name: 'Embedded & Electronics',
      icon: 'i-tabler-cpu',
      recommendedPreset: 'Agentic',
      recommendedPanels: ['Explorer', 'Editor', 'Terminal', 'Wiki']
    })
    expect(byId.game).toMatchObject({
      name: 'Game Dev',
      icon: 'i-tabler-device-gamepad-2',
      recommendedPreset: 'Agentic',
      recommendedPanels: ['Explorer', 'Editor', 'Kanban', 'Terminal']
    })
    expect(byId.cli).toMatchObject({
      name: 'CLI / Systems Tool',
      icon: 'i-tabler-terminal-2',
      recommendedPreset: 'Minimal',
      recommendedPanels: ['Explorer', 'Editor', 'Terminal']
    })
    expect(byId.writing).toMatchObject({
      name: 'Writing & Knowledge',
      icon: 'i-tabler-book-2',
      recommendedPreset: 'Writing',
      recommendedPanels: ['Wiki', 'Editor']
    })
    expect(byId.blank).toMatchObject({
      name: 'Blank Space',
      icon: 'i-tabler-box',
      recommendedPreset: 'Standard',
      recommendedPanels: ['Explorer', 'Editor']
    })
  })

  it('passes schema validation with complete domain-tailored seeds for every built-in', () => {
    expect(BlueprintSchema.version).toBe(1)
    for (const bp of BUILT_IN_BLUEPRINTS) {
      const checked = validateBlueprint(bp)
      expect(checked.ok, `${bp.id} failed validation`).toBe(true)
      expect(bp.builtin).toBe(true)
      expect(bp.tagline.trim().length).toBeGreaterThan(0)
      expect(bp.gitignore.trim().length).toBeGreaterThan(0)
      expect(bp.agentsMd.trim().length).toBeGreaterThan(0)
      expect(bp.setupPlaybook.trim().length).toBeGreaterThan(0)
      expect(bp.wikiSeed.length).toBeGreaterThan(0)
      expect(bp.kanbanSeed.length).toBeGreaterThan(0)
    }
  })
})

describe('validateBlueprint', () => {
  const validCustom: BlueprintDefinition = {
    id: 'my-starter',
    name: 'My Starter',
    tagline: 'Custom template',
    category: 'Custom',
    icon: 'i-tabler-bookmark',
    builtin: false,
    recommendedPreset: 'Standard',
    recommendedPanels: ['Explorer', 'Editor'],
    gitignore: 'node_modules/\n',
    agentsMd: '# AGENTS.md\n',
    setupPlaybook: 'Ask the user for stack choices.',
    wikiSeed: [{ title: 'Notes', slug: 'notes', content: '# Notes\n' }],
    kanbanSeed: [{ title: 'First task', status: 'todo', labels: ['setup'] }],
    sourceSpace: 'demo-space',
    createdAt: '2026-12-30T00:00:00.000Z'
  }

  it('accepts a valid custom blueprint and normalizes legacy Orchestration presets', () => {
    const res = validateBlueprint({
      ...validCustom,
      recommendedPreset: 'Orchestration'
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.blueprint.recommendedPreset).toBe('Standard')
      expect(res.blueprint.id).toBe('my-starter')
      expect(res.blueprint.sourceSpace).toBe('demo-space')
    }
  })

  it('rejects non-objects and reports all schema errors clearly', () => {
    expect(validateBlueprint(null)).toEqual({
      ok: false,
      errors: ['Blueprint must be a JSON object.']
    })

    const bad = validateBlueprint({
      id: '!!!',
      name: '',
      tagline: 123,
      category: 'UnknownCategory',
      icon: '',
      recommendedPreset: 'NonExistent',
      recommendedPanels: ['Explorer', 42],
      gitignore: null,
      agentsMd: undefined,
      setupPlaybook: false,
      wikiSeed: [{ title: '', slug: 'x', content: 'ok' }],
      kanbanSeed: [{ title: 'ok', labels: [123] }]
    })
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.errors.length).toBeGreaterThanOrEqual(8)
    }
  })
})
