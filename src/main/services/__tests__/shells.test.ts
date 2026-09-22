import { describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'
import {
  listAvailableShells,
  resolveShell,
  getShellSpawnConfig,
  resolveExecutable
} from '../shells'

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

    it('resolveShell resolves bare "pwsh" to an existing absolute path on Windows', () => {
      const resolved = resolveShell('pwsh')
      expect(resolved.id).toBe('pwsh')
      expect(resolved.dialect).toBe('powershell')
      expect(path.isAbsolute(resolved.path)).toBe(true)
      expect(resolved.path.toLowerCase()).toContain('pwsh.exe')
      expect(fs.existsSync(resolved.path)).toBe(true)
    })

    it('resolveShell resolves bare "powershell" to an existing absolute path on Windows', () => {
      const resolved = resolveShell('powershell')
      expect(resolved.id).toBe('powershell')
      expect(resolved.dialect).toBe('powershell')
      expect(path.isAbsolute(resolved.path)).toBe(true)
      expect(resolved.path.toLowerCase()).toContain('powershell.exe')
      expect(fs.existsSync(resolved.path)).toBe(true)
    })
  }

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
      expect(withCmd.args).toContain('-c')
      expect(withCmd.args).toContain('echo hello')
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
