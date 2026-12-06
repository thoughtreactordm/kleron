import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { parseModelFile } from '../modelFile'
import { compileGlob } from '../glob'

const fixture = (name: string): string =>
  fs.readFileSync(path.resolve(__dirname, `../__fixtures__/${name}/.kleron/model.json`), 'utf8')

const model = (types: Record<string, unknown>): string => JSON.stringify({ version: 1, types })

describe('parseModelFile', () => {
  it('reads both fixture declarations without diagnostics', () => {
    const web = parseModelFile(fixture('web-app'))
    expect(web.diagnostics).toEqual([])
    expect(web.types.map((t) => t.id)).toEqual(['category', 'product', 'order'])
    expect(web.types[0]).toMatchObject({ idField: 'slug', titleField: 'name', label: 'Category' })
    expect(web.types[2].schemaPath).toBeUndefined()

    const story = parseModelFile(fixture('story-vault'))
    expect(story.diagnostics).toEqual([])
    expect(story.types.find((t) => t.id === 'place')?.titleField).toBeUndefined()
  })

  it('rejects the whole file for a version other than 1', () => {
    const parsed = parseModelFile(JSON.stringify({ version: 2, types: {} }))
    expect(parsed.types).toEqual([])
    expect(parsed.diagnostics).toHaveLength(1)
  })

  it('reports invalid JSON', () => {
    expect(parseModelFile('{').diagnostics[0]).toMatch(/not valid JSON/)
  })

  it('drops a type with a fatal problem and keeps the rest', () => {
    const parsed = parseModelFile(
      model({
        'Bad.Id': { source: { kind: 'json-dir', path: 'a' }, schema: 's.json' },
        noid: { source: { kind: 'json-file', path: 'a.json' }, schema: 's.json' },
        escape: { source: { kind: 'json-dir', path: '../outside' }, schema: 's.json' },
        abs: { source: { kind: 'json-dir', path: '/etc' }, schema: 's.json' },
        noschema: { source: { kind: 'frontmatter', glob: '*.md' } },
        kind: { source: { kind: 'yaml', path: 'a.yml' }, schema: 's.json' },
        ok: { source: { kind: 'frontmatter', glob: 'notes/*.md' }, schema: 's.json' }
      })
    )
    expect(parsed.types.map((t) => t.id)).toEqual(['ok'])
    expect(parsed.diagnostics).toHaveLength(6)
    expect(parsed.diagnostics.join('\n')).toMatch(
      /type "escape": "source.path" leaves the project root/
    )
    expect(parsed.diagnostics.join('\n')).toMatch(/type "noid": a json-file type needs "id"/)
  })

  it('keeps a type with non-fatal problems and lists them on it', () => {
    const parsed = parseModelFile(
      model({
        order: { source: { kind: 'sqlite', path: 'dev.db', table: 'orders' }, schema: 'x.json' },
        note: {
          source: { kind: 'frontmatter', glob: 'notes/*.md' },
          schema: 's.json',
          id: 'slug',
          relations: { owner: 'person', order: 'order' }
        }
      })
    )
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.types[0].diagnostics[0]).toMatch(/"schema" is ignored/)
    expect(parsed.types[1].relations).toEqual({ order: 'order' })
    expect(parsed.types[1].diagnostics).toHaveLength(2)
  })
})

describe('compileGlob', () => {
  it('matches one segment with * and any depth with **', () => {
    const flat = compileGlob('story/characters/*.md')
    expect(flat).toMatchObject({ base: 'story/characters', recursive: false })
    expect(flat.matches('story/characters/mira-vell.md')).toBe(true)
    expect(flat.matches('story/characters/sub/x.md')).toBe(false)

    const deep = compileGlob('story/places/**/*.md')
    expect(deep).toMatchObject({ base: 'story/places', recursive: true })
    expect(deep.matches('story/places/harrowgate.md')).toBe(true)
    expect(deep.matches('story/places/coast/saltmarsh.md')).toBe(true)
    expect(deep.matches('story/places/coast/saltmarsh.txt')).toBe(false)
  })
})
