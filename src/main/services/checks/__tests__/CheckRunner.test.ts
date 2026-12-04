// @vitest-environment node
import { spawn } from 'child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { CheckDefinition, CheckRun } from '../../../../shared/checks'
import { CHECK_DEFAULTS } from '../../../../shared/checks'
import { CheckRunner, isMainCheckout, type CheckRunnerDeps } from '../CheckRunner'
import type { CheckRunStore } from '../runStore'

// Real child processes (POSIX shell, own process group), as production spawns them.
const describePosix = process.platform === 'win32' ? describe.skip : describe

const root = mkdtempSync(join(tmpdir(), 'kleron-checks-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const NODE = JSON.stringify(process.execPath)
/** A shell command running a node one-liner. */
const node = (code: string): string => `${NODE} -e ${JSON.stringify(code)}`
const fixture = (name: string): string => join(__dirname, 'fixtures', name).replace(/'/g, "'\\''")

const check = (
  over: Partial<CheckDefinition> & { name: string; command: string }
): CheckDefinition => ({
  ...CHECK_DEFAULTS,
  on: [...CHECK_DEFAULTS.on],
  ...over
})

function memoryStore(): CheckRunStore & {
  saved: Map<string, { run: CheckRun; tails: Record<string, string> }>
} {
  const saved = new Map<string, { run: CheckRun; tails: Record<string, string> }>()
  return {
    saved,
    save: (run, tails) => void saved.set(run.id, { run: structuredClone(run), tails }),
    get: (id) => saved.get(id)?.run ?? null,
    tail: (id, name) => saved.get(id)?.tails[name] ?? null,
    latestForCard: (cardId) =>
      [...saved.values()]
        .map((s) => s.run)
        .filter((r) => r.cardId === cardId)
        .reverse(),
    latestForDir: (dir) =>
      [...saved.values()]
        .map((s) => s.run)
        .filter((r) => r.dir === dir)
        .reverse(),
    recent: (limit) =>
      [...saved.values()]
        .map((s) => s.run)
        .reverse()
        .slice(0, limit)
  }
}

function makeRunner(
  checks: CheckDefinition[],
  over: Partial<CheckRunnerDeps> = {}
): { runner: CheckRunner; store: ReturnType<typeof memoryStore> } {
  const store = memoryStore()
  const runner = new CheckRunner({
    spawn: (command, cwd) =>
      spawn(command, { cwd, shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }),
    loadChecks: () => ({ status: 'ok', checks }),
    store: () => store,
    isSharedCheckout: () => false,
    killGraceMs: 200,
    ...over
  })
  return { runner, store }
}

function workdir(): string {
  const dir = mkdtempSync(join(root, 'wt-'))
  return dir
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    // ESRCH: gone
    return false
  }
}

describePosix('CheckRunner', () => {
  it('runs checks in order, parses failures and builds the digest', async () => {
    const dir = workdir()
    const { runner, store } = makeRunner([
      check({
        name: 'typecheck',
        command: `cat '${fixture('typecheck.txt')}'; exit 2`,
        parser: 'lines'
      }),
      check({ name: 'lint', command: node('console.log("clean")') }),
      check({ name: 'test', command: `cat '${fixture('vitest.json')}'; exit 1`, parser: 'vitest' })
    ])
    const updates: string[] = []
    runner.subscribe((r) => updates.push(r.results.map((x) => x.status).join(',')))

    const run = await runner.run({ dir, pmRoot: dir, cardId: 'card-1' })

    expect(run.status).toBe('failed')
    expect(run.results.map((r) => r.status)).toEqual(['failed', 'passed', 'failed'])
    expect(run.results[0]).toMatchObject({ exitCode: 2, failureCount: 3, digestSource: 'parsed' })
    expect(run.results[2].failures.map((f) => f.test)).toEqual([
      'scratch digest adds numbers',
      'scratch digest matches an object'
    ])
    expect(run.digest).toContain('✗ typecheck (3 failing')
    expect(run.digest).toContain('scratch digest adds numbers')
    expect(updates[0]).toBe('pending,pending,pending')
    expect(updates).toContain('failed,running,pending')
    // Persisted with a tail per check, and the full log still in memory.
    expect(store.get(run.id)?.digest).toBe(run.digest)
    expect(store.tail(run.id, 'lint')).toBe('clean\n')
    expect(runner.output(dir, run.id, 'typecheck')).toContain('error TS2322')
  })

  it('reads a report file the check writes, and ignores a stale one', async () => {
    const dir = workdir()
    mkdirSync(join(dir, 'reports'))
    const stale = join(dir, 'reports', 'old.xml')
    writeFileSync(stale, readFileSync(fixture('pytest-junit.xml')))
    utimesSync(stale, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))
    const write = `cp '${fixture('vitest-junit.xml')}' reports/TEST-new.xml; exit 1`
    const { runner } = makeRunner([
      check({ name: 'test', command: write, parser: 'junit', report: 'reports' }),
      check({ name: 'gone', command: 'exit 1', parser: 'junit', report: 'reports/none.xml' })
    ])
    const run = await runner.run({ dir, pmRoot: dir })
    expect(run.results[0].failures.map((f) => f.test)).toEqual(['scratch digest > adds numbers'])
    expect(run.results[1]).toMatchObject({
      digestSource: 'tail',
      note: 'no new report at "reports/none.xml"'
    })
  })

  it('gives {reportDir} a fresh temp folder per run and removes it', async () => {
    const dir = workdir()
    const command = `cp '${fixture('pytest-junit.xml')}' "{reportDir}/r.xml"; echo "{reportDir}" > where.txt; exit 1`
    const { runner } = makeRunner([
      check({ name: 'pytest', command, parser: 'junit', report: '{reportDir}/r.xml' })
    ])
    const run = await runner.run({ dir, pmRoot: dir })
    expect(run.results[0].failures.map((f) => f.test)).toEqual([
      'test_calc.test_add',
      'test_calc.test_div'
    ])
    expect(run.results[0].command).toBe(command)
    const used = readFileSync(join(dir, 'where.txt'), 'utf8').trim()
    expect(used.startsWith(tmpdir())).toBe(true)
    await vi.waitFor(() => expect(existsSync(used)).toBe(false))
  })

  it('stops at the first hard failure', async () => {
    const dir = workdir()
    const { runner } = makeRunner([
      check({ name: 'build', command: 'exit 3', blocking: 'hard' }),
      check({ name: 'test', command: 'exit 0' })
    ])
    const run = await runner.run({ dir, pmRoot: dir })
    expect(run.results.map((r) => r.status)).toEqual(['failed', 'skipped'])
    expect(run.results[1].note).toContain('"build" failed')
  })

  it('summarises unreadable output with the delegate, else keeps the tail', async () => {
    const dir = workdir()
    const lines = node('for (let i = 1; i <= 30; i++) console.log("line " + i); process.exit(1)')
    const summarize = vi.fn(async () => 'build failed: missing module ./x\n')
    const withDelegate = makeRunner([check({ name: 'build', command: lines })], { summarize })
    const a = await withDelegate.runner.run({ dir, pmRoot: dir })
    expect(a.results[0]).toMatchObject({
      digestSource: 'delegate',
      summary: ['build failed: missing module ./x']
    })
    const sent = (summarize.mock.calls[0] as unknown as [{ excerpt: string }])[0].excerpt.split(
      '\n'
    )
    expect(sent).toHaveLength(20)
    expect(sent[19]).toBe('line 30')

    const plain = makeRunner([check({ name: 'build', command: lines })])
    const b = await plain.runner.run({ dir, pmRoot: dir })
    expect(b.results[0]).toMatchObject({ digestSource: 'tail' })
    expect(b.results[0].summary?.at(-1)).toBe('line 30')
  })

  it('kills the whole process tree on timeout', async () => {
    const dir = workdir()
    const pidFile = join(dir, 'grandchild.pid')
    // The shell forks a sleeping grandchild that must die with the group.
    const command = `${node('setTimeout(() => {}, 60000)')} & echo $! > grandchild.pid; wait`
    const { runner } = makeRunner([check({ name: 'hang', command, timeoutSec: 0.5 })])
    const run = await runner.run({ dir, pmRoot: dir })
    expect(run.results[0]).toMatchObject({ status: 'timed-out' })
    const pid = Number(readFileSync(pidFile, 'utf8'))
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 2000 })
  })

  it('cancels the running run when a new one starts in the same directory', async () => {
    const dir = workdir()
    const { runner } = makeRunner([
      check({ name: 'slow', command: node('setTimeout(() => {}, 60000)') })
    ])
    const first = runner.run({ dir, pmRoot: dir })
    await vi.waitFor(() => expect(runner.current(dir)?.results[0].status).toBe('running'))
    const second = runner.run({ dir, pmRoot: dir, only: ['slow'] })
    await expect(first).resolves.toMatchObject({ status: 'cancelled' })
    await vi.waitFor(() => expect(runner.current(dir)?.results[0].status).toBe('running'))
    expect(runner.cancel(dir)).toBe(true)
    await expect(second).resolves.toMatchObject({ status: 'cancelled' })
    expect(runner.current(dir)).toBeNull()
  })

  it('reports a missing program, a missing cwd and the K46 label as results', async () => {
    const dir = workdir()
    mkdirSync(join(dir, 'pkg'))
    const { runner } = makeRunner(
      [
        check({ name: 'tool', command: 'nosuchtool --run' }),
        check({ name: 'sub', command: 'exit 0', cwd: 'nowhere' }),
        check({ name: 'pkg', command: 'pwd', cwd: 'pkg' })
      ],
      {
        resolveProgram: (cmd) => (cmd.startsWith('nosuchtool') ? null : undefined),
        isSharedCheckout: () => true
      }
    )
    const run = await runner.run({ dir, pmRoot: dir })
    expect(run.results.map((r) => r.status)).toEqual(['error', 'error', 'passed'])
    expect(run.results[0].note).toBe('"nosuchtool" was not found on PATH')
    expect(run.results[1].note).toContain('"nowhere" does not exist')
    expect(run.sharedCheckout).toBe(true)
    expect(run.digest).toContain('includes uncommitted changes outside this card')
  })

  it('rejects a request it cannot run', async () => {
    const dir = workdir()
    const { runner } = makeRunner([check({ name: 'lint', command: 'exit 0', on: ['watch'] })])
    await expect(runner.run({ dir, pmRoot: dir })).rejects.toThrow(
      'No check in checks.json runs on "verify"'
    )
    await expect(runner.run({ dir, pmRoot: dir, only: ['nope'] })).rejects.toThrow(
      'No check named "nope"'
    )
    const missing = new CheckRunner({
      spawn: (command) => spawn(command),
      loadChecks: () => ({ status: 'missing' })
    })
    await expect(missing.run({ dir, pmRoot: dir })).rejects.toThrow('no .kleron/checks.json')
  })

  // WS43-11: the log tab, kleron_run_checks' wait and the chips' start state.
  it('streams a log that only grows, through a slow failure summary', async () => {
    const dir = workdir()
    const slow = node(
      'process.stdout.write("first "); setTimeout(() => console.log("second"), 400)'
    )
    // The summary runs after the check's status settles and before its duration is stamped.
    const summarize = (): Promise<null> => new Promise((r) => setTimeout(() => r(null), 300))
    const { runner } = makeRunner(
      [
        check({ name: 'slow', command: slow }),
        check({ name: 'after', command: 'echo boom; exit 3' })
      ],
      { summarize }
    )
    const reads: string[] = []
    let settled = false
    const pending = runner.run({ dir, pmRoot: dir }).finally(() => (settled = true))
    while (!settled) {
      const id = runner.current(dir)?.id
      const log = id ? runner.log(dir, id) : null
      if (log) reads.push(log)
      await new Promise((r) => setTimeout(r, 15))
    }
    const run = await pending
    const final = runner.log(dir, run.id) ?? ''
    expect(reads.some((r) => r.endsWith('first '))).toBe(true)
    // Append-only: every read while it ran is a prefix of the final log.
    for (const read of reads) expect(final.startsWith(read)).toBe(true)
    expect(final).toContain('first second')
    expect(final).toContain('✓ slow passed')
    expect(final).toMatch(/✗ after failed, exit 3 in \d+\.\ds/)
  })

  it('waits on a run by id, returning it still running when the wait runs out', async () => {
    const dir = workdir()
    const { runner } = makeRunner([
      check({ name: 'sleep', command: node('setTimeout(() => {}, 800)') })
    ])
    const pending = runner.run({ dir, pmRoot: dir, cardId: 'card-9' })
    await vi.waitFor(() => expect(runner.current(dir)).not.toBeNull())
    const id = runner.current(dir)!.id
    expect((await runner.wait(dir, id, 50))?.status).toBe('running')
    expect(runner.latest(dir, dir).cards.map((r) => r.id)).toEqual([id])
    expect((await runner.wait(dir, id, 5000))?.status).toBe('passed')
    await pending
    // Settled runs come back from the store.
    expect(runner.latest(dir, dir).dir?.id).toBe(id)
    expect(await runner.wait(dir, 'nope', 10)).toBeNull()
  })
})

describe('isMainCheckout', () => {
  it('tells the main checkout (.git dir) from a worktree (.git file)', () => {
    const main = workdir()
    mkdirSync(join(main, '.git'))
    const wt = workdir()
    writeFileSync(join(wt, '.git'), 'gitdir: /elsewhere\n')
    expect(isMainCheckout(main)).toBe(true)
    expect(isMainCheckout(wt)).toBe(false)
    expect(isMainCheckout(workdir())).toBe(false)
  })
})
