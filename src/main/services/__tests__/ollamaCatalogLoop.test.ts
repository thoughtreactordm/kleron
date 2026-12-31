// Runs the whole loop as its script does: real services, a stand-in Ollama, no mocks.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import seed from '@shared/catalog/seed.json'

const SCRIPT = resolve('scripts/verify-ollama-catalog-loop.mjs')
const OPEN = 'someone/open-model:1b'

interface Step {
  title: string
  checks: Array<{ what: string; ok: boolean }>
  facts: Record<string, unknown>
}

let dir = ''
let first: { code: number | null; out: string }
let steps: Step[] = []
/** The listed model the script picked: any seed entry with a pinned digest. */
let catalog = ''

function run(...args: string[]): { code: number | null; out: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8'
  })
  return { code: status, out: stdout + stderr }
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'catalog-loop-test-'))
  first = run('--stub', '--export', dir)
  const file = readdirSync(dir).find((name) => name.endsWith('.json'))
  if (file) steps = JSON.parse(readFileSync(join(dir, file), 'utf8')).steps
  catalog = (steps[0]?.facts.verdict as { evictable: Array<{ model: string }> }).evictable[0].model
}, 60_000)

afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('the catalog loop', () => {
  it('passes every check of all four steps', () => {
    const failed = steps.flatMap((s) => s.checks.filter((c) => !c.ok).map((c) => c.what))
    expect(failed, first.out).toEqual([])
    expect(steps).toHaveLength(4)
    expect(steps.every((s) => s.checks.length > 3)).toBe(true)
    expect(first.code).toBe(0)
  })

  it('refuses the second model for space and names what could go', () => {
    const listed = seed.entries.find((e) => e.id === catalog)
    expect(listed?.digest).toBeDefined()
    expect(steps[0].facts.verdict).toMatchObject({
      code: 'OVER_BUDGET',
      evictable: [{ model: catalog, sizeBytes: listed?.sizeBytes }]
    })
  })

  it('holds a model off the list, with its risky text flagged', () => {
    expect(steps[1].facts.ledger).toMatchObject({ model: OPEN, trust: 'quarantined' })
    expect((steps[1].facts.ledger as { flags: unknown[] }).flags.length).toBeGreaterThan(0)
  })

  it('scores both models, keeps the winner and exports every run', () => {
    expect(steps[2].facts).toMatchObject({
      winners: { chat: catalog, codingAgent: catalog, delegate: catalog },
      proposed: [{ model: OPEN }]
    })
    expect(steps[2].facts.runs).toHaveLength(2)
  })

  it('leaves a trail, and Ollama never answered 400', () => {
    const { audit, ledger, answers } = steps[3].facts as {
      audit: Array<{ event: string; model?: string }>
      ledger: { servers: Record<string, { models: Record<string, unknown> }> }
      answers: Record<string, number>
    }
    expect(audit).toContainEqual(expect.objectContaining({ event: 'ledger-remove', model: OPEN }))
    expect(Object.values(ledger.servers).map((s) => Object.keys(s.models))).toEqual([
      [catalog.toLowerCase()]
    ])
    expect(answers[200]).toBeGreaterThan(20)
    expect(answers[400]).toBeUndefined()
  })

  it('writes a summary that says the speeds are made up', () => {
    const name = readdirSync(dir).find((n) => n.endsWith('.md')) ?? ''
    const text = readFileSync(join(dir, name), 'utf8')
    expect(text).toContain('The speeds are made up.')
    expect(text).not.toContain('FAIL')
  })
})

describe('the options', () => {
  it.each([
    [['--base-url', 'http://127.0.0.1:9'], '--models'],
    [
      ['--base-url', 'http://127.0.0.1:9', '--models', `${seed.entries[0].id},x:1b`],
      "doesn't answer"
    ],
    [['--stub', '--base-url', 'http://127.0.0.1:9'], 'not both'],
    [['--nope'], '--nope']
  ])('stops with a reason for %o', (args, reason) => {
    const { code, out } = run(...args)
    expect(out).toContain(reason)
    expect(code).toBe(2)
  })
})
