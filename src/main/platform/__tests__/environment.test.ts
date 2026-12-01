import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import {
  claudeSessionEnv,
  getLoginShellPath,
  resolveLoginShellPATH,
  clearLoginShellPATHCache
} from '../environment'

// Login-shell discovery is the most platform-divergent code in the subsystem,
// so every branch is driven by a stubbed platform rather than the host OS.
// Gating these on `process.platform` would mean the macOS dscl path and the
// `-ilc` probe are never exercised on a Windows or Linux runner — the
// asymmetric-testing trap that let the original Linux discovery bug ship.
vi.mock('child_process', () => ({ execFileSync: vi.fn() }))

const mockedExec = vi.mocked(execFileSync)
const realPlatform = process.platform

const setPlatform = (value: NodeJS.Platform): void => {
  Object.defineProperty(process, 'platform', { value, configurable: true })
}

/** A real file on disk, so the module's executable-file probe genuinely passes. */
const makeShellFile = (dir: string, name: string): string => {
  const target = path.join(dir, name)
  fs.writeFileSync(target, '#!/bin/sh\n', { mode: 0o755 })
  return target
}

describe('platform/environment', () => {
  let tmpDir: string
  const originalShell = process.env.SHELL

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-env-test-'))
    mockedExec.mockReset()
    clearLoginShellPATHCache()
    // Default to a user with no usable shell so each test opts into its branch.
    vi.spyOn(os, 'userInfo').mockReturnValue({
      username: 'tester',
      shell: null
    } as unknown as os.UserInfo<string>)
  })

  afterEach(() => {
    setPlatform(realPlatform)
    if (originalShell === undefined) delete process.env.SHELL
    else process.env.SHELL = originalShell
    vi.restoreAllMocks()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('reports no login shell on Windows and never spawns a probe', () => {
    setPlatform('win32')
    process.env.SHELL = makeShellFile(tmpDir, 'bash')

    expect(getLoginShellPath()).toBeNull()
    expect(resolveLoginShellPATH()).toBeNull()
    expect(mockedExec).not.toHaveBeenCalled()
  })

  it('prefers an absolute, executable $SHELL on POSIX', () => {
    setPlatform('linux')
    const shell = makeShellFile(tmpDir, 'zsh')
    process.env.SHELL = shell

    expect(getLoginShellPath()).toBe(shell)
  })

  it('ignores a $SHELL that is relative or missing', () => {
    setPlatform('linux')
    process.env.SHELL = 'zsh'
    expect(getLoginShellPath()).toBeNull()

    process.env.SHELL = path.join(tmpDir, 'does-not-exist')
    expect(getLoginShellPath()).toBeNull()
  })

  it('falls back to the account shell reported by os.userInfo on POSIX', () => {
    setPlatform('linux')
    delete process.env.SHELL
    const shell = makeShellFile(tmpDir, 'fish')
    vi.mocked(os.userInfo).mockReturnValue({
      username: 'tester',
      shell
    } as unknown as os.UserInfo<string>)

    expect(getLoginShellPath()).toBe(shell)
  })

  it('consults dscl on macOS when no shell is otherwise discoverable', () => {
    setPlatform('darwin')
    delete process.env.SHELL
    const shell = makeShellFile(tmpDir, 'bash')
    mockedExec.mockReturnValue(`UserShell: ${shell}\n` as never)

    expect(getLoginShellPath()).toBe(shell)
    expect(mockedExec).toHaveBeenCalledWith(
      'dscl',
      ['.', '-read', '/Users/tester', 'UserShell'],
      expect.objectContaining({ encoding: 'utf8' })
    )
  })

  it('does not consult dscl on Linux', () => {
    setPlatform('linux')
    delete process.env.SHELL

    expect(getLoginShellPath()).toBeNull()
    expect(mockedExec).not.toHaveBeenCalled()
  })

  it('parses PATH out of the login shell probe marker', () => {
    setPlatform('linux')
    process.env.SHELL = makeShellFile(tmpDir, 'zsh')
    mockedExec.mockReturnValue('__PATH__:/usr/local/bin:/usr/bin\n' as never)

    expect(resolveLoginShellPATH()).toBe('/usr/local/bin:/usr/bin')
    expect(mockedExec).toHaveBeenCalledWith(
      expect.stringContaining('zsh'),
      ['-ilc', 'echo -n "__PATH__:$PATH"'],
      expect.objectContaining({ timeout: 5000 })
    )
  })

  it('caches the resolved PATH until the cache is cleared', () => {
    setPlatform('linux')
    process.env.SHELL = makeShellFile(tmpDir, 'zsh')
    mockedExec.mockReturnValue('__PATH__:/opt/bin\n' as never)

    expect(resolveLoginShellPATH()).toBe('/opt/bin')
    expect(resolveLoginShellPATH()).toBe('/opt/bin')
    expect(mockedExec).toHaveBeenCalledTimes(1)

    clearLoginShellPATHCache()
    expect(resolveLoginShellPATH()).toBe('/opt/bin')
    expect(mockedExec).toHaveBeenCalledTimes(2)
  })

  it('reads the marker from a probe that exits non-zero', () => {
    setPlatform('linux')
    process.env.SHELL = makeShellFile(tmpDir, 'zsh')
    mockedExec.mockImplementation(() => {
      throw Object.assign(new Error('Command failed'), { stdout: 'noise\n__PATH__:/opt/bin' })
    })

    expect(resolveLoginShellPATH()).toBe('/opt/bin')
  })

  it('falls back to the inherited PATH, and caches it, when the probe fails', () => {
    setPlatform('linux')
    process.env.SHELL = makeShellFile(tmpDir, 'zsh')
    const originalPath = process.env.PATH
    process.env.PATH = '/usr/bin:/bin'
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    mockedExec.mockImplementation(() => {
      throw new Error('shell timed out')
    })
    expect(resolveLoginShellPATH()?.startsWith('/usr/bin:/bin')).toBe(true)
    expect(resolveLoginShellPATH()?.startsWith('/usr/bin:/bin')).toBe(true)
    expect(mockedExec).toHaveBeenCalledTimes(1)

    clearLoginShellPATHCache()
    mockedExec.mockReset()
    mockedExec.mockReturnValue('no marker here\n' as never)
    expect(resolveLoginShellPATH()?.startsWith('/usr/bin:/bin')).toBe(true)
    process.env.PATH = originalPath
  })
})

describe('claudeSessionEnv (WS31-25)', () => {
  const base = { PATH: '/usr/bin', ANTHROPIC_AUTH_TOKEN: 'oauth-tok' }

  it('gives an API-billed session the key and drops the auth token that would outrank it', () => {
    expect(claudeSessionEnv(base, 'api', () => ' sk-ant-key ')).toEqual({
      PATH: '/usr/bin',
      ANTHROPIC_API_KEY: 'sk-ant-key'
    })
  })

  it('never reads or adds the key for a chat or a subscription run', () => {
    const readKey = vi.fn(() => 'sk-ant-key')
    expect(claudeSessionEnv(base, undefined, readKey)).toBe(base)
    expect(claudeSessionEnv(base, 'subscription', readKey)).toBe(base)
    expect(readKey).not.toHaveBeenCalled()
  })

  it('refuses an API-billed session with no key', () => {
    expect(() => claudeSessionEnv(base, 'api', () => '  ')).toThrow(/Settings → Providers → Claude/)
  })
})
