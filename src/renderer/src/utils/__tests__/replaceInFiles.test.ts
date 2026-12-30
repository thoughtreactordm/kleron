import { describe, expect, it } from 'vitest'
import {
  buildLineDiffPreview,
  buildReplaceRegex,
  replaceAllInContent,
  replaceLineMatchInContent,
  type ReplaceOptions
} from '../replaceInFiles'

const literal = (query: string): ReplaceOptions => ({
  query,
  isRegex: false,
  caseSensitive: true,
  wholeWord: false
})
const regex = (query: string): ReplaceOptions => ({
  query,
  isRegex: true,
  caseSensitive: true,
  wholeWord: false
})

describe('buildReplaceRegex', () => {
  it('returns null for empty query and invalid regex', () => {
    expect(buildReplaceRegex(literal(''))).toBeNull()
    expect(buildReplaceRegex(regex('('))).toBeNull()
  })

  it('escapes literal query characters', () => {
    const re = buildReplaceRegex(literal('a.b[0]'))
    expect(re?.test('a.b[0]')).toBe(true)
    expect(re?.test('axb[0]')).toBe(false)
  })

  it('matches only the standalone word with wholeWord', () => {
    const re = buildReplaceRegex({ ...literal('cat'), wholeWord: true })
    expect('cat cat cattle'.match(re!)).toEqual(['cat', 'cat'])
  })
})

describe('replaceLineMatchInContent', () => {
  it('replaces only the targeted 1-based occurrence', () => {
    const { nextContent, replaced } = replaceLineMatchInContent(
      'foo foo foo',
      1,
      5,
      'bar',
      literal('foo')
    )
    expect(replaced).toBe(true)
    expect(nextContent).toBe('foo bar foo')
  })

  it('preserves CRLF line endings', () => {
    const { nextContent, replaced } = replaceLineMatchInContent(
      'foo\r\nfoo',
      1,
      1,
      'bar',
      literal('foo')
    )
    expect(replaced).toBe(true)
    expect(nextContent).toBe('bar\r\nfoo')
  })

  it('keeps $1/$& verbatim in literal mode but expands them in regex mode', () => {
    const lit = replaceLineMatchInContent('foo', 1, 1, '$1$&', literal('foo'))
    expect(lit.nextContent).toBe('$1$&')
    const re = replaceLineMatchInContent('foo bar', 1, 1, '$2 $1 $$', regex('(\\w+) (\\w+)'))
    expect(re.nextContent).toBe('bar foo $')
  })

  it('returns replaced false for a stale column', () => {
    const { nextContent, replaced } = replaceLineMatchInContent(
      'foo bar',
      1,
      8,
      'X',
      literal('foo')
    )
    expect(replaced).toBe(false)
    expect(nextContent).toBe('foo bar')
  })
})

describe('replaceAllInContent', () => {
  it('replaces every match across lines with an exact count', () => {
    const { nextContent, count } = replaceAllInContent('a a\nb a', 'z', literal('a'))
    expect(nextContent).toBe('z z\nb z')
    expect(count).toBe(3)
  })

  it('anchors ^ and $ to each line and keeps CRLF endings', () => {
    expect(replaceAllInContent('foo\nfoo\nx foo', 'bar', regex('^foo'))).toEqual({
      nextContent: 'bar\nbar\nx foo',
      count: 2
    })
    expect(replaceAllInContent('a;\r\nb;\r\n', '', regex(';$'))).toEqual({
      nextContent: 'a\r\nb\r\n',
      count: 2
    })
  })

  it('never matches across lines, which the search does not list', () => {
    expect(replaceAllInContent('log(a)\nlog(\n  keepMe\n)', '', regex('log\\([^)]*\\)'))).toEqual({
      nextContent: '\nlog(\n  keepMe\n)',
      count: 1
    })
    expect(replaceAllInContent('a  b\n\nc', ' ', regex('\\s+')).nextContent).toBe('a b\n\nc')
  })

  it('returns count 0 when nothing matches', () => {
    const { nextContent, count } = replaceAllInContent('foo', 'bar', literal('baz'))
    expect(nextContent).toBe('foo')
    expect(count).toBe(0)
  })
})

describe('buildLineDiffPreview', () => {
  it('emits plain/removed/added segments and omits added for empty replacement', () => {
    const segs = buildLineDiffPreview(
      'axbxc',
      [
        { start: 1, end: 2 },
        { start: 3, end: 4 }
      ],
      'Y',
      literal('x')
    )
    expect(segs).toEqual([
      { text: 'a', kind: 'plain' },
      { text: 'x', kind: 'removed' },
      { text: 'Y', kind: 'added' },
      { text: 'b', kind: 'plain' },
      { text: 'x', kind: 'removed' },
      { text: 'Y', kind: 'added' },
      { text: 'c', kind: 'plain' }
    ])
    expect(buildLineDiffPreview('axa', [{ start: 1, end: 2 }], '', literal('x'))).toEqual([
      { text: 'a', kind: 'plain' },
      { text: 'x', kind: 'removed' },
      { text: 'a', kind: 'plain' }
    ])
  })

  it('expands $1 in regex mode but keeps it literal in literal mode', () => {
    const re = buildLineDiffPreview('foo', [{ start: 0, end: 3 }], '[$1]', regex('(o)'))
    expect(re).toEqual([
      { text: 'foo', kind: 'removed' },
      { text: '[o]', kind: 'added' }
    ])
    const lit = buildLineDiffPreview('foo', [{ start: 0, end: 3 }], '[$1]', literal('foo'))
    expect(lit).toEqual([
      { text: 'foo', kind: 'removed' },
      { text: '[$1]', kind: 'added' }
    ])
  })

  it('expands groups of a pattern that depends on the text around the match', () => {
    expect(buildLineDiffPreview('foo', [{ start: 1, end: 3 }], '[$1]', regex('\\B(oo)'))).toEqual([
      { text: 'f', kind: 'plain' },
      { text: 'oo', kind: 'removed' },
      { text: '[oo]', kind: 'added' }
    ])
  })
})
