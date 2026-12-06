import { describe, expect, it } from 'vitest'
import type { ModelRecord, ModelType } from '@shared/projectModel'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import {
  cellText,
  diffRecord,
  formFields,
  getPath,
  setPath,
  tableColumns,
  titleKey,
  type FieldSpec
} from '../inspectorSchema'
import { buildEntityCard } from '../entityContextCard'
import { readInspectorParams } from '../../composables/useInspectorPanel'

// The web-app fixture's product schema as WS3-15 bundles it: the external
// `common.schema.json#/$defs/money` flattened into a top-level def.
const productSchema = {
  type: 'object',
  required: ['name', 'price', 'status', 'categoryId'],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    summary: { type: 'string', description: 'One-line pitch' },
    price: { $ref: '#/$defs/common.schema.json__money' },
    status: { type: 'string', enum: ['draft', 'active', 'retired'], default: 'draft' },
    featured: { type: 'boolean', default: false },
    stock: { type: 'integer', minimum: 0 },
    rating: { type: 'number', minimum: 0, maximum: 5 },
    categoryId: { type: 'string' },
    tags: { type: 'array', items: { type: 'string' }, uniqueItems: true },
    images: {
      type: 'array',
      items: {
        type: 'object',
        required: ['src'],
        properties: { src: { type: 'string', format: 'uri' }, alt: { type: 'string' } }
      }
    },
    dimensions: {
      type: 'object',
      properties: { widthMm: { type: 'number' }, heightMm: { type: 'number' } }
    },
    shipping: { oneOf: [{ $ref: '#/$defs/digital' }, { $ref: '#/$defs/physical' }] },
    launchedAt: { type: 'string', format: 'date-time' },
    supportEmail: { type: 'string', format: 'email' },
    related: { type: 'array', items: { type: 'string' } },
    metadata: { type: 'object', additionalProperties: { type: 'string' } }
  },
  $defs: {
    'common.schema.json__money': {
      type: 'object',
      required: ['amount', 'currency'],
      properties: {
        amount: { type: 'integer', minimum: 0 },
        currency: { type: 'string', enum: ['USD', 'EUR', 'GBP'] }
      }
    },
    digital: { type: 'object', properties: { kind: { const: 'digital' } } },
    physical: { type: 'object', properties: { kind: { const: 'physical' } } }
  },
  additionalProperties: false
}

function modelType(over: Partial<ModelType> = {}): ModelType {
  return {
    id: 'product',
    label: 'Product',
    titleField: 'name',
    schema: productSchema,
    source: { kind: 'json-dir', path: 'data/products' },
    writable: true,
    idStable: true,
    relations: { categoryId: 'category', related: 'product' },
    diagnostics: [],
    ...over
  }
}

const byKey = (fields: FieldSpec[]): Record<string, FieldSpec> =>
  Object.fromEntries(fields.map((f) => [f.key, f]))

describe('formFields', () => {
  const fields = byKey(formFields(modelType()))

  it('maps the §7.3 table onto controls', () => {
    expect(fields.name.kind).toBe('text')
    expect(fields.status).toMatchObject({ kind: 'enum', options: ['draft', 'active', 'retired'] })
    expect(fields.featured.kind).toBe('boolean')
    expect(fields.stock).toMatchObject({ kind: 'integer', minimum: 0 })
    expect(fields.rating).toMatchObject({ kind: 'number', minimum: 0, maximum: 5 })
    expect(fields.tags.kind).toBe('tags')
    expect(fields.launchedAt.kind).toBe('datetime')
    expect(fields.supportEmail.kind).toBe('email')
    expect(fields.summary.description).toBe('One-line pitch')
  })

  it('uses relations from model.json for top-level fields', () => {
    expect(fields.categoryId).toMatchObject({ kind: 'relation', relation: 'category' })
    expect(fields.related).toMatchObject({ kind: 'relation-multi', relation: 'product' })
  })

  it('nests objects (through $ref) and arrays of objects with dotted names', () => {
    expect(fields.price.kind).toBe('object')
    expect(fields.price.children?.map((c) => [c.name, c.kind, c.required])).toEqual([
      ['price.amount', 'integer', true],
      ['price.currency', 'enum', true]
    ])
    expect(fields.images.kind).toBe('object-array')
    // Item fields are named from the item root; the form prefixes `images.<i>.`.
    expect(fields.images.children?.map((c) => [c.name, c.kind])).toEqual([
      ['src', 'url'],
      ['alt', 'text']
    ])
    expect(fields.dimensions.children?.map((c) => c.name)).toEqual([
      'dimensions.widthMm',
      'dimensions.heightMm'
    ])
  })

  it('falls back to a JSON field for unions and maps', () => {
    expect(fields.shipping.kind).toBe('json')
    expect(fields.metadata.kind).toBe('json')
  })

  it('falls back for recursion, deep nesting and odd type arrays', () => {
    const schema = {
      type: 'object',
      properties: {
        tree: { $ref: '#/$defs/node' },
        deep: {
          type: 'object',
          properties: {
            a: { type: 'object', properties: { b: { type: 'object', properties: {} } } }
          }
        },
        either: { type: ['string', 'number'] },
        maybe: { type: ['string', 'null'] },
        grid: { type: 'array', items: { type: 'array', items: { type: 'number' } } }
      },
      $defs: {
        node: {
          type: 'object',
          properties: { child: { $ref: '#/$defs/node' }, label: { type: 'string' } }
        }
      }
    }
    const f = byKey(formFields(modelType({ schema, relations: {} })))
    expect(f.tree.kind).toBe('object')
    expect(byKey(f.tree.children!).child.kind).toBe('json')
    const a = byKey(f.deep.children!).a
    expect(a.kind).toBe('object')
    expect(byKey(a.children!).b.kind).toBe('json')
    expect(f.either.kind).toBe('json')
    expect(f.maybe).toMatchObject({ kind: 'text', nullable: true })
    expect(f.grid.kind).toBe('json')
  })

  it('shows the json-file id read-only and adds $body for front matter', () => {
    const category = byKey(
      formFields(
        modelType({
          schema: { type: 'object', properties: { slug: { type: 'string' } } },
          idField: 'slug',
          relations: {}
        })
      )
    )
    expect(category.slug.kind).toBe('id')

    const notes = formFields(
      modelType({
        schema: { type: 'object', properties: { title: { type: 'string' } } },
        source: { kind: 'frontmatter', glob: 'notes/*.md' },
        relations: {}
      })
    )
    expect(notes.at(-1)).toMatchObject({ key: '$body', kind: 'markdown' })
  })
})

describe('tableColumns', () => {
  it('puts the title field first and offers enum and boolean filters', () => {
    const cols = tableColumns(modelType({ titleField: 'categoryId' }))
    expect(cols[0].key).toBe('categoryId')
    const status = cols.find((c) => c.key === 'status')
    expect(status?.options).toEqual(['draft', 'active', 'retired'])
    expect(cols.find((c) => c.key === 'featured')?.boolean).toBe(true)
  })

  it('defaults the title to `title`, then `name` (§7.1)', () => {
    expect(titleKey(modelType({ titleField: undefined }))).toBe('name')
    expect(
      titleKey(
        modelType({
          titleField: undefined,
          schema: { properties: { title: {}, name: {} } }
        })
      )
    ).toBe('title')
  })
})

describe('cellText', () => {
  it('summarizes values for a cell', () => {
    expect(cellText(undefined)).toBe('')
    expect(cellText(4.7)).toBe('4.7')
    expect(cellText(['a', 'b'])).toBe('a, b')
    expect(cellText([{ src: 'x' }])).toBe('1 item')
    expect(cellText({ amount: 1 })).toBe('{"amount":1}')
    expect(cellText('x'.repeat(100))).toHaveLength(81)
  })
})

describe('diffRecord', () => {
  it('patches changed fields and unsets removed ones, never adding untouched ones', () => {
    const before = { name: 'Knife', stock: 4, tags: ['a'], summary: 'old' }
    const after = { name: 'Knife', stock: 5, tags: ['a', 'b'], summary: undefined }
    expect(diffRecord(before, after)).toEqual({
      patch: { stock: 5, tags: ['a', 'b'] },
      unset: ['summary']
    })
  })
})

describe('getPath / setPath', () => {
  it('reads and writes dotted paths, creating objects and deleting on undefined', () => {
    const state: Record<string, unknown> = { images: [{ src: 'a' }] }
    expect(getPath(state, 'images.0.src')).toBe('a')
    setPath(state, 'price.amount', 100)
    expect(state.price).toEqual({ amount: 100 })
    setPath(state, 'price.amount', undefined)
    expect(state.price).toEqual({})
    setPath(state, 'images.0.alt', 'b')
    expect(getPath(state, 'images.0')).toEqual({ src: 'a', alt: 'b' })
  })
})

describe('buildEntityCard', () => {
  it('carries the RecordRef and the record as stored', () => {
    const record: ModelRecord = {
      ref: { typeId: 'product', recordId: 'chef-knife', spaceId: 's1' },
      title: "Chef's knife",
      data: { name: "Chef's knife", stock: 42 }
    }
    const card = buildEntityCard(record, { id: 'product', label: 'Product' }, 'inspector-2')
    expect(card.type).toBe('entity')
    expect(card.title).toBe("Product: Chef's knife")
    expect(card.source).toEqual({
      panelId: 'inspector-2',
      metadata: { ref: record.ref, typeLabel: 'Product' }
    })
    expect(card.preview).toContain('"stock": 42')
    expect(CONTEXT_CARD_MIME).toBe('application/x-kleron-context-card')
  })
})

describe('readInspectorParams', () => {
  it('defaults to the table and refuses a form without a record', () => {
    expect(readInspectorParams(undefined)).toEqual({ view: 'table' })
    expect(readInspectorParams({ typeId: 'product', view: 'form' })).toEqual({
      typeId: 'product',
      recordId: undefined,
      view: 'table'
    })
    expect(readInspectorParams({ typeId: 'product', recordId: 'a', view: 'form' })).toEqual({
      typeId: 'product',
      recordId: 'a',
      view: 'form'
    })
  })
})
