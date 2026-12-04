// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { SHARED_CHECKOUT_LABEL, type CheckResult, type CheckRun } from '../../../../shared/checks'
import { buildDigest, DIGEST_MAX_LINES } from '../digest'

const result = (over: Partial<CheckResult>): CheckResult => ({
  name: 'check',
  command: 'npm run check',
  parser: 'exit',
  blocking: 'override',
  status: 'passed',
  exitCode: 0,
  durationMs: 1200,
  failures: [],
  failureCount: 0,
  ...over
})

const run = (results: CheckResult[], over: Partial<CheckRun> = {}): CheckRun => ({
  id: 'chk-1',
  dir: '/work/kleron',
  pmRoot: '/work/kleron',
  cardId: 'WS43-7',
  stage: 'verify',
  status: results.every((r) => r.status === 'passed') ? 'passed' : 'failed',
  sharedCheckout: false,
  startedAt: 0,
  durationMs: 5000,
  results,
  ...over
})

const tsErrors = (n: number): CheckResult['failures'] =>
  Array.from({ length: n }, (_, i) => ({
    file: 'src/a.ts',
    line: i + 1,
    column: 1,
    code: 'TS2322',
    message: `error ${i + 1}`
  }))

describe('buildDigest', () => {
  it('stays within the line cap however many failures there are', () => {
    const digest = buildDigest(
      run([
        result({
          name: 'typecheck',
          status: 'failed',
          exitCode: 2,
          failures: tsErrors(50),
          failureCount: 120
        }),
        result({
          name: 'lint',
          status: 'failed',
          exitCode: 1,
          failures: tsErrors(30),
          failureCount: 30
        }),
        result({ name: 'test' })
      ])
    )
    const lines = digest.split('\n')
    expect(lines.length).toBeLessThanOrEqual(DIGEST_MAX_LINES)
    expect(lines[0]).toBe('Checks failed: 2 of 3 (verify, 5.0s).')
    expect(digest).toContain('✗ typecheck (120 failing, 1.2s)')
    expect(digest).toContain('  src/a.ts:1:1 TS2322 error 1')
    expect(digest).toMatch(/ {2}… and \d+ more/)
    expect(digest).toContain('✓ test (1.2s)')
  })

  it('shows every failure when they fit', () => {
    const digest = buildDigest(
      run([result({ name: 'typecheck', status: 'failed', failures: tsErrors(3), failureCount: 3 })])
    )
    expect(digest.split('\n')).toHaveLength(1 + 1 + 3)
    expect(digest).not.toContain('more')
  })

  it('uses the summary when nothing parsed, and notes skipped checks', () => {
    const digest = buildDigest(
      run([
        result({
          name: 'build',
          status: 'failed',
          exitCode: 1,
          blocking: 'hard',
          summary: ['webpack: missing module ./x']
        }),
        result({ name: 'test', status: 'skipped', note: '"build" failed and is blocking: hard' })
      ])
    )
    expect(digest).toContain('✗ build (exit 1, 1.2s)\n  webpack: missing module ./x')
    expect(digest).toContain('– test (skipped, 1.2s, "build" failed and is blocking: hard)')
  })

  it('labels a run on the shared main checkout (K46)', () => {
    const digest = buildDigest(run([result({})], { sharedCheckout: true }))
    expect(digest.split('\n')[1]).toBe(`Note: this run ${SHARED_CHECKOUT_LABEL}.`)
  })
})
