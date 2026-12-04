// @vitest-environment node
import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { errorExcerpt, formatFailure, parseCheckOutput, type CheckOutput } from '../parsers'

// Fixtures are real output captured for WS43-7, with machine paths and host
// names rewritten (/work/kleron, /work/app, build-host):
// - typecheck.txt, lint.txt, vitest.json, vitest-junit.xml: this repo's
//   `npm run typecheck`, `npm run lint` and vitest's json/junit reporters, run
//   on a scratch file with a type error and a lint error and a failing test.
// - gcc.txt, gcc.sarif (gcc 16, -fdiagnostics-format=sarif-stderr), rustc.txt,
//   cargo-test.txt, go.txt (`go build`), go-vet.txt, go-test.txt, pytest.txt
//   and pytest-junit.xml (pytest 9 --junitxml), each on a small project with
//   deliberate errors or a failing test.
const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf8')
const out = (over: Partial<CheckOutput>): CheckOutput => ({
  stdout: '',
  stderr: '',
  exitCode: 1,
  dir: '/work/app',
  ...over
})

describe('lines parser', () => {
  it('reads tsc (`npm run typecheck`)', () => {
    const parsed = parseCheckOutput(
      'lines',
      out({ stdout: fixture('typecheck.txt'), dir: '/work/kleron' })
    )
    expect(parsed?.total).toBe(3)
    expect(parsed?.failures[0]).toEqual({
      file: 'src/main/services/checks/scratch.ts',
      line: 2,
      column: 7,
      code: 'TS6133',
      message: "'unused' is declared but its value is never read"
    })
  })

  it('reads tsc --pretty', () => {
    const parsed = parseCheckOutput(
      'lines',
      out({ stdout: "src/a.ts:4:3 - error TS2322: Type 'string' is not assignable.\n" })
    )
    expect(parsed?.failures[0]).toMatchObject({
      file: 'src/a.ts',
      line: 4,
      column: 3,
      code: 'TS2322'
    })
  })

  it('reads eslint stylish (`npm run lint`), errors only', () => {
    const parsed = parseCheckOutput(
      'lines',
      out({ stdout: fixture('lint.txt'), dir: '/work/kleron' })
    )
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

  it('reads gcc, skipping notes and keeping the -W code', () => {
    const parsed = parseCheckOutput('lines', out({ stderr: fixture('gcc.txt') }))
    expect(parsed?.total).toBe(3)
    expect(parsed?.failures[0]).toEqual({
      file: 'main.c',
      line: 3,
      column: 13,
      code: '-Wint-conversion',
      message: 'initialization of ‘int’ from ‘char *’ makes integer from pointer without a cast'
    })
    expect(parsed?.failures[2].message).toBe('‘y’ undeclared (first use in this function)')
  })

  it('reads rustc: the error line, then its --> location', () => {
    const parsed = parseCheckOutput('lines', out({ stdout: fixture('rustc.txt') }))
    expect(parsed?.failures).toEqual([
      {
        file: 'main.rs',
        line: 3,
        column: 28,
        code: 'E0425',
        message: 'cannot find value `missing` in this scope'
      },
      { file: 'main.rs', line: 2, column: 22, code: 'E0308', message: 'mismatched types' }
    ])
  })

  it('reads go', () => {
    const parsed = parseCheckOutput('lines', out({ stdout: fixture('go.txt') }))
    expect(parsed?.failures.map(formatFailure)).toEqual([
      'main.go:4:2 declared and not used: x',
      'main.go:5:6 declared and not used: s',
      'main.go:5:17 cannot use 2 (untyped int constant) as string value in variable declaration'
    ])
  })

  it('reads go vet past its `vet: ` prefix', () => {
    const parsed = parseCheckOutput('lines', out({ stdout: fixture('go-vet.txt') }))
    expect(parsed?.failures).toEqual([
      { file: 'main.go', line: 4, column: 2, message: 'declared and not used: x' }
    ])
  })

  it('reads go test, with the failing test’s name', () => {
    const parsed = parseCheckOutput('lines', out({ stdout: fixture('go-test.txt') }))
    expect(parsed?.failures).toEqual([
      { test: 'TestAdd', file: 'calc_test.go', line: 9, message: 'add(1, 1) = 2, want 3' }
    ])
  })

  it('reads a cargo test panic: test, location, then the message line', () => {
    const parsed = parseCheckOutput('lines', out({ stdout: fixture('cargo-test.txt') }))
    expect(parsed?.failures).toEqual([
      {
        test: 'tests::adds',
        file: 'src/lib.rs',
        line: 7,
        column: 17,
        message: 'assertion `left == right` failed'
      }
    ])
  })

  it("reads pytest's location lines", () => {
    const parsed = parseCheckOutput('lines', out({ stdout: fixture('pytest.txt') }))
    expect(parsed?.failures.map(formatFailure)).toEqual([
      'test_calc.py:5 AssertionError',
      'test_calc.py:9 KeyError'
    ])
  })

  it('reads ruff/mypy-style codes', () => {
    const parsed = parseCheckOutput(
      'lines',
      out({
        stdout:
          'app/x.py:1:8: F401 `os` imported but unused\n' +
          'app/y.py:12: error: Incompatible return value  [return-value]\n' +
          'app/y.py:3: note: See https://mypy.rtfd.io\n'
      })
    )
    expect(parsed?.failures).toEqual([
      { file: 'app/x.py', line: 1, column: 8, code: 'F401', message: '`os` imported but unused' },
      { file: 'app/y.py', line: 12, code: 'return-value', message: 'Incompatible return value' }
    ])
  })

  it('uses the check’s own regex instead of the built-ins', () => {
    const parsed = parseCheckOutput(
      'lines',
      out({
        stdout:
          'FAIL lib/a.lua line 7: expected 1\nWARN lib/b.lua line 2: unused\nmain.c:1:1: error: x\n',
        match: String.raw`^(?<severity>FAIL|WARN) (?<file>\S+) line (?<line>\d+): (?<message>.*)$`
      })
    )
    expect(parsed?.failures).toEqual([{ file: 'lib/a.lua', line: 7, message: 'expected 1' }])
  })

  it('hands back a failure it found no errors in (warnings and a chained audit)', () => {
    const warningsOnly = fixture('lint.txt')
      .split('\n')
      .filter((l) => !/\berror\b/.test(l))
      .join('\n')
    expect(
      parseCheckOutput('lines', out({ stdout: `${warningsOnly}\naudit: 3 raw colours\n` }))
    ).toBeNull()
  })

  it('does not take stack frames, URLs or times for diagnostics', () => {
    const noise = [
      '    at Object.<anonymous> (/work/app/src/a.ts:5:19)',
      '    at /work/app/node_modules/x/index.js:2:3',
      'See https://example.com:443/docs for help',
      'Finished at 2026-12-03 19:12:58'
    ].join('\n')
    expect(parseCheckOutput('lines', out({ stdout: noise }))).toBeNull()
  })

  it('reads a clean pass as no failures', () => {
    expect(parseCheckOutput('lines', out({ exitCode: 0 }))).toEqual({ failures: [], total: 0 })
  })
})

describe('junit parser', () => {
  it('reads a pytest report file: test, location from the body, assertion', () => {
    const parsed = parseCheckOutput('junit', out({ reports: [fixture('pytest-junit.xml')] }))
    expect(parsed?.failures).toEqual([
      { test: 'test_calc.test_add', file: 'test_calc.py', line: 5, message: 'assert 2 == 3' },
      { test: 'test_calc.test_div', file: 'test_calc.py', line: 9, message: "KeyError: 'b'" }
    ])
  })

  it("reads vitest's junit reporter from stdout", () => {
    const parsed = parseCheckOutput(
      'junit',
      out({ stdout: fixture('vitest-junit.xml'), dir: '/work/kleron' })
    )
    expect(parsed?.failures).toEqual([
      {
        test: 'scratch digest > adds numbers',
        file: 'src/main/services/checks/scratch.test.ts',
        line: 5,
        column: 19,
        message: 'AssertionError: expected 2 to be 3 // Object.is equality'
      }
    ])
  })

  it('merges several report files (Gradle, Maven)', () => {
    const xml = fixture('pytest-junit.xml')
    expect(parseCheckOutput('junit', out({ reports: [xml, xml] }))?.total).toBe(4)
  })

  it('cannot read a run that wrote no report', () => {
    expect(parseCheckOutput('junit', out({ reports: [] }))).toBeNull()
    expect(parseCheckOutput('junit', out({ stdout: 'ImportError: no module named x' }))).toBeNull()
  })
})

describe('sarif parser', () => {
  it("reads gcc's SARIF from stderr, errors only", () => {
    const parsed = parseCheckOutput('sarif', out({ stderr: fixture('gcc.sarif') }))
    expect(parsed?.failures.map(formatFailure)).toEqual([
      'main.c:3:13 -Wint-conversion initialization of ‘int’ from ‘char *’ makes integer from pointer without a cast',
      'main.c:4:5 -Wimplicit-function-declaration implicit declaration of function ‘undefined_call’',
      'main.c:5:12 ‘y’ undeclared (first use in this function)'
    ])
  })

  it('makes file:// URIs relative and skips results with the default level', () => {
    const log = {
      version: '2.1.0',
      runs: [
        {
          results: [
            {
              ruleId: 'F401',
              level: 'error',
              message: { text: '`os` imported but unused' },
              locations: [
                {
                  physicalLocation: {
                    artifactLocation: { uri: 'file:///work/app/my%20pkg/x.py' },
                    region: { startLine: 1, startColumn: 8 }
                  }
                }
              ]
            },
            { ruleId: 'W1', message: { text: 'a warning by default' } }
          ]
        }
      ]
    }
    expect(parseCheckOutput('sarif', out({ stdout: JSON.stringify(log) }))?.failures).toEqual([
      { file: 'my pkg/x.py', line: 1, column: 8, code: 'F401', message: '`os` imported but unused' }
    ])
  })
})

describe('vitest / jest JSON parser', () => {
  it('reads failed test names and the first assertion message', () => {
    const parsed = parseCheckOutput(
      'vitest',
      out({ stdout: fixture('vitest.json'), dir: '/work/kleron' })
    )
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
    expect(parseCheckOutput('jest', out({ stdout: noisy }))?.total).toBe(2)
  })

  it('reports a file that failed before its tests ran', () => {
    const report = {
      testResults: [
        {
          name: '/work/app/src/a.test.ts',
          status: 'failed',
          message: 'SyntaxError: Unexpected token\n  at …',
          assertionResults: []
        }
      ]
    }
    expect(parseCheckOutput('vitest', out({ stdout: JSON.stringify(report) }))?.failures).toEqual([
      { file: 'src/a.test.ts', message: 'SyntaxError: Unexpected token' }
    ])
  })
})

describe('exit parser and formatting', () => {
  it('never parses: its digest is the summarised error lines', () => {
    expect(parseCheckOutput('exit', out({ stdout: 'anything' }))).toBeNull()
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

describe('errorExcerpt', () => {
  it('picks the error lines from anywhere in the output, with the last lines', () => {
    const excerpt = errorExcerpt(fixture('pytest.txt'))
    expect(excerpt).toContain('E       assert 2 == 3')
    expect(excerpt).toContain("E       KeyError: 'b'")
    expect(excerpt.at(-1)).toMatch(/2 failed, 1 passed/)
    expect(excerpt).not.toContain('platform linux -- Python 3.14.10, pytest-9.2.0, pluggy-1.7.0')
    expect(excerpt[0]).toBe('…')
  })

  it('finds an error early in a long log, which a tail would miss', () => {
    const log = [
      'Compiling…',
      'ERROR: module ./x not found',
      ...Array.from({ length: 200 }, (_, i) => `progress ${i}`),
      'done in 4s'
    ].join('\n')
    const excerpt = errorExcerpt(log)
    expect(excerpt.slice(0, 3)).toEqual(['…', 'ERROR: module ./x not found', 'progress 0'])
    expect(excerpt.at(-1)).toBe('done in 4s')
  })

  it('stays within the cap, keeping the last lines', () => {
    const log = Array.from({ length: 300 }, (_, i) => (i % 3 ? `ok ${i}` : `error ${i}`)).join('\n')
    const excerpt = errorExcerpt(log, 40)
    expect(excerpt.length).toBeLessThanOrEqual(40)
    expect(excerpt.at(-1)).toBe('ok 299')
  })

  it('falls back to the last lines when nothing looks like an error', () => {
    const log = Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n')
    expect(errorExcerpt(log)).toEqual(Array.from({ length: 20 }, (_, i) => `line ${i + 30}`))
  })
})
