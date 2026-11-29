import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { SETTINGS_DEFAULTS, SETTINGS_METADATA } from '@shared/settings'

// A setting's description is one short sentence. It is the single copy that
// the Settings tab (via `desc()`), settings search, the JSON schema and the
// agent settings tool all show, so detail and caveats belong in the tab's own
// alert or hint, not here.
const MAX_DESCRIPTION = 120

const SETTINGS_DIR = join(__dirname, '../../../renderer/src/components/settings')

describe('settings descriptions', () => {
  it(`keeps every description to one line of at most ${MAX_DESCRIPTION} characters`, () => {
    const long = SETTINGS_METADATA.filter((m) => m.description.length > MAX_DESCRIPTION).map(
      (m) => `${m.key} (${m.description.length})`
    )
    expect(long).toEqual([])
  })

  it('gives every setting a description ending in a full stop', () => {
    const bad = SETTINGS_METADATA.filter((m) => !/[.!?]$/.test(m.description)).map((m) => m.key)
    expect(bad).toEqual([])
  })

  it('declares the same default in metadata as SETTINGS_DEFAULTS', () => {
    const drift = SETTINGS_METADATA.filter(
      (m) =>
        JSON.stringify(m.default) !==
        JSON.stringify(SETTINGS_DEFAULTS[m.key as keyof typeof SETTINGS_DEFAULTS])
    ).map((m) => m.key)
    expect(drift).toEqual([])
  })

  it('never hardcodes a description for a field labelled from metadata', () => {
    // A tab that labels a field with label('key') reads its text with desc('key'),
    // so the tab and settings search cannot drift apart. Tabs that phrase a
    // setting for a narrower context (the per-project workstream override) opt out.
    const OPT_OUT = new Set(['SettingsWorkstreamProjectOverride.vue'])
    const ALLOWED_KEYS = new Set(['familiar.connector.discord.token']) // setup steps
    const offenders: string[] = []
    for (const file of readdirSync(SETTINGS_DIR).filter((f) => f.endsWith('.vue'))) {
      if (OPT_OUT.has(file)) continue
      const source = readFileSync(join(SETTINGS_DIR, file), 'utf8')
      for (const [tag] of source.matchAll(/<UFormField\b[^>]*?>/gs)) {
        const key = tag.match(/:label="label\('([^']+)'\)"/)?.[1]
        if (key && !ALLOWED_KEYS.has(key) && /\sdescription="/.test(tag)) {
          offenders.push(`${file}: ${key}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
