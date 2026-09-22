import { describe, expect, it, beforeEach } from 'vitest'
import path from 'path'
import os from 'os'
import fs from 'fs'
import {
  resolveExecutable,
  resolveRealExecutable,
  resolveWindowsExecutable,
  resolvePosixExecutable,
  canRunExecutable,
  clearExecutableCache
} from '../executable'

describe('platform/executable', () => {
  beforeEach(() => {
    clearExecutableCache()
  })

  it('returns null for empty or whitespace-only commands', () => {
    expect(resolveExecutable('')).toBeNull()
    expect(resolveExecutable('   ')).toBeNull()
    expect(resolveWindowsExecutable('')).toBeNull()
    expect(resolvePosixExecutable('')).toBeNull()
    expect(resolveRealExecutable('')).toBeNull()
  })

  it('resolves Windows executables across platforms using pathEnv and pathExt fixtures', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-win-test-'))
    const batFile = path.join(tmpDir, 'mockcli.bat')
    const exeFile = path.join(tmpDir, 'mockservice.exe')

    fs.writeFileSync(batFile, '@echo off\r\necho bat\r\n')
    fs.writeFileSync(exeFile, 'fake binary')

    try {
      // 1. Without extension via pathEnv + pathExt
      const resolvedBat = resolveWindowsExecutable('mockcli', {
        pathEnv: tmpDir,
        pathExt: '.COM;.EXE;.BAT;.CMD'
      })
      expect(resolvedBat).toBeTruthy()
      expect(path.resolve(resolvedBat!)).toBe(path.resolve(batFile))

      // 2. Exact match with extension
      const resolvedExe = resolveWindowsExecutable('mockservice.exe', {
        pathEnv: tmpDir
      })
      expect(resolvedExe).toBeTruthy()
      expect(path.resolve(resolvedExe!)).toBe(path.resolve(exeFile))

      // 3. Absolute path without extension
      const directWithoutExt = path.join(tmpDir, 'mockservice')
      const resolvedDirect = resolveWindowsExecutable(directWithoutExt, {
        pathExt: '.EXE;.BAT'
      })
      expect(resolvedDirect).toBeTruthy()
      expect(path.resolve(resolvedDirect!)).toBe(path.resolve(exeFile))
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('resolves POSIX executables across platforms using pathEnv fixtures', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-posix-test-'))
    const scriptFile = path.join(tmpDir, 'mockposix')
    fs.writeFileSync(scriptFile, '#!/bin/sh\necho posix\n', { mode: 0o755 })

    try {
      // Direct path
      const resolvedDirect = resolvePosixExecutable(scriptFile)
      expect(resolvedDirect).toBeTruthy()
      expect(path.resolve(resolvedDirect!)).toBe(path.resolve(scriptFile))

      // Search via pathEnv
      const resolvedFromPath = resolvePosixExecutable('mockposix', {
        pathEnv: tmpDir
      })
      expect(resolvedFromPath).toBeTruthy()
      expect(path.resolve(resolvedFromPath!)).toBe(path.resolve(scriptFile))
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('probes extraDirs before searching PATH', () => {
    const extraDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-extra-'))
    const pathDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-path-'))

    const isWin = process.platform === 'win32'
    const fileName = isWin ? 'shadowed.exe' : 'shadowed'

    const extraTarget = path.join(extraDir, fileName)
    const pathTarget = path.join(pathDir, fileName)

    fs.writeFileSync(extraTarget, 'extra-version', { mode: 0o755 })
    fs.writeFileSync(pathTarget, 'path-version', { mode: 0o755 })

    try {
      const resolved = resolveExecutable('shadowed', {
        extraDirs: [extraDir],
        pathEnv: pathDir,
        noCache: true
      })
      expect(resolved).toBeTruthy()
      expect(path.resolve(resolved!)).toBe(path.resolve(extraTarget))
    } finally {
      fs.rmSync(extraDir, { recursive: true, force: true })
      fs.rmSync(pathDir, { recursive: true, force: true })
    }
  })

  it('caches resolutions in memory and honors clearExecutableCache', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-cache-test-'))
    const isWin = process.platform === 'win32'
    const fileName = isWin ? 'cached-bin.exe' : 'cached-bin'
    const filePath = path.join(tmpDir, fileName)

    fs.writeFileSync(filePath, 'binary payload', { mode: 0o755 })

    try {
      const first = resolveExecutable('cached-bin', { pathEnv: tmpDir })
      expect(first).toBeTruthy()

      // Under an unchanged PATH the cache answers without re-probing disk.
      fs.rmSync(filePath)
      expect(resolveExecutable('cached-bin', { pathEnv: tmpDir })).toBe(first)

      // Clearing cache causes cache miss and returns null since file is gone
      clearExecutableCache()
      expect(resolveExecutable('cached-bin', { pathEnv: tmpDir })).toBeNull()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  // Regression guard for the discovery failure this subsystem exists to fix: a
  // GUI-launched app inherits a minimal PATH, so an early lookup resolves to
  // null. If that null were cached independently of PATH, enriching the
  // environment later (resolveLoginShellPATH) would never re-probe.
  it('re-probes when PATH changes rather than serving a stale negative', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-path-change-'))
    const isWin = process.platform === 'win32'
    const fileName = isWin ? 'late-bin.exe' : 'late-bin'
    fs.writeFileSync(path.join(tmpDir, fileName), 'binary payload', { mode: 0o755 })

    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-empty-'))
    const originalPath = process.env.PATH

    try {
      // Minimal environment: not found, and that null gets cached.
      process.env.PATH = emptyDir
      expect(resolveExecutable('late-bin')).toBeNull()

      // Enriched environment: must resolve, not replay the cached null.
      process.env.PATH = tmpDir
      const resolved = resolveExecutable('late-bin')
      expect(resolved).toBeTruthy()
      expect(path.resolve(resolved!)).toBe(path.resolve(path.join(tmpDir, fileName)))
    } finally {
      process.env.PATH = originalPath
      fs.rmSync(tmpDir, { recursive: true, force: true })
      fs.rmSync(emptyDir, { recursive: true, force: true })
    }
  })

  it('resolves realpath when realpath option is enabled or resolveRealExecutable is called', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-symlink-test-'))
    const isWin = process.platform === 'win32'
    const targetName = isWin ? 'real-target.exe' : 'real-target'
    const symlinkName = isWin ? 'symlink-bin.exe' : 'symlink-bin'

    const targetFile = path.join(tmpDir, targetName)
    const symlinkFile = path.join(tmpDir, symlinkName)

    fs.writeFileSync(targetFile, 'binary target', { mode: 0o755 })

    let symlinkCreated = false
    try {
      fs.symlinkSync(targetFile, symlinkFile)
      symlinkCreated = true
    } catch {
      // Symlinks may require SeCreateSymbolicLinkPrivilege on Windows without Dev Mode
    }

    try {
      if (symlinkCreated) {
        // Without realpath: points to symlink path
        const normal = resolveExecutable('symlink-bin', { pathEnv: tmpDir, noCache: true })
        expect(normal).toBeTruthy()
        expect(path.resolve(normal!)).toBe(path.resolve(symlinkFile))

        // With realpath: points to real target
        const real = resolveRealExecutable('symlink-bin', { pathEnv: tmpDir, noCache: true })
        expect(real).toBeTruthy()
        expect(path.resolve(real!)).toBe(path.resolve(targetFile))
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('returns null for non-existent commands', () => {
    const nonexistent = resolveExecutable('definitely-nonexistent-command-xyz-987')
    expect(nonexistent).toBeNull()
  })

  it('resolves standard host OS binaries when running in native environment', () => {
    if (process.platform === 'win32') {
      const cmdPath = resolveWindowsExecutable('cmd')
      expect(cmdPath).toBeTruthy()
      expect(cmdPath?.toLowerCase()).toContain('cmd.exe')
      expect(fs.existsSync(cmdPath!)).toBe(true)

      const powershellPath = resolveWindowsExecutable('powershell')
      expect(powershellPath).toBeTruthy()
      expect(powershellPath?.toLowerCase()).toContain('powershell.exe')
      expect(fs.existsSync(powershellPath!)).toBe(true)
    } else {
      const shPath = resolvePosixExecutable('sh')
      expect(shPath).toBeTruthy()
      expect(fs.existsSync(shPath!)).toBe(true)
    }
  })

  it('canRunExecutable returns true for working binaries and false for non-existent ones', () => {
    if (process.platform === 'win32') {
      expect(canRunExecutable('cmd.exe', ['/c', 'exit 0'])).toBe(true)
      expect(canRunExecutable('nonexistent-binary-123.exe')).toBe(false)
    } else {
      expect(canRunExecutable('sh', ['-c', 'exit 0'])).toBe(true)
      expect(canRunExecutable('nonexistent-binary-123')).toBe(false)
    }
  })
})
