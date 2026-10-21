import { describe, expect, it } from 'vitest'
import { SEARCH_PREVIEW_MAX_CHARS, type SearchStartOptions } from '../../../../shared/search'
import {
  buildRipgrepArgs,
  RipgrepJsonParser,
  type ParsedRipgrepMatch
} from '../ripgrepArgs'

function options(overrides: Partial<SearchStartOptions> = {}): SearchStartOptions {
  return {
    query: 'needle',
    isRegex: false,
    caseSensitive: false,
    wholeWord: false,
    include: [],
    exclude: [],
    ...overrides
  }
}

/** Values passed to `-g`, in order. */
function globArgs(args: string[]): string[] {
  const globs: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '-g') globs.push(args[i + 1])
  }
  return globs
}

function listen(): { parser: RipgrepJsonParser; matches: ParsedRipgrepMatch[] } {
  const matches: ParsedRipgrepMatch[] = []
  const parser = new RipgrepJsonParser((match) => {
    matches.push(match)
  })
  return { parser, matches }
}

function matchLine(overrides: {
  path?: string
  text?: string
  line?: number
  start?: number
  end?: number
  matchText?: string
}): string {
  const text = overrides.text ?? 'const x = 1\n'
  return JSON.stringify({
    type: 'match',
    data: {
      path: { text: overrides.path ?? 'src/a.ts' },
      lines: { text },
      line_number: overrides.line ?? 3,
      absolute_offset: 0,
      submatches: [
        {
          match: { text: overrides.matchText ?? 'x' },
          start: overrides.start ?? 6,
          end: overrides.end ?? 7
        }
      ]
    }
  })
}

describe('buildRipgrepArgs', () => {
  it('always passes --json and ends with --, the query, and .', () => {
    const args = buildRipgrepArgs(options({ query: 'needle', isRegex: true, wholeWord: true }))
    expect(args).toContain('--json')
    expect(args.slice(-3)).toEqual(['--', 'needle', '.'])
  })

  it('keeps a query that starts with a dash after --', () => {
    const args = buildRipgrepArgs(options({ query: '-n' }))
    expect(args.slice(-3)).toEqual(['--', '-n', '.'])
  })

  it('passes -F only for a fixed string', () => {
    expect(buildRipgrepArgs(options({ isRegex: false }))).toContain('-F')
    expect(buildRipgrepArgs(options({ isRegex: true }))).not.toContain('-F')
  })

  it('uses -s when case sensitive and -i otherwise', () => {
    const sensitive = buildRipgrepArgs(options({ caseSensitive: true }))
    const insensitive = buildRipgrepArgs(options({ caseSensitive: false }))
    expect(sensitive).toContain('-s')
    expect(sensitive).not.toContain('-i')
    expect(insensitive).toContain('-i')
    expect(insensitive).not.toContain('-s')
  })

  it('adds -w only for a whole word', () => {
    expect(buildRipgrepArgs(options({ wholeWord: true }))).toContain('-w')
    expect(buildRipgrepArgs(options({ wholeWord: false }))).not.toContain('-w')
  })

  it('always excludes .git', () => {
    expect(globArgs(buildRipgrepArgs(options()))).toEqual(['!**/.git/**'])
  })

  it('splits, trims, and rewrites include and exclude globs', () => {
    const args = buildRipgrepArgs(
      options({
        include: [' src , *.ts, a.txt, ./lib/ , , foo/ '],
        exclude: ['dist', '!node_modules', '*.min.js']
      })
    )
    expect(globArgs(args)).toEqual([
      '!**/.git/**',
      'src/**',
      '*.ts',
      'a.txt',
      'lib/**',
      'foo/**',
      '!dist/**',
      '!node_modules/**',
      '!*.min.js'
    ])
  })
})

describe('RipgrepJsonParser', () => {
  const sample = matchLine({})

  it('parses one JSON line into a match', () => {
    const { parser, matches } = listen()
    parser.push(`${sample}\n`)
    expect(matches).toEqual([
      {
        path: 'src/a.ts',
        line: 3,
        column: 7,
        preview: 'const x = 1',
        ranges: [{ start: 6, end: 7 }]
      }
    ])
  })

  it('reassembles a JSON line split across two chunks', () => {
    const { parser, matches } = listen()
    const payload = `${sample}\n`
    const cut = Math.floor(payload.length / 2)
    parser.push(payload.slice(0, cut))
    expect(matches).toEqual([])
    parser.push(payload.slice(cut))
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({ path: 'src/a.ts', line: 3, column: 7 })
  })

  it('emits complete lines in a chunk and holds a trailing line until end()', () => {
    const { parser, matches } = listen()
    const lines = [
      matchLine({ path: 'a.ts', line: 1 }),
      matchLine({ path: 'b.ts', line: 2 }),
      matchLine({ path: 'c.ts', line: 3 })
    ]
    parser.push(`${lines[0]}\n${lines[1]}\n${lines[2]}`)
    expect(matches.map((match) => match.path)).toEqual(['a.ts', 'b.ts'])
    parser.end()
    expect(matches.map((match) => match.path)).toEqual(['a.ts', 'b.ts', 'c.ts'])
  })

  it('ignores non-match events and a garbage line', () => {
    const { parser, matches } = listen()
    const ignored = [
      { type: 'begin', data: { path: { text: 'src/a.ts' } } },
      {
        type: 'end',
        data: { path: { text: 'src/a.ts' }, binary_offset: null, stats: {} }
      },
      {
        type: 'summary',
        data: { elapsed_total: { secs: 0, nanos: 0, human: '0s' }, stats: {} }
      },
      {
        type: 'context',
        data: {
          path: { text: 'src/a.ts' },
          lines: { text: 'const x = 1\n' },
          line_number: 2,
          absolute_offset: 0,
          submatches: [{ match: { text: 'x' }, start: 6, end: 7 }]
        }
      }
    ]
    expect(() => {
      parser.push(`${ignored.map((event) => JSON.stringify(event)).join('\n')}\nnot json {\n`)
      parser.end()
    }).not.toThrow()
    expect(matches).toEqual([])
  })

  it('maps a multibyte character from UTF-8 bytes onto a character range', () => {
    const { parser, matches } = listen()
    // 'é' is U+00E9, two UTF-8 bytes, so the 'x' starts at byte 5 and char 4.
    parser.push(`${matchLine({ text: 'é = x\n', line: 1, start: 5, end: 6, matchText: 'x' })}\n`)
    expect(matches).toEqual([
      {
        path: 'src/a.ts',
        line: 1,
        column: 5,
        preview: 'é = x',
        ranges: [{ start: 4, end: 5 }]
      }
    ])
    expect(matches[0].preview.slice(4, 5)).toBe('x')
  })

  it('maps an emoji from UTF-8 bytes onto UTF-16 indexes', () => {
    const { parser, matches } = listen()
    // '👍' is 4 UTF-8 bytes and 2 UTF-16 code units. 'x' follows at byte 5.
    parser.push(
      `${JSON.stringify({
        type: 'match',
        data: {
          path: { text: 'src/a.ts' },
          lines: { text: '👍 x\n' },
          line_number: 4,
          absolute_offset: 0,
          submatches: [
            { match: { text: '👍' }, start: 0, end: 4 },
            { match: { text: 'x' }, start: 5, end: 6 }
          ]
        }
      })}\n`
    )
    expect(matches).toHaveLength(1)
    expect(matches[0].preview).toBe('👍 x')
    expect(matches[0].column).toBe(1)
    expect(matches[0].ranges).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 4 }
    ])
    expect(matches[0].preview.slice(0, 2)).toBe('👍')
    expect(matches[0].preview.slice(3, 4)).toBe('x')
  })

  it('windows a long line and keeps the range on the match text', () => {
    const matchText = 'NEEDLE'
    const at = 400
    const line = `${'a'.repeat(at)}${matchText}${'b'.repeat(600 - at - matchText.length)}`
    const { parser, matches } = listen()
    parser.push(
      `${matchLine({
        text: `${line}\n`,
        line: 9,
        start: at,
        end: at + matchText.length,
        matchText
      })}\n`
    )
    expect(matches).toHaveLength(1)
    const preview = matches[0].preview
    const range = matches[0].ranges[0]
    expect(preview.length).toBeLessThanOrEqual(SEARCH_PREVIEW_MAX_CHARS + 1)
    expect(preview.slice(range.start, range.end)).toBe(matchText)
  })

  it('skips lines delivered as bytes instead of text', () => {
    const { parser, matches } = listen()
    parser.push(
      `${JSON.stringify({
        type: 'match',
        data: {
          path: { text: 'bin.dat' },
          lines: { bytes: 'aGVsbG8=' },
          line_number: 1,
          absolute_offset: 0,
          submatches: [{ match: { text: 'h' }, start: 0, end: 1 }]
        }
      })}\n`
    )
    parser.end()
    expect(matches).toEqual([])
  })
})
