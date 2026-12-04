import { describe, expect, it } from 'vitest'
import { CHECK_DEFAULTS, parseChecksFile, suggestChecksFile } from '../checks'

describe('parseChecksFile', () => {
  it('fills the schema defaults', () => {
    const result = parseChecksFile(
      JSON.stringify({ version: 1, checks: [{ name: 'lint', command: 'npm run lint' }] })
    )
    expect(result).toEqual({
      ok: true,
      checks: [{ name: 'lint', command: 'npm run lint', ...CHECK_DEFAULTS }]
    })
  })

  it('keeps explicit fields', () => {
    const result = parseChecksFile(
      JSON.stringify({
        version: 1,
        checks: [
          {
            name: 'typecheck',
            command: 'npm run typecheck',
            cwd: 'packages/app',
            timeoutSec: 300,
            parser: 'lines',
            match: '^(?<file>\\S+) line (?<line>\\d+): (?<message>.*)$',
            on: ['verify', 'gate', 'watch'],
            blocking: 'hard'
          }
        ]
      })
    )
    expect(result.ok && result.checks[0]).toEqual({
      name: 'typecheck',
      command: 'npm run typecheck',
      cwd: 'packages/app',
      timeoutSec: 300,
      parser: 'lines',
      match: '^(?<file>\\S+) line (?<line>\\d+): (?<message>.*)$',
      on: ['verify', 'gate', 'watch'],
      blocking: 'hard'
    })
  })

  it('reads the parser names earlier builds wrote as `lines`', () => {
    const result = parseChecksFile(
      JSON.stringify({
        version: 1,
        checks: [
          { name: 'a', command: 'x', parser: 'tsc' },
          { name: 'b', command: 'y', parser: 'eslint' }
        ]
      })
    )
    expect(result.ok && result.checks.map((c) => c.parser)).toEqual(['lines', 'lines'])
  })

  it('keeps a report path for report parsers', () => {
    const result = parseChecksFile(
      JSON.stringify({
        version: 1,
        checks: [
          { name: 'test', command: 'pytest --junitxml=r.xml', parser: 'junit', report: 'r.xml' }
        ]
      })
    )
    expect(result.ok && result.checks[0]).toMatchObject({ parser: 'junit', report: 'r.xml' })
  })

  it.each([
    ['{', /not valid JSON/],
    ['[]', /top level/],
    ['{"version":2,"checks":[]}', /"version" must be 1/],
    ['{"version":1}', /"checks" must be an array/],
    ['{"version":1,"checks":[{"command":"x"}]}', /checks\[0\] needs a "name"/],
    ['{"version":1,"checks":[{"name":"a"}]}', /check "a" needs a "command"/],
    ['{"version":1,"checks":[{"name":"a","command":"x","parser":"mocha"}]}', /"parser"/],
    ['{"version":1,"checks":[{"name":"a","command":"x","on":["nightly"]}]}', /"on"/],
    ['{"version":1,"checks":[{"name":"a","command":"x","blocking":"soft"}]}', /"blocking"/],
    ['{"version":1,"checks":[{"name":"a","command":"x","timeoutSec":0}]}', /"timeoutSec"/],
    ['{"version":1,"checks":[{"name":"a","command":"x","report":"r.xml"}]}', /"report" needs/],
    [
      '{"version":1,"checks":[{"name":"a","command":"x","match":"(?<message>.*)"}]}',
      /needs parser "lines"/
    ],
    [
      '{"version":1,"checks":[{"name":"a","command":"x","parser":"lines","match":"("}]}',
      /not a valid regex/
    ],
    [
      '{"version":1,"checks":[{"name":"a","command":"x","parser":"lines","match":"(.*)"}]}',
      /message/
    ],
    [
      '{"version":1,"checks":[{"name":"a","command":"x"},{"name":"a","command":"y"}]}',
      /two checks are named "a"/
    ]
  ])('rejects %s', (text, error) => {
    const result = parseChecksFile(text)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(error)
  })
})

describe('suggestChecksFile', () => {
  it('returns null without matching scripts', () => {
    expect(suggestChecksFile(undefined)).toBeNull()
    expect(suggestChecksFile({ dev: 'vite' })).toBeNull()
    expect(suggestChecksFile({ test: 'echo "Error: no test specified" && exit 1' })).toBeNull()
  })

  it('builds typecheck, lint and test with parsers and watch on fast checks', () => {
    const file = suggestChecksFile({
      typecheck: 'vue-tsc --noEmit',
      lint: 'eslint .',
      test: 'vitest'
    })
    expect(file).toEqual({
      version: 1,
      checks: [
        {
          name: 'typecheck',
          command: 'npm run typecheck',
          parser: 'lines',
          on: ['verify', 'gate', 'watch']
        },
        {
          name: 'lint',
          command: 'npm run lint',
          parser: 'lines',
          on: ['verify', 'gate', 'watch']
        },
        {
          name: 'test',
          command: 'npm test -- --reporter=json',
          parser: 'vitest',
          on: ['verify', 'gate']
        }
      ]
    })
  })

  it('falls back to the tsc script, and reads any linter as lines', () => {
    const file = suggestChecksFile({ tsc: 'tsc -p .', lint: 'biome check', test: 'jest' })
    expect(file?.checks.map((c) => [c.name, c.command, c.parser])).toEqual([
      ['typecheck', 'npm run tsc', 'lines'],
      ['lint', 'npm run lint', 'lines'],
      ['test', 'npm test -- --json', 'jest']
    ])
  })

  it('round-trips through the parser', () => {
    const file = suggestChecksFile({ lint: 'eslint .', test: 'node --test' })
    expect(parseChecksFile(JSON.stringify(file)).ok).toBe(true)
  })
})
