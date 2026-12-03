// @vitest-environment node
import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { formatFailure, parseCheckOutput, type CheckOutput } from '../parsers'

// Fixtures are real output captured from this repo (WS43-7) with a scratch
// file holding a type error and a lint error, and a scratch test with two
// failing assertions; the absolute checkout path is rewritten to /work/kleron.
const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf8')
const DIR = '/work/kleron'
const out = (stdout: string, exitCode: number | null = 1, stderr = ''): CheckOutput => ({
  stdout,
  stderr,
  exitCode,
  dir: DIR
})

describe('tsc parser', () => {
  it('reads the error lines of `npm run typecheck`', () => {
    const parsed = parseCheckOutput('tsc', out(fixture('typecheck.txt'), 2))
    expect(parsed?.total).toBe(3)
    expect(parsed?.failures[0]).toEqual({
      file: 'src/main/services/checks/scratch.ts',
      line: 2,
      column: 7,
      code: 'TS6133',
      message: "'unused' is declared but its value is never read."
    })
    expect(parsed?.failures.map((f) => f.code)).toEqual(['TS6133', 'TS2322', 'TS2322'])
  })

  it('reads the --pretty form', () => {
    const parsed = parseCheckOutput(
      'tsc',
      out("src/a.ts:4:3 - error TS2322: Type 'string' is not assignable to type 'number'.\n")
    )
    expect(parsed?.failures[0]).toMatchObject({
      file: 'src/a.ts',
      line: 4,
      column: 3,
      code: 'TS2322'
    })
  })

  it('cannot read a failure with no error lines', () => {
    expect(parseCheckOutput('tsc', out('error: tsconfig.json not found\n'))).toBeNull()
  })

  it('reads a clean pass as no failures', () => {
    expect(parseCheckOutput('tsc', out('', 0))).toEqual({ failures: [], total: 0 })
  })
})

describe('eslint parser', () => {
  it('reads the stylish output of `npm run lint`, errors only', () => {
    const parsed = parseCheckOutput('eslint', out(fixture('lint.txt')))
    expect(parsed?.total).toBe(2)
    expect(parsed?.failures).toEqual([
      {
        file: 'src/main/services/checks/scratch.ts',
        line: 2,
        column: 7,
        code: 'prefer-const',
        message: "'unused' is never reassigned. Use 'const' instead"
      },
      {
        file: 'src/main/services/checks/scratch.ts',
        line: 2,
        column: 7,
        code: '@typescript-eslint/no-unused-vars',
        message: "'unused' is assigned a value but never used"
      }
    ])
  })

  it('reads the JSON formatter', () => {
    const parsed = parseCheckOutput('eslint', out(fixture('eslint.json')))
    expect(parsed?.total).toBe(2)
    expect(parsed?.failures[1]).toMatchObject({
      file: 'src/main/services/checks/scratch.ts',
      code: '@typescript-eslint/no-unused-vars'
    })
  })

  it('hands back a failure eslint did not cause (a chained audit script)', () => {
    const warningsOnly = fixture('lint.txt')
      .split('\n')
      .filter((l) => !/\berror\b/.test(l))
      .join('\n')
    expect(parseCheckOutput('eslint', out(`${warningsOnly}\naudit: 3 raw colours\n`))).toBeNull()
  })
})

describe('vitest / jest parser', () => {
  it('reads failed test names and the first assertion message', () => {
    const parsed = parseCheckOutput('vitest', out(fixture('vitest.json')))
    expect(parsed?.total).toBe(2)
    expect(parsed?.failures).toEqual([
      {
        test: 'scratch digest adds numbers',
        file: 'src/main/services/checks/scratch.test.ts',
        line: 5,
        column: 19,
        message: 'AssertionError: expected 2 to be 3 // Object.is equality'
      },
      {
        test: 'scratch digest matches an object',
        file: 'src/main/services/checks/scratch.test.ts',
        line: 8,
        column: 30,
        message: "AssertionError: expected { a: 1, b: 'x' } to deeply equal { a: 1, b: 'y' }"
      }
    ])
  })

  it('finds the report behind npm banners, and jest reads the same shape', () => {
    const noisy = `> kleron@1 test\n> vitest --reporter=json\n\n${fixture('vitest.json')}\n`
    expect(parseCheckOutput('jest', out(noisy))?.total).toBe(2)
  })

  it('reports a file that failed before its tests ran', () => {
    const report = {
      testResults: [
        {
          name: `${DIR}/src/a.test.ts`,
          status: 'failed',
          message: 'SyntaxError: Unexpected token\n  at …',
          assertionResults: []
        }
      ]
    }
    expect(parseCheckOutput('vitest', out(JSON.stringify(report)))?.failures).toEqual([
      { file: 'src/a.test.ts', message: 'SyntaxError: Unexpected token' }
    ])
  })

  it('cannot read output with no report', () => {
    expect(parseCheckOutput('vitest', out('Error: Cannot find module vitest\n'))).toBeNull()
  })
})

describe('exit parser and formatting', () => {
  it('never parses: its digest is the summarised tail', () => {
    expect(parseCheckOutput('exit', out('anything'))).toBeNull()
  })

  it('formats a failure as one digest line', () => {
    expect(formatFailure({ file: 'a.ts', line: 2, column: 7, code: 'TS1', message: 'bad' })).toBe(
      'a.ts:2:7 TS1 bad'
    )
    expect(
      formatFailure({ test: 'suite works', file: 'a.test.ts', line: 5, message: 'nope' })
    ).toBe('suite works (a.test.ts:5): nope')
  })
})
