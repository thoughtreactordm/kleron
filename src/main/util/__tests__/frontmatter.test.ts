// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parse, stringify } from '../frontmatter'

const ROUND_TRIP_FIXTURES = [
  {
    name: 'kanban card with labels, timestamps, workstream metadata and markdown body',
    raw: [
      '---',
      'taskId: 01J9XYZ1234567890ABCDEFGHJ',
      "title: 'Tracker foundation: shared types, snapshot store & settings'",
      'status: in-progress',
      'priority: high',
      'labels:',
      '  - phase-2',
      '  - data',
      '  - trackers',
      'workstream: WS50',
      'workstreamId: WS50-5',
      'wave: Phase 2 · Wave 1',
      'branch: ws50/tracker-foundation',
      "created: '2026-12-05T18:46:29.745Z'",
      "updated: '2026-12-05T18:46:29.745Z'",
      'order: 1',
      '---',
      'Spec: [[spec-kanban-v2]] §5.1.',
      '',
      '## Scope',
      '',
      '- Shared types',
      '- SQLite snapshot store',
      ''
    ].join('\n')
  },
  {
    name: 'wiki document with special YAML characters, folded title and wikilinks',
    raw: [
      '---',
      "title: 'Spec: Kanban v2 — Local-First Workbench [v2, locked]'",
      "created: '2026-12-05T01:05:00.000Z'",
      "updated: '2026-12-05T01:05:00.000Z'",
      'tags:',
      '  - spec',
      '  - kanban',
      '---',
      '# Spec: Kanban v2',
      '',
      'Supersedes [[spec-spec-to-ship]].',
      ''
    ].join('\n')
  },
  {
    name: 'card with foreign Obsidian frontmatter keys and empty body',
    raw: [
      '---',
      'taskId: 01J9XYZ1234567890ABCDEFGHK',
      'title: Preserve foreign keys',
      'status: todo',
      'customFlag: true',
      'aliases:',
      '  - alias-one',
      '---',
      '',
      ''
    ].join('\n')
  }
]

describe('frontmatter round-trip on representative card and wiki fixtures', () => {
  // Card and wiki files are serialized with gray-matter-compatible YAML; a save
  // that re-serializes unchanged frontmatter must not rewrite a single byte
  // (WS16-21). Tested against static fixtures rather than live editable notes.
  it.each(ROUND_TRIP_FIXTURES)('reproduces $name byte for byte', ({ raw }) => {
    const { data, content } = parse(raw)
    expect(stringify(content, data)).toBe(raw)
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
