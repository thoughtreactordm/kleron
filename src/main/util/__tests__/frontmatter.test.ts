// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse, stringify } from '../frontmatter'

const REPO = path.resolve(__dirname, '../../../..')

function markdownUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return markdownUnder(p)
    return e.name.endsWith('.md') ? [p] : []
  })
}

describe('frontmatter round-trip on the real board and wiki', () => {
  // Card and wiki files are git-tracked; a save that re-serializes unchanged
  // frontmatter must not rewrite a single byte (WS16-21).
  const files = ['.kleron/board', '.kleron/wiki'].flatMap((d) => markdownUnder(path.join(REPO, d)))

  it('finds files to check', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it('reproduces every file byte for byte', () => {
    const changed = files.filter((f) => {
      const raw = fs.readFileSync(f, 'utf8')
      const { data, content } = parse(raw)
      return stringify(content, data) !== raw
    })
    expect(changed.map((f) => path.relative(REPO, f))).toEqual([])
  })
})

describe('stringify keeps gray-matter output', () => {
  it('writes the card shapes gray-matter wrote', () => {
    const out = stringify('Body\n', {
      title: 'Replace gray-matter, keep output',
      status: 'backlog',
      labels: ['dependencies', 'supply-chain'],
      created: '2026-09-23T16:50:39.092Z',
      ratio: 'a:b',
      tag: 'c#sharp',
      order: 3,
      blank: ''
    })
    expect(out).toBe(
      [
        '---',
        "title: 'Replace gray-matter, keep output'",
        'status: backlog',
        'labels:',
        '  - dependencies',
        '  - supply-chain',
        "created: '2026-09-23T16:50:39.092Z'",
        "ratio: 'a:b'",
        'tag: c#sharp',
        'order: 3',
        "blank: ''",
        '---',
        'Body',
        ''
      ].join('\n')
    )
  })

  it('ends an empty body with a blank line', () => {
    expect(stringify('', { title: 'T' })).toBe('---\ntitle: T\n---\n\n')
  })

  it('omits the block when there is no data', () => {
    expect(stringify('Body', {})).toBe('Body\n')
  })

  it('folds long titles the way js-yaml v3 did', () => {
    const title = 'word '.repeat(20).trim()
    expect(parse(stringify('', { title })).data.title).toBe(title)
    expect(stringify('', { title })).toMatch(/^---\ntitle: >-\n {2}word/)
  })
})

describe('parse', () => {
  it('splits data from the body and drops one line break after the closer', () => {
    expect(parse('---\na: 1\n---\n\n# H\n')).toEqual({ data: { a: 1 }, content: '\n# H\n' })
    expect(parse('---\r\na: 1\r\n---\r\nbody')).toEqual({ data: { a: 1 }, content: 'body' })
  })

  it('returns the input untouched when there is no frontmatter', () => {
    expect(parse('# Just a body\n')).toEqual({ data: {}, content: '# Just a body\n' })
    expect(parse('----\na: 1\n----\n')).toEqual({ data: {}, content: '----\na: 1\n----\n' })
    expect(parse('')).toEqual({ data: {}, content: '' })
  })

  it('strips a byte-order mark', () => {
    expect(parse('﻿---\na: 1\n---\nx')).toEqual({ data: { a: 1 }, content: 'x' })
  })

  it('treats an unclosed block as all frontmatter', () => {
    expect(parse('---\na: 1\n')).toEqual({ data: { a: 1 }, content: '' })
  })

  it('reads an empty or comment-only block as no data', () => {
    expect(parse('---\n---\nbody')).toEqual({ data: {}, content: 'body' })
    expect(parse('---\n# note\n---\nbody')).toEqual({ data: {}, content: 'body' })
  })

  it('ignores a block that is not a mapping', () => {
    expect(parse('---\n- a\n---\nbody').data).toEqual({})
  })

  it('throws on malformed YAML so callers can report it', () => {
    expect(() => parse('---\na: [1\n---\n')).toThrow()
  })
})
