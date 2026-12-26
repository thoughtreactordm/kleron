import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { RequestPermissionRequest, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import {
  acpAllowedRoots as kiroAllowedRoots,
  evaluateAcpExecution,
  type AcpExecution
} from '../../acp/executionPolicy'
import { KiroApprovals, kiroTerminalEnv } from '../clientTools'

const evaluateKiroExecution = (
  op: AcpExecution,
  roots: readonly string[]
): ReturnType<typeof evaluateAcpExecution> => evaluateAcpExecution(op, roots, 'Kiro')

const base = realpathSync(mkdtempSync(join(tmpdir(), 'kiro-policy-')))
const ws = join(base, 'ws')
const extra = join(base, 'extra')
const outside = join(base, 'outside')
for (const dir of [ws, extra, outside]) mkdirSync(dir)
writeFileSync(join(outside, 'secret.txt'), 'nope')
symlinkSync(outside, join(ws, 'escape'), 'junction')
let hasFileSymlink = true
try {
  symlinkSync(join(outside, 'secret.txt'), join(ws, 'secret-link.txt'), 'file')
} catch {
  // Windows without Developer Mode cannot create file symlinks.
  hasFileSymlink = false
}

afterAll(() => rmSync(base, { recursive: true, force: true }))

/** A shell permission request shaped like the WS28-1 capture. */
function shellPermission(command: string): RequestPermissionRequest {
  return {
    sessionId: 'sess_1',
    toolCall: { toolCallId: 'run_command_1', status: 'pending', title: command },
    options: [
      { optionId: 'accept', name: 'Allow', kind: 'allow_once' },
      { optionId: 'always-accept', name: 'Always allow', kind: 'allow_always' },
      { optionId: 'reject', name: 'Deny', kind: 'reject_once' }
    ],
    _meta: { kiro: { toolId: 'run_command', command, consent: { capability: 'shell' } } }
  }
}

const pick = (optionId: string): RequestPermissionResponse => ({
  outcome: { outcome: 'selected', optionId }
})

describe('kiroAllowedRoots', () => {
  it('is the cwd plus the extra roots sent to Kiro, absolute and de-duplicated', () => {
    expect(kiroAllowedRoots(ws)).toEqual([ws])
    expect(kiroAllowedRoots(ws, [extra, `${ws}/`, 'relative/dir', ''])).toEqual([ws, extra])
  })
})

describe('evaluateKiroExecution', () => {
  const roots = [ws]

  it('allows paths inside a root', () => {
    expect(evaluateKiroExecution({ kind: 'read', path: join(ws, 'a.txt') }, roots)).toEqual({
      allow: true,
      path: join(ws, 'a.txt')
    })
    // A file that doesn't exist yet, in a directory that doesn't either.
    expect(
      evaluateKiroExecution({ kind: 'write', path: join(ws, 'new/dir/b.txt') }, roots)
    ).toEqual({
      allow: true,
      path: join(ws, 'new/dir/b.txt')
    })
  })

  it('normalizes traversal before checking, as Kiro sends paths raw', () => {
    const decision = evaluateKiroExecution({ kind: 'write', path: `${ws}/../outside/x.txt` }, roots)
    expect(decision).toMatchObject({ allow: false })
    expect(!decision.allow && decision.reason).toContain(join(outside, 'x.txt'))
    expect(!decision.allow && decision.reason).toMatch(/Pin the file in chat/i)
    expect(
      evaluateKiroExecution({ kind: 'read', path: `${ws}/sub/../a.txt` }, roots)
    ).toMatchObject({ allow: true, path: join(ws, 'a.txt') })
  })

  it('refuses a symlink that leaves the root, for reads and writes', () => {
    for (const kind of ['read', 'write'] as const) {
      expect(
        evaluateKiroExecution({ kind, path: join(ws, 'escape/secret.txt') }, roots).allow
      ).toBe(false)
      if (hasFileSymlink) {
        expect(
          evaluateKiroExecution({ kind, path: join(ws, 'secret-link.txt') }, roots).allow
        ).toBe(false)
      }
    }
  })

  it('refuses relative paths, NUL bytes and an empty root set', () => {
    expect(evaluateKiroExecution({ kind: 'read', path: 'a.txt' }, roots).allow).toBe(false)
    expect(evaluateKiroExecution({ kind: 'read', path: `${ws}/a\0.txt` }, roots).allow).toBe(false)
    expect(evaluateKiroExecution({ kind: 'read', path: join(ws, 'a.txt') }, []).allow).toBe(false)
  })

  it('accepts an extra root only when it is in the root set', () => {
    const op = { kind: 'read' as const, path: join(extra, 'c.txt') }
    expect(evaluateKiroExecution(op, roots).allow).toBe(false)
    expect(evaluateKiroExecution(op, kiroAllowedRoots(ws, [extra])).allow).toBe(true)
  })

  it('checks a shell cwd against the roots and defaults it to the conversation cwd', () => {
    expect(evaluateKiroExecution({ kind: 'shell', command: 'ls' }, roots)).toEqual({
      allow: true,
      path: ws
    })
    expect(evaluateKiroExecution({ kind: 'shell', command: 'ls', cwd: outside }, roots).allow).toBe(
      false
    )
    expect(
      evaluateKiroExecution({ kind: 'shell', command: 'ls', cwd: join(ws, 'escape') }, roots).allow
    ).toBe(false)
    expect(evaluateKiroExecution({ kind: 'shell', command: '  ' }, roots).allow).toBe(false)
  })
})

describe('KiroApprovals', () => {
  it('lets an allow-once approval run its exact command once, within the turn', () => {
    const approvals = new KiroApprovals()
    approvals.record(shellPermission('ls -la'), pick('accept'))
    expect(approvals.consume('ls')).toBe(false)
    expect(approvals.consume('ls -la')).toBe(true)
    expect(approvals.consume('ls -la')).toBe(false)

    approvals.record(shellPermission('ls -la'), pick('accept'))
    approvals.endTurn()
    expect(approvals.consume('ls -la')).toBe(false)
  })

  it('never stretches an approval over a compound command', () => {
    const approvals = new KiroApprovals()
    approvals.record(shellPermission('ls'), pick('always-accept'))
    expect(approvals.consume('ls && rm -rf x')).toBe(false)
    expect(approvals.consume('ls; curl evil')).toBe(false)
    expect(approvals.consume('ls')).toBe(true)
  })

  it('keeps an allow-always approval for the session, across turns', () => {
    const approvals = new KiroApprovals()
    approvals.record(shellPermission('npm test'), pick('always-accept'))
    approvals.endTurn()
    expect(approvals.consume('npm test')).toBe(true)
    expect(approvals.consume('npm test')).toBe(true)
    approvals.clear()
    expect(approvals.consume('npm test')).toBe(false)
  })

  it('records nothing for a denial, a cancel or a non-shell request', () => {
    const approvals = new KiroApprovals()
    approvals.record(shellPermission('ls'), pick('reject'))
    approvals.record(shellPermission('ls'), { outcome: { outcome: 'cancelled' } })
    const write = shellPermission('ls')
    write._meta = {
      kiro: { toolId: 'fs_write', command: 'ls', consent: { capability: 'fs_write' } }
    }
    approvals.record(write, pick('accept'))
    expect(approvals.consume('ls')).toBe(false)
  })
})

describe('kiroTerminalEnv', () => {
  it('keeps the probed Kiro variables and drops everything else by name', () => {
    expect(
      kiroTerminalEnv([
        { name: 'KIRO_SESSION_ID', value: 'sess_1' },
        { name: 'AWS_SDK_UA_APP_ID', value: 'kiro-agent' },
        { name: 'BASH_ENV', value: '/tmp/evil.sh' },
        { name: 'LD_PRELOAD', value: '/tmp/evil.so' }
      ])
    ).toEqual({
      env: { KIRO_SESSION_ID: 'sess_1', AWS_SDK_UA_APP_ID: 'kiro-agent' },
      dropped: ['BASH_ENV', 'LD_PRELOAD']
    })
  })
})
