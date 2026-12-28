import { expect, it } from 'vitest'
import { buildSettingsJsonSchema } from '../jsonSchema'

it('allows any value inside a record setting, not only text', () => {
  const { properties } = buildSettingsJsonSchema()
  // Records of booleans and of objects.
  for (const key of ['widgets.enabled', 'layout.customLayouts']) {
    expect(properties[key]).toMatchObject({ type: 'object', additionalProperties: true })
  }
})
