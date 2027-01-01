// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const SCRIPT = resolve('scripts/check-catalog-expiry.mjs')
const NOW = '2027-12-20T00:00:00.000Z'
let dir = ''
let file = ''

function run(...args: string[]): { code: number | null; out: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8'
  })
  return { code: status, out: stdout + stderr }
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'catalog-expiry-'))
  file = join(dir, 'catalog.json')
  const row = { hwLabel: 'RTX 5080', ctx: 8192, engineVersion: '0.35.0' }
  const measured = [
    { ...row, measuredAt: '2027-12-01T00:00:00.000Z' },
    { ...row, measuredAt: '2027-01-15T00:00:00.000Z' },
    { ...row, measuredAt: '2026-11-01T00:00:00.000Z' }
  ]
  writeFileSync(file, JSON.stringify({ entries: [{ id: 'demo:1b', measured }] }))
})

afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('check-catalog-expiry', () => {
  it('counts each kind of row, and fails on an expired one only when strict', () => {
    const plain = run('--file', file, '--now', NOW)
    expect(plain.out).toContain('1 fresh, 1 expiring soon, 1 expired')
    expect(plain.code).toBe(0)
    expect(run('--file', file, '--now', NOW, '--strict').code).toBe(1)
  })

  it('expires rows two releases behind --engine', () => {
    const { out } = run('--file', file, '--now', NOW, '--engine', '0.37.0')
    expect(out).toContain('0 fresh, 0 expiring soon, 3 expired')
  })

  it('reads the bundled catalog by default', () => {
    const { code, out } = run('--now', '2026-12-21', '--strict')
    expect(out).toContain('6 fresh')
    expect(code).toBe(0)
  })

  it.each([
    ['--now', 'someday'],
    ['--engine', 'new'],
    ['--file', 'missing.json'],
    ['--nope', 'x']
  ])('refuses %s %s', (...args) => {
    expect(run(...args).code).toBe(2)
  })
})
