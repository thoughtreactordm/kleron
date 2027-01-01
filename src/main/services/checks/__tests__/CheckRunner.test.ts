// @vitest-environment node
import { spawn } from 'child_process'
import { EventEmitter } from 'events'
import { PassThrough } from 'stream'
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
import type { ChildProcess } from '../../../platform/process'
import { CheckRunner, isMainCheckout, type CheckRunnerDeps } from '../CheckRunner'
import type { CheckRunStore } from '../runStore'

// Real child processes (POSIX shell, own process group), as production spawns them.
const describePosix = process.platform === 'win32' ? describe.skip : describe

const root = mkdtempSync(join(tmpdir(), 'kleron-checks-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const NODE = JSON.stringify(process.execPath)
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
        .slice(0, limit),
    delete: (id) => saved.delete(id)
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

  it('queues a second run in the same directory FIFO and cancels by id', async () => {
    const dir = workdir()
    const { runner } = makeRunner([
      check({ name: 'slow', command: node('setTimeout(() => {}, 60000)') })
    ])
    const first = runner.start({ dir, pmRoot: dir, cardId: 'card-1' })
    await vi.waitFor(() => expect(runner.current(dir)?.results[0].status).toBe('running'))
    const second = runner.start({ dir, pmRoot: dir, cardId: 'card-2', only: ['slow'] })
    expect(runner.getRun(dir, second.runId)?.status).toBe('queued')
    expect(runner.cancelById(first.runId, 'user')).toBe(true)
    await expect(first.done).resolves.toMatchObject({ status: 'cancelled', cancelReason: 'user' })
    await vi.waitFor(() => expect(runner.current(dir)?.id).toBe(second.runId))
    expect(runner.cancelById(second.runId, 'user')).toBe(true)
    await expect(second.done).resolves.toMatchObject({ status: 'cancelled', cancelReason: 'user' })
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
    const { runner } = makeRunner([check({ name: 'lint', command: 'exit 0', on: ['push'] })])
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

  // Covers the log tab, the `kleron_run_checks` wait and the chips' start state.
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

describe('CheckRunner per-dir FIFO queue & cancelById', () => {
  interface FakeChild {
    proc: ChildProcess
    finish: (code: number) => void
    killed: boolean
  }

  function makeFakeSpawn(): {
    children: FakeChild[]
    spawn: (command: string, cwd: string) => ChildProcess
  } {
    const children: FakeChild[] = []
    return {
      children,
      spawn: () => {
        const proc = Object.assign(new EventEmitter(), {
          stdout: new PassThrough(),
          stderr: new PassThrough(),
          kill: () => true
        }) as unknown as ChildProcess
        let closed = false
        const entry: FakeChild = {
          proc,
          killed: false,
          finish: (code) => {
            if (closed) return
            closed = true
            proc.emit('close', code)
          }
        }
        proc.kill = () => {
          entry.killed = true
          entry.finish(1)
          return true
        }
        children.push(entry)
        return proc
      }
    }
  }

  it('validates requests before enqueuing so an invalid call never disrupts an active run', async () => {
    const dir = workdir()
    const fake = makeFakeSpawn()
    const { runner } = makeRunner([check({ name: 'lint', command: 'lint' })], {
      spawn: fake.spawn
    })
    const first = runner.start({ dir, pmRoot: dir, cardId: 'card-1' })
    expect(runner.current(dir)?.id).toBe(first.runId)

    await expect(runner.run({ dir, pmRoot: dir, only: ['nonexistent'] })).rejects.toThrow(
      'No check named "nonexistent"'
    )
    expect(runner.current(dir)?.id).toBe(first.runId)
    expect(fake.children[0].killed).toBe(false)

    fake.children[0].finish(0)
    await expect(first.done).resolves.toMatchObject({ status: 'passed' })
  })

  it('queues concurrent same-dir runs FIFO, broadcasts queued status, and includes them in latest/list', async () => {
    const dir = workdir()
    const fake = makeFakeSpawn()
    const { runner } = makeRunner([check({ name: 'lint', command: 'lint' })], {
      spawn: fake.spawn
    })
    const events: Array<{ id: string; status: CheckRun['status'] }> = []
    runner.subscribe((r) => events.push({ id: r.id, status: r.status }))

    const first = runner.start({
      dir,
      pmRoot: dir,
      cardId: 'card-1',
      conversationId: 'conv-1',
      trigger: 'verify'
    })
    const second = runner.start({
      dir,
      pmRoot: dir,
      cardId: 'card-2',
      conversationId: 'conv-2',
      trigger: 'tool'
    })
    const third = runner.start({
      dir,
      pmRoot: dir,
      cardId: 'card-3',
      conversationId: 'conv-3',
      trigger: 'manual'
    })

    // Only the first run spawned; second and third are queued.
    expect(fake.children).toHaveLength(1)
    expect(events).toContainEqual({ id: second.runId, status: 'queued' })
    expect(events).toContainEqual({ id: third.runId, status: 'queued' })

    const snap = runner.latest(dir, dir)
    expect(snap.dir?.id).toBe(first.runId)
    expect(snap.cards.map((r) => [r.cardId, r.status])).toEqual([
      ['card-1', 'running'],
      ['card-2', 'queued'],
      ['card-3', 'queued']
    ])
    expect(runner.list(dir).map((r) => [r.id, r.status])).toEqual([
      [first.runId, 'running'],
      [second.runId, 'queued'],
      [third.runId, 'queued']
    ])

    const order: string[] = []
    void first.done.then(() => order.push('first'))
    void second.done.then(() => order.push('second'))
    void third.done.then(() => order.push('third'))

    fake.children[0].finish(0)
    await first.done
    await vi.waitFor(() => expect(fake.children).toHaveLength(2))
    expect(runner.current(dir)?.id).toBe(second.runId)

    fake.children[1].finish(0)
    await second.done
    await vi.waitFor(() => expect(fake.children).toHaveLength(3))
    expect(runner.current(dir)?.id).toBe(third.runId)

    fake.children[2].finish(0)
    const thirdRun = await third.done
    expect(thirdRun).toMatchObject({
      status: 'passed',
      conversationId: 'conv-3',
      trigger: 'manual'
    })
    expect(order).toEqual(['first', 'second', 'third'])
  })

  it('drops stale queued runs silently when shouldRun returns false at the front of the queue', async () => {
    const dir = workdir()
    const fake = makeFakeSpawn()
    const { runner, store } = makeRunner([check({ name: 'lint', command: 'lint' })], {
      spawn: fake.spawn
    })
    const first = runner.start({ dir, pmRoot: dir, cardId: 'card-1' })
    const stale = runner.start({
      dir,
      pmRoot: dir,
      cardId: 'card-stale',
      shouldRun: async () => false
    })
    const third = runner.start({ dir, pmRoot: dir, cardId: 'card-3' })

    fake.children[0].finish(0)
    await first.done
    const staleResult = await stale.done
    expect(staleResult).toMatchObject({ status: 'cancelled', cancelReason: 'superseded' })
    expect(store.get(stale.runId)).toBeNull()

    await vi.waitFor(() => expect(fake.children).toHaveLength(2))
    expect(runner.current(dir)?.id).toBe(third.runId)
    fake.children[1].finish(0)
    await expect(third.done).resolves.toMatchObject({ status: 'passed' })
  })

  it('cancelById cancels an active run or removes a queued run with cancelReason', async () => {
    const dir = workdir()
    const fake = makeFakeSpawn()
    const { runner, store } = makeRunner([check({ name: 'lint', command: 'lint' })], {
      spawn: fake.spawn
    })

    const first = runner.start({ dir, pmRoot: dir, cardId: 'card-1', trigger: 'verify' })
    const second = runner.start({ dir, pmRoot: dir, cardId: 'card-2', trigger: 'verify' })
    const third = runner.start({ dir, pmRoot: dir, cardId: 'card-3', trigger: 'verify' })

    // Cancel the queued second run without disturbing first or third.
    expect(runner.cancelById(second.runId)).toBe(true)
    const secondRun = await second.done
    expect(secondRun).toMatchObject({ status: 'cancelled', cancelReason: 'user' })
    expect(store.get(second.runId)).toMatchObject({ status: 'cancelled', cancelReason: 'user' })
    expect(runner.current(dir)?.id).toBe(first.runId)

    // Cancel the active first run; third advances and runs next.
    expect(runner.cancelById(first.runId, 'user')).toBe(true)
    expect(runner.cancelById(first.runId, 'user')).toBe(false)
    await expect(first.done).resolves.toMatchObject({ status: 'cancelled', cancelReason: 'user' })

    await vi.waitFor(() => expect(fake.children).toHaveLength(2))
    expect(runner.current(dir)?.id).toBe(third.runId)
    fake.children[1].finish(0)
    await expect(third.done).resolves.toMatchObject({ status: 'passed' })
    expect(runner.cancelById('missing-run')).toBe(false)
  })

  it('shutdown cancels both active and queued runs with cancelReason: shutdown', async () => {
    const dir = workdir()
    const fake = makeFakeSpawn()
    const { runner } = makeRunner([check({ name: 'lint', command: 'lint' })], {
      spawn: fake.spawn
    })

    const first = runner.start({ dir, pmRoot: dir, cardId: 'card-1' })
    const second = runner.start({ dir, pmRoot: dir, cardId: 'card-2' })

    runner.shutdown()
    await expect(first.done).resolves.toMatchObject({
      status: 'cancelled',
      cancelReason: 'shutdown'
    })
    await expect(second.done).resolves.toMatchObject({
      status: 'cancelled',
      cancelReason: 'shutdown'
    })
  })

  it('subscribeLog returns initial snapshot and pushes live chunks only while subscribed (C11)', async () => {
    const dir = workdir()
    const fake = makeFakeSpawn()
    const { runner } = makeRunner(
      [check({ name: 'lint', command: 'lint' }), check({ name: 'test', command: 'test' })],
      { spawn: fake.spawn }
    )

    const handle = runner.start({ dir, pmRoot: dir, cardId: 'card-1' })
    await vi.waitFor(() => expect(fake.children).toHaveLength(1))

    // Output emitted before subscribing is captured in the snapshot.
    fake.children[0].proc.stdout?.emit('data', 'line 1\n')
    const chunks: Array<{ checkName: string; chunk: string }> = []
    const sub = runner.subscribeLog(dir, handle.runId, 'lint', (checkName, chunk) => {
      chunks.push({ checkName, chunk })
    })
    expect(sub.snapshot).toBe('line 1\n')

    // Subsequent chunks stream live while subscribed.
    fake.children[0].proc.stdout?.emit('data', 'line 2\n')
    fake.children[0].proc.stderr?.emit('data', 'err 3\n')
    expect(chunks).toEqual([
      { checkName: 'lint', chunk: 'line 2\n' },
      { checkName: 'lint', chunk: 'err 3\n' }
    ])

    // Unsubscribing stops all further delivery.
    sub.unsubscribe()
    fake.children[0].proc.stdout?.emit('data', 'line 4\n')
    expect(chunks).toHaveLength(2)

    // Finish lint and verify test chunks do not leak to a lint-scoped listener.
    fake.children[0].finish(0)
    await vi.waitFor(() => expect(fake.children).toHaveLength(2))
    const lintOnly: string[] = []
    const subLint = runner.subscribeLog(dir, handle.runId, 'lint', (_n, c) => lintOnly.push(c))
    expect(subLint.snapshot).toBe('line 1\nline 2\nerr 3\nline 4\n')
    fake.children[1].proc.stdout?.emit('data', 'test ok\n')
    expect(lintOnly).toEqual([])
    subLint.unsubscribe()

    fake.children[1].finish(0)
    await handle.done

    const detail = runner.getRunWithTails(dir, handle.runId)
    expect(detail?.run.status).toBe('passed')
    expect(detail?.tails).toEqual({
      lint: 'line 1\nline 2\nerr 3\nline 4\n',
      test: 'test ok\n'
    })
  })

  it('cancelling settles even if a child emits exit without closing inherited stdio pipes', async () => {
    const dir = workdir()
    let proc!: ChildProcess
    const { runner } = makeRunner([check({ name: 'test', command: 'test' })], {
      killGraceMs: 100,
      spawn: () => {
        proc = Object.assign(new EventEmitter(), {
          stdout: new PassThrough(),
          stderr: new PassThrough(),
          kill: () => {
            // Simulate Windows grandchild holding stdout open: `exit` fires, `close` never does.
            queueMicrotask(() => proc.emit('exit', null))
            return true
          }
        }) as unknown as ChildProcess
        return proc
      }
    })

    const handle = runner.start({ dir, pmRoot: dir })
    await vi.waitFor(() => expect(proc).toBeDefined())
    expect(runner.cancelById(handle.runId, 'user')).toBe(true)
    await expect(handle.done).resolves.toMatchObject({
      status: 'cancelled',
      cancelReason: 'user'
    })
  })
})

describe('CheckRunner.deleteRun', () => {
  it('deletes settled, queued, and active runs without re-persisting cancelled active runs', async () => {
    const dir = workdir()
    const procs: ChildProcess[] = []
    const { runner, store } = makeRunner([check({ name: 'test', command: 'test' })], {
      killGraceMs: 50,
      spawn: () => {
        const proc = Object.assign(new EventEmitter(), {
          stdout: new PassThrough(),
          stderr: new PassThrough(),
          kill: () => {
            queueMicrotask(() => proc.emit('close', null))
            return true
          }
        }) as unknown as ChildProcess
        procs.push(proc)
        return proc
      }
    })

    const deletedEvents: Array<{ pmRoot: string; runId: string }> = []
    runner.subscribeDeleted((ev) => deletedEvents.push(ev))

    // Start first run (active) and second run (queued behind it).
    const first = runner.start({ dir, pmRoot: dir })
    await vi.waitFor(() => expect(procs.length).toBe(1))
    const second = runner.start({ dir, pmRoot: dir })

    // Delete queued run first.
    expect(runner.deleteRun(dir, second.runId)).toBe(true)
    await expect(second.done).resolves.toMatchObject({ status: 'cancelled' })
    expect(store.get(second.runId)).toBeNull()

    // Delete active run while in flight; final settlement must not resurrect it in store.
    expect(runner.deleteRun(dir, first.runId)).toBe(true)
    await expect(first.done).resolves.toMatchObject({ status: 'cancelled' })
    expect(store.get(first.runId)).toBeNull()
    expect(runner.getRun(dir, first.runId)).toBeNull()
    expect(deletedEvents).toEqual([
      { pmRoot: dir, runId: second.runId },
      { pmRoot: dir, runId: first.runId }
    ])

    // Deleting a non-existent run returns false and emits nothing.
    expect(runner.deleteRun(dir, 'missing-id')).toBe(false)
    expect(deletedEvents).toHaveLength(2)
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

describe('new failures (freshSince)', () => {
  const line = (n: number, msg: string): string => `src/a.ts(${n},1): error TS2322: ${msg}`

  /** One `lines` check whose output is set per run; plain node, so it runs on every OS. */
  function rig(): { run: (out: string[], freshSince?: number) => Promise<CheckRun['results'][0]> } {
    let out: string[] = []
    let clock = 0
    const dir = workdir()
    const { runner } = makeRunner([check({ name: 'types', command: 'x', parser: 'lines' })], {
      now: () => ++clock,
      spawn: (_command, cwd) =>
        spawn(
          process.execPath,
          [
            '-e',
            `console.log(${JSON.stringify(out.join('\n'))});process.exitCode=${out.length ? 1 : 0}`
          ],
          { cwd, stdio: ['ignore', 'pipe', 'pipe'] }
        )
    })
    return {
      run: async (lines, freshSince) => {
        out = lines
        const run = await runner.run({ dir, pmRoot: dir, ...(freshSince && { freshSince }) })
        return run.results[0]
      }
    }
  }

  it('compares with the last run, however far its failures have moved', async () => {
    const r = rig()
    const earlier = await r.run([line(3, 'old'), line(9, 'gone')])
    const result = await r.run([line(40, 'old'), line(5, 'new'), line(6, 'old')], 1_000)
    // A second copy of an old failure is a new one.
    expect(result.freshCount).toBe(2)
    expect(result.fresh?.map((f) => f.line)).toEqual([5, 6])
    expect(result.failureCount).toBe(3)
    expect(result.comparedAt).toBe(earlier.startedAt)
  })

  it('compares every failure, past the ones a run keeps', async () => {
    const r = rig()
    const many = Array.from({ length: 80 }, (_, i) => line(i + 1, `old ${'abcdefghij'[i % 10]}`))
    await r.run(many)
    const result = await r.run([...many, line(99, 'new')], 1_000)
    expect(result.failureCount).toBe(81)
    expect(result.fresh?.map((f) => f.message)).toEqual([expect.stringContaining('new')])
  })

  it('makes no claim without a run from before the work', async () => {
    const r = rig()
    expect((await r.run([line(1, 'a')], 1_000)).fresh).toBeUndefined()
    // That run ended after this work began, so its failures may be the work's own.
    expect((await r.run([line(1, 'a')], 1)).fresh).toBeUndefined()
    expect((await r.run([line(1, 'a')])).fresh).toBeUndefined()
  })
})
