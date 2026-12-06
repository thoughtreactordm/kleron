// Schema bundling (§7.3): zod resolves only one-level `#/<defs>/<name>` refs,
// so each external target becomes its own top-level def.

import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { compileSchema, loadSchema, validateRecord } from '../schema'

let root: string
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function project(files: Record<string, unknown>): string {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-schema-'))
  for (const [rel, value] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), JSON.stringify(value))
  }
  return root
}

describe('loadSchema', () => {
  it('flattens refs local to an external file, under draft-07 definitions', async () => {
    project({
      'schemas/item.json': {
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'object',
        properties: { price: { $ref: 'shared/common.json#/definitions/money' } }
      },
      'schemas/shared/common.json': {
        definitions: {
          money: {
            type: 'object',
            properties: { amount: { $ref: '#/definitions/cents' } }
          },
          cents: { type: 'integer', minimum: 0 }
        }
      }
    })
    const { schema, files } = await loadSchema(root, 'schemas/item.json')
    expect(files).toHaveLength(2)
    expect(schema).toMatchObject({
      properties: { price: { $ref: '#/definitions/money' } },
      definitions: {
        money: { properties: { amount: { $ref: '#/definitions/cents' } } },
        cents: { type: 'integer' }
      }
    })
    const { validator } = compileSchema(schema)
    expect(validateRecord(validator!, { price: { amount: 5 } })).toEqual([])
    expect(validateRecord(validator!, { price: { amount: -1 } })[0].path).toBe('price.amount')
  })

  it('refuses refs that leave the project or go remote', async () => {
    project({ 'a.json': { properties: { x: { $ref: '../outside.json' } } } })
    await expect(loadSchema(root, 'a.json')).rejects.toThrow(/leaves the project root/)
    fs.writeFileSync(
      path.join(root, 'a.json'),
      JSON.stringify({ properties: { x: { $ref: 'https://example.com/s.json' } } })
    )
    await expect(loadSchema(root, 'a.json')).rejects.toThrow(/remote \$ref/)
  })
})
