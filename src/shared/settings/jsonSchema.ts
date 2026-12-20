// ---------------------------------------------------------------------------
// Settings JSON Schema — generated from SETTINGS_METADATA
// ---------------------------------------------------------------------------
//
// One draft-07 schema describing every key settings.json accepts. It drives the
// `codemirror-json-schema` linter, completion and hover when settings.json is
// open in an editor tab, so the file gets the same validation the settings UI
// enforces through `SettingsService.validateValue`.

import { SETTINGS_METADATA } from './metadata'

/** Minimal draft-07 shape — enough for the fields the builder emits. */
export interface SettingsJsonSchema {
  $schema: string
  type: 'object'
  title: string
  additionalProperties: false
  properties: Record<string, Record<string, unknown>>
}

/**
 * Build the settings.json schema from the per-key metadata. Keys, types, enums
 * and ranges all come from `SETTINGS_METADATA`, so a pruned or renamed key
 * disappears from the schema on the same commit it leaves the app.
 */
export function buildSettingsJsonSchema(): SettingsJsonSchema {
  const properties: Record<string, Record<string, unknown>> = {}

  for (const meta of SETTINGS_METADATA) {
    const prop: Record<string, unknown> = { description: meta.description }

    switch (meta.valueType) {
      case 'boolean':
        prop.type = meta.nullable ? ['boolean', 'null'] : 'boolean'
        break
      case 'number':
        prop.type = meta.nullable ? ['number', 'null'] : 'number'
        if (meta.min !== undefined) prop.minimum = meta.min
        if (meta.max !== undefined) prop.maximum = meta.max
        if (meta.enum) prop.enum = meta.enum.map(Number)
        break
      case 'string':
        prop.type = meta.nullable ? ['string', 'null'] : 'string'
        if (meta.enum) prop.enum = [...meta.enum]
        break
      case 'string[]':
        prop.type = meta.nullable ? ['array', 'null'] : 'array'
        prop.items = { type: 'string' }
        break
      case 'record':
        prop.type = meta.nullable ? ['object', 'null'] : 'object'
        prop.additionalProperties = { type: 'string' }
        break
    }

    prop.default = meta.default
    if (meta.secret) {
      prop.writeOnly = true
      prop.description = `${meta.description} Encrypted at rest; do not paste plaintext keys into this file — use Settings → Providers.`
    }
    properties[meta.key as string] = prop
  }

  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    type: 'object',
    title: 'Kleron Settings',
    additionalProperties: false,
    properties
  }
}
