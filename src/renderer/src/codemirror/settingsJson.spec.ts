import { EditorState } from '@codemirror/state'
import { setSettingsFilePath } from '@renderer/stores/settings'
import { buildSettingsJsonSchema, SETTINGS_METADATA } from '@shared/settings'
import { json5 } from 'codemirror-json5'
import { stateExtensions } from 'codemirror-json-schema'
import { json5SchemaLinter } from 'codemirror-json-schema/json5'
import type { JSONSchema7 } from 'json-schema'
import { describe, expect, it } from 'vitest'
import { isSettingsFile, settingsJsonExtensions } from './settingsJson'

// ---------------------------------------------------------------------------
// WS15-9: settings.json validation moved off the previous engine's JSON worker
// onto codemirror-json-schema. These assert the generated schema still says what
// the old diagnostics-options schema said, and that a pruned key is now an
// error rather than silently accepted.
// ---------------------------------------------------------------------------

const SETTINGS_PATH = '/home/test/.config/Kleron/settings.json'

/** Diagnostics the schema linter reports for a settings.json document. */
function diagnose(doc: string): ReturnType<ReturnType<typeof json5SchemaLinter>> {
  const schema = buildSettingsJsonSchema() as unknown as JSONSchema7
  const state = EditorState.create({ doc, extensions: [json5(), stateExtensions(schema)] })
  // The lint source only reads `view.state`.
  return json5SchemaLinter()({ state } as never)
}

describe('buildSettingsJsonSchema', () => {
  it('describes exactly the keys the app accepts', () => {
    const schema = buildSettingsJsonSchema()
    expect(Object.keys(schema.properties).sort()).toEqual(
      SETTINGS_METADATA.map((m) => m.key as string).sort()
    )
  })

  it('rejects unknown keys outright', () => {
    expect(buildSettingsJsonSchema().additionalProperties).toBe(false)
  })

  it('carries enum, range and type constraints across from the metadata', () => {
    const { properties } = buildSettingsJsonSchema()
    expect(properties['editor.wordWrap']).toMatchObject({ type: 'string', enum: ['off', 'on'] })
    expect(properties['editor.fontSize']).toMatchObject({ type: 'number', minimum: 8, maximum: 32 })
    expect(properties['editor.matchBrackets']).toMatchObject({ type: 'boolean' })
  })

  it('has no property for a key the CodeMirror prune removed', () => {
    const { properties } = buildSettingsJsonSchema()
    for (const key of [
      'editor.minimap',
      'editor.theme',
      'editor.stickyScroll',
      'editor.inlayHints'
    ])
      expect(properties, key).not.toHaveProperty(key)
  })
})

describe('settings.json diagnostics', () => {
  it('accepts a valid document, comments and all', () => {
    const doc = [
      '{',
      '  // the editor is small on purpose',
      '  "editor.fontSize": 15,',
      '  "editor.wordWrap": "on"',
      '}'
    ].join('\n')
    expect(diagnose(doc)).toHaveLength(0)
  })

  it('flags a key that no longer exists', () => {
    expect(diagnose('{ "editor.minimap": true }').length).toBeGreaterThan(0)
  })

  it('flags a typo'.trim(), () => {
    expect(diagnose('{ "editor.fontSizee": 15 }').length).toBeGreaterThan(0)
  })

  it('flags an enum state that was dropped in the prune', () => {
    expect(diagnose('{ "editor.wordWrap": "bounded" }').length).toBeGreaterThan(0)
  })

  it('flags the old string value for a key that became a boolean', () => {
    expect(diagnose('{ "editor.matchBrackets": "always" }').length).toBeGreaterThan(0)
    expect(diagnose('{ "editor.matchBrackets": true }')).toHaveLength(0)
  })

  it('flags a number outside its metadata range', () => {
    expect(diagnose('{ "editor.fontSize": 999 }').length).toBeGreaterThan(0)
  })
})

describe('settingsJsonExtensions', () => {
  it('only attaches to the app settings.json', () => {
    setSettingsFilePath(SETTINGS_PATH)

    expect(isSettingsFile(SETTINGS_PATH)).toBe(true)
    // A project's own settings.json must not be validated against our schema.
    expect(isSettingsFile('/home/test/project/.vscode/settings.json')).toBe(false)
    expect(isSettingsFile(undefined)).toBe(false)

    expect(settingsJsonExtensions('/home/test/project/main.ts')).toEqual([])
    expect(settingsJsonExtensions(SETTINGS_PATH)).not.toEqual([])
  })
})
