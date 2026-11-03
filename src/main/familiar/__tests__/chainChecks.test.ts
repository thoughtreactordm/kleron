import { describe, expect, it } from 'vitest'
import os from 'os'
import {
  CHECK_CLIP_BYTES,
  compareChecks,
  failureKey,
  normalizeFailures,
  runCheck,
  runChecks
} from '../chainChecks'
import type { CheckResult } from '../../../shared/familiar/types'

const ROOT = '/home/me/Web Dev/kleron/.claude/worktrees/familiar'

describe('normalizeFailures', () => {
  it('reads tsc and vue-tsc output, dropping npm’s own lines', () => {
    // As `npm run typecheck` printed it in a Familiar worktree.
    const output = [
      'npm notice run Kleron@0.27.0-beta1 typecheck',
      'npm notice run vue-tsc --noEmit -p tsconfig.web.json --composite false',
      '> kleron@0.27.0 typecheck:web',
      "src/renderer/src/App.vue(200,15): error TS2304: Cannot find name 'useToast'.",
      "src/renderer/src/stores/layout.ts(792,7): error TS2304: Cannot find name 'useToast'.",
      '  Type of property x is incompatible.',
      'npm error Lifecycle script `typecheck:web` failed with error:',
      'npm error code 2',
      'npm error A complete log of this run can be found in: /home/me/.npm/_logs/2026-10-28-debug-0.log'
    ].join('\n')
    expect(normalizeFailures(output, ROOT)).toEqual([
      "src/renderer/src/App.vue:200:15 TS2304: Cannot find name 'useToast'.",
      "src/renderer/src/stores/layout.ts:792:7 TS2304: Cannot find name 'useToast'."
    ])
  })

  it('reads tsc --pretty the same way, with its colours and absolute paths stripped', () => {
    const output =
      `\x1b[96m${ROOT}/src/a.ts\x1b[0m:\x1b[93m12\x1b[0m:\x1b[93m5\x1b[0m - ` +
      `\x1b[91merror\x1b[0m\x1b[90m TS2322: \x1b[0mType 'string' is not assignable to type 'number'.\n` +
      '\n12   const n: number = "x"\n         ~\n\nFound 1 error in src/a.ts:12\n'
    expect(normalizeFailures(output, ROOT)).toEqual([
      "src/a.ts:12:5 TS2322: Type 'string' is not assignable to type 'number'."
    ])
  })

  it('reads eslint’s stylish errors under each file, and skips its warnings', () => {
    const output = [
      '',
      `${ROOT}/src/main/a.ts`,
      "  12:5   error    'x' is assigned a value but never used  @typescript-eslint/no-unused-vars",
      '  14:1   warning  Unexpected console statement            no-console',
      '',
      `${ROOT}/src/renderer/B.vue`,
      '  3:10  error  Parsing error: Unexpected token',
      '',
      '✖ 3 problems (2 errors, 1 warning)',
      ''
    ].join('\n')
    expect(normalizeFailures(output, ROOT)).toEqual([
      "src/main/a.ts:12:5 'x' is assigned a value but never used [@typescript-eslint/no-unused-vars]",
      'src/renderer/B.vue:3:10 Parsing error: Unexpected token'
    ])
  })

  it('finds nothing in eslint output that only warns, summary lines included', () => {
    const output = [
      `${ROOT}/src/main/a.ts`,
      '  14:1  warning  Unexpected console statement  no-console',
      '',
      '✖ 1 problem (0 errors, 1 warning)',
      '  0 errors and 1 warning potentially fixable with the `--fix` option.'
    ].join('\n')
    expect(normalizeFailures(output, ROOT)).toEqual([])
  })

  it('reads eslint’s unix format and gcc-style lines, and Windows paths', () => {
    const output = [
      `${ROOT}/src/a.ts:3:1: Missing semicolon. [Error/semi]`,
      'src\\b.ts:7:2: warning: unused',
      'C:\\work\\repo\\src\\c.ts:4:1 - error TS1005: ";" expected.'
    ].join('\r\n')
    expect(normalizeFailures(output, ROOT)).toEqual([
      'src/a.ts:3:1 Missing semicolon. [Error/semi]',
      'C:/work/repo/src/c.ts:4:1 TS1005: ";" expected.'
    ])
  })

  it('keeps each output line when nothing is in a known format', () => {
    const output =
      '> app@1.0.0 test\n FAIL  src/x.test.ts > adds\r\nprogress 10%\rTests  1 failed\n\n'
    expect(normalizeFailures(output, ROOT)).toEqual(['FAIL src/x.test.ts > adds', 'Tests 1 failed'])
  })
})

describe('compareChecks', () => {
  const result = (failures: string[], over: Partial<CheckResult> = {}): CheckResult => ({
    command: 'npm run typecheck',
    exitCode: failures.length ? 2 : 0,
    failures,
    durationMs: 10,
    ...over
  })
  const known = "src/a.ts:3:1 TS2304: Cannot find name 'useToast'."

  it('passes a failure the baseline already had', () => {
    expect(compareChecks([result([known])], [result([known])])).toMatchObject({
      passed: true,
      results: [{ newFailures: [] }]
    })
  })

  it('passes the same error on a moved line: path and message match', () => {
    const moved = "src/a.ts:40:9 TS2304: Cannot find name 'useToast'."
    expect(compareChecks([result([known])], [result([moved])]).passed).toBe(true)
  })

  it('fails a new failure, and a second copy of a known one', () => {
    const fresh = 'src/b.ts:1:1 TS2322: Type string is not number.'
    const again = "src/a.ts:9:1 TS2304: Cannot find name 'useToast'."
    expect(compareChecks([result([known])], [result([known, fresh, again])])).toEqual({
      passed: false,
      results: [
        { command: 'npm run typecheck', exitCode: 2, durationMs: 10, newFailures: [fresh, again] }
      ]
    })
  })

  it('passes a command that exits 0, whatever it printed', () => {
    expect(compareChecks([], [result(['some notice'], { exitCode: 0 })]).passed).toBe(true)
  })

  it('never passes a timeout, even one the baseline had', () => {
    const timedOut = result(['timed out after 15 min'], { exitCode: -1, timedOut: true })
    expect(compareChecks([timedOut], [timedOut])).toMatchObject({
      passed: false,
      results: [{ timedOut: true, newFailures: [] }]
    })
  })

  it('matches commands by name, and unlocated lines with their numbers blanked', () => {
    const lint = result(['Tests 3 failed'], { command: 'npm test' })
    const now = result(['Tests 4 failed'], { command: 'npm test' })
    expect(failureKey('Tests 3 failed')).toBe(failureKey('Tests 4 failed'))
    expect(compareChecks([lint], [now, result([known])])).toMatchObject({
      passed: false,
      results: [{ newFailures: [] }, { newFailures: [known] }]
    })
  })

  it('clips new failures to about 8 KB, counting the rest', () => {
    const many = Array.from({ length: 200 }, (_, i) => `src/f${i}.ts:1:1 ${'x'.repeat(100)}`)
    const [r] = compareChecks([], [result(many)]).results
    const bytes = r.newFailures.reduce((n, f) => n + f.length + 1, 0)
    expect(bytes).toBeLessThanOrEqual(CHECK_CLIP_BYTES)
    expect(r.newFailures.length + (r.omitted ?? 0)).toBe(200)
    expect(r.omitted).toBeGreaterThan(0)
  })
})

describe.skipIf(process.platform === 'win32')('runCheck', () => {
  const env = { PATH: process.env.PATH ?? '' }
  const cwd = os.tmpdir()

  it('records the exit code and the failures it printed', async () => {
    const r = await runCheck(cwd, "printf 'src/a.ts(1,2): error TS1: nope\\n' >&2; exit 2", {
      timeoutMs: 10_000,
      env
    })
    expect(r).toMatchObject({ exitCode: 2, failures: ['src/a.ts:1:2 TS1: nope'] })
    expect(r.timedOut).toBeUndefined()
  })

  it('records no failures for a check that passed, whatever it printed', async () => {
    const r = await runCheck(cwd, "echo 'src/a.ts:1:1 looks like an error'", {
      timeoutMs: 10_000,
      env
    })
    expect(r).toMatchObject({ exitCode: 0, failures: [] })
  })

  it('names a silent failure by its exit code', async () => {
    const r = await runCheck(cwd, 'exit 3', { timeoutMs: 10_000, env })
    expect(r.failures).toEqual(['exited with code 3'])
  })

  it('kills a check at the timeout, children and all', async () => {
    const started = Date.now()
    const r = await runCheck(cwd, 'sleep 30 & sleep 30; wait', { timeoutMs: 300, env })
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(r).toMatchObject({ exitCode: -1, timedOut: true, failures: ['timed out after 0 min'] })
  })

  it('runs every command in order, and none once aborted', async () => {
    const results = await runChecks(cwd, ['exit 1', 'true'], { timeoutMs: 10_000, env })
    expect(results.map((r) => [r.command, r.exitCode])).toEqual([
      ['exit 1', 1],
      ['true', 0]
    ])
    const abort = new AbortController()
    abort.abort()
    expect(
      await runChecks(cwd, ['true'], { timeoutMs: 10_000, env, signal: abort.signal })
    ).toEqual([])
  })
})
