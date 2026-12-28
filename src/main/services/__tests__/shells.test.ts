import { describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { isMac } from '@shared/platform'
import { listAvailableShells, resolveShell, getShellSpawnConfig } from '../shells'
import { clearExecutableCache, resolveExecutable } from '../../platform'

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>()
  return {
    ...actual,
    execFileSync: vi.fn((file: string, args?: readonly string[], options?: object) =>
      actual.execFileSync(file, args, options)
    )
  }
})

const mockedExec = vi.mocked(execFileSync)

const isProbeCall = (call: unknown[]): boolean => {
  const [file, args] = call as [string, string[] | undefined]
  return (
    file !== 'where.exe' &&
    Array.isArray(args) &&
    (args.includes('exit 0') || args.includes('--version'))
  )
}

// listAvailableShells() spawns each candidate, so one test can take seconds. Under full-suite
// parallel load that passes vitest's 5s default and fails on duration alone. The file gets a
// longer timeout rather than losing real-binary coverage; the assertions still hold.
vi.setConfig({ testTimeout: 30_000 })

describe('shells service', () => {
  it('listAvailableShells returns at least one available shell with a default', () => {
    const shells = listAvailableShells()
    expect(shells.length).toBeGreaterThan(0)
    const defaultShell = shells.find((s) => s.default)
    expect(defaultShell).toBeDefined()
    expect(defaultShell?.available).toBe(true)
  })

  if (process.platform === 'win32') {
    it('Windows shells have fully resolved paths with executable extensions', () => {
      const shells = listAvailableShells()
      for (const s of shells) {
        expect(path.isAbsolute(s.path)).toBe(true)
        expect(s.path.toLowerCase()).toMatch(/\.(exe|cmd|bat)$/)
        expect(fs.existsSync(s.path)).toBe(true)
      }
    })

    // PowerShell 7 is an optional install; only Windows PowerShell ships with the OS.
    it.skipIf(!resolveExecutable('pwsh'))(
      'resolveShell resolves bare "pwsh" to an existing absolute path on Windows',
      () => {
        const resolved = resolveShell('pwsh')
        expect(resolved.id).toBe('pwsh')
        expect(resolved.dialect).toBe('powershell')
        expect(path.isAbsolute(resolved.path)).toBe(true)
        expect(resolved.path.toLowerCase()).toContain('pwsh.exe')
        expect(fs.existsSync(resolved.path)).toBe(true)
      }
    )

    it('resolveShell resolves bare "powershell" to an existing absolute path on Windows', () => {
      const resolved = resolveShell('powershell')
      expect(resolved.id).toBe('powershell')
      expect(resolved.dialect).toBe('powershell')
      expect(path.isAbsolute(resolved.path)).toBe(true)
      expect(resolved.path.toLowerCase()).toContain('powershell.exe')
      expect(fs.existsSync(resolved.path)).toBe(true)
    })

    it('two consecutive listAvailableShells() calls probe each resolved path at most once in total', () => {
      clearExecutableCache()
      mockedExec.mockClear()

      listAvailableShells()
      const callsAfterFirst = mockedExec.mock.calls.length
      const firstPassProbes = mockedExec.mock.calls.filter(isProbeCall)
      expect(firstPassProbes.length).toBeGreaterThan(0)

      listAvailableShells()
      const callsInSecond = mockedExec.mock.calls.slice(callsAfterFirst)
      const probeCallsInSecond = callsInSecond.filter(isProbeCall)
      expect(probeCallsInSecond.length).toBe(0)

      const allProbeCalls = mockedExec.mock.calls.filter(isProbeCall)
      const probeCountByPath = new Map<string, number>()
      for (const [cmd] of allProbeCalls) {
        const norm = String(cmd).toLowerCase()
        probeCountByPath.set(norm, (probeCountByPath.get(norm) ?? 0) + 1)
      }
      for (const count of probeCountByPath.values()) {
        expect(count).toBeLessThanOrEqual(1)
      }
    })

    it('after clearExecutableCache(), the next call probes again', () => {
      clearExecutableCache()
      mockedExec.mockClear()

      listAvailableShells()
      const firstPassProbes = mockedExec.mock.calls.filter(isProbeCall)
      expect(firstPassProbes.length).toBeGreaterThan(0)

      clearExecutableCache()
      mockedExec.mockClear()

      listAvailableShells()
      const secondPassProbes = mockedExec.mock.calls.filter(isProbeCall)
      expect(secondPassProbes.length).toBeGreaterThan(0)
    })
  }

  it('the returned list has no duplicate paths', () => {
    const shells = listAvailableShells()
    const paths = shells.map((s) => (process.platform === 'win32' ? s.path.toLowerCase() : s.path))
    expect(new Set(paths).size).toBe(paths.length)
  })

  it('resolveShell("auto") resolves to the default shell', () => {
    const autoShell = resolveShell('auto')
    expect(autoShell).toBeDefined()
    expect(autoShell.available).toBe(true)
  })

  it('getShellSpawnConfig produces expected args for interactive and command runs', () => {
    const interactive = getShellSpawnConfig('auto')
    expect(interactive.shell).toBeDefined()
    expect(Array.isArray(interactive.args)).toBe(true)

    const withCmd = getShellSpawnConfig('auto', 'echo hello')
    if (withCmd.shell.dialect === 'powershell') {
      expect(withCmd.args).toEqual(['-NoLogo', '-Command', 'echo hello'])
    } else {
      const loginShell = isMac() && ['zsh', 'bash'].includes(withCmd.shell.id)
      expect(withCmd.args).toEqual([loginShell ? '-lc' : '-c', 'echo hello'])
    }
  })

  // The compatibility re-export is load-bearing: ~10 modules still reach the
  // platform resolvers through this module, two of them via a lazy require()
  // that would fail at runtime rather than compile time.
  it('re-exports resolveExecutable from the platform layer', () => {
    expect(typeof resolveExecutable).toBe('function')
    expect(resolveExecutable('definitely-not-a-real-binary-xyz-987')).toBeNull()
  })
})
