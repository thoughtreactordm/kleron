// @vitest-environment node
import { spawn } from 'child_process'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { CHECK_DEFAULTS, type CheckDefinition } from '../../../shared/checks'

// kleron_run_checks (WS43-11) against a real CheckRunner running real
// processes: the caller gets a status per check and the digest, never output,
// and a run longer than the wait comes back as a runId to wait on.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: () => undefined, getMode: () => 'advanced' }
}))
vi.mock('../conversation', () => ({ resolveBoundTaskId: () => 'card-1' }))

const h = vi.hoisted(() => ({ checks: [] as CheckDefinition[] }))

vi.mock('../../services/checks', async () => {
  const { CheckRunner } = await import('../../services/checks/CheckRunner')
  return {
    checkoutDirOf: (root: string) => root,
    checkRunner: new CheckRunner({
      spawn: (command, cwd) =>
        spawn(command, { cwd, shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }),
      loadChecks: () => ({ status: 'ok', checks: h.checks }),
      isSharedCheckout: () => false,
      killGraceMs: 100
    })
  }
})

import { checkRunner } from '../../services/checks'
import { runChecks } from '../checks'
import type { KleronToolContext } from '../core'

const describePosix = process.platform === 'win32' ? describe.skip : describe

const dir = mkdtempSync(join(tmpdir(), 'kleron-run-checks-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
afterEach(() => vi.useRealTimers())

const ctx = { conversationId: 'c1', projectRoot: dir, cwd: dir } as unknown as KleronToolContext
const check = (name: string, command: string): CheckDefinition => ({
  ...CHECK_DEFAULTS,
  on: [...CHECK_DEFAULTS.on],
  name,
  command
})

async function call(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await runChecks.handler(args, ctx)
  expect(result.isError).toBeFalsy()
  return JSON.parse(result.content) as Record<string, unknown>
}

describePosix('kleron_run_checks', () => {
  it('returns a status per check and the digest, never raw output', async () => {
    h.checks = [check('lint', 'echo clean'), check('test', 'echo SECRET-OUTPUT; exit 2')]
    const reply = await call({})
    expect(reply).toMatchObject({
      status: 'failed',
      checks: [
        { name: 'lint', status: 'passed' },
        { name: 'test', status: 'failed' }
      ]
    })
    expect(typeof reply.digest).toBe('string')
    expect(JSON.stringify(reply)).not.toContain('clean')
    expect(reply.runId).toMatch(/^chk-/)
  })

  it('runs only the named checks, and refuses an unknown one', async () => {
    h.checks = [check('lint', 'exit 0'), check('test', 'exit 1')]
    expect(await call({ checks: ['lint'] })).toMatchObject({
      status: 'passed',
      checks: [{ name: 'lint', status: 'passed' }]
    })
    const bad = await runChecks.handler({ checks: ['nope'] }, ctx)
    expect(bad).toMatchObject({ isError: true })
    expect(bad.content).toContain('No check named "nope"')
  })

  it('hands back a runId when the run outlasts the wait, then waits on it', async () => {
    h.checks = [check('slow', 'sleep 1')]
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const first = runChecks.handler({}, ctx)
    await vi.waitFor(() => expect(checkRunner.current(dir)).not.toBeNull())
    await vi.advanceTimersByTimeAsync(45_000)
    const running = JSON.parse((await first).content) as Record<string, unknown>
    expect(running).toMatchObject({ status: 'running' })
    expect(running.note).toContain('runId')
    vi.useRealTimers()

    expect(await call({ runId: running.runId })).toMatchObject({
      runId: running.runId,
      status: 'passed'
    })
  })
})
