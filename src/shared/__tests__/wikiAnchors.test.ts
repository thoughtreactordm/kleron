import { describe, expect, it } from 'vitest'
import {
  addHeadingAnchor,
  anchorSlug,
  anchorTitle,
  listSpecAnchors,
  blockIdsIn,
  findAnchor,
  freeBlockId,
  groupSpecRefs,
  insertSection,
  locateAnchor,
  markSectionRejected,
  parseSpecRef,
  removeSection
} from '../wikiAnchors'
import { parseWikilinks } from '../wiki'

const SPEC = [
  '# Reports export',
  '',
  '| Id | Decision |',
  '| --- | --- |',
  '| H21 | Exports stream to disk. |',
  '| **K5** | A workstream names one spec. |',
  '',
  '## CSV writer ^csv-writer',
  '',
  'Writes rows as they arrive.',
  '',
  '### Quoting',
  '',
  'RFC 4180.',
  '',
  '## Retries',
  '',
  'First line of a paragraph',
  'that ends in an id. ^retry-rule',
  '',
  '- one',
  '- two',
  '',
  '^the-list',
  '',
  '```md',
  '| H99 | inside a fence |',
  '## Fake ^fenced',
  '```'
].join('\n')

describe('parseSpecRef', () => {
  it('parses decision and block refs', () => {
    expect(parseSpecRef('spec-hub#H21')).toEqual({ doc: 'spec-hub', kind: 'decision', id: 'H21' })
    expect(parseSpecRef(' spec-x#^csv-writer ')).toEqual({
      doc: 'spec-x',
      kind: 'block',
      id: 'csv-writer'
    })
  })

  it('accepts the wikilink form with an alias', () => {
    expect(parseSpecRef('[[spec-x#^csv-writer|CSV]]')).toEqual({
      doc: 'spec-x',
      kind: 'block',
      id: 'csv-writer'
    })
  })

  it('rejects refs without a doc or an anchor', () => {
    expect(parseSpecRef('spec-x')).toBeNull()
    expect(parseSpecRef('#H21')).toBeNull()
    expect(parseSpecRef('spec-x#')).toBeNull()
    expect(parseSpecRef('spec-x#^')).toBeNull()
  })
})

describe('findAnchor', () => {
  it('resolves a decision id to its table row', () => {
    expect(findAnchor(SPEC, 'decision', 'H21')).toEqual({
      found: true,
      line: 5,
      kind: 'decision',
      excerpt: 'Exports stream to disk.'
    })
  })

  it('matches a bolded id cell, case-insensitively', () => {
    expect(findAnchor(SPEC, 'decision', 'k5')).toMatchObject({ found: true, line: 6 })
  })

  it('resolves a heading block id to its whole section', () => {
    const hit = findAnchor(SPEC, 'block', 'csv-writer')
    expect(hit).toMatchObject({ found: true, line: 8, kind: 'block' })
    expect(hit.excerpt).toBe(
      '## CSV writer\n\nWrites rows as they arrive.\n\n### Quoting\n\nRFC 4180.'
    )
  })

  it('resolves an inline block id to its paragraph', () => {
    expect(findAnchor(SPEC, 'block', 'retry-rule')).toEqual({
      found: true,
      line: 18,
      kind: 'block',
      excerpt: 'First line of a paragraph\nthat ends in an id.'
    })
  })

  it('resolves a standalone block id to the block above it', () => {
    expect(findAnchor(SPEC, 'block', 'the-list')).toMatchObject({
      found: true,
      line: 21,
      excerpt: '- one\n- two'
    })
  })

  it('reports a missing anchor', () => {
    expect(findAnchor(SPEC, 'decision', 'H404')).toEqual({
      found: false,
      line: null,
      kind: 'decision',
      excerpt: ''
    })
    expect(findAnchor(SPEC, 'block', 'nope').found).toBe(false)
  })

  it('ignores anchors inside fenced code', () => {
    expect(findAnchor(SPEC, 'decision', 'H99').found).toBe(false)
    expect(findAnchor(SPEC, 'block', 'fenced').found).toBe(false)
    expect(blockIdsIn(SPEC).has('fenced')).toBe(false)
  })
})

describe('addHeadingAnchor', () => {
  it('appends a slug id to the heading line', () => {
    const edit = addHeadingAnchor(SPEC, 'Retries')
    expect(edit).toMatchObject({ id: 'retries', line: 16, created: true })
    expect(edit!.body!.split('\n')[15]).toBe('## Retries ^retries')
    expect(findAnchor(edit!.body!, 'block', 'retries')).toMatchObject({ found: true, line: 16 })
  })

  it('matches the heading loosely (case, punctuation, leading #)', () => {
    expect(addHeadingAnchor(SPEC, '## quoting!')).toMatchObject({ id: 'quoting', line: 12 })
  })

  it('never rewrites an existing id', () => {
    expect(addHeadingAnchor(SPEC, 'CSV writer')).toEqual({
      body: null,
      id: 'csv-writer',
      line: 8,
      created: false
    })
  })

  it('suffixes the slug on collision', () => {
    const body = '## Retries\n\nText. ^retries\n\n## Other ^retries-2\n'
    expect(addHeadingAnchor(body, 'Retries')).toMatchObject({ id: 'retries-3', created: true })
  })

  it('returns null for a heading that does not exist', () => {
    expect(addHeadingAnchor(SPEC, 'Nowhere')).toBeNull()
  })

  it('keeps CRLF line endings', () => {
    const edit = addHeadingAnchor('## A\r\nbody\r\n', 'A')
    expect(edit!.body).toBe('## A ^a\r\nbody\r\n')
  })
})

describe('anchorSlug', () => {
  it('slugs headings to Obsidian-safe ids', () => {
    expect(anchorSlug('CSV writer (v2)')).toBe('csv-writer-v2')
    expect(anchorSlug('日本語')).toBe('section')
  })
})

describe('Obsidian compatibility', () => {
  it('a [[doc#^id]] wikilink round-trips into a specRef', () => {
    const [link] = parseWikilinks('See [[spec-x#^csv-writer]].')
    expect(parseSpecRef(`${link.target}#${link.heading}`)).toEqual({
      doc: 'spec-x',
      kind: 'block',
      id: 'csv-writer'
    })
  })
})

describe('groupSpecRefs', () => {
  const isDoc = (doc: string): boolean => doc === 'spec-x'
  const card = (taskId: string, specRef?: string): { taskId: string; specRef?: string } => ({
    taskId,
    specRef
  })

  it('groups cards by anchor in body order and keeps stale anchors', () => {
    const { found, missing } = groupSpecRefs(
      [
        card('a', 'spec-x#^retry-rule'),
        card('b', 'spec-x#H21'),
        card('c', 'spec-x#h21'),
        card('d', 'spec-x#^gone'),
        card('e', 'spec-other#H21'),
        card('f'),
        card('g', '[[spec-x#^csv-writer|CSV]]')
      ],
      isDoc,
      SPEC
    )
    expect(found.map((g) => [g.label, g.line, g.cards.map((c) => c.taskId)])).toEqual([
      ['H21', 5, ['b', 'c']],
      ['^csv-writer', 8, ['g']],
      ['^retry-rule', 18, ['a']]
    ])
    expect(missing.map((g) => [g.label, g.line, g.cards.map((c) => c.taskId)])).toEqual([
      ['^gone', null, ['d']]
    ])
  })

  it('does not resolve anchors inside fenced code', () => {
    const { found, missing } = groupSpecRefs([card('a', 'spec-x#^fenced')], isDoc, SPEC)
    expect(found).toEqual([])
    expect(missing[0].label).toBe('^fenced')
  })
})

describe('listSpecAnchors', () => {
  const body = [
    '# Spec',
    '',
    '| Id | Decision |',
    '| --- | --- |',
    '| **K5** | A workstream has a `spec` field. |',
    '| note | not an id |',
    '',
    '## Editing ^editing',
    '',
    'A paragraph with an id. ^para-id',
    '',
    '```',
    '## Not a heading',
    '```',
    '### Agent *context*'
  ].join('\n')

  it('lists decisions, headings with and without ids, and id-carrying blocks in body order', () => {
    expect(listSpecAnchors(body)).toEqual([
      { kind: 'heading', anchor: null, label: 'Spec', level: 1, heading: 'Spec', line: 1 },
      { kind: 'decision', anchor: 'K5', label: 'K5 · A workstream has a spec field.', line: 5 },
      {
        kind: 'block',
        anchor: '^editing',
        label: 'Editing',
        level: 2,
        heading: 'Editing',
        line: 8
      },
      { kind: 'block', anchor: '^para-id', label: 'A paragraph with an id.', line: 10 },
      {
        kind: 'heading',
        anchor: null,
        label: 'Agent context',
        level: 3,
        heading: 'Agent *context*',
        line: 15
      }
    ])
  })
})

describe('anchorTitle', () => {
  it('titles a decision by its id and first cell', () => {
    expect(anchorTitle('decision', 'K5', '**Specs** show chips | extra')).toBe(
      'K5 · Specs show chips'
    )
  })

  it('titles a heading block by its heading text', () => {
    expect(anchorTitle('block', 'editing', '## Editing\n\nBody text')).toBe('Editing')
  })

  it('cuts long text to one short line', () => {
    const title = anchorTitle('block', 'x', 'word '.repeat(40))
    expect(title.length).toBeLessThanOrEqual(80)
    expect(title.endsWith('…')).toBe(true)
  })
})

describe('section writes (K10)', () => {
  const DOC = [
    '# Spec',
    '',
    '## Decisions',
    '',
    '| Id | Decision |',
    '| --- | --- |',
    '| K10 | The plan lives in the wiki. |',
    '',
    '## Export ^export',
    '',
    'Streams to disk.',
    '',
    '### Detail',
    '',
    'More.',
    '',
    '## Later',
    '',
    'Tail.'
  ].join('\n')

  it('appends a level-2 section with its id at the end of the doc', () => {
    const out = insertSection(DOC, { title: 'Plan', id: 'plan', markdown: 'Do it.' })!
    expect(out.body.endsWith('Tail.\n\n## Plan ^plan\n\nDo it.')).toBe(true)
    expect(out.body.split('\n')[out.line - 1]).toBe('## Plan ^plan')
    expect(findAnchor(out.body, 'block', 'plan').excerpt).toContain('Do it.')
  })

  it('goes at the end of the anchored section, one level deeper, with its headings shifted', () => {
    const out = insertSection(DOC, {
      under: { kind: 'block', id: 'export' },
      title: 'Plan',
      id: 'plan',
      markdown: '# Steps\n\nOne.\n\n## Sub\n\nTwo.'
    })!
    const lines = out.body.split('\n')
    const at = lines.indexOf('### Plan ^plan')
    expect(at).toBeGreaterThan(lines.indexOf('More.'))
    expect(at).toBeLessThan(lines.indexOf('## Later'))
    expect(lines).toContain('#### Steps')
    expect(lines).toContain('##### Sub')
    expect(lines[lines.indexOf('## Later') - 1]).toBe('')
    // The section reads as one piece and stops before Later.
    const excerpt = findAnchor(out.body, 'block', 'plan').excerpt
    expect(excerpt).toContain('Two.')
    expect(excerpt).not.toContain('Tail.')
  })

  it('plans under a decision row in the section holding it', () => {
    const out = insertSection(DOC, {
      under: { kind: 'decision', id: 'K10' },
      title: 'Plan',
      id: 'plan',
      markdown: 'x'
    })!
    const lines = out.body.split('\n')
    expect(lines.indexOf('### Plan ^plan')).toBeLessThan(lines.indexOf('## Export ^export'))
    expect(
      insertSection(DOC, {
        under: { kind: 'decision', id: 'Z9' },
        title: 'P',
        id: 'p',
        markdown: 'x'
      })
    ).toBeNull()
  })

  it('removes a section by its heading id, and leaves the rest whole', () => {
    const added = insertSection(DOC, {
      under: { kind: 'block', id: 'export' },
      title: 'Plan',
      id: 'plan',
      markdown: 'Body.'
    })!.body
    expect(removeSection(added, 'plan')).toBe(DOC)
    expect(removeSection(DOC, 'nope')).toBeNull()
    const tail = insertSection(DOC, { title: 'Plan', id: 'plan', markdown: 'x' })!.body
    expect(removeSection(tail, 'plan')).toBe(DOC)
  })

  it('locates blocks, decisions and headings, giving a heading an id', () => {
    expect(locateAnchor(DOC, '^export')).toMatchObject({ kind: 'block', id: 'export', body: DOC })
    expect(locateAnchor(DOC, 'K10')).toMatchObject({ kind: 'decision', id: 'K10' })
    const hit = locateAnchor(DOC, 'Detail', new Set(['detail']))!
    expect(hit).toMatchObject({ kind: 'block', id: 'detail-2' })
    expect(hit.body).toContain('### Detail ^detail-2')
    expect(locateAnchor(DOC, '^missing')).toBeNull()
    expect(locateAnchor(DOC, 'Nowhere')).toBeNull()
  })

  it('picks a block id none of the sets hold', () => {
    expect(freeBlockId('CSV writer', [new Set(['csv-writer']), new Set(['csv-writer-2'])])).toBe(
      'csv-writer-3'
    )
    expect(freeBlockId('CSV writer', [undefined])).toBe('csv-writer')
  })
})

describe('markSectionRejected', () => {
  const body = ['# S', '', '## Plan ^p1', '', 'Body.', '', '## Next', '', 'More.'].join('\n')

  it('marks the heading and quotes the note under it, keeping the section', () => {
    const out = markSectionRejected(body, 'p1', 'No.')!
    expect(out).toBe(
      [
        '# S',
        '',
        '## Plan (rejected) ^p1',
        '',
        '> **Rejected.** No.',
        '',
        'Body.',
        '',
        '## Next',
        '',
        'More.'
      ].join('\n')
    )
    expect(findAnchor(out, 'block', 'p1').found).toBe(true)
  })

  it('is idempotent, and null for a missing id', () => {
    const once = markSectionRejected(body, 'p1', 'No.')!
    expect(markSectionRejected(once, 'p1', 'Again.')).toBe(once)
    expect(markSectionRejected(body, 'nope', 'x')).toBeNull()
  })
})
