import { describe, expect, it, vi } from 'vitest'
import {
  newFrontmatterEntry,
  parseFrontmatter,
  readFrontmatter,
  renameFrontmatterEntry,
  splitFrontmatter,
  writeFrontmatter,
  type FrontmatterEntry
} from './frontmatter'

const DOC = [
  '---',
  'title: "Hello: world"',
  'status: draft',
  'count: 3',
  'done: true',
  'due: 2026-10-01',
  'labels: [a, b]',
  'aliases:',
  '  - one',
  "  - 'two'",
  '---',
  '',
  '# Body',
  ''
].join('\n')

/** Edit one entry the way the properties block does: change it and drop its raw lines. */
function edit(content: string, key: string, patch: Partial<FrontmatterEntry>): string {
  const entries = readFrontmatter(content).entries.map((e) =>
    e.key === key ? { ...e, ...patch, raw: undefined } : e
  )
  return writeFrontmatter(content, entries)
}

describe('readFrontmatter', () => {
  it('reads kinds, values and lists', () => {
    const block = readFrontmatter(DOC)
    expect(block.readOnlyReason).toBeNull()
    expect(block.entries.map((e) => [e.key, e.kind, e.value, e.items])).toEqual([
      ['title', 'text', 'Hello: world', undefined],
      ['status', 'text', 'draft', undefined],
      ['count', 'number', '3', undefined],
      ['done', 'boolean', 'true', undefined],
      ['due', 'date', '2026-10-01', undefined],
      ['labels', 'list', '', ['a', 'b']],
      ['aliases', 'list', '', ['one', 'two']]
    ])
  })

  it('reports no block', () => {
    expect(readFrontmatter('# Just a body')).toEqual({
      present: false,
      entries: [],
      readOnlyReason: null
    })
    expect(readFrontmatter('---\n---\nbody').present).toBe(true)
  })

  it('marks nested and block-scalar values complex', () => {
    const block = readFrontmatter('---\nmeta:\n  a: 1\nnote: |\n  text\nok: x\n---\n')
    expect(block.entries.map((e) => [e.key, e.kind])).toEqual([
      ['meta', 'complex'],
      ['note', 'complex'],
      ['ok', 'text']
    ])
    expect(block.readOnlyReason).toBeNull()
  })

  it('makes the block read-only for comments and anchors', () => {
    expect(readFrontmatter('---\n# note\na: 1\n---\n').readOnlyReason).toMatch(/comments/)
    expect(readFrontmatter('---\na: 1 # why\n---\n').readOnlyReason).toMatch(/comments/)
    expect(readFrontmatter('---\na: &x 1\nb: *x\n---\n').readOnlyReason).toMatch(/anchors/)
  })

  it('keeps the wiki display shape', () => {
    expect(parseFrontmatter(DOC)[5]).toMatchObject({ key: 'labels', items: ['a', 'b'] })
  })
})

describe('writeFrontmatter', () => {
  it('is byte-identical when nothing was edited', () => {
    const crlf = DOC.replace(/\n/g, '\r\n')
    for (const doc of [DOC, crlf, '\uFEFF' + DOC, '---\na:   spaced  \n\nb: 1\n---\nbody']) {
      expect(writeFrontmatter(doc, readFrontmatter(doc).entries)).toBe(doc)
    }
  })

  it('rewrites only the edited entry and keeps key order', () => {
    const next = edit(DOC, 'status', { value: 'final' })
    expect(next).toBe(DOC.replace('status: draft', 'status: final'))
  })

  it('quotes text that would read back as another type', () => {
    for (const value of ['12', 'true', 'a: b', '', ' padded', '#tag', '2026-01-01', 'say "hi"']) {
      const next = edit(DOC, 'status', { value })
      const entry = readFrontmatter(next).entries.find((e) => e.key === 'status')
      expect(entry).toMatchObject({ kind: 'text', value })
    }
  })

  it('round-trips edited lists in their original style', () => {
    const flow = edit(DOC, 'labels', { items: ['x', 'y, z'] })
    expect(flow).toContain('labels: [x, "y, z"]')
    expect(readFrontmatter(flow).entries[5].items).toEqual(['x', 'y, z'])
    const block = edit(DOC, 'aliases', { items: ['three'] })
    expect(block).toContain('aliases:\n  - three\n---')
  })

  it('adds a block to a doc without one, and removes it when emptied', () => {
    const tags = newFrontmatterEntry('list', [])
    const added = writeFrontmatter('# Doc\n', [{ ...tags, items: ['idea'] }])
    expect(added).toBe('---\ntags:\n  - idea\n---\n\n# Doc\n')
    expect(readFrontmatter(added).entries[0]).toMatchObject({ key: 'tags', items: ['idea'] })
    expect(splitFrontmatter(added).body).toBe('# Doc\n')
    expect(writeFrontmatter(added, [])).toBe('# Doc\n')
  })

  it('renames a key in place, keeping its value lines', () => {
    const doc = '---\nmeta:\n  a: 1\nb: 2\n---\n'
    const entries = readFrontmatter(doc).entries
    const next = writeFrontmatter(doc, [renameFrontmatterEntry(entries[0], 'info'), entries[1]])
    expect(next).toBe('---\ninfo:\n  a: 1\nb: 2\n---\n')
  })

  it('picks a free key for new properties', () => {
    expect(newFrontmatterEntry('text', ['property']).key).toBe('property-2')
  })

  it('starts a new date at the local day', () => {
    vi.useFakeTimers()
    vi.stubEnv('TZ', 'America/New_York')
    vi.setSystemTime(new Date('2026-12-25T01:00:00Z'))
    expect(newFrontmatterEntry('date', []).value).toBe('2026-12-24')
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })
})
