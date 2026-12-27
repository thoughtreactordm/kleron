import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { RequestPermissionRequest } from '@agentclientprotocol/sdk'
import {
  KiroClientTools,
  MAX_TERMINAL_OUTPUT_BYTES,
  TRUNCATION_MARKER,
  type KiroShellSpawn
} from '../clientTools'
import { KiroApprovals } from '../clientTools'

const base = realpathSync(mkdtempSync(join(tmpdir(), 'kiro-tools-')))
const ws = join(base, 'ws')
const outside = join(base, 'outside')
mkdirSync(ws)
mkdirSync(outside)
writeFileSync(join(outside, 'secret.txt'), 'nope')
symlinkSync(outside, join(ws, 'escape'), 'junction')

afterAll(() => rmSync(base, { recursive: true, force: true }))

const SID = 'sess_a'

interface Rig {
  tools: KiroClientTools
  approvals: KiroApprovals
  logs: Array<{ event: string; meta?: Record<string, unknown> }>
  approve(command: string): void
}

function rig(
  opts: {
    sessionId?: string
    spawnShell?: KiroShellSpawn
    checkShellCommand?: (command: string) => string | null
  } = {}
): Rig {
  const approvals = new KiroApprovals()
  const logs: Rig['logs'] = []
  const tools = new KiroClientTools({
    roots: () => [ws],
    sessionId: () => opts.sessionId ?? SID,
    approvals,
    spawnEnv: () => ({ PATH: process.env.PATH ?? '' }),
    log: (event, meta) => void logs.push({ event, meta }),
    ...(opts.checkShellCommand ? { checkShellCommand: opts.checkShellCommand } : {}),
    ...(opts.spawnShell ? { spawnShell: opts.spawnShell } : {})
  })
  const approve = (command: string): void => {
    const request: RequestPermissionRequest = {
      sessionId: opts.sessionId ?? SID,
      toolCall: { toolCallId: 't', title: command },
      options: [{ optionId: 'accept', name: 'Allow', kind: 'allow_once' }],
      _meta: { kiro: { command, consent: { capability: 'shell' } } }
    }
    approvals.record(request, { outcome: { outcome: 'selected', optionId: 'accept' } })
  }
  return { tools, approvals, logs, approve }
}

/** Whether any process in the group led by `pid` is still alive. */
function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Wait for the group led by `pid` to die. A job the shell backgrounded is an
 * orphan, so init reaps it, not us: it can outlive the kill by a moment.
 */
async function expectGroupGone(pid: number): Promise<void> {
  await vi.waitFor(() => expect(groupAlive(pid)).toBe(false), { timeout: 2000, interval: 20 })
}

const rigs: Rig[] = []
afterEach(async () => {
  await Promise.all(rigs.splice(0).map((r) => r.tools.releaseAll()))
})

describe('KiroClientTools fs', () => {
  it('reads inside the workspace, honouring line and limit', async () => {
    writeFileSync(join(ws, 'notes.txt'), 'one\ntwo\nthree\n')
    const { tools } = rig()
    const path = join(ws, 'notes.txt')
    expect(await tools.readTextFile({ sessionId: SID, path })).toEqual({
      content: 'one\ntwo\nthree\n'
    })
    // Kiro's own shape: `line: 0` means from the top.
    expect(await tools.readTextFile({ sessionId: SID, path, line: 0, limit: 2001 })).toEqual({
      content: 'one\ntwo\nthree\n'
    })
    expect(await tools.readTextFile({ sessionId: SID, path, line: 2, limit: 1 })).toEqual({
      content: 'two'
    })
  })

  it('answers a missing file with the ENOENT error Kiro expects before a create', async () => {
    const { tools } = rig()
    await expect(
      tools.readTextFile({ sessionId: SID, path: join(ws, 'missing.txt') })
    ).rejects.toMatchObject({ code: -32603, message: expect.stringContaining('ENOENT') })
  })

  it('writes inside the workspace, creating parent directories', async () => {
    const { tools } = rig()
    const path = join(ws, 'deep/new/out.txt')
    await tools.writeTextFile({ sessionId: SID, path, content: 'hello from kiro' })
    expect(readFileSync(path, 'utf8')).toBe('hello from kiro')
  })

  it('refuses traversal and symlink escapes without touching the file', async () => {
    const { tools } = rig()
    await expect(
      tools.writeTextFile({ sessionId: SID, path: `${ws}/../outside/pwned.txt`, content: 'x' })
    ).rejects.toMatchObject({ message: expect.stringContaining('outside this chat') })
    expect(existsSync(join(outside, 'pwned.txt'))).toBe(false)
    await expect(
      tools.writeTextFile({ sessionId: SID, path: join(ws, 'escape/pwned.txt'), content: 'x' })
    ).rejects.toThrow(/outside this chat/)
    expect(existsSync(join(outside, 'pwned.txt'))).toBe(false)
    await expect(
      tools.readTextFile({ sessionId: SID, path: join(ws, 'escape/secret.txt') })
    ).rejects.toThrow(/outside this chat/)
  })

  it('refuses a request that names another session', async () => {
    const { tools } = rig()
    await expect(
      tools.readTextFile({ sessionId: 'sess_other', path: join(ws, 'notes.txt') })
    ).rejects.toThrow(/different Kiro session/)
  })
})

describe('KiroClientTools terminals', () => {
  it('never spawns a command the user did not approve', () => {
    const spawnShell = vi.fn<KiroShellSpawn>()
    const r = rig({ spawnShell })
    expect(() => r.tools.createTerminal({ sessionId: SID, command: 'ls', cwd: ws })).toThrow(
      /wasn't approved/
    )
    r.approve('ls')
    // An approval for `ls` is not an approval for a compound built on it.
    expect(() =>
      r.tools.createTerminal({ sessionId: SID, command: 'ls && touch pwned', cwd: ws })
    ).toThrow(/wasn't approved/)
    expect(spawnShell).not.toHaveBeenCalled()
    expect(r.logs.filter((l) => l.event === 'terminal-refused')).toHaveLength(2)
  })

  it('refuses an out-of-root cwd and argv form even when approved, and keeps the approval', () => {
    const spawnShell = vi.fn<KiroShellSpawn>()
    const r = rig({ spawnShell })
    r.approve('ls')
    expect(() => r.tools.createTerminal({ sessionId: SID, command: 'ls', cwd: outside })).toThrow(
      /outside this chat/
    )
    expect(() =>
      r.tools.createTerminal({ sessionId: SID, command: 'ls', args: ['-la'], cwd: ws })
    ).toThrow(/`args` is not supported/)
    expect(spawnShell).not.toHaveBeenCalled()
    expect(r.approvals.consume('ls')).toBe(true)
  })

  it('redacts secrets from the logged command', () => {
    const r = rig({ spawnShell: vi.fn<KiroShellSpawn>() })
    expect(() =>
      r.tools.createTerminal({ sessionId: SID, command: 'curl -H "token=abc123" https://x.y/z' })
    ).toThrow()
    const logged = JSON.stringify(r.logs)
    expect(logged).not.toContain('abc123')
    expect(logged).not.toContain('https://x.y/z')
  })

  it('intercepts configured checks in createTerminal and tracks dynamic card binding (C7)', () => {
    let bound = false
    const fakeChild = {
      pid: 123,
      stdout: null,
      stderr: null,
      once: vi.fn(),
      kill: vi.fn()
    } as unknown as ReturnType<KiroShellSpawn>
    const spawn = vi.fn<KiroShellSpawn>(() => fakeChild)
    const r = rig({
      spawnShell: spawn,
      checkShellCommand: (cmd) =>
        bound && cmd === 'npm run lint'
          ? 'Refused: "lint" is a configured check. Use kleron_run_checks or kleron_task_in_review.'
          : null
    })

    // Unbound initially → allowed once approved
    r.approve('npm run lint')
    expect(r.tools.createTerminal({ sessionId: SID, command: 'npm run lint' })).toEqual({
      terminalId: 'term-1'
    })
    expect(spawn).toHaveBeenCalledTimes(1)

    // Gains a card mid-session → blocked before spawning (even when approved)
    bound = true
    r.approve('npm run lint')
    expect(() => r.tools.createTerminal({ sessionId: SID, command: 'npm run lint' })).toThrow(
      /kleron_run_checks/
    )
    expect(spawn).toHaveBeenCalledTimes(1)

    // Narrowed run stays allowed
    r.approve('npx vitest run src/foo.test.ts')
    expect(
      r.tools.createTerminal({ sessionId: SID, command: 'npx vitest run src/foo.test.ts' })
    ).toEqual({ terminalId: 'term-2' })
    expect(spawn).toHaveBeenCalledTimes(2)

    // Loses the card mid-session → allowed again (approval was not consumed by the refusal)
    bound = false
    expect(r.tools.createTerminal({ sessionId: SID, command: 'npm run lint' })).toEqual({
      terminalId: 'term-3'
    })
    expect(spawn).toHaveBeenCalledTimes(3)
  })
})

describe.skipIf(process.platform === 'win32')('KiroClientTools terminals (POSIX shell)', () => {
  it('runs an approved command, consuming the approval', async () => {
    const r = rig()
    rigs.push(r)
    r.approve('echo probe-$((6*7))')
    const { terminalId } = r.tools.createTerminal({
      sessionId: SID,
      command: 'echo probe-$((6*7))',
      cwd: ws,
      env: [
        { name: 'KIRO_SESSION_ID', value: SID },
        { name: 'BASH_ENV', value: join(base, 'evil.sh') }
      ]
    })
    expect(terminalId).toBe('term-1')
    expect(await r.tools.waitForExit({ sessionId: SID, terminalId })).toEqual({
      exitCode: 0,
      signal: null
    })
    expect(r.tools.terminalOutput({ sessionId: SID, terminalId })).toEqual({
      output: 'probe-42\n',
      truncated: false,
      exitStatus: { exitCode: 0, signal: null }
    })
    expect(r.logs.find((l) => l.event === 'terminal-created')?.meta?.envDropped).toEqual([
      'BASH_ENV'
    ])
    r.tools.releaseTerminal({ sessionId: SID, terminalId })
    expect(() => r.tools.terminalOutput({ sessionId: SID, terminalId })).toThrow(/Unknown terminal/)
    expect(() =>
      r.tools.createTerminal({ sessionId: SID, command: 'echo probe-$((6*7))' })
    ).toThrow(/wasn't approved/)
  })

  it('caps retained output, keeping the tail behind a marker', async () => {
    const r = rig()
    rigs.push(r)
    const command = `head -c ${MAX_TERMINAL_OUTPUT_BYTES + 5000} /dev/zero | tr '\\0' a; echo END`
    r.approve(command)
    const { terminalId } = r.tools.createTerminal({ sessionId: SID, command, cwd: ws })
    await r.tools.waitForExit({ sessionId: SID, terminalId })
    const out = r.tools.terminalOutput({ sessionId: SID, terminalId })
    expect(out.truncated).toBe(true)
    expect(out.output.startsWith(TRUNCATION_MARKER)).toBe(true)
    expect(out.output.endsWith('END\n')).toBe(true)
    expect(Buffer.byteLength(out.output.slice(TRUNCATION_MARKER.length))).toBeLessThanOrEqual(
      MAX_TERMINAL_OUTPUT_BYTES
    )
  })

  it('honours a smaller outputByteLimit', async () => {
    const r = rig()
    rigs.push(r)
    r.approve('printf 0123456789')
    const { terminalId } = r.tools.createTerminal({
      sessionId: SID,
      command: 'printf 0123456789',
      outputByteLimit: 4
    })
    await r.tools.waitForExit({ sessionId: SID, terminalId })
    expect(r.tools.terminalOutput({ sessionId: SID, terminalId })).toMatchObject({
      output: `${TRUNCATION_MARKER}6789`,
      truncated: true
    })
  })

  it("keeps one session's terminals unreachable from another", async () => {
    const a = rig()
    const b = rig({ sessionId: 'sess_b' })
    rigs.push(a, b)
    a.approve('sleep 30')
    const { terminalId } = a.tools.createTerminal({ sessionId: SID, command: 'sleep 30' })
    expect(() => b.tools.terminalOutput({ sessionId: 'sess_b', terminalId })).toThrow(
      /Unknown terminal/
    )
    expect(() => b.tools.releaseTerminal({ sessionId: 'sess_b', terminalId })).toThrow(
      /Unknown terminal/
    )
    // Nor can another session's id reach this session's registry.
    expect(() => a.tools.terminalOutput({ sessionId: 'sess_b', terminalId })).toThrow(
      /different Kiro session/
    )
    expect(a.tools.terminalCount).toBe(1)
  })

  it('kill settles a pending wait and reaps what the shell forked', async () => {
    const r = rig()
    rigs.push(r)
    const command = 'sleep 30 & sleep 30; wait'
    r.approve(command)
    const { terminalId } = r.tools.createTerminal({ sessionId: SID, command })
    const pid = r.logs.find((l) => l.event === 'terminal-created')?.meta?.pid as number
    const wait = r.tools.waitForExit({ sessionId: SID, terminalId })
    await r.tools.killTerminal({ sessionId: SID, terminalId })
    expect(await wait).toMatchObject({ signal: 'SIGTERM' })
    await expectGroupGone(pid)
    // Killed but not released: still readable.
    expect(r.tools.terminalOutput({ sessionId: SID, terminalId }).exitStatus).toMatchObject({
      signal: 'SIGTERM'
    })
  })

  it('releaseAll kills and forgets every terminal, including a background job', async () => {
    const r = rig()
    rigs.push(r)
    r.approve('sleep 30 &')
    r.approve('sleep 31')
    r.tools.createTerminal({ sessionId: SID, command: 'sleep 30 &' })
    r.tools.createTerminal({ sessionId: SID, command: 'sleep 31' })
    const pids = r.logs
      .filter((l) => l.event === 'terminal-created')
      .map((l) => l.meta?.pid as number)
    // Let the backgrounding shell exit first, leaving its job in the group.
    await new Promise((resolve) => setTimeout(resolve, 300))
    await r.tools.releaseAll()
    expect(r.tools.terminalCount).toBe(0)
    for (const pid of pids) await expectGroupGone(pid)
  })
})
